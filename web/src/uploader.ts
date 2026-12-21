import { useSyncExternalStore } from 'react';
import { api, getPin } from './api';
import { randomId } from './util';

export type UploadStatus = 'queued' | 'uploading' | 'done' | 'error' | 'cancelled';

export type UploadTask = {
  uploadId: string;
  name: string;
  size: number;
  mime: string;
  from: string;
  to: string;
  loaded: number;
  status: UploadStatus;
  error?: string;
  speed: number;
  startedAt?: number;
};

export type UploadSnapshot = { tasks: UploadTask[]; version: number };

const CHUNK_SIZE = 4 * 1024 * 1024;
const MAX_CONCURRENT = 2;
const MAX_RETRIES = 6;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class UploadManager {
  private tasks = new Map<string, UploadTask>();
  private files = new Map<string, File>();
  private queue: string[] = [];
  private active = 0;
  private xhrs = new Map<string, XMLHttpRequest>();
  private listeners = new Set<() => void>();
  private version = 0;
  private snap: UploadSnapshot = { tasks: [], version: 0 };
  private lastProgressEmit = 0;
  private chunkStart = new Map<string, { t: number; loaded: number }>();

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = () => this.snap;

  private emit() {
    this.version++;
    this.snap = { tasks: [...this.tasks.values()].map((t) => ({ ...t })), version: this.version };
    for (const fn of this.listeners) fn();
  }

  private emitProgress() {
    const now = performance.now();
    if (now - this.lastProgressEmit < 90) return;
    this.lastProgressEmit = now;
    this.emit();
  }

  enqueue(files: File[], from: string, to: string) {
    for (const file of files) {
      const uploadId = randomId('u_');
      const task: UploadTask = {
        uploadId,
        name: file.name || '未命名文件',
        size: file.size,
        mime: file.type || 'application/octet-stream',
        from,
        to,
        loaded: 0,
        status: 'queued',
        speed: 0,
      };
      this.tasks.set(uploadId, task);
      this.files.set(uploadId, file);
      this.queue.push(uploadId);
    }
    this.emit();
    this.pump();
  }

  retry(uploadId: string) {
    const t = this.tasks.get(uploadId);
    if (!t || t.status !== 'error') return;
    if (!this.files.has(uploadId)) return;
    t.status = 'queued';
    t.error = undefined;
    t.loaded = 0;
    t.speed = 0;
    this.queue.push(uploadId);
    this.emit();
    this.pump();
  }

  cancel(uploadId: string) {
    const t = this.tasks.get(uploadId);
    if (!t) return;
    this.queue = this.queue.filter((id) => id !== uploadId);
    const xhr = this.xhrs.get(uploadId);
    if (xhr) {
      this.xhrs.delete(uploadId);
      try {
        xhr.abort();
      } catch {
        /* ignore */
      }
    }
    this.files.delete(uploadId);
    this.tasks.delete(uploadId);
    this.emit();
    api(`/api/upload/${encodeURIComponent(uploadId)}`, { method: 'DELETE' }).catch(() => {});
  }

  dismiss(uploadId: string) {
    this.queue = this.queue.filter((id) => id !== uploadId);
    this.files.delete(uploadId);
    this.tasks.delete(uploadId);
    this.emit();
  }

  private pump() {
    while (this.active < MAX_CONCURRENT && this.queue.length > 0) {
      const uploadId = this.queue.shift()!;
      const t = this.tasks.get(uploadId);
      if (!t || t.status !== 'queued') continue;
      this.active++;
      void this.run(uploadId).finally(() => {
        this.active--;
        this.pump();
      });
    }
  }

  private async initTask(t: UploadTask) {
    return api<{ offset: number; done?: boolean }>('/api/upload/init', {
      method: 'POST',
      body: { uploadId: t.uploadId, name: t.name, size: t.size, mime: t.mime, from: t.from, to: t.to },
    });
  }

  private putChunk(t: UploadTask, blob: Blob, offset: number): Promise<{ status: number; data: any }> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      this.xhrs.set(t.uploadId, xhr);
      xhr.open('PUT', `/api/upload/chunk?uploadId=${encodeURIComponent(t.uploadId)}&offset=${offset}`);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      const pin = getPin();
      if (pin) xhr.setRequestHeader('x-pin', pin);
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        t.loaded = offset + e.loaded;
        const cs = this.chunkStart.get(t.uploadId);
        if (cs) {
          const dt = (performance.now() - cs.t) / 1000;
          if (dt > 0.05) t.speed = (t.loaded - cs.loaded) / dt;
        }
        this.emitProgress();
      };
      xhr.onload = () => {
        if (this.xhrs.get(t.uploadId) === xhr) this.xhrs.delete(t.uploadId);
        let data: any = null;
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          /* ignore */
        }
        resolve({ status: xhr.status, data });
      };
      xhr.onerror = () => {
        if (this.xhrs.get(t.uploadId) === xhr) this.xhrs.delete(t.uploadId);
        reject(new Error('网络错误'));
      };
      xhr.onabort = () => {
        if (this.xhrs.get(t.uploadId) === xhr) this.xhrs.delete(t.uploadId);
        reject(new Error('已取消'));
      };
      xhr.ontimeout = () => {
        if (this.xhrs.get(t.uploadId) === xhr) this.xhrs.delete(t.uploadId);
        reject(new Error('请求超时'));
      };
      xhr.send(blob);
    });
  }

  private async run(uploadId: string) {
    const t = this.tasks.get(uploadId);
    const file = this.files.get(uploadId);
    if (!t || !file) return;
    t.status = 'uploading';
    t.error = undefined;
    t.loaded = 0;
    t.speed = 0;
    t.startedAt = Date.now();
    this.emit();
    try {
      let offset = 0;
      try {
        const init = await this.initTask(t);
        offset = init.offset || 0;
        if (init.done) {
          this.finish(uploadId);
          return;
        }
      } catch (e: any) {
        throw new Error('无法开始上传：' + (e?.message || '未知错误'));
      }
      t.loaded = offset;
      this.emit();
      let retries = 0;
      while (offset < t.size) {
        if (this.tasks.get(uploadId)?.status !== 'uploading') return;
        const end = Math.min(offset + CHUNK_SIZE, t.size);
        const blob = file.slice(offset, end);
        this.chunkStart.set(uploadId, { t: performance.now(), loaded: offset });
        let res: { status: number; data: any };
        try {
          res = await this.putChunk(t, blob, offset);
        } catch {
          if (this.tasks.get(uploadId)?.status !== 'uploading') return;
          retries++;
          if (retries > MAX_RETRIES) throw new Error('网络中断，请检查连接后重试');
          t.speed = 0;
          this.emit();
          await sleep(Math.min(6000, 500 * retries));
          try {
            const re = await this.initTask(t);
            offset = re.offset || 0;
            t.loaded = offset;
            if (re.done) {
              this.finish(uploadId);
              return;
            }
          } catch {
            /* 下一轮重试 */
          }
          continue;
        }
        if (res.status === 409 || res.status === 404) {
          // 偏移不匹配或服务端上传任务丢失：按服务器状态重新同步
          try {
            const re = await this.initTask(t);
            offset = re.offset || 0;
            t.loaded = offset;
            if (re.done) {
              this.finish(uploadId);
              return;
            }
          } catch (e: any) {
            throw new Error(e?.message || '同步上传进度失败');
          }
          continue;
        }
        if (res.status < 200 || res.status >= 300) {
          const msg = res.data?.error || `上传失败（${res.status}）`;
          if (res.status >= 400 && res.status < 500) throw new Error(msg);
          retries++;
          if (retries > MAX_RETRIES) throw new Error(msg);
          await sleep(Math.min(6000, 500 * retries));
          try {
            const re = await this.initTask(t);
            offset = re.offset || 0;
            t.loaded = offset;
          } catch {
            /* ignore */
          }
          continue;
        }
        retries = 0;
        offset = typeof res.data?.offset === 'number' ? res.data.offset : end;
        t.loaded = offset;
        const cs = this.chunkStart.get(uploadId);
        if (cs) {
          const dt = (performance.now() - cs.t) / 1000;
          if (dt > 0.05) t.speed = (offset - cs.loaded) / dt;
        }
        this.emit();
        if (res.data?.done) {
          this.finish(uploadId);
          return;
        }
      }
      if (this.tasks.get(uploadId)?.status === 'uploading') this.finish(uploadId);
    } catch (e: any) {
      const cur = this.tasks.get(uploadId);
      if (cur && cur.status === 'uploading') {
        cur.status = 'error';
        cur.error = e?.message || '上传失败';
        cur.speed = 0;
        this.emit();
      }
    } finally {
      this.chunkStart.delete(uploadId);
    }
  }

  private finish(uploadId: string) {
    const t = this.tasks.get(uploadId);
    if (!t) return;
    t.status = 'done';
    t.loaded = t.size;
    t.speed = 0;
    t.error = undefined;
    this.files.delete(uploadId);
    this.emit();
    window.setTimeout(() => {
      const cur = this.tasks.get(uploadId);
      if (cur && cur.status === 'done') {
        this.tasks.delete(uploadId);
        this.emit();
      }
    }, 5000);
  }
}

export function useUploads(manager: UploadManager): UploadSnapshot {
  return useSyncExternalStore(manager.subscribe, manager.getSnapshot);
}
