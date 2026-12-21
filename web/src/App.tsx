import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  api,
  getPin,
  setPin,
  type AppState,
  type FileItem,
  type TextMsg,
  type UploadProgress,
} from './api';
import { UploadManager } from './uploader';
import { detectType, isMobileUA, randomId } from './util';
import type { ToastFn, ToastKind } from './shared';
import { PcApp } from './PcApp';
import { MobileApp } from './MobileApp';
import { PinGate } from './components/PinGate';
import { Toasts, type ToastItem } from './components/Toasts';
import { Logo } from './components/Logo';

export type DeviceIdentity = { id: string; name: string; type: 'android' | 'ios' | 'mobile' };

function loadIdentity(): DeviceIdentity {
  let id = '';
  let name = '';
  try {
    id = localStorage.getItem('landrop.deviceId') || '';
    name = localStorage.getItem('landrop.deviceName') || '';
  } catch {
    /* ignore */
  }
  if (!id) {
    id = randomId('d_');
    try {
      localStorage.setItem('landrop.deviceId', id);
    } catch {
      /* ignore */
    }
  }
  const type = detectType();
  if (!name) name = type === 'ios' ? '我的 iPhone' : type === 'android' ? '我的安卓手机' : '我的手机';
  return { id, name, type };
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<AppState | null>(null);
  const [needPin, setNeedPin] = useState(false);
  const [bootError, setBootError] = useState('');
  const [wsOnline, setWsOnline] = useState(false);
  const [uploads, setUploads] = useState<UploadProgress[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [identity, setIdentity] = useState<DeviceIdentity>(loadIdentity);
  const uploaderRef = useRef<UploadManager | null>(null);
  if (!uploaderRef.current) uploaderRef.current = new UploadManager();
  const uploader = uploaderRef.current;

  const view: 'pc' | 'mobile' = useMemo(() => {
    const q = new URLSearchParams(location.search).get('view');
    if (q === 'pc' || q === 'mobile') return q;
    return isMobileUA() ? 'mobile' : 'pc';
  }, []);

  const toast = useCallback<ToastFn>((text: string, kind: ToastKind = 'info') => {
    const id = randomId('t_');
    setToasts((list) => [...list.slice(-3), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((list) => list.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const s = await api<AppState>('/api/state');
      setState(s);
      setNeedPin(false);
      setBootError('');
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 401) setNeedPin(true);
      else setBootError(e?.message || '无法连接服务');
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const submitPin = useCallback(async (pin: string) => {
    setPin(pin);
    try {
      const s = await api<AppState>('/api/state');
      setState(s);
      setNeedPin(false);
      setBootError('');
    } catch (e: any) {
      setPin('');
      if (e instanceof ApiError && e.status === 401) throw new Error('密码不正确，请重试');
      throw new Error(e?.message || '连接失败');
    }
  }, []);

  const renameDevice = useCallback((name: string) => {
    const n = name.trim().slice(0, 24) || '手机';
    try {
      localStorage.setItem('landrop.deviceName', n);
    } catch {
      /* ignore */
    }
    setIdentity((d) => ({ ...d, name: n }));
  }, []);

  const loggedIn = ready && !needPin && !!state;

  // 手机端登录后向服务端登记设备
  useEffect(() => {
    if (!loggedIn || view !== 'mobile') return;
    let cancelled = false;
    api('/api/hello', {
      method: 'POST',
      body: { deviceId: identity.id, name: identity.name, type: identity.type },
    })
      .then(() => {
        if (!cancelled) void refresh();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [loggedIn, view, identity.id, identity.name, identity.type, refresh]);

  const stateRef = useRef<AppState | null>(null);
  stateRef.current = state;
  const identityRef = useRef(identity);
  identityRef.current = identity;

  const handlerRef = useRef<(msg: any) => void>(() => {});

  handlerRef.current = (msg: any) => {
    const me = view === 'pc' ? 'pc' : identityRef.current.id;
    switch (msg.type) {
      case 'devices':
        setState((s) => (s ? { ...s, devices: msg.devices, pcOnline: !!msg.pcOnline } : s));
        break;
      case 'file': {
        const f: FileItem = msg.file;
        setState((s) => (s ? { ...s, files: [...s.files.filter((x) => x.id !== f.id), f] } : s));
        if (f.to === me && f.from !== me) {
          const sd = stateRef.current?.devices.find((d) => d.id === f.from);
          const sender = f.from === 'pc' ? '电脑' : sd?.remark || sd?.name || '设备';
          toast(`收到来自「${sender}」的文件：${f.name}`, 'success');
        }
        break;
      }
      case 'file:deleted':
        setState((s) => (s ? { ...s, files: s.files.filter((f) => f.id !== msg.id) } : s));
        break;
      case 'file:updated':
        setState((s) => (s ? { ...s, files: s.files.map((f) => (f.id === msg.file.id ? msg.file : f)) } : s));
        break;
      case 'text': {
        const m: TextMsg = msg.message;
        setState((s) => (s ? { ...s, messages: [...s.messages.filter((x) => x.id !== m.id), m] } : s));
        if (m.to === me && m.from !== me) {
          const md = stateRef.current?.devices.find((d) => d.id === m.from);
          const sender = m.from === 'pc' ? '电脑' : md?.remark || md?.name || '设备';
          toast(`收到来自「${sender}」的文字消息`, 'info');
        }
        break;
      }
      case 'text:deleted':
        setState((s) => (s ? { ...s, messages: s.messages.filter((m) => m.id !== msg.id) } : s));
        break;
      case 'upload':
        setUploads((list) => {
          const next = list.filter((u) => u.uploadId !== msg.upload.uploadId);
          next.push({ ...msg.upload, updatedAt: Date.now() });
          return next;
        });
        break;
      case 'upload:done':
      case 'upload:cancel':
        setUploads((list) => list.filter((u) => u.uploadId !== msg.uploadId));
        break;
      case 'settings':
        void refresh();
        break;
      default:
        break;
    }
  };

  // WebSocket 连接（断线自动重连）
  useEffect(() => {
    if (!loggedIn) return;
    let closed = false;
    let ws: WebSocket | null = null;
    let retry = 0;
    let timer: number | undefined;
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const params = new URLSearchParams({ deviceId: view === 'pc' ? 'pc' : identity.id });
      const pin = getPin();
      if (pin) params.set('pin', pin);
      ws = new WebSocket(`${proto}://${location.host}/ws?${params.toString()}`);
      ws.onopen = () => {
        setWsOnline(true);
        retry = 0;
        void refresh();
      };
      ws.onclose = (ev) => {
        setWsOnline(false);
        if (closed) return;
        if (ev.code === 4001) {
          setNeedPin(true);
          return;
        }
        retry += 1;
        timer = window.setTimeout(connect, Math.min(5000, 600 * retry));
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg && msg.type !== 'pong') handlerRef.current(msg);
        } catch {
          /* ignore */
        }
      };
      ws.onerror = () => {
        /* onclose 会处理 */
      };
    };
    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    };
  }, [loggedIn, view, identity.id, refresh]);

  // 清理长时间未更新的上传进度（服务端中途崩溃等场景）
  useEffect(() => {
    if (!loggedIn || view !== 'pc') return;
    const t = window.setInterval(() => {
      setUploads((list) => {
        const now = Date.now();
        const next = list.filter((u) => now - (u.updatedAt || 0) < 20000);
        return next.length === list.length ? list : next;
      });
    }, 5000);
    return () => clearInterval(t);
  }, [loggedIn, view]);

  if (!ready) {
    return (
      <div className="boot-screen">
        <Logo size={52} />
        <div className="boot-text">正在连接 LanDrop…</div>
      </div>
    );
  }

  if (needPin) {
    return <PinGate name={state?.name} onSubmit={submitPin} />;
  }

  if (!state) {
    return (
      <div className="boot-screen">
        <Logo size={52} />
        <div className="boot-text">{bootError || '无法连接服务'}</div>
        <button className="btn btn-primary" onClick={() => void refresh()}>
          重试
        </button>
      </div>
    );
  }

  return (
    <>
      {view === 'pc' ? (
        <PcApp
          state={state}
          setState={setState}
          refresh={refresh}
          uploader={uploader}
          wsUploads={uploads}
          wsOnline={wsOnline}
          toast={toast}
        />
      ) : (
        <MobileApp
          state={state}
          setState={setState}
          refresh={refresh}
          uploader={uploader}
          wsUploads={uploads}
          wsOnline={wsOnline}
          toast={toast}
          device={identity}
          renameDevice={renameDevice}
        />
      )}
      <Toasts items={toasts} />
    </>
  );
}
