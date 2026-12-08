const { app, net } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');

let ffmpegPath = 'ffmpeg';
try {
  const bundled = require('ffmpeg-static')?.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
  if (bundled && (fs.statSync(bundled, { throwIfNoEntry: false })?.size ?? 0) >= 5 * 1024 * 1024) {
    ffmpegPath = bundled;
  }
} catch { /* Use FFmpeg from PATH when the bundled executable is unavailable. */ }

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const HLS_CONCURRENCY = 12;
const FILE_CONCURRENCY = 6;
const FILE_CHUNK_SIZE = 4 * 1024 * 1024;
const RETRY = 3;

const activeTasks = new Map(); // id -> { cancelled }

function cancelDownload(id) {
  const t = activeTasks.get(id);
  if (t) {
    t.cancelled = true;
    t.ffmpeg?.kill();
    t.controller?.abort();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function buildHeaders(referrer) {
  const headers = { 'User-Agent': UA };
  if (referrer) {
    headers['Referer'] = referrer;
    try { headers['Origin'] = new URL(referrer).origin; } catch (e) { /* ignore */ }
  }
  return headers;
}

async function fetchText(url, headers) {
  const res = await net.fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  return await res.text();
}

async function fetchBuffer(url, headers, range) {
  const requestHeaders = range ? { ...headers, Range: `bytes=${range.start}-${range.end}` } : headers;
  const res = await net.fetch(url, { headers: requestHeaders });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (!range) return buffer;

  if (res.status === 200 && buffer.length > range.end) {
    return buffer.subarray(range.start, range.end + 1);
  }
  const contentRange = res.headers.get('content-range') || '';
  if (res.status === 206 &&
      contentRange.startsWith(`bytes ${range.start}-${range.end}/`) &&
      buffer.length === range.end - range.start + 1) {
    return buffer;
  }
  throw new Error('HLS 字节范围响应与播放列表不匹配');
}

// 解析形如 KEY=VALUE,KEY="VALUE" 的属性串
function parseAttrs(str) {
  const out = {};
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/gi;
  let m;
  while ((m = re.exec(str))) {
    out[m[1].toUpperCase()] = m[2].replace(/^"|"$/g, '');
  }
  return out;
}

// 从 master playlist 中选带宽最高的子流
function pickBestVariant(text, baseUrl) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  let best = null;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
      const attrs = parseAttrs(lines[i].slice(lines[i].indexOf(':') + 1));
      const bw = parseInt(attrs['BANDWIDTH'] || '0', 10);
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j] && !lines[j].startsWith('#')) {
          if (!best || bw > best.bw) best = { bw, uri: lines[j], resolution: attrs['RESOLUTION'] || '' };
          break;
        }
      }
    }
  }
  if (!best) throw new Error('master playlist 中未找到可用子流');
  return { url: new URL(best.uri, baseUrl).href, bandwidth: best.bw, resolution: best.resolution };
}

// 累加 #EXTINF 得到总时长（秒）
function sumDuration(text) {
  let total = 0;
  const re = /#EXTINF:([\d.]+)/g;
  let m;
  while ((m = re.exec(text))) total += parseFloat(m[1]) || 0;
  return total;
}

// 媒体播放列表（每个分辨率一个独立 m3u8）里没有 STREAM-INF，无法从属性读到分辨率。
// 这里从 URL 与分片链接里推断分辨率（如 1080p / 720 / 4k / 1920x1080 等），
// 供界面按分辨率挑选最清晰的源。
function inferResolution(url, sampleText) {
  const hay = ((url || '') + ' ' + (sampleText || '')).toLowerCase();
  const table = [
    [/\b(4k|2160|uhd)\b/, '3840x2160'],
    [/\b(1080|fhd)\b/, '1920x1080'],
    [/\b720\b/, '1280x720'],
    [/\b480\b/, '854x480'],
    [/\b360\b/, '640x360'],
    [/\b240\b/, '426x240'],
    [/\b144\b/, '256x144'],
  ];
  for (const [re, res] of table) if (re.test(hay)) return res;
  const m = hay.match(/(\d{3,4})\s*x\s*(\d{3,4})/);
  if (m) return m[1] + 'x' + m[2];
  return '';
}

// 探测 m3u8：返回 { duration, segments, resolution, bandwidth }
async function probeM3u8({ url, referrer }) {
  const headers = buildHeaders(referrer);
  let text = await fetchText(url, headers);
  let base = url;
  let resolution = '';
  let bandwidth = 0;
  let guard = 0;
  while (text.includes('#EXT-X-STREAM-INF') && guard++ < 3) {
    const v = pickBestVariant(text, base);
    base = v.url;
    resolution = v.resolution || resolution;
    bandwidth = v.bandwidth || bandwidth;
    text = await fetchText(base, headers);
  }
  const segments = parseMediaPlaylist(text, base);
  // master 未能给出分辨率时，从 URL/分片链接推断（针对每分辨率独立 m3u8）
  if (!resolution) resolution = inferResolution(url, text.slice(0, 4000));
  return {
    duration: Math.round(sumDuration(text)),
    segments: segments.length,
    resolution,
    bandwidth,
    live: !text.includes('#EXT-X-ENDLIST')
  };
}

function parseByteRange(value, previous, url) {
  const match = /^(\d+)(?:@(\d+))?$/.exec(value);
  const length = Number(match?.[1]);
  const start = match?.[2] !== undefined ? Number(match[2]) :
    (previous?.url === url && previous.range ? previous.range.end + 1 : NaN);
  const end = start + length - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || length <= 0) {
    throw new Error('HLS 播放列表包含无效的字节范围');
  }
  return { start, end };
}

// 解析每个分片及其依赖的初始化段、字节范围和加密信息。
function parseMediaPlaylist(text, baseUrl) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  let mediaSeq = 0;
  let currentKey = null;
  let init = null;
  let byteRange = null;
  const segments = [];
  for (const line of lines) {
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      mediaSeq = parseInt(line.split(':')[1], 10) || 0;
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const attrs = parseAttrs(line.slice('#EXT-X-KEY:'.length));
      const method = (attrs.METHOD || 'NONE').toUpperCase();
      currentKey = method === 'NONE' ? null : {
        method,
        uri: attrs.URI ? new URL(attrs.URI, baseUrl).href : null,
        iv: attrs.IV || null
      };
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = parseAttrs(line.slice('#EXT-X-MAP:'.length));
      if (!attrs.URI) throw new Error('HLS 初始化段缺少 URI');
      const url = new URL(attrs.URI, baseUrl).href;
      init = {
        url,
        range: attrs.BYTERANGE ? parseByteRange(attrs.BYTERANGE, init, url) : null,
        key: currentKey
      };
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      byteRange = line.slice('#EXT-X-BYTERANGE:'.length);
    } else if (line && !line.startsWith('#')) {
      const url = new URL(line, baseUrl).href;
      segments.push({
        url,
        range: byteRange ? parseByteRange(byteRange, segments.at(-1), url) : null,
        init,
        key: currentKey,
        seq: mediaSeq + segments.length
      });
      byteRange = null;
    }
  }
  return segments;
}

function hexToBuf(hex) {
  return Buffer.from(hex.replace(/^0x/i, '').padStart(32, '0'), 'hex');
}

function seqToIv(seq) {
  const iv = Buffer.alloc(16);
  iv.writeUInt32BE(seq >>> 0, 12);
  return iv;
}

function decryptSegment(buf, keyBuf, seg) {
  const iv = seg.key.iv ? hexToBuf(seg.key.iv) : seqToIv(seg.seq);
  const decipher = crypto.createDecipheriv('aes-128-cbc', keyBuf, iv);
  return Buffer.concat([decipher.update(buf), decipher.final()]);
}

function runFfmpeg(inputPath, outputPath, codecs, task) {
  return new Promise((resolve, reject) => {
    const args = [
      '-nostdin', '-y', '-loglevel', 'error', '-i', inputPath,
      '-map', '0:v:0', '-map', '0:a?', ...codecs, '-movflags', '+faststart', '-f', 'mp4', outputPath
    ];
    const proc = spawn(ffmpegPath, args, { windowsHide: true });
    task.ffmpeg = proc;
    let stderr = '';
    proc.stderr.on('data', (data) => { stderr = (stderr + data.toString()).slice(-2000); });
    proc.on('error', (error) => {
      task.ffmpeg = null;
      reject(error);
    });
    proc.on('close', (code) => {
      task.ffmpeg = null;
      if (task.cancelled) reject(new Error('已取消'));
      else if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `FFmpeg 退出码 ${code}`));
    });
  });
}

async function writeMp4(inputPath, savePath, task) {
  if (task.cancelled) throw new Error('已取消');
  const outputDir = await fsp.mkdtemp(path.join(path.dirname(savePath), '.videosaver-'));
  try {
    const output = path.join(outputDir, 'video.mp4');
    try {
      if (task.cancelled) throw new Error('已取消');
      await runFfmpeg(inputPath, output, ['-c', 'copy'], task);
    } catch (error) {
      if (task.cancelled) throw new Error('已取消');
      if (error.code === 'ENOENT') throw new Error('找不到 FFmpeg，无法保存 MP4。');
      if (error.code) throw error;
      try {
        await runFfmpeg(inputPath, output, ['-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-c:a', 'aac'], task);
      } catch (transcodeError) {
        if (task.cancelled) throw new Error('已取消');
        throw new Error('无法转换为 MP4：' + transcodeError.message.slice(0, 500));
      }
    }
    if (task.cancelled) throw new Error('已取消');
    await fsp.rename(output, savePath);
    return { savePath };
  } finally {
    await fsp.rm(outputDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function downloadM3u8({ id, url, referrer, savePath, onProgress }) {
  const task = { cancelled: false };
  activeTasks.set(id, task);
  const headers = buildHeaders(referrer);
  const tmpDir = path.join(app.getPath('temp'), 'm3u8dl-' + id);

  // 平滑下载速度：按时间差计算字节速率，做指数平滑避免抖动
  let lastBytes = 0, lastTime = Date.now(), smoothSpeed = 0, lastSpeed = 0;
  function progress(obj) {
    const now = Date.now();
    const dt = (now - lastTime) / 1000;
    if (dt >= 0.2) {
      const inst = (obj.bytes - lastBytes) / dt;
      smoothSpeed = smoothSpeed ? smoothSpeed * 0.6 + inst * 0.4 : inst;
      lastBytes = obj.bytes;
      lastTime = now;
      lastSpeed = Math.round(smoothSpeed);
    }
    onProgress(Object.assign({}, obj, { speed: lastSpeed }));
  }

  try {
    // 1. 获取播放列表（master 则选最高清晰度）
    progress({ id, phase: 'parsing', done: 0, total: 0, bytes: 0 });
    let text = await fetchText(url, headers);
    let base = url;
    let guard = 0;
    while (text.includes('#EXT-X-STREAM-INF') && guard++ < 3) {
      base = pickBestVariant(text, base).url;
      text = await fetchText(base, headers);
    }
    const segments = parseMediaPlaylist(text, base);
    if (!segments.length) throw new Error('m3u8 中未解析到任何分片');

    // 初始化段按 EXT-X-MAP 声明缓存，同时复用分片的解密密钥。
    const keyCache = new Map();
    const initCache = new Map();
    async function prepareKey(key) {
      if (!key) return;
      if (key.method !== 'AES-128' || !key.uri) {
        throw new Error('不支持的 HLS 加密方式：' + key.method);
      }
      if (!keyCache.has(key.uri)) keyCache.set(key.uri, await fetchBuffer(key.uri, headers));
    }
    for (const seg of segments) {
      if (task.cancelled) throw new Error('已取消');
      await prepareKey(seg.key);
      const init = seg.init;
      if (init && !initCache.has(init)) {
        await prepareKey(init.key);
        if (init.key && !init.key.iv) throw new Error('加密的 HLS 初始化段缺少 IV');
        const buffer = await fetchBuffer(init.url, headers, init.range);
        initCache.set(init, init.key ? decryptSegment(init, keyCache.get(init.key.uri), buffer) : buffer);
      }
    }

    // 3. 并发下载分片
    await fsp.mkdir(tmpDir, { recursive: true });
    const total = segments.length;
    let done = 0;
    let bytes = 0;
    progress({ id, phase: 'downloading', done, total, bytes });

    await runDownloadWorkers(total, HLS_CONCURRENCY, async (i) => {
      if (task.cancelled) throw new Error('已取消');
      const seg = segments[i];
      let buf = null;
      let lastErr = null;
      for (let a = 0; a < RETRY; a++) {
        if (task.cancelled) throw new Error('已取消');
        try {
          buf = await fetchBuffer(seg.url, headers, seg.range);
          break;
        } catch (e) {
          lastErr = e;
          await sleep(600 * (a + 1));
        }
      }
      if (!buf) throw lastErr || new Error('分片下载失败: ' + seg.url);
      if (seg.key && seg.key.uri) {
        buf = decryptSegment(buf, keyCache.get(seg.key.uri), seg);
      }
      await fsp.writeFile(path.join(tmpDir, `seg${String(i).padStart(6, '0')}.ts`), buf);
      done++;
      bytes += buf.length;
      progress({ id, phase: 'downloading', done, total, bytes });
    });
    if (task.cancelled) throw new Error('已取消');

    // 4. 顺序合并分片
    progress({ id, phase: 'merging', done, total, bytes });
    const inputPath = path.join(tmpDir, 'combined.media');
    async function* orderedSegments() {
      let previousInit = null;
      for (let i = 0; i < total; i++) {
        if (task.cancelled) throw new Error('已取消');
        const init = segments[i].init;
        if (init && init !== previousInit) yield initCache.get(init);
        previousInit = init;
        yield* fs.createReadStream(path.join(tmpDir, `seg${String(i).padStart(6, '0')}.ts`));
      }
    }
    await pipeline(orderedSegments(), fs.createWriteStream(inputPath));

    progress({ id, phase: 'converting', done, total, bytes });
    return await writeMp4(inputPath, savePath, task);
  } finally {
    activeTasks.delete(id);
    fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function runDownloadWorkers(total, concurrency, download) {
  let next = 0;
  let failure;
  async function worker() {
    while (!failure && next < total) {
      try {
        await download(next++);
      } catch (error) {
        failure ??= error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(total, concurrency) }, worker));
  if (failure) throw failure;
}

function rangeValidator(response, size) {
  const supportsRanges = response.headers.get('accept-ranges')?.toLowerCase() === 'bytes';
  if (!supportsRanges || !Number.isSafeInteger(size) || size < FILE_CHUNK_SIZE * 4 ||
      (response.headers.get('content-encoding') || 'identity').toLowerCase() !== 'identity') return null;
  const etag = response.headers.get('etag');
  if (etag?.startsWith('"')) return { header: 'etag', value: etag };
  const modified = response.headers.get('last-modified');
  return modified ? { header: 'last-modified', value: modified } : null;
}

async function downloadFileRanges({ url, headers, size, validator, input, signal, onBytes }) {
  const file = await fsp.open(input, 'w');
  try {
    await runDownloadWorkers(Math.ceil(size / FILE_CHUNK_SIZE), FILE_CONCURRENCY, async (index) => {
      const start = index * FILE_CHUNK_SIZE;
      const end = Math.min(start + FILE_CHUNK_SIZE, size) - 1;
      const response = await net.fetch(url, {
        headers: { ...headers, Range: `bytes=${start}-${end}`, 'If-Range': validator.value },
        signal
      });
      const receivedValidator = response.headers.get(validator.header);
      if (response.status !== 206 ||
          response.headers.get('content-range') !== `bytes ${start}-${end}/${size}` ||
          (receivedValidator && receivedValidator !== validator.value)) {
        await response.body?.cancel().catch(() => {});
        throw new Error('服务器未返回请求的下载范围');
      }
      const chunk = Buffer.from(await response.arrayBuffer());
      if (chunk.length !== end - start + 1) throw new Error('下载范围长度不匹配');
      let offset = 0;
      while (offset < chunk.length) {
        const { bytesWritten } = await file.write(chunk, offset, chunk.length - offset, start + offset);
        if (!bytesWritten) throw new Error('无法写入下载分块');
        offset += bytesWritten;
      }
      onBytes(chunk.length);
    });
  } finally {
    await file.close();
  }
}

// 直接下载普通视频文件（mp4/flv 等）
async function downloadFile({ id, url, referrer, savePath, onProgress }) {
  const task = { cancelled: false, controller: new AbortController() };
  activeTasks.set(id, task);
  const headers = buildHeaders(referrer);
  // 平滑下载速度
  let lastBytes = 0, lastTime = Date.now(), smoothSpeed = 0, lastSpeed = 0;
  function progress(obj) {
    const now = Date.now();
    const dt = (now - lastTime) / 1000;
    if (dt >= 0.2) {
      const inst = (obj.bytes - lastBytes) / dt;
      smoothSpeed = smoothSpeed ? smoothSpeed * 0.6 + inst * 0.4 : inst;
      lastBytes = obj.bytes;
      lastTime = now;
      lastSpeed = Math.round(smoothSpeed);
    }
    onProgress(Object.assign({}, obj, { speed: lastSpeed }));
  }
  let tmpDir;
  try {
    const { signal } = task.controller;
    const fetchFile = async () => {
      const response = await net.fetch(url, { headers, signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
      if (!response.body) throw new Error('视频响应为空');
      return response;
    };
    let response = await fetchFile();
    tmpDir = await fsp.mkdtemp(path.join(app.getPath('temp'), 'videosaver-file-'));
    const input = path.join(tmpDir, 'source');
    let totalBytes = Number(response.headers.get('content-length')) || 0;
    let bytes = 0;
    const update = (phase) => progress({ id, phase, done: bytes, total: totalBytes, bytes, isFile: true });
    const advance = (length) => { bytes += length; update('downloading'); };
    update('downloading');

    const validator = rangeValidator(response, totalBytes);
    let ranged = false;
    if (validator) {
      await response.body.cancel().catch(() => {});
      try {
        await downloadFileRanges({
          url, headers, size: totalBytes, validator, input, signal, onBytes: advance
        });
        ranged = true;
      } catch (error) {
        if (task.cancelled) throw error;
        response = await fetchFile();
        totalBytes = Number(response.headers.get('content-length')) || 0;
        bytes = lastBytes = lastSpeed = smoothSpeed = 0;
        lastTime = Date.now();
        update('downloading');
      }
    }
    if (!ranged) {
      await pipeline(response.body, async function* (source) {
        for await (const chunk of source) {
          advance(chunk.length);
          yield chunk;
        }
      }, fs.createWriteStream(input), { signal });
    }
    update('converting');
    return await writeMp4(input, savePath, task);
  } catch (error) {
    if (task.cancelled) throw new Error('已取消');
    throw error;
  } finally {
    activeTasks.delete(id);
    if (tmpDir) await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { downloadM3u8, downloadFile, cancelDownload, probeM3u8 };
