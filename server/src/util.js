import crypto from 'node:crypto';
import os from 'node:os';

export function newId(prefix = '') {
  return prefix + crypto.randomBytes(6).toString('hex');
}

/** 生成只含安全字符的 ID（用于文件名/查询参数） */
export function isPlainId(v, max = 64) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) && v.length <= max;
}

export function isUploadId(v) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(v);
}

/** 发送方/接收方：'pc'、'all' 或普通设备 ID */
export function normalizeEndpoint(v) {
  const s = String(v ?? '').trim();
  if (s === 'pc' || s === 'all') return s;
  if (/^[A-Za-z0-9_-]{4,64}$/.test(s)) return s;
  return null;
}

/** 清理文件名：去掉路径分隔符与控制字符，避免 Windows 非法名 */
export function sanitizeFileName(input) {
  let name = String(input ?? '');
  // 只取最后一段，防止路径穿越
  name = name.split(/[\\/]/).pop() || '';
  name = name.replace(/[\u0000-\u001f\u007f]/g, '');
  name = name.replace(/[<>:"|?*]/g, '_').trim();
  name = name.replace(/[. ]+$/g, '');
  if (!name || name === '.' || name === '..') name = 'file';
  if (name.length > 160) {
    const dot = name.lastIndexOf('.');
    const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : '';
    name = name.slice(0, 160 - ext.length) + ext;
  }
  return name;
}

export function sanitizeDeviceName(input) {
  const s = String(input ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  return s.slice(0, 24);
}

/** 规范化连接来源 IP：去掉 IPv4 映射前缀，统一本机回环地址 */
export function normalizeIp(addr) {
  let a = String(addr ?? '').trim();
  if (!a) return '';
  if (a.startsWith('::ffff:')) a = a.slice(7);
  if (a === '::1') a = '127.0.0.1';
  return a.slice(0, 64);
}

export function contentDisposition(filename, inline = false) {
  const fallback = String(filename).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'file';
  const encoded = encodeURIComponent(String(filename)).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export function isLoopback(req) {
  const a = req.socket?.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

const VIRTUAL_IFACE = /vmware|virtualbox|vbox|vethernet|hyper-v|wsl|docker|loopback|tap|tun|tailscale|zerotier|bluetooth|蓝牙|npcap|meta/i;

function scoreAddress(name, address) {
  let score = 0;
  if (/^192\.168\./.test(address)) score += 30;
  else if (/^10\./.test(address)) score += 20;
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) score += 15;
  else score -= 20; // 公网或其他地址
  if (VIRTUAL_IFACE.test(name)) score -= 60;
  if (/wi-?fi|wlan|wireless|无线/i.test(name)) score += 20;
  else if (/ethernet|以太网|^en\d|^eth\d|本地连接/i.test(name)) score += 10;
  return score;
}

/** 列出可用的局域网访问地址，按可信度排序 */
export function getLanAddresses(port) {
  const ifaces = os.networkInterfaces();
  const items = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      items.push({ name, address: a.address, url: `http://${a.address}:${port}`, _score: scoreAddress(name, a.address) });
    }
  }
  items.sort((a, b) => b._score - a._score || a.address.localeCompare(b.address));
  return items.map(({ _score, ...rest }) => rest);
}
