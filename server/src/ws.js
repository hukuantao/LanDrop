import { WebSocketServer } from 'ws';
import { meta, saveMeta } from './store.js';
import { config } from './config.js';
import { normalizeIp } from './util.js';

/**
 * WebSocket 连接中心：维护设备在线状态，向所有客户端广播事件。
 * 事件格式：{ type: 'devices' | 'file' | 'file:deleted' | 'file:updated' | 'text' | 'upload' | 'upload:done' | 'upload:cancel' | 'settings' | ..., ...payload }
 */
export function createHub(server) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });
  /** @type {Map<import('ws').WebSocket, {deviceId: string, role: 'pc'|'device', alive: boolean}>} */
  const conns = new Map();
  /** @type {Map<string, Set<import('ws').WebSocket>>} */
  const byDevice = new Map();
  /** 设备列表变化时的监听器（桌面端用来同步资源管理器右键菜单） */
  const deviceListeners = new Set();

  function isOnline(deviceId) {
    const s = byDevice.get(deviceId);
    return !!s && s.size > 0;
  }

  const DEVICE_TTL = 14 * 24 * 60 * 60 * 1000;
  function deviceList() {
    // 清理长期离线且未再出现的设备记录，避免列表里堆积重复的旧设备
    const now = Date.now();
    const before = meta.devices.length;
    meta.devices = meta.devices.filter((d) => isOnline(d.id) || now - (d.lastSeen || 0) < DEVICE_TTL);
    if (meta.devices.length !== before) saveMeta();
    return meta.devices.map((d) => ({ ...d, online: isOnline(d.id) }));
  }

  function broadcast(ev) {
    const data = JSON.stringify(ev);
    for (const ws of conns.keys()) {
      if (ws.readyState === 1) {
        try {
          ws.send(data);
        } catch {
          /* ignore */
        }
      }
    }
  }

  function sendTo(deviceId, ev) {
    const set = byDevice.get(deviceId);
    if (!set) return;
    const data = JSON.stringify(ev);
    for (const ws of set) {
      if (ws.readyState === 1) {
        try {
          ws.send(data);
        } catch {
          /* ignore */
        }
      }
    }
  }

  function broadcastDevices() {
    broadcast({ type: 'devices', devices: deviceList(), pcOnline: isOnline('pc') });
    for (const fn of deviceListeners) {
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
  }

  wss.on('connection', (ws, req) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      ws.close(4000, 'bad url');
      return;
    }
    const deviceId = (url.searchParams.get('deviceId') || '').slice(0, 64);
    const pin = url.searchParams.get('pin') || '';
    if (config.requirePin && config.pin && pin !== config.pin) {
      ws.close(4001, 'PIN required');
      return;
    }
    if (!deviceId || !/^[A-Za-z0-9_-]{1,64}$/.test(deviceId)) {
      ws.close(4002, 'deviceId required');
      return;
    }

    const role = deviceId === 'pc' ? 'pc' : 'device';
    conns.set(ws, { deviceId, role, alive: true });
    let set = byDevice.get(deviceId);
    if (!set) {
      set = new Set();
      byDevice.set(deviceId, set);
    }
    const wasOnline = set.size > 0;
    set.add(ws);

    if (role === 'device') {
      const d = meta.devices.find((x) => x.id === deviceId);
      if (d) {
        d.lastSeen = Date.now();
        const ip = normalizeIp(req.socket?.remoteAddress);
        if (ip) d.ip = ip;
        saveMeta();
      }
    }

    // 初始快照
    try {
      ws.send(JSON.stringify({ type: 'devices', devices: deviceList(), pcOnline: isOnline('pc') }));
    } catch {
      /* ignore */
    }
    if (!wasOnline) broadcastDevices();

    ws.on('pong', () => {
      const c = conns.get(ws);
      if (c) c.alive = true;
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg && msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong', t: Date.now() }));
      } catch {
        /* ignore */
      }
    });

    ws.on('close', () => {
      conns.delete(ws);
      const s = byDevice.get(deviceId);
      if (s) {
        s.delete(ws);
        if (s.size === 0) byDevice.delete(deviceId);
      }
      if (!isOnline(deviceId)) {
        if (role === 'device') {
          const d = meta.devices.find((x) => x.id === deviceId);
          if (d) d.lastSeen = Date.now();
        }
        broadcastDevices();
      }
    });

    ws.on('error', () => {
      /* close 会接着触发 */
    });
  });

  // 心跳，清理僵尸连接
  const hb = setInterval(() => {
    for (const [ws, c] of conns) {
      if (!c.alive) {
        try {
          ws.terminate();
        } catch {
          /* ignore */
        }
        continue;
      }
      c.alive = false;
      try {
        ws.ping();
      } catch {
        /* ignore */
      }
    }
  }, 25000);
  hb.unref?.();

  return {
    broadcast,
    sendTo,
    isOnline,
    deviceList,
    broadcastDevices,
    onDevicesChange(fn) {
      if (typeof fn !== 'function') return () => {};
      deviceListeners.add(fn);
      return () => deviceListeners.delete(fn);
    },
    close: () => {
      clearInterval(hb);
      try {
        wss.close();
      } catch {
        /* ignore */
      }
    },
  };
}
