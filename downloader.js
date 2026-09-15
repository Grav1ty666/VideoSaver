const { app, net } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

let ffmpegPath = null;
try {
  ffmpegPath = require('ffmpeg-static');
  // 校验二进制有效性：ffmpeg-static 安装时若下载失败会留下缺失/损坏文件，
  // spawn 损坏文件会报 "spawn UNKNOWN"。文件不存在或过小(<5MB)视为无效。
  if (!ffmpegPath || !fs.existsSync(ffmpegPath) || fs.statSync(ffmpegPath).size < 5 * 1024 * 1024) {
    ffmpegPath = null;
  }
} catch (e) {
  ffmpegPath = null;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const CONCURRENCY = 8;
const RETRY = 3;

const activeTasks = new Map(); // id -> { cancelled }

function cancelDownload(id) {
  const t = activeTasks.get(id);
  if (t) t.cancelled = true;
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

async function fetchBuffer(url, headers) {
  const res = await net.fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  return Buffer.from(await res.arrayBuffer());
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

// 解析媒体播放列表，返回分片列表（含加密信息）
function parseMediaPlaylist(text, baseUrl) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  let mediaSeq = 0;
  let currentKey = null;
  const segments = [];
  for (const line of lines) {
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      mediaSeq = parseInt(line.split(':')[1], 10) || 0;
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const attrs = parseAttrs(line.slice('#EXT-X-KEY:'.length));
      if ((attrs['METHOD'] || 'NONE').toUpperCase() === 'NONE') {
        currentKey = null;
      } else {
        currentKey = {
          method: attrs['METHOD'].toUpperCase(),
          uri: attrs['URI'] ? new URL(attrs['URI'], baseUrl).href : null,
          iv: attrs['IV'] || null
        };
      }
    } else if (line && !line.startsWith('#')) {
      segments.push({
        url: new URL(line, baseUrl).href,
        key: currentKey,
        seq: mediaSeq + segments.length
      });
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

function remuxToMp4(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const args = ['-y', '-loglevel', 'error', '-i', inputPath, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', outputPath];
    const proc = spawn(ffmpegPath, args, { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error('ffmpeg 转换失败: ' + stderr.slice(0, 500)));
    });
  });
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

    // 2. 预取解密 key
    const keyCache = new Map();
    for (const seg of segments) {
      if (seg.key && seg.key.uri && !keyCache.has(seg.key.uri)) {
        if (seg.key.method !== 'AES-128') {
          throw new Error('不支持的加密方式: ' + seg.key.method + '（可能是 DRM，无法下载）');
        }
        keyCache.set(seg.key.uri, await fetchBuffer(seg.key.uri, headers));
      }
    }

    // 3. 并发下载分片
    await fsp.mkdir(tmpDir, { recursive: true });
    const total = segments.length;
    let done = 0;
    let bytes = 0;
    let nextIndex = 0;
    progress({ id, phase: 'downloading', done, total, bytes });

    async function worker() {
      for (;;) {
        if (task.cancelled) throw new Error('已取消');
        const i = nextIndex++;
        if (i >= total) return;
        const seg = segments[i];
        let buf = null;
        let lastErr = null;
        for (let a = 0; a < RETRY; a++) {
          if (task.cancelled) throw new Error('已取消');
          try {
            buf = await fetchBuffer(seg.url, headers);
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
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, () => worker()));
    if (task.cancelled) throw new Error('已取消');

    // 4. 顺序合并分片
    progress({ id, phase: 'merging', done, total, bytes });
    const tsPath = path.join(tmpDir, '__all__.ts');
    const ws = fs.createWriteStream(tsPath);
    for (let i = 0; i < total; i++) {
      await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(path.join(tmpDir, `seg${String(i).padStart(6, '0')}.ts`));
        rs.on('error', reject);
        rs.on('end', resolve);
        rs.pipe(ws, { end: false });
      });
    }
    await new Promise((resolve) => ws.end(resolve));

    // 5. 转封装为 MP4（无 ffmpeg 或转换失败时回退为 .ts）
    let finalPath = savePath;
    let converted = false;
    if (/\.mp4$/i.test(savePath) && ffmpegPath) {
      progress({ id, phase: 'converting', done, total, bytes });
      try {
        await remuxToMp4(tsPath, savePath);
        converted = true;
      } catch (e) {
        // ffmpeg 损坏(spawn UNKNOWN)或转换失败：回退保存 .ts，不让下载整体失败
        fsp.rm(savePath, { force: true }).catch(() => {});
      }
    }
    if (!converted) {
      if (/\.mp4$/i.test(savePath)) finalPath = savePath.replace(/\.mp4$/i, '.ts');
      await fsp.copyFile(tsPath, finalPath);
    }
    return { savePath: finalPath };
  } finally {
    activeTasks.delete(id);
    fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

// 直接下载普通视频文件（mp4/flv 等）
async function downloadFile({ id, url, referrer, savePath, onProgress }) {
  const task = { cancelled: false };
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
  try {
    const res = await net.fetch(url, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
    const totalBytes = parseInt(res.headers.get('content-length') || '0', 10);
    const ws = fs.createWriteStream(savePath);
    const reader = res.body.getReader();
    let bytes = 0;
    progress({ id, phase: 'downloading', done: 0, total: totalBytes, bytes, isFile: true });
    for (;;) {
      if (task.cancelled) {
        await reader.cancel().catch(() => {});
        ws.destroy();
        fsp.rm(savePath, { force: true }).catch(() => {});
        throw new Error('已取消');
      }
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (!ws.write(Buffer.from(value))) {
        await new Promise((r) => ws.once('drain', r));
      }
      progress({ id, phase: 'downloading', done: bytes, total: totalBytes, bytes, isFile: true });
    }
    await new Promise((resolve, reject) => ws.end((err) => (err ? reject(err) : resolve())));
    return { savePath };
  } finally {
    activeTasks.delete(id);
  }
}

module.exports = { downloadM3u8, downloadFile, cancelDownload, probeM3u8 };
