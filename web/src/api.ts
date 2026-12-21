export type Device = {
  id: string;
  name: string;
  /** 电脑端给设备设置的备注名（空/未设置时显示 name） */
  remark?: string;
  /** 设备最近一次连接时的局域网 IP */
  ip?: string;
  type: string;
  createdAt: number;
  lastSeen: number;
  online: boolean;
};

export type FileItem = {
  id: string;
  name: string;
  size: number;
  mime: string;
  from: string;
  to: string;
  createdAt: number;
  downloadedAt: number | null;
};

export type TextMsg = {
  id: string;
  text: string;
  from: string;
  to: string;
  createdAt: number;
};

export type SharedRoot = { id: string; name: string; path: string; exists: boolean };

export type SharedEntry = {
  name: string;
  rel: string;
  isDir: boolean;
  size: number;
  mtime: number;
  mime: string;
};

export type LanUrl = { name: string; address: string; url: string };

export type UploadProgress = {
  uploadId: string;
  name: string;
  size: number;
  received: number;
  from: string;
  to: string;
  updatedAt?: number;
};

export type AppState = {
  name: string;
  version: string;
  port: number;
  urls: LanUrl[];
  requirePin: boolean;
  sharedFolders: SharedRoot[];
  receiveDir: string;
  devices: Device[];
  pcOnline: boolean;
  files: FileItem[];
  messages: TextMsg[];
};

let pinValue = '';
try {
  pinValue = localStorage.getItem('landrop.pin') || '';
} catch {
  pinValue = '';
}

export function getPin() {
  return pinValue;
}

export function setPin(v: string) {
  pinValue = v;
  try {
    if (v) localStorage.setItem('landrop.pin', v);
    else localStorage.removeItem('landrop.pin');
  } catch {
    /* ignore */
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api<T = any>(
  path: string,
  opts: { method?: string; body?: any; signal?: AbortSignal } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (pinValue) headers['x-pin'] = pinValue;
  let body: BodyInit | undefined;
  if (opts.body !== undefined) {
    if (opts.body instanceof FormData || opts.body instanceof Blob) {
      body = opts.body;
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
  }
  const res = await fetch(path, { method: opts.method || 'GET', headers, body, signal: opts.signal });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* 非 JSON 响应 */
  }
  if (!res.ok) {
    throw new ApiError(res.status, data?.error || `请求失败（${res.status}）`, data?.code);
  }
  return data as T;
}

function withPin(url: string) {
  if (!pinValue) return url;
  return url + (url.includes('?') ? '&' : '?') + 'pin=' + encodeURIComponent(pinValue);
}

export function downloadUrl(fileId: string, raw = false) {
  return withPin(`/api/files/${encodeURIComponent(fileId)}/${raw ? 'raw' : 'download'}`);
}

export function sharedUrl(rootId: string, rel: string, inline = false) {
  const q = new URLSearchParams({ root: rootId, path: rel });
  if (inline) q.set('inline', '1');
  return withPin(`/api/shared/download?${q.toString()}`);
}
