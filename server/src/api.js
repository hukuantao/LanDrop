import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import mime from 'mime-types';
import QRCode from 'qrcode';
import { config, saveConfig, FILES_DIR, TMP_DIR, VERSION } from './config.js';
import { meta, saveMeta, publicFile } from './store.js';
import {
  newId,
  isPlainId,
  isUploadId,
  normalizeEndpoint,
  sanitizeFileName,
  sanitizeDeviceName,
  normalizeIp,
  contentDisposition,
  getLanAddresses,
  isLoopback,
} from './util.js';

export function createApi(hub) {
  const router = express.Router();
  router.use(express.json({ limit: '1mb' }));

  /** 进行中的上传任务（仅内存） */
  const uploads = new Map();

  // ---------- 访问密码 ----------
  router.use((req, res, next) => {
    if (req.path === '/ping') return next();
    // 本机右键菜单发送只允许回环地址调用，不受访问密码限制
    if (req.path === '/send-local' && isLoopback(req)) return next();
    if (!config.requirePin || !config.pin) return next();
    const given = req.get('x-pin') || (typeof req.query.pin === 'string' ? req.query.pin : '');
    if (given === config.pin) return next();
    res.status(401).json({ error: '需要访问密码', code: 'PIN_REQUIRED' });
  });

  // ---------- 基础信息 ----------
  router.get('/ping', (req, res) => {
    res.json({ ok: true, name: config.serverName, version: VERSION, requirePin: config.requirePin });
  });

  router.get('/state', (req, res) => {
    const port = req.app.get('port') || config.port;
    res.json({
      name: config.serverName,
      version: VERSION,
      port,
      urls: getLanAddresses(port),
      requirePin: config.requirePin,
      sharedFolders: config.sharedFolders.map((r) => ({ id: r.id, name: r.name, path: r.path, exists: fs.existsSync(r.path) })),
      receiveDir: FILES_DIR,
      devices: hub.deviceList(),
      pcOnline: hub.isOnline('pc'),
      files: meta.files.map(publicFile),
      messages: meta.messages,
    });
  });

  // ---------- 设备注册 ----------
  router.post('/hello', (req, res) => {
    const b = req.body || {};
    const id = String(b.deviceId || '');
    if (!isPlainId(id) || id === 'pc' || id === 'all') return res.status(400).json({ error: 'deviceId 无效' });
    const name = sanitizeDeviceName(b.name) || '手机';
    const type = ['android', 'ios', 'mobile', 'other'].includes(b.type) ? b.type : 'other';
    const ip = normalizeIp(req.socket?.remoteAddress || req.ip);
    let d = meta.devices.find((x) => x.id === id);
    if (d) {
      d.name = name;
      d.type = type;
      if (ip) d.ip = ip;
      d.lastSeen = Date.now();
    } else {
      d = { id, name, type, ip, createdAt: Date.now(), lastSeen: Date.now() };
      meta.devices.push(d);
    }
    saveMeta();
    hub.broadcastDevices();
    res.json({ device: { ...d, online: hub.isOnline(id) } });
  });

  // 修改设备备注名（空字符串表示清除备注，恢复显示设备自己的名称）
  router.patch('/devices/:id', (req, res) => {
    const id = String(req.params.id || '');
    const d = meta.devices.find((x) => x.id === id);
    if (!d) return res.status(404).json({ error: '设备不存在' });
    const remark = sanitizeDeviceName(req.body?.remark ?? '');
    if (remark) d.remark = remark;
    else delete d.remark;
    saveMeta();
    hub.broadcastDevices();
    res.json({ device: { ...d, online: hub.isOnline(id) } });
  });

  // 移除一台设备（仅删除记录；设备重新 hello 会自动回来）
  router.delete('/devices/:id', (req, res) => {
    const id = String(req.params.id || '');
    const idx = meta.devices.findIndex((x) => x.id === id);
    if (idx < 0) return res.status(404).json({ error: '设备不存在' });
    if (hub.isOnline(id)) return res.status(409).json({ error: '设备在线，无法移除' });
    meta.devices.splice(idx, 1);
    saveMeta();
    hub.broadcastDevices();
    res.json({ ok: true });
  });

  // ---------- 文件记录 ----------
  function findFile(id) {
    return meta.files.find((f) => f.id === id);
  }

  function fileAbs(f) {
    return path.resolve(FILES_DIR, f.storedName);
  }

  router.get('/files', (req, res) => {
    res.json({ files: meta.files.map(publicFile) });
  });

  router.get('/files/:id/download', (req, res) => {
    const f = findFile(req.params.id);
    if (!f) return res.status(404).json({ error: '文件不存在' });
    const abs = fileAbs(f);
    if (!fs.existsSync(abs)) return res.status(404).json({ error: '文件已被移除' });
    res.setHeader('Content-Disposition', contentDisposition(f.name, false));
    const range = req.headers.range;
    const fullDownload = !range || /^bytes=0-/.test(range);
    if (fullDownload) {
      let marked = false;
      res.on('finish', () => {
        if (marked) return;
        marked = true;
        if (!f.downloadedAt) {
          f.downloadedAt = Date.now();
          saveMeta();
          hub.broadcast({ type: 'file:updated', file: publicFile(f) });
        }
      });
    }
    res.sendFile(abs, { acceptRanges: true }, (err) => {
      if (!err) return;
      if (!res.headersSent) res.status(err.status || 500).json({ error: '读取文件失败' });
      else res.end();
    });
  });

  router.get('/files/:id/raw', (req, res) => {
    const f = findFile(req.params.id);
    if (!f) return res.status(404).json({ error: '文件不存在' });
    const abs = fileAbs(f);
    if (!fs.existsSync(abs)) return res.status(404).json({ error: '文件已被移除' });
    res.setHeader('Content-Disposition', contentDisposition(f.name, true));
    res.sendFile(abs, { acceptRanges: true }, (err) => {
      if (!err) return;
      if (!res.headersSent) res.status(err.status || 500).json({ error: '读取文件失败' });
      else res.end();
    });
  });

  router.delete('/files/:id', (req, res) => {
    const idx = meta.files.findIndex((f) => f.id === req.params.id);
    if (idx < 0) return res.status(404).json({ error: '文件不存在' });
    const f = meta.files[idx];
    if (req.query.disk === '1') {
      const abs = path.resolve(FILES_DIR, f.storedName);
      if (abs.startsWith(path.resolve(FILES_DIR) + path.sep)) {
        try {
          fs.unlinkSync(abs);
        } catch {
          /* 文件可能已不存在 */
        }
      }
    }
    meta.files.splice(idx, 1);
    saveMeta();
    hub.broadcast({ type: 'file:deleted', id: f.id });
    res.json({ ok: true });
  });

  // ---------- 上传（分片 / 断点续传） ----------
  function emitUpload(u, received) {
    hub.broadcast({
      type: 'upload',
      upload: { uploadId: u.uploadId, name: u.name, size: u.size, received, from: u.from, to: u.to },
    });
  }

  function uniqueDestPath(dir, name) {
    const ext = path.extname(name);
    const base = ext ? name.slice(0, -ext.length) : name;
    let candidate = path.join(dir, name);
    let i = 1;
    while (fs.existsSync(candidate)) {
      candidate = path.join(dir, `${base} (${i})${ext}`);
      i++;
    }
    return candidate;
  }

  async function finalizeUpload(u) {
    uploads.delete(u.uploadId);
    const dest = uniqueDestPath(FILES_DIR, u.name);
    await fsp.rename(u.tmpPath, dest);
    const file = {
      id: newId('f_'),
      name: path.basename(dest),
      size: u.size,
      mime: u.mime,
      from: u.from,
      to: u.to,
      createdAt: Date.now(),
      downloadedAt: null,
      storedName: path.basename(dest),
    };
    meta.files.push(file);
    saveMeta();
    const pub = publicFile(file);
    hub.broadcast({ type: 'file', file: pub });
    hub.broadcast({ type: 'upload:done', uploadId: u.uploadId, file: pub });
    return pub;
  }

  function readUploadBody(b) {
    const uploadId = String(b.uploadId || '');
    if (!isUploadId(uploadId)) return { error: 'uploadId 无效' };
    const from = normalizeEndpoint(b.from);
    const to = normalizeEndpoint(b.to);
    if (!from || !to) return { error: '发送方/接收方无效' };
    const size = Number(b.size);
    if (!Number.isSafeInteger(size) || size < 0) return { error: '文件大小无效' };
    const name = sanitizeFileName(b.name);
    const mimeType = String(b.mime || '').slice(0, 120) || mime.lookup(name) || 'application/octet-stream';
    return { uploadId, from, to, size, name, mime: mimeType };
  }

  router.post('/upload/init', async (req, res) => {
    const parsed = readUploadBody(req.body || {});
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const { uploadId, from, to, size, name, mime: mimeType } = parsed;

    const existing = uploads.get(uploadId);
    if (existing) {
      let cur = 0;
      try {
        cur = fs.statSync(existing.tmpPath).size;
      } catch {
        cur = 0;
      }
      existing.received = cur;
      return res.json({ uploadId, offset: cur, done: false });
    }

    const tmpPath = path.join(TMP_DIR, uploadId + '.part');
    await fsp.writeFile(tmpPath, Buffer.alloc(0));
    const u = { uploadId, name, size, mime: mimeType, from, to, tmpPath, received: 0, createdAt: Date.now() };
    uploads.set(uploadId, u);
    emitUpload(u, 0);

    if (size === 0) {
      try {
        const file = await finalizeUpload(u);
        return res.json({ uploadId, offset: 0, done: true, file });
      } catch (e) {
        uploads.delete(uploadId);
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          /* ignore */
        }
        return res.status(500).json({ error: '保存文件失败: ' + e.message });
      }
    }
    res.json({ uploadId, offset: 0, done: false });
  });

  router.put('/upload/chunk', (req, res) => {
    const uploadId = String(req.query.uploadId || '');
    const offset = Number(req.query.offset);
    const u = uploads.get(uploadId);
    if (!u) return res.status(404).json({ error: '上传任务不存在或已过期', code: 'UPLOAD_NOT_FOUND' });
    if (!Number.isSafeInteger(offset) || offset < 0) return res.status(400).json({ error: 'offset 无效' });

    let current = 0;
    try {
      current = fs.statSync(u.tmpPath).size;
    } catch {
      current = 0;
    }
    u.received = current;
    if (offset !== current) return res.status(409).json({ error: '偏移不匹配', offset: current });
    if (current >= u.size) return res.status(400).json({ error: '文件已接收完毕', offset: current });

    let streamed = 0;
    let lastEmit = 0;
    let finished = false;
    let aborted = false;
    let tooBig = false;

    const ws = fs.createWriteStream(u.tmpPath, { flags: 'a' });
    const cleanup = () => {
      uploads.delete(uploadId);
      try {
        fs.unlinkSync(u.tmpPath);
      } catch {
        /* ignore */
      }
    };
    const respondError = (status, message, code) => {
      if (finished) return;
      finished = true;
      cleanup();
      if (!res.headersSent) res.status(status).json({ error: message, code });
    };

    ws.on('error', (e) => respondError(500, '写入失败: ' + e.message));
    req.on('aborted', () => {
      aborted = true;
      try {
        ws.destroy();
      } catch {
        /* ignore */
      }
    });
    req.on('error', () => {
      aborted = true;
      try {
        ws.destroy();
      } catch {
        /* ignore */
      }
    });

    req.pipe(ws);
    req.on('data', (chunk) => {
      if (aborted || finished) return;
      if (current + streamed + chunk.length > u.size) {
        tooBig = true;
        req.unpipe(ws);
        try {
          ws.end();
        } catch {
          /* ignore */
        }
        return;
      }
      streamed += chunk.length;
      const now = Date.now();
      if (now - lastEmit >= 120) {
        lastEmit = now;
        emitUpload(u, current + streamed);
      }
    });

    ws.on('finish', async () => {
      if (finished) return;
      if (aborted) {
        // 客户端中途断开：保留已写入的部分，等待续传
        finished = true;
        return;
      }
      if (tooBig) {
        respondError(413, '数据超出声明的文件大小', 'TOO_LARGE');
        return;
      }
      finished = true;
      u.received = current + streamed;
      emitUpload(u, u.received);
      if (u.received >= u.size) {
        try {
          const file = await finalizeUpload(u);
          res.json({ done: true, offset: u.received, file });
        } catch (e) {
          cleanup();
          if (!res.headersSent) res.status(500).json({ error: '保存文件失败: ' + e.message });
        }
      } else {
        res.json({ done: false, offset: u.received });
      }
    });
  });

  router.delete('/upload/:uploadId', (req, res) => {
    const u = uploads.get(req.params.uploadId);
    if (u) {
      uploads.delete(u.uploadId);
      try {
        fs.unlinkSync(u.tmpPath);
      } catch {
        /* ignore */
      }
      hub.broadcast({ type: 'upload:cancel', uploadId: u.uploadId });
    }
    res.json({ ok: true });
  });

  // ---------- 文字消息 ----------
  router.post('/text', (req, res) => {
    const b = req.body || {};
    const text = String(b.text ?? '').trim();
    if (!text) return res.status(400).json({ error: '内容不能为空' });
    if (text.length > 20000) return res.status(400).json({ error: '文字过长（最多 20000 字）' });
    const from = normalizeEndpoint(b.from);
    const to = normalizeEndpoint(b.to);
    if (!from || !to) return res.status(400).json({ error: '发送方/接收方无效' });
    const message = { id: newId('m_'), text, from, to, createdAt: Date.now() };
    meta.messages.push(message);
    if (meta.messages.length > 500) meta.messages.splice(0, meta.messages.length - 500);
    saveMeta();
    hub.broadcast({ type: 'text', message });
    res.json({ message });
  });

  router.delete('/messages/:id', (req, res) => {
    const idx = meta.messages.findIndex((m) => m.id === req.params.id);
    if (idx < 0) return res.status(404).json({ error: '消息不存在' });
    const [m] = meta.messages.splice(idx, 1);
    saveMeta();
    hub.broadcast({ type: 'text:deleted', id: m.id });
    res.json({ ok: true });
  });

  // ---------- 共享文件夹 ----------
  function resolveShared(rootId, rel = '') {
    const root = config.sharedFolders.find((r) => r.id === rootId);
    if (!root) return { error: '共享目录不存在', status: 404 };
    let rootReal;
    try {
      rootReal = fs.realpathSync(root.path);
    } catch {
      return { error: '共享目录不可用', status: 404 };
    }
    const cleaned = String(rel || '').replace(/\\/g, '/');
    if (cleaned.split('/').some((seg) => seg === '..')) return { error: '非法路径', status: 400 };
    const target = path.resolve(rootReal, cleaned);
    if (target !== rootReal && !target.startsWith(rootReal + path.sep)) return { error: '非法路径', status: 400 };
    let real;
    try {
      real = fs.realpathSync(target);
    } catch {
      return { error: '文件不存在', status: 404 };
    }
    if (real !== rootReal && !real.startsWith(rootReal + path.sep)) return { error: '非法路径', status: 400 };
    return { root, rootReal, target: real, rel: path.relative(rootReal, real).split(path.sep).join('/') };
  }

  router.get('/shared', (req, res) => {
    res.json({
      roots: config.sharedFolders.map((r) => ({ id: r.id, name: r.name, path: r.path, exists: fs.existsSync(r.path) })),
    });
  });

  router.get('/shared/list', (req, res) => {
    const r = resolveShared(String(req.query.root || ''), String(req.query.path || ''));
    if (r.error) return res.status(r.status).json({ error: r.error });
    let stat;
    try {
      stat = fs.statSync(r.target);
    } catch {
      return res.status(404).json({ error: '文件不存在' });
    }
    if (!stat.isDirectory()) return res.status(400).json({ error: '不是文件夹' });
    let dirents;
    try {
      dirents = fs.readdirSync(r.target, { withFileTypes: true });
    } catch (e) {
      return res.status(500).json({ error: '无法读取目录: ' + e.message });
    }
    const entries = [];
    for (const d of dirents) {
      if (d.name.startsWith('.') || d.isSymbolicLink()) continue;
      try {
        const full = path.join(r.target, d.name);
        const st = fs.statSync(full);
        const isDir = st.isDirectory();
        entries.push({
          name: d.name,
          rel: r.rel ? `${r.rel}/${d.name}` : d.name,
          isDir,
          size: isDir ? 0 : st.size,
          mtime: st.mtimeMs,
          mime: isDir ? '' : mime.lookup(d.name) || 'application/octet-stream',
        });
      } catch {
        /* 跳过无法访问的条目 */
      }
    }
    entries.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name, 'zh-CN'));
    res.json({ root: r.root.id, path: r.rel, name: r.rel ? path.basename(r.target) : r.root.name, entries });
  });

  router.get('/shared/download', (req, res) => {
    const r = resolveShared(String(req.query.root || ''), String(req.query.path || ''));
    if (r.error) return res.status(r.status).json({ error: r.error });
    let st;
    try {
      st = fs.statSync(r.target);
    } catch {
      return res.status(404).json({ error: '文件不存在' });
    }
    if (!st.isFile()) return res.status(400).json({ error: '不是文件' });
    res.setHeader('Content-Disposition', contentDisposition(path.basename(r.target), req.query.inline === '1'));
    res.sendFile(r.target, { acceptRanges: true }, (err) => {
      if (!err) return;
      if (!res.headersSent) res.status(err.status || 500).json({ error: '读取文件失败' });
      else res.end();
    });
  });

  // ---------- 设置 ----------
  router.post('/settings', (req, res) => {
    const b = req.body || {};
    let serverName = config.serverName;
    let sharedFolders = config.sharedFolders;
    let requirePin = config.requirePin;
    let pin = config.pin;

    if (typeof b.serverName === 'string') {
      const n = b.serverName.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 30);
      if (n) serverName = n;
    }

    if (Array.isArray(b.sharedFolders)) {
      const next = [];
      for (const item of b.sharedFolders.slice(0, 30)) {
        const p = String(item?.path || '').trim();
        if (!p) continue;
        let abs;
        try {
          abs = path.resolve(p);
          if (!fs.statSync(abs).isDirectory()) return res.status(400).json({ error: `不是文件夹：${p}` });
        } catch {
          return res.status(400).json({ error: `目录不存在：${p}` });
        }
        const existing = config.sharedFolders.find((x) => path.resolve(x.path).toLowerCase() === abs.toLowerCase());
        next.push({
          id: existing?.id || newId('s_'),
          name: sanitizeDeviceName(item?.name) || path.basename(abs) || abs,
          path: abs,
        });
      }
      sharedFolders = next;
    }

    if (typeof b.requirePin === 'boolean') {
      if (b.requirePin) {
        const candidate = String(b.pin ?? config.pin ?? '').trim();
        if (!/^\d{4,8}$/.test(candidate)) return res.status(400).json({ error: '密码需为 4-8 位数字' });
        requirePin = true;
        pin = candidate;
      } else {
        requirePin = false;
      }
    }

    config.serverName = serverName;
    config.sharedFolders = sharedFolders;
    config.requirePin = requirePin;
    config.pin = pin;
    saveConfig();
    hub.broadcast({ type: 'settings' });
    res.json({ ok: true, requirePin: config.requirePin });
  });

  // ---------- 二维码 ----------
  router.get('/qr', async (req, res) => {
    const url = String(req.query.url || '').slice(0, 300);
    if (!url) return res.status(400).json({ error: '缺少 url' });
    try {
      const dataUrl = await QRCode.toDataURL(url, {
        margin: 1,
        width: 560,
        errorCorrectionLevel: 'M',
        color: { dark: '#111827', light: '#ffffff' },
      });
      res.json({ dataUrl });
    } catch {
      res.status(500).json({ error: '二维码生成失败' });
    }
  });

  // ---------- 打开文件夹（仅本机） ----------
  router.post('/open-folder', (req, res) => {
    if (!isLoopback(req)) return res.status(403).json({ error: '仅允许在运行服务的电脑上打开文件夹' });
    const b = req.body || {};
    let target = FILES_DIR;
    let selectFile = false;
    if (b.fileId) {
      const f = findFile(String(b.fileId));
      if (!f) return res.status(404).json({ error: '文件不存在' });
      target = fileAbs(f);
      selectFile = fs.existsSync(target);
    }
    try {
      if (process.platform === 'win32') {
        if (selectFile) spawn('explorer.exe', ['/select,', target], { detached: true, stdio: 'ignore' }).unref();
        else spawn('explorer.exe', [selectFile ? path.dirname(target) : FILES_DIR], { detached: true, stdio: 'ignore' }).unref();
      } else {
        const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
        spawn(cmd, [selectFile ? path.dirname(target) : FILES_DIR], { detached: true, stdio: 'ignore' }).unref();
      }
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: '打开失败: ' + e.message });
    }
  });

  // ---------- 本机文件直接发送（桌面端资源管理器右键菜单，仅本机） ----------
  router.post('/send-local', async (req, res) => {
    if (!isLoopback(req)) return res.status(403).json({ error: '仅允许在运行服务的电脑上发送本机文件' });
    const b = req.body || {};
    const rawPaths = Array.isArray(b.paths) ? b.paths : typeof b.path === 'string' ? [b.path] : [];
    const paths = rawPaths.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 500);
    if (!paths.length) return res.status(400).json({ error: '没有可发送的文件' });
    const to = b.to === undefined ? 'all' : normalizeEndpoint(b.to);
    if (!to) return res.status(400).json({ error: '发送目标无效' });
    if (to === 'pc') return res.status(400).json({ error: '发送目标不能是电脑本身' });

    const files = [];
    const failed = [];
    for (const src of paths) {
      try {
        const st = await fsp.stat(src);
        if (!st.isFile()) {
          failed.push({ path: src, error: '暂不支持发送文件夹' });
          continue;
        }
        const safeName = sanitizeFileName(path.basename(src)) || '未命名文件';
        const dest = uniqueDestPath(FILES_DIR, safeName);
        await fsp.copyFile(src, dest);
        const file = {
          id: newId('f_'),
          name: path.basename(dest),
          size: st.size,
          mime: mime.lookup(safeName) || 'application/octet-stream',
          from: 'pc',
          to,
          createdAt: Date.now(),
          downloadedAt: null,
          storedName: path.basename(dest),
        };
        meta.files.push(file);
        saveMeta();
        const pub = publicFile(file);
        hub.broadcast({ type: 'file', file: pub });
        files.push(pub);
      } catch (e) {
        failed.push({ path: src, error: e?.code === 'ENOENT' ? '文件不存在或已被移动' : String(e?.message || e) });
      }
    }
    res.json({ ok: files.length > 0, files, failed });
  });

  // ---------- 兜底 ----------
  router.use((req, res) => res.status(404).json({ error: '接口不存在' }));

  return router;
}
