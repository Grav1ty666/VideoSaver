/**
 * cast.js — 投屏模块（媒体推送投屏，非 Miracast 屏幕镜像）
 *
 * 零第三方依赖，内置：
 *  - SSDP(DLNA) 客户端：不依赖 Windows SSDP Discovery 服务
 *  - mDNS(AirPlay / Google Cast 发现) 客户端：不依赖苹果 Bonjour
 *  - 轻量 HTTP 媒体服务：Range 支持 / 仅局域网访问 / 端口自动切换
 *  - DLNA SOAP 控制（AVTransport + RenderingControl）
 *  - AirPlay HTTP 控制（/play /rate /scrub /stop）
 *  - 在线视频中转代理（Referer/Cookie 注入 + m3u8 播放列表重写）
 */

const dgram = require('dgram');
const http = require('http');
const https = require('https');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

// ============================================================
// 日志（环形缓冲，供 UI 排查）
// ============================================================
const LOG_MAX = 500;
const logs = [];
let emitEvent = () => {};

function log(tag, msg) {
  const line = `[${new Date().toISOString().slice(11, 19)}] [${tag}] ${msg}`;
  logs.push(line);
  if (logs.length > LOG_MAX) logs.shift();
  try { emitEvent('log', { line }); } catch (e) { /* ignore */ }
}

function getLogs() { return logs.slice(); }

// ============================================================
// 网卡枚举
// ============================================================
function listIfaces() {
  const out = [];
  const all = os.networkInterfaces();
  for (const name of Object.keys(all)) {
    for (const info of all[name] || []) {
      if (info.family === 'IPv4' && !info.internal && info.address) {
        out.push({ name, address: info.address, netmask: info.netmask || '255.255.255.0' });
      }
    }
  }
  return out;
}

function ipToInt(ip) {
  return ip.split('.').reduce((a, b) => ((a << 8) | (parseInt(b, 10) & 255)) >>> 0, 0);
}

function sameSubnet(ipA, ipB, mask) {
  try {
    const m = ipToInt(mask);
    return (ipToInt(ipA) & m) === (ipToInt(ipB) & m);
  } catch (e) { return false; }
}

// 选择与目标设备同网段的本机 IP（组播/HTTP 服务地址用）
function localIpFor(deviceIp) {
  const ifaces = listIfaces();
  for (const it of ifaces) {
    if (sameSubnet(it.address, deviceIp, it.netmask)) return it.address;
  }
  return ifaces.length ? ifaces[0].address : '127.0.0.1';
}

function isPrivateIp(ip) {
  if (!ip) return false;
  ip = ip.replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1') return true;
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(isNaN)) return false;
  return p[0] === 10 ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 169 && p[1] === 254);
}

// 判断疑似 VPN/虚拟网卡（用于诊断提示，不影响探测——所有网卡都发包）
function suspiciousIfaces() {
  const re = /(vpn|tap|tun|wireguard|openvpn|zerotier|tailscale|clash|vmware|vbox|virtual|hyper-v|docker|wsl)/i;
  return listIfaces().filter((it) => re.test(it.name)).map((it) => it.name);
}

// ============================================================
// 设备表（合并去重：以 IP 为主键，多协议合并到同一设备）
// ============================================================
const devices = new Map(); // ip -> device

function detectBrand(text) {
  const s = (text || '').toLowerCase();
  const brands = [
    ['samsung', 'Samsung'], ['lg', 'LG'], ['sony', 'Sony'], ['bravia', 'Sony'],
    ['xiaomi', '小米'], ['mi tv', '小米'], ['mitv', '小米'], ['redmi', '小米'],
    ['hisense', '海信'], ['vidaa', '海信'], ['tcl', 'TCL'], ['skyworth', '创维'], ['coocaa', '创维'],
    ['huawei', '华为'], ['honor', '荣耀'], ['apple', 'Apple'], ['chromecast', 'Google'], ['google', 'Google'],
    ['philips', 'Philips'], ['sharp', 'Sharp'], ['konka', '康佳'], ['changhong', '长虹'], ['leeco', '乐视'], ['letv', '乐视']
  ];
  for (const [k, v] of brands) if (s.includes(k)) return v;
  return '';
}

function upsertDevice(patch) {
  const ip = patch.ip;
  if (!ip) return null;
  let dev = devices.get(ip);
  if (!dev) {
    dev = { id: ip, ip, name: '', brand: '', protocols: {}, lastSeen: 0, manual: false };
    devices.set(ip, dev);
  }
  if (patch.name && (!dev.name || patch.source === 'dlna')) dev.name = patch.name;
  if (patch.manual) dev.manual = true;
  if (patch.protocol && patch.info) dev.protocols[patch.protocol] = Object.assign(dev.protocols[patch.protocol] || {}, patch.info);
  dev.lastSeen = Date.now();
  const brand = detectBrand(dev.name + ' ' + (patch.extraText || ''));
  if (brand) dev.brand = brand;
  emitEvent('devices', { devices: publicDevices() });
  return dev;
}

function publicDevices() {
  return [...devices.values()].map((d) => ({
    id: d.id, ip: d.ip, name: d.name || d.ip, brand: d.brand,
    protocols: Object.keys(d.protocols), manual: d.manual, lastSeen: d.lastSeen
  }));
}

// ============================================================
// 简易 HTTP 请求助手（带超时）
// ============================================================
function httpFetch(url, options = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(e); }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, {
      method: options.method || 'GET',
      headers: options.headers || {},
      timeout: options.timeout || 6000,
      rejectUnauthorized: false
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => { chunks.push(c); if (Buffer.concat(chunks).length > 4 * 1024 * 1024) req.destroy(); });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

// ============================================================
// SSDP (DLNA) 发现 —— 每张网卡独立 socket，循环 M-SEARCH，TTL=4
// ============================================================
const SSDP_ADDR = '239.255.255.250';
const SSDP_PORT = 1900;
// 主流电视兼容的 UA（多数国产电视校验 UPnP/1.0 段）
const SSDP_UA = 'Windows/10.0 UPnP/1.0 VideoSaver/1.0';
const SSDP_TARGETS = [
  'urn:schemas-upnp-org:device:MediaRenderer:1',
  'urn:schemas-upnp-org:service:AVTransport:1',
  'ssdp:all'
];

let ssdpSockets = [];   // 每网卡一个查询 socket
let ssdpNotifySock = null; // 监听 NOTIFY 广播
let discoveryTimer = null;
let discovering = false;
const descFetched = new Set(); // 已拉取过的 LOCATION，避免重复请求

function buildMSearch(st) {
  return Buffer.from(
    'M-SEARCH * HTTP/1.1\r\n' +
    `HOST: ${SSDP_ADDR}:${SSDP_PORT}\r\n` +
    'MAN: "ssdp:discover"\r\n' +
    'MX: 3\r\n' +
    `ST: ${st}\r\n` +
    `USER-AGENT: ${SSDP_UA}\r\n` +
    '\r\n');
}

function parseSsdpHeaders(text) {
  const h = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) h[line.slice(0, i).trim().toUpperCase()] = line.slice(i + 1).trim();
  }
  return h;
}

function onSsdpMessage(msg, rinfo) {
  const text = msg.toString('utf8');
  if (!/^(HTTP\/1\.1 200|NOTIFY)/i.test(text)) return;
  const h = parseSsdpHeaders(text);
  const loc = h.LOCATION || h.AL;
  const usn = (h.USN || '') + ' ' + (h.ST || '') + ' ' + (h.NT || '');
  if (!loc) return;
  if (!/mediarenderer|avtransport|rootdevice|ssdp/i.test(usn) && !h.ST && !h.NT) return;
  fetchDlnaDescription(loc, rinfo.address);
}

async function fetchDlnaDescription(location, fromIp) {
  if (descFetched.has(location)) return;
  descFetched.add(location);
  setTimeout(() => descFetched.delete(location), 60000); // 1 分钟后允许重新拉取
  try {
    const res = await httpFetch(location, { timeout: 6000, headers: { 'User-Agent': SSDP_UA } });
    if (res.status !== 200 || !res.body) return;
    const xml = res.body;
    // 只关心 MediaRenderer（含 AVTransport 服务）
    if (!/MediaRenderer|AVTransport/i.test(xml)) return;
    const name = (xml.match(/<friendlyName>([\s\S]*?)<\/friendlyName>/i) || [])[1] || '';
    const manufacturer = (xml.match(/<manufacturer>([\s\S]*?)<\/manufacturer>/i) || [])[1] || '';
    const modelName = (xml.match(/<modelName>([\s\S]*?)<\/modelName>/i) || [])[1] || '';
    const base = new URL(location);
    const urlBase = (xml.match(/<URLBase>([\s\S]*?)<\/URLBase>/i) || [])[1] || `${base.protocol}//${base.host}`;

    const services = {};
    const svcRe = /<service>([\s\S]*?)<\/service>/gi;
    let m;
    while ((m = svcRe.exec(xml))) {
      const block = m[1];
      const type = (block.match(/<serviceType>([\s\S]*?)<\/serviceType>/i) || [])[1] || '';
      const ctrl = (block.match(/<controlURL>([\s\S]*?)<\/controlURL>/i) || [])[1] || '';
      if (/AVTransport/i.test(type)) services.avtransport = { type: type.trim(), controlURL: new URL(ctrl.trim(), urlBase.trim()).href };
      if (/RenderingControl/i.test(type)) services.rendering = { type: type.trim(), controlURL: new URL(ctrl.trim(), urlBase.trim()).href };
    }
    if (!services.avtransport) return;
    const ip = base.hostname || fromIp;
    upsertDevice({
      ip, name: name.trim(), source: 'dlna', protocol: 'dlna',
      info: { location, services },
      extraText: manufacturer + ' ' + modelName
    });
    log('SSDP', `发现 DLNA 设备: ${name.trim() || ip} @ ${ip}`);
  } catch (e) {
    log('SSDP', `拉取描述失败 ${location}: ${e.message}`);
  }
}

function createSsdpSockets() {
  closeSsdpSockets();
  const ifaces = listIfaces();
  for (const it of ifaces) {
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', (e) => log('SSDP', `socket 错误(${it.address}): ${e.message}`));
      sock.on('message', onSsdpMessage);
      sock.bind(0, it.address, () => {
        try {
          sock.setMulticastTTL(4);              // 踩坑点：TTL >= 4，部分路由器丢低 TTL 组播
          sock.setMulticastInterface(it.address); // 指定网卡出口，避免路由异常
          sock.setBroadcast(true);
        } catch (e) { /* ignore */ }
      });
      ssdpSockets.push({ sock, iface: it });
    } catch (e) {
      log('SSDP', `网卡 ${it.name}(${it.address}) 创建 socket 失败: ${e.message}`);
    }
  }
  // NOTIFY 监听（reuseAddr，不依赖也不冲突于系统 SSDP 服务）
  try {
    ssdpNotifySock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    ssdpNotifySock.on('error', (e) => log('SSDP', `NOTIFY 监听错误: ${e.message}`));
    ssdpNotifySock.on('message', onSsdpMessage);
    ssdpNotifySock.bind(SSDP_PORT, () => {
      for (const it of ifaces) {
        try { ssdpNotifySock.addMembership(SSDP_ADDR, it.address); } catch (e) { /* ignore */ }
      }
    });
  } catch (e) {
    log('SSDP', `NOTIFY 监听创建失败(不影响主动搜索): ${e.message}`);
  }
  log('SSDP', `已在 ${ifaces.length} 张网卡上初始化搜索: ${ifaces.map((i) => i.name + '=' + i.address).join(', ')}`);
}

function sendMSearchAll() {
  for (const { sock, iface } of ssdpSockets) {
    for (const st of SSDP_TARGETS) {
      const buf = buildMSearch(st);
      // 每个 ST 连发两次，间隔 400ms，抗丢包
      try { sock.send(buf, 0, buf.length, SSDP_PORT, SSDP_ADDR); } catch (e) { /* ignore */ }
      setTimeout(() => { try { sock.send(buf, 0, buf.length, SSDP_PORT, SSDP_ADDR); } catch (e) { /* ignore */ } }, 400);
    }
    log('SSDP', `M-SEARCH -> ${iface.name}(${iface.address})`);
  }
}

function closeSsdpSockets() {
  for (const { sock } of ssdpSockets) { try { sock.close(); } catch (e) { /* ignore */ } }
  ssdpSockets = [];
  if (ssdpNotifySock) { try { ssdpNotifySock.close(); } catch (e) { /* ignore */ } ssdpNotifySock = null; }
}

// ============================================================
// mDNS (AirPlay / Google Cast) —— 内置解析器，不依赖 Bonjour
// ============================================================
const MDNS_ADDR = '224.0.0.251';
const MDNS_PORT = 5353;
const MDNS_SERVICES = ['_airplay._tcp.local', '_raop._tcp.local', '_googlecast._tcp.local'];

let mdnsMainSock = null;   // 绑定 5353 收组播应答
let mdnsQuerySocks = [];   // 每网卡一个 QU(单播应答) 查询 socket

// ---- DNS 报文编码 ----
function encodeDnsName(name) {
  const parts = name.split('.').filter(Boolean);
  const bufs = parts.map((p) => Buffer.concat([Buffer.from([p.length]), Buffer.from(p, 'utf8')]));
  return Buffer.concat([...bufs, Buffer.from([0])]);
}

function buildMdnsQuery(names, unicastResponse) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0);              // ID = 0 (mDNS)
  header.writeUInt16BE(0, 2);              // flags
  header.writeUInt16BE(names.length, 4);   // QDCOUNT
  const questions = names.map((n) => {
    const q = Buffer.alloc(4);
    q.writeUInt16BE(12, 0);                // QTYPE = PTR
    q.writeUInt16BE(unicastResponse ? 0x8001 : 0x0001, 2); // QCLASS IN (+QU bit)
    return Buffer.concat([encodeDnsName(n), q]);
  });
  return Buffer.concat([header, ...questions]);
}

// ---- DNS 报文解析（支持指针压缩）----
function readDnsName(buf, offset) {
  const labels = [];
  let jumped = false;
  let jumps = 0;
  let pos = offset;
  let end = offset;
  while (pos < buf.length) {
    const len = buf[pos];
    if (len === 0) { if (!jumped) end = pos + 1; break; }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length || ++jumps > 20) break;
      if (!jumped) end = pos + 2;
      pos = ((len & 0x3f) << 8) | buf[pos + 1];
      jumped = true;
      continue;
    }
    if (pos + 1 + len > buf.length) break;
    labels.push(buf.toString('utf8', pos + 1, pos + 1 + len));
    pos += 1 + len;
    if (!jumped) end = pos + 1;
  }
  return { name: labels.join('.'), next: end };
}

function parseMdnsPacket(buf) {
  const records = [];
  try {
    if (buf.length < 12) return records;
    const qd = buf.readUInt16BE(4);
    const an = buf.readUInt16BE(6);
    const ns = buf.readUInt16BE(8);
    const ar = buf.readUInt16BE(10);
    let pos = 12;
    for (let i = 0; i < qd; i++) {
      const r = readDnsName(buf, pos);
      pos = r.next + 4;
    }
    const total = an + ns + ar;
    for (let i = 0; i < total && pos < buf.length; i++) {
      const nm = readDnsName(buf, pos);
      pos = nm.next;
      if (pos + 10 > buf.length) break;
      const type = buf.readUInt16BE(pos);
      const rdlen = buf.readUInt16BE(pos + 8);
      const rdStart = pos + 10;
      pos = rdStart + rdlen;
      if (pos > buf.length) break;
      const rec = { name: nm.name, type };
      if (type === 12) {           // PTR
        rec.data = readDnsName(buf, rdStart).name;
      } else if (type === 33) {    // SRV
        if (rdlen >= 6) {
          rec.port = buf.readUInt16BE(rdStart + 4);
          rec.target = readDnsName(buf, rdStart + 6).name;
        }
      } else if (type === 1) {     // A
        if (rdlen === 4) rec.ip = [...buf.slice(rdStart, rdStart + 4)].join('.');
      } else if (type === 16) {    // TXT
        const txt = {};
        let p = rdStart;
        while (p < rdStart + rdlen) {
          const l = buf[p];
          const s = buf.toString('utf8', p + 1, p + 1 + l);
          const eq = s.indexOf('=');
          if (eq > 0) txt[s.slice(0, eq).toLowerCase()] = s.slice(eq + 1);
          p += 1 + l;
        }
        rec.txt = txt;
      }
      records.push(rec);
    }
  } catch (e) { /* 忽略畸形包 */ }
  return records;
}

// 汇总一个 mDNS 包里的 PTR/SRV/A/TXT，组装 AirPlay / Cast 设备
function onMdnsMessage(msg, rinfo) {
  const records = parseMdnsPacket(msg);
  if (!records.length) return;
  const srv = new Map();   // instance -> {port, target}
  const aRec = new Map();  // hostname -> ip
  const txtRec = new Map();// instance -> txt
  const ptrs = [];
  for (const r of records) {
    if (r.type === 12 && r.data) ptrs.push({ service: r.name, instance: r.data });
    if (r.type === 33) srv.set(r.name, { port: r.port, target: r.target });
    if (r.type === 1 && r.ip) aRec.set(r.name, r.ip);
    if (r.type === 16) txtRec.set(r.name, r.txt || {});
  }
  const handle = (instance, service) => {
    const s = srv.get(instance);
    const ip = s && s.target ? (aRec.get(s.target) || rinfo.address) : rinfo.address;
    if (!isPrivateIp(ip)) return;
    const txt = txtRec.get(instance) || {};
    const shortName = instance.replace(/\._(airplay|raop|googlecast)\._tcp\.local$/i, '').replace(/^[0-9A-F]{12,}@/i, '');
    if (/_airplay\._tcp/i.test(service)) {
      upsertDevice({
        ip, name: shortName, source: 'mdns', protocol: 'airplay',
        info: { port: (s && s.port) || 7000, model: txt.model || '' },
        extraText: (txt.model || '') + ' ' + (txt.manufacturer || '')
      });
      log('mDNS', `发现 AirPlay 设备: ${shortName} @ ${ip}:${(s && s.port) || 7000}`);
    } else if (/_googlecast\._tcp/i.test(service)) {
      // Google Cast：预留适配（发现 + 标记，控制协议 CASTV2 需 protobuf/TLS，后续版本接入）
      upsertDevice({
        ip, name: txt.fn || shortName, source: 'mdns', protocol: 'cast',
        info: { port: (s && s.port) || 8009, model: txt.md || '' },
        extraText: txt.md || ''
      });
      log('mDNS', `发现 Google Cast 设备(预留): ${txt.fn || shortName} @ ${ip}`);
    }
  };
  for (const p of ptrs) {
    for (const svc of MDNS_SERVICES) {
      if (p.service.toLowerCase().includes(svc.replace('.local', '').toLowerCase())) handle(p.instance, p.service);
    }
  }
  // 无 PTR 但直接带 SRV 的应答（部分设备）
  if (!ptrs.length) {
    for (const [instance] of srv) {
      if (/_airplay\._tcp/i.test(instance)) handle(instance, '_airplay._tcp.local');
      if (/_googlecast\._tcp/i.test(instance)) handle(instance, '_googlecast._tcp.local');
    }
  }
}

function createMdnsSockets() {
  closeMdnsSockets();
  const ifaces = listIfaces();
  // 主监听 socket：5353 组播（reuseAddr 与 Bonjour/Chrome 共存）
  try {
    mdnsMainSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    mdnsMainSock.on('error', (e) => log('mDNS', `5353 监听错误: ${e.message}`));
    mdnsMainSock.on('message', onMdnsMessage);
    mdnsMainSock.bind(MDNS_PORT, () => {
      for (const it of ifaces) {
        try { mdnsMainSock.addMembership(MDNS_ADDR, it.address); } catch (e) { /* ignore */ }
      }
      try { mdnsMainSock.setMulticastTTL(255); } catch (e) { /* ignore */ }
    });
  } catch (e) {
    log('mDNS', `5353 监听创建失败: ${e.message}`);
  }
  // 每网卡独立查询 socket，QU 位请求单播应答（5353 被占也能收到结果 —— 兜底）
  for (const it of ifaces) {
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', (e) => log('mDNS', `查询 socket 错误(${it.address}): ${e.message}`));
      sock.on('message', onMdnsMessage);
      sock.bind(0, it.address, () => {
        try {
          sock.setMulticastTTL(255);
          sock.setMulticastInterface(it.address);
        } catch (e) { /* ignore */ }
      });
      mdnsQuerySocks.push({ sock, iface: it });
    } catch (e) { /* ignore */ }
  }
}

function sendMdnsQueryAll() {
  const quBuf = buildMdnsQuery(MDNS_SERVICES, true);
  const mcBuf = buildMdnsQuery(MDNS_SERVICES, false);
  for (const { sock, iface } of mdnsQuerySocks) {
    try { sock.send(quBuf, 0, quBuf.length, MDNS_PORT, MDNS_ADDR); } catch (e) { /* ignore */ }
    log('mDNS', `查询 -> ${iface.name}(${iface.address})`);
  }
  if (mdnsMainSock) {
    for (const { iface } of mdnsQuerySocks) {
      try {
        mdnsMainSock.setMulticastInterface(iface.address);
        mdnsMainSock.send(mcBuf, 0, mcBuf.length, MDNS_PORT, MDNS_ADDR);
      } catch (e) { /* ignore */ }
    }
  }
}

function closeMdnsSockets() {
  if (mdnsMainSock) { try { mdnsMainSock.close(); } catch (e) { /* ignore */ } mdnsMainSock = null; }
  for (const { sock } of mdnsQuerySocks) { try { sock.close(); } catch (e) { /* ignore */ } }
  mdnsQuerySocks = [];
}

// ============================================================
// 发现主循环：持续循环搜索（每 5 秒一轮），网卡变化自动重建
// ============================================================
let lastIfaceKey = '';

function startDiscovery() {
  if (discovering) { sendMSearchAll(); sendMdnsQueryAll(); return; }
  discovering = true;
  lastIfaceKey = listIfaces().map((i) => i.address).join(',');
  createSsdpSockets();
  createMdnsSockets();
  const round = () => {
    // 网卡变化（插拔 VPN/热点）自动重建 socket
    const key = listIfaces().map((i) => i.address).join(',');
    if (key !== lastIfaceKey) {
      lastIfaceKey = key;
      log('NET', '检测到网卡变化，重建探测 socket');
      createSsdpSockets();
      createMdnsSockets();
    }
    sendMSearchAll();
    sendMdnsQueryAll();
  };
  round();
  discoveryTimer = setInterval(round, 5000);
  log('CAST', '开始持续搜索设备 (SSDP + mDNS)');
}

function stopDiscovery() {
  discovering = false;
  if (discoveryTimer) { clearInterval(discoveryTimer); discoveryTimer = null; }
  closeSsdpSockets();
  closeMdnsSockets();
  log('CAST', '停止搜索');
}

// ============================================================
// 手动 IP 直连（最重要兜底）：探测常见 DLNA 描述端口 + AirPlay 7000
// ============================================================
const MANUAL_DLNA_PROBES = [];
(function buildProbes() {
  const ports = [49152, 49153, 49154, 49155, 8895, 9197, 2870, 55000, 1990, 7676, 8080, 8060, 52235, 6095];
  const paths = ['/description.xml', '/dmr.xml', '/DeviceDescription.xml', '/rootDesc.xml', '/dmr/SamsungMRDesc.xml', '/MediaRenderer/desc.xml', '/upnp/dev.xml', '/'];
  for (const port of ports) for (const p of paths) MANUAL_DLNA_PROBES.push({ port, path: p });
})();

async function connectByIp(ip) {
  ip = (ip || '').trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) throw new Error('IP 格式不正确');
  log('MANUAL', `开始直连探测 ${ip} ...`);
  let found = false;

  // 1) AirPlay: GET /server-info
  try {
    const res = await httpFetch(`http://${ip}:7000/server-info`, { timeout: 3000 });
    if (res.status === 200 && /plist|airplay|deviceid/i.test(res.body)) {
      const name = (res.body.match(/<key>name<\/key>\s*<string>([\s\S]*?)<\/string>/i) || [])[1] || '';
      upsertDevice({ ip, name: name || `AirPlay(${ip})`, source: 'mdns', protocol: 'airplay', info: { port: 7000 }, manual: true });
      log('MANUAL', `AirPlay 直连成功 ${ip}:7000`);
      found = true;
    }
  } catch (e) { /* 继续 */ }

  // 2) DLNA：并发探测常见端口/路径（分批，每批 12 个）
  for (let i = 0; i < MANUAL_DLNA_PROBES.length && !devices.has(ip); i += 12) {
    const batch = MANUAL_DLNA_PROBES.slice(i, i + 12);
    const results = await Promise.allSettled(batch.map(async ({ port, path: pp }) => {
      const url = `http://${ip}:${port}${pp}`;
      const res = await httpFetch(url, { timeout: 2500, headers: { 'User-Agent': SSDP_UA } });
      if (res.status === 200 && /MediaRenderer|AVTransport/i.test(res.body)) return url;
      throw new Error('no');
    }));
    const hit = results.find((r) => r.status === 'fulfilled');
    if (hit) {
      descFetched.delete(hit.value);
      await fetchDlnaDescription(hit.value, ip);
      if (devices.has(ip)) { devices.get(ip).manual = true; found = true; }
      break;
    }
  }

  if (!found && devices.has(ip)) found = true;
  if (!found) {
    log('MANUAL', `直连 ${ip} 未发现可投屏服务`);
    throw new Error('未在该 IP 上发现 DLNA/AirPlay 投屏服务，请确认电视已开启"多屏互动/投屏"功能');
  }
  return publicDevices().find((d) => d.ip === ip);
}

// ============================================================
// 内置 HTTP 媒体服务（本地文件 + 在线中转代理）
// ============================================================
let mediaServer = null;
let mediaPort = 0;
let portRange = { start: 18760, end: 18790 }; // 可自定义
const shares = new Map();  // token -> { filePath }  本地文件
const proxies = new Map(); // token -> { url, headers } 在线中转

const MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska', '.ts': 'video/mp2t', '.flv': 'video/x-flv',
  '.webm': 'video/webm', '.avi': 'video/x-msvideo', '.m3u8': 'application/vnd.apple.mpegurl'
};

function makeToken() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

function setPortRange(start, end) {
  if (start >= 1024 && end > start && end < 65535) {
    portRange = { start, end };
    log('HTTP', `端口范围更新为 ${start}-${end}`);
  }
}

function commonHeaders(extra = {}) {
  return Object.assign({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'transferMode.dlna.org': 'Streaming',
    'contentFeatures.dlna.org': 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000'
  }, extra);
}

function serveLocalFile(req, res, filePath) {
  let st;
  try { st = fs.statSync(filePath); } catch (e) {
    res.writeHead(404, commonHeaders()); res.end('Not Found'); return;
  }
  const total = st.size;
  const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range;
  if (req.method === 'HEAD') {
    res.writeHead(200, commonHeaders({ 'Content-Type': type, 'Content-Length': total, 'Accept-Ranges': 'bytes' }));
    res.end(); return;
  }
  if (range) {
    // Range 请求：拖拽进度必须支持
    const m = range.match(/bytes=(\d*)-(\d*)/);
    let start = m && m[1] ? parseInt(m[1], 10) : 0;
    let end = m && m[2] ? parseInt(m[2], 10) : total - 1;
    if (isNaN(start) || start >= total) { res.writeHead(416, commonHeaders({ 'Content-Range': `bytes */${total}` })); res.end(); return; }
    if (isNaN(end) || end >= total) end = total - 1;
    res.writeHead(206, commonHeaders({
      'Content-Type': type,
      'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes'
    }));
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, commonHeaders({ 'Content-Type': type, 'Content-Length': total, 'Accept-Ranges': 'bytes' }));
    fs.createReadStream(filePath).pipe(res);
  }
}

// 在线视频中转：注入 Referer/Cookie/UA，透传 Range；m3u8 播放列表重写为代理地址
function serveProxy(req, res, entry, reqUrl) {
  const targetRaw = reqUrl.searchParams.get('u');
  const target = targetRaw ? decodeURIComponent(targetRaw) : entry.url;
  let tu;
  try { tu = new URL(target); } catch (e) { res.writeHead(400, commonHeaders()); res.end('Bad URL'); return; }
  const mod = tu.protocol === 'https:' ? https : http;
  const headers = Object.assign({
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36'
  }, entry.headers || {});
  if (req.headers.range) headers.Range = req.headers.range;

  const upstream = mod.request(tu, { method: 'GET', headers, timeout: 15000, rejectUnauthorized: false }, (ures) => {
    const ct = String(ures.headers['content-type'] || '');
    const isM3u8 = /mpegurl/i.test(ct) || /\.m3u8($|\?)/i.test(target);
    if (isM3u8) {
      // 重写播放列表：所有分片/子清单改走本代理，解决电视无法带鉴权的问题
      const chunks = [];
      ures.on('data', (c) => chunks.push(c));
      ures.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const lines = text.split(/\r?\n/).map((line) => {
          const s = line.trim();
          if (!s || s.startsWith('#')) {
            // 处理 #EXT-X-KEY 的 URI
            return line.replace(/URI="([^"]+)"/g, (mm, u) => {
              const abs = new URL(u, target).href;
              return `URI="/proxy/${entry.token}?u=${encodeURIComponent(abs)}"`;
            });
          }
          const abs = new URL(s, target).href;
          return `/proxy/${entry.token}?u=${encodeURIComponent(abs)}`;
        });
        const body = lines.join('\n');
        res.writeHead(ures.statusCode || 200, commonHeaders({
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Content-Length': Buffer.byteLength(body)
        }));
        res.end(body);
      });
    } else {
      const passHeaders = commonHeaders({ 'Content-Type': ct || 'video/mp2t' });
      for (const k of ['content-length', 'content-range', 'accept-ranges']) {
        if (ures.headers[k]) passHeaders[k.replace(/(^|-)([a-z])/g, (a, b, c) => b + c.toUpperCase())] = ures.headers[k];
      }
      res.writeHead(ures.statusCode || 200, passHeaders);
      ures.pipe(res);
    }
  });
  upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
  upstream.on('error', (e) => {
    log('PROXY', `上游请求失败: ${e.message}`);
    if (!res.headersSent) res.writeHead(502, commonHeaders());
    res.end();
  });
  upstream.end();
}

function handleHttp(req, res) {
  const remote = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  // 安全：仅允许局域网访问，禁止公网暴露
  if (!isPrivateIp(remote)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  if (req.method === 'OPTIONS') { res.writeHead(204, commonHeaders()); res.end(); return; }
  let reqUrl;
  try { reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`); } catch (e) { res.writeHead(400); res.end(); return; }
  const parts = reqUrl.pathname.split('/').filter(Boolean);

  if (parts[0] === 'video' && parts[1]) {
    // URL 里带扩展名（利于电视识别格式），匹配时剥离
    const token = parts[1].replace(/\.[a-z0-9]+$/i, '');
    if (shares.has(token)) {
      serveLocalFile(req, res, shares.get(token).filePath);
      return;
    }
  }
  if (parts[0] === 'proxy' && parts[1] && proxies.has(parts[1])) {
    serveProxy(req, res, proxies.get(parts[1]), reqUrl);
    return;
  }
  res.writeHead(404, commonHeaders());
  res.end('Not Found');
}

function ensureMediaServer() {
  return new Promise((resolve, reject) => {
    if (mediaServer && mediaPort) return resolve(mediaPort);
    const tryPort = (port) => {
      if (port > portRange.end) return reject(new Error(`端口 ${portRange.start}-${portRange.end} 均被占用`));
      const srv = http.createServer(handleHttp);
      srv.on('error', (e) => {
        if (e.code === 'EADDRINUSE' || e.code === 'EACCES') {
          log('HTTP', `端口 ${port} 被占用，尝试 ${port + 1}`);
          tryPort(port + 1); // 端口占用自动切换备用端口
        } else reject(e);
      });
      srv.listen(port, '0.0.0.0', () => {
        mediaServer = srv;
        mediaPort = port;
        srv.on('connection', (s) => s.setTimeout(0));
        log('HTTP', `媒体服务已启动: 0.0.0.0:${port} (仅局域网可访问)`);
        resolve(port);
      });
    };
    tryPort(portRange.start);
  });
}

function shareLocalFile(filePath) {
  for (const [tk, v] of shares) if (v.filePath === filePath) return tk;
  const token = makeToken();
  shares.set(token, { filePath });
  return token;
}

function shareProxyUrl(url, headers) {
  const token = makeToken();
  proxies.set(token, { token, url, headers: headers || {} });
  return token;
}

function stopMediaServer() {
  if (mediaServer) {
    try { mediaServer.close(); } catch (e) { /* ignore */ }
    mediaServer = null;
    mediaPort = 0;
    log('HTTP', '媒体服务已关闭，端口已释放');
  }
  shares.clear();
  proxies.clear();
}

// ============================================================
// DLNA SOAP 控制
// ============================================================
function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function soapRequest(controlURL, serviceType, action, argsXml) {
  const body =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<s:Body><u:${action} xmlns:u="${serviceType}">${argsXml}</u:${action}></s:Body></s:Envelope>`;
  return httpFetch(controlURL, {
    method: 'POST',
    timeout: 8000,
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      'SOAPACTION': `"${serviceType}#${action}"`,
      'User-Agent': SSDP_UA,
      'Content-Length': Buffer.byteLength(body)
    },
    body
  }).then((res) => {
    if (res.status !== 200) {
      const errCode = (res.body.match(/<errorCode>(\d+)<\/errorCode>/) || [])[1];
      throw new Error(`SOAP ${action} 失败: HTTP ${res.status}${errCode ? ' UPnP错误 ' + errCode : ''}`);
    }
    return res.body;
  });
}

function fmtHms(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function parseHms(str) {
  if (!str) return 0;
  const p = String(str).trim().split(':').map((x) => parseFloat(x) || 0);
  if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
  if (p.length === 2) return p[0] * 60 + p[1];
  return p[0] || 0;
}

function didlMetadata(mediaUrl, title, mime) {
  const item =
    '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:dlna="urn:schemas-dlna-org:metadata-1-0/">' +
    '<item id="0" parentID="-1" restricted="1">' +
    `<dc:title>${xmlEscape(title || 'Video')}</dc:title>` +
    '<upnp:class>object.item.videoItem</upnp:class>' +
    `<res protocolInfo="http-get:*:${mime || 'video/mp4'}:DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000">${xmlEscape(mediaUrl)}</res>` +
    '</item></DIDL-Lite>';
  return xmlEscape(item);
}

const dlna = {
  async setUri(svc, mediaUrl, title, mime) {
    const args = `<InstanceID>0</InstanceID><CurrentURI>${xmlEscape(mediaUrl)}</CurrentURI><CurrentURIMetaData>${didlMetadata(mediaUrl, title, mime)}</CurrentURIMetaData>`;
    await soapRequest(svc.controlURL, svc.type, 'SetAVTransportURI', args);
  },
  play: (svc) => soapRequest(svc.controlURL, svc.type, 'Play', '<InstanceID>0</InstanceID><Speed>1</Speed>'),
  pause: (svc) => soapRequest(svc.controlURL, svc.type, 'Pause', '<InstanceID>0</InstanceID>'),
  stop: (svc) => soapRequest(svc.controlURL, svc.type, 'Stop', '<InstanceID>0</InstanceID>'),
  seek: (svc, sec) => soapRequest(svc.controlURL, svc.type, 'Seek', `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${fmtHms(sec)}</Target>`),
  async transportInfo(svc) {
    const body = await soapRequest(svc.controlURL, svc.type, 'GetTransportInfo', '<InstanceID>0</InstanceID>');
    return (body.match(/<CurrentTransportState>([\s\S]*?)<\/CurrentTransportState>/) || [])[1] || 'UNKNOWN';
  },
  async positionInfo(svc) {
    const body = await soapRequest(svc.controlURL, svc.type, 'GetPositionInfo', '<InstanceID>0</InstanceID>');
    return {
      position: parseHms((body.match(/<RelTime>([\s\S]*?)<\/RelTime>/) || [])[1]),
      duration: parseHms((body.match(/<TrackDuration>([\s\S]*?)<\/TrackDuration>/) || [])[1])
    };
  },
  setVolume: (svc, vol) => soapRequest(svc.controlURL, svc.type, 'SetVolume',
    `<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>${Math.max(0, Math.min(100, Math.round(vol)))}</DesiredVolume>`),
  async getVolume(svc) {
    const body = await soapRequest(svc.controlURL, svc.type, 'GetVolume', '<InstanceID>0</InstanceID><Channel>Master</Channel>');
    return parseInt((body.match(/<CurrentVolume>(\d+)<\/CurrentVolume>/) || [])[1] || '0', 10);
  }
};

// ============================================================
// AirPlay HTTP 控制
// ============================================================
function airplayRequest(ip, port, method, pathName, body, contentType) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: ip, port, method, path: pathName,
      timeout: 8000,
      headers: Object.assign(
        { 'User-Agent': 'MediaControl/1.0', 'X-Apple-Session-ID': airplaySessionId },
        body ? { 'Content-Type': contentType || 'text/parameters', 'Content-Length': Buffer.byteLength(body) } : {}
      )
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const airplaySessionId = 'aaaaaaaa-bbbb-cccc-dddd-' + Math.random().toString(16).slice(2, 14);

const airplay = {
  async play(ip, port, mediaUrl, startPos) {
    const body = `Content-Location: ${mediaUrl}\nStart-Position: ${startPos || 0}\n`;
    const res = await airplayRequest(ip, port, 'POST', '/play', body);
    if (res.status !== 200) throw new Error(`AirPlay play 失败: HTTP ${res.status}`);
  },
  rate: (ip, port, v) => airplayRequest(ip, port, 'POST', `/rate?value=${v}`),
  scrub: (ip, port, pos) => airplayRequest(ip, port, 'POST', `/scrub?position=${pos.toFixed(3)}`),
  stop: (ip, port) => airplayRequest(ip, port, 'POST', '/stop'),
  volume: (ip, port, v) => airplayRequest(ip, port, 'PUT', `/volume?value=${(v / 100).toFixed(3)}`), // 部分设备支持
  async status(ip, port) {
    const res = await airplayRequest(ip, port, 'GET', '/playback-info');
    if (res.status !== 200) throw new Error(`playback-info HTTP ${res.status}`);
    const num = (key) => parseFloat((res.body.match(new RegExp(`<key>${key}</key>\\s*<(?:real|integer)>([\\d.]+)<`, 'i')) || [])[1] || '0');
    return { position: num('position'), duration: num('duration'), rate: num('rate') };
  }
};

// ============================================================
// 投屏会话管理（控制 + 状态轮询 + 断连重试）
// ============================================================
let session = null; // { deviceIp, protocol, mediaUrl, title, state, position, duration, volume, pollTimer, failCount, retrying }

function emitSession() {
  if (!session) { emitEvent('session', { session: null }); return; }
  const d = devices.get(session.deviceIp);
  emitEvent('session', {
    session: {
      deviceIp: session.deviceIp,
      deviceName: d ? (d.name || d.ip) : session.deviceIp,
      protocol: session.protocol,
      title: session.title,
      state: session.state,
      position: session.position,
      duration: session.duration,
      volume: session.volume,
      retrying: !!session.retrying
    }
  });
}

function stopPolling() {
  if (session && session.pollTimer) { clearInterval(session.pollTimer); session.pollTimer = null; }
}

function startPolling() {
  stopPolling();
  if (!session) return;
  session.failCount = 0;
  session.pollTimer = setInterval(pollOnce, 2000);
}

async function pollOnce() {
  if (!session) return;
  const dev = devices.get(session.deviceIp);
  if (!dev) return;
  try {
    if (session.protocol === 'dlna') {
      const svc = dev.protocols.dlna.services.avtransport;
      const state = await dlna.transportInfo(svc);
      const pos = await dlna.positionInfo(svc);
      session.position = pos.position;
      if (pos.duration > 0) session.duration = pos.duration;
      // 电视端主动停止/断开
      if (state === 'STOPPED' || state === 'NO_MEDIA_PRESENT') {
        if (session.state === 'PLAYING' || session.state === 'PAUSED_PLAYBACK') {
          // 播完 or 电视端停止
          const nearEnd = session.duration > 0 && session.position >= session.duration - 5;
          log('CAST', nearEnd ? '播放完成' : '电视端已停止播放');
          endSession(nearEnd ? 'finished' : 'remote-stopped');
          return;
        }
      }
      session.state = state === 'PAUSED_PLAYBACK' ? 'PAUSED' : state;
      if (dev.protocols.dlna.services.rendering) {
        try { session.volume = await dlna.getVolume(dev.protocols.dlna.services.rendering); } catch (e) { /* ignore */ }
      }
    } else if (session.protocol === 'airplay') {
      const ap = dev.protocols.airplay;
      const st = await airplay.status(dev.ip, ap.port);
      session.position = st.position;
      if (st.duration > 0) session.duration = st.duration;
      if (st.duration > 0 && st.position <= 0 && st.rate === 0 && session.state === 'PLAYING') {
        // 可能被电视端停止
        session.stoppedHint = (session.stoppedHint || 0) + 1;
        if (session.stoppedHint >= 3) { endSession('remote-stopped'); return; }
      } else {
        session.stoppedHint = 0;
        session.state = st.rate > 0 ? 'PLAYING' : 'PAUSED';
      }
    }
    session.failCount = 0;
    session.retrying = false;
    emitSession();
  } catch (e) {
    session.failCount = (session.failCount || 0) + 1;
    log('CAST', `状态轮询失败(${session.failCount}/3): ${e.message}`);
    if (session.failCount === 3) {
      // 异常断连自动重试：尝试恢复播放
      session.retrying = true;
      emitSession();
      try {
        log('CAST', '尝试自动重连...');
        await establishPlayback(session.position || 0);
        session.failCount = 0;
        session.retrying = false;
        log('CAST', '自动重连成功');
        emitSession();
      } catch (e2) {
        log('CAST', `自动重连失败: ${e2.message}`);
        endSession('disconnected');
      }
    }
  }
}

async function establishPlayback(startPos) {
  const dev = devices.get(session.deviceIp);
  if (!dev) throw new Error('设备不存在');
  if (session.protocol === 'dlna') {
    const svc = dev.protocols.dlna.services.avtransport;
    await dlna.setUri(svc, session.mediaUrl, session.title, session.mime);
    await dlna.play(svc);
    if (startPos > 3) {
      setTimeout(() => { dlna.seek(svc, startPos).catch(() => {}); }, 2000);
    }
  } else if (session.protocol === 'airplay') {
    const ap = dev.protocols.airplay;
    const startFrac = session.duration > 0 ? (startPos / session.duration) : 0;
    await airplay.play(dev.ip, ap.port, session.mediaUrl, startFrac);
  }
  session.state = 'PLAYING';
}

function pickProtocol(dev, prefer) {
  if (prefer && dev.protocols[prefer]) return prefer;
  if (dev.protocols.dlna) return 'dlna';
  if (dev.protocols.airplay) return 'airplay';
  if (dev.protocols.cast) throw new Error('该设备仅支持 Google Cast，当前版本暂未支持 Cast 控制（已预留适配）');
  throw new Error('设备没有可用的投屏协议');
}

/**
 * 投本地文件
 */
async function castFile(deviceIp, filePath, title, prefer) {
  const dev = devices.get(deviceIp);
  if (!dev) throw new Error('设备不存在，请重新搜索');
  if (!fs.existsSync(filePath)) throw new Error('文件不存在: ' + filePath);
  const protocol = pickProtocol(dev, prefer);
  const port = await ensureMediaServer();
  const token = shareLocalFile(filePath);
  const host = localIpFor(dev.ip); // 用与电视同网段的本机 IP
  const ext = path.extname(filePath).toLowerCase() || '.mp4';
  const mediaUrl = `http://${host}:${port}/video/${token}${ext}`;
  const mime = MIME[ext] || 'video/mp4';

  await startSession(dev, protocol, mediaUrl, title || path.basename(filePath), mime);
  log('CAST', `投屏本地文件 [${protocol}] ${path.basename(filePath)} -> ${dev.name || dev.ip} (${mediaUrl})`);
  return { ok: true, protocol, mediaUrl };
}

/**
 * 投在线视频
 * needProxy: 电视无法携带 Cookie/Referer 等鉴权时走本机中转
 */
async function castUrl(deviceIp, videoUrl, title, options = {}) {
  const dev = devices.get(deviceIp);
  if (!dev) throw new Error('设备不存在，请重新搜索');
  const protocol = pickProtocol(dev, options.prefer);
  let mediaUrl = videoUrl;
  let mime = /\.m3u8($|\?)/i.test(videoUrl) ? 'application/vnd.apple.mpegurl' : 'video/mp4';

  const needProxy = options.needProxy || options.headers && Object.keys(options.headers).length > 0;
  if (needProxy) {
    // 电视无法携带鉴权信息 → 本机中转（含 m3u8 清单重写）
    const port = await ensureMediaServer();
    const headers = {};
    if (options.headers) Object.assign(headers, options.headers);
    if (options.referrer) headers.Referer = options.referrer;
    if (options.cookie) headers.Cookie = options.cookie;
    const token = shareProxyUrl(videoUrl, headers);
    const host = localIpFor(dev.ip);
    mediaUrl = `http://${host}:${port}/proxy/${token}`;
    log('CAST', `在线视频经本机中转: ${videoUrl.slice(0, 80)}...`);
  }

  await startSession(dev, protocol, mediaUrl, title || '在线视频', mime);
  log('CAST', `投屏在线视频 [${protocol}] -> ${dev.name || dev.ip}`);
  return { ok: true, protocol, mediaUrl };
}

async function startSession(dev, protocol, mediaUrl, title, mime) {
  // 已有会话先停止
  if (session) await stopCast().catch(() => {});
  session = {
    deviceIp: dev.ip, protocol, mediaUrl, title, mime,
    state: 'CONNECTING', position: 0, duration: 0, volume: -1,
    failCount: 0, retrying: false
  };
  emitSession();
  try {
    await establishPlayback(0);
  } catch (e) {
    session = null;
    emitSession();
    throw e;
  }
  emitSession();
  startPolling();
}

async function control(action, value) {
  if (!session) throw new Error('当前没有投屏会话');
  const dev = devices.get(session.deviceIp);
  if (!dev) throw new Error('设备已离线');
  if (session.protocol === 'dlna') {
    const av = dev.protocols.dlna.services.avtransport;
    const rc = dev.protocols.dlna.services.rendering;
    switch (action) {
      case 'play': await dlna.play(av); session.state = 'PLAYING'; break;
      case 'pause': await dlna.pause(av); session.state = 'PAUSED'; break;
      case 'seek': await dlna.seek(av, value); session.position = value; break;
      case 'volume': if (rc) { await dlna.setVolume(rc, value); session.volume = value; } break;
      case 'stop': await stopCast(); return;
      default: throw new Error('未知操作: ' + action);
    }
  } else if (session.protocol === 'airplay') {
    const ap = dev.protocols.airplay;
    switch (action) {
      case 'play': await airplay.rate(dev.ip, ap.port, 1); session.state = 'PLAYING'; break;
      case 'pause': await airplay.rate(dev.ip, ap.port, 0); session.state = 'PAUSED'; break;
      case 'seek': await airplay.scrub(dev.ip, ap.port, value); session.position = value; break;
      case 'volume': await airplay.volume(dev.ip, ap.port, value).catch(() => {}); session.volume = value; break;
      case 'stop': await stopCast(); return;
      default: throw new Error('未知操作: ' + action);
    }
  }
  emitSession();
}

async function stopCast() {
  if (!session) return;
  const dev = devices.get(session.deviceIp);
  stopPolling();
  try {
    if (dev) {
      if (session.protocol === 'dlna') await dlna.stop(dev.protocols.dlna.services.avtransport);
      else if (session.protocol === 'airplay') await airplay.stop(dev.ip, dev.protocols.airplay.port);
    }
  } catch (e) { /* ignore */ }
  endSession('user-stopped');
}

function endSession(reason) {
  stopPolling();
  session = null;
  emitEvent('session', { session: null, reason });
  log('CAST', `会话结束: ${reason}`);
}

// ============================================================
// 初始化 / 关闭
// ============================================================
function init(options = {}) {
  if (options.onEvent) emitEvent = options.onEvent;
  if (options.portStart && options.portEnd) setPortRange(options.portStart, options.portEnd);
}

function shutdown() {
  // 程序退出：停会话、停搜索、关 HTTP 服务、释放端口
  try { stopPolling(); } catch (e) { /* ignore */ }
  session = null;
  try { stopDiscovery(); } catch (e) { /* ignore */ }
  try { stopMediaServer(); } catch (e) { /* ignore */ }
}

module.exports = {
  init, shutdown,
  startDiscovery, stopDiscovery,
  getDevices: publicDevices,
  connectByIp,
  castFile, castUrl, control, stopCast,
  getSession: () => session ? { ...session, pollTimer: undefined } : null,
  getLogs, setPortRange,
  listIfaces, suspiciousIfaces, isPrivateIp,
  ensureMediaServer, shareLocalFile, shareProxyUrl, stopMediaServer
};
