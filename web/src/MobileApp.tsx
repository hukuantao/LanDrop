import { useRef, useState } from 'react';
import { api, downloadUrl, type AppState, type FileItem } from './api';
import { copyText, fileKind, formatBytes, formatTime } from './util';
import { deviceName, iconForKind, type AppCommon, type ToastFn } from './shared';
import { useUploads, type UploadManager, type UploadTask } from './uploader';
import type { DeviceIdentity } from './App';
import { Icon, type IconName } from './components/Icon';
import { Logo } from './components/Logo';
import { SharedBrowser } from './components/SharedBrowser';
import { PreviewOverlay } from './components/PreviewOverlay';

type MobileTab = 'send' | 'inbox' | 'shared' | 'text';

export function MobileApp({
  state,
  uploader,
  wsOnline,
  toast,
  device,
  renameDevice,
}: AppCommon & { device: DeviceIdentity; renameDevice: (name: string) => void }) {
  const [tab, setTab] = useState<MobileTab>('send');
  const [renameOpen, setRenameOpen] = useState(false);
  const [tipOpen, setTipOpen] = useState(() => {
    try {
      return !localStorage.getItem('landrop.tipDismissed');
    } catch {
      return true;
    }
  });
  const uploadSnap = useUploads(uploader);
  const myTasks = uploadSnap.tasks.filter((t) => t.from === device.id);
  const inboxFiles = state.files
    .filter((f) => f.to === device.id || f.to === 'all')
    .sort((a, b) => b.createdAt - a.createdAt);

  const dismissTip = () => {
    setTipOpen(false);
    try {
      localStorage.setItem('landrop.tipDismissed', '1');
    } catch {
      /* ignore */
    }
  };

  const tabs: { id: MobileTab; label: string; icon: IconName }[] = [
    { id: 'send', label: '发送', icon: 'send' },
    { id: 'inbox', label: '收件箱', icon: 'inbox' },
    { id: 'shared', label: '共享', icon: 'folder' },
    { id: 'text', label: '文字', icon: 'chat' },
  ];

  return (
    <div className="m-shell">
      <header className="m-header">
        <div className="m-brand">
          <Logo size={34} />
          <div>
            <div className="m-brand-name">{state.name}</div>
            <div className="m-brand-sub">
              <span className={`dot ${wsOnline ? 'on' : 'off'}`} /> {wsOnline ? '已连接' : '连接中…'}
            </div>
          </div>
        </div>
        <button className="m-device-chip" onClick={() => setRenameOpen(true)}>
          <Icon name="phone" size={15} />
          <span>{device.name}</span>
          <Icon name="edit" size={13} />
        </button>
      </header>

      {tipOpen && (
        <div className="m-banner">
          <Icon name="info" size={16} />
          <span>小提示：在浏览器菜单里选择「添加到主屏幕」，下次点图标就能直接打开。</span>
          <button className="banner-x" onClick={dismissTip} aria-label="关闭提示">
            <Icon name="x" size={15} />
          </button>
        </div>
      )}

      <main className="m-main">
        {tab === 'send' && (
          <MobileSendTab state={state} device={device} uploader={uploader} tasks={myTasks} />
        )}
        {tab === 'inbox' && <MobileInboxTab state={state} files={inboxFiles} toast={toast} />}
        {tab === 'shared' && (
          <div>
            <div className="m-section-title">共享文件夹</div>
            <SharedBrowser state={state} toast={toast} />
          </div>
        )}
        {tab === 'text' && <MobileTextTab state={state} device={device} toast={toast} />}
      </main>

      <nav className="m-tabbar">
        {tabs.map((t) => (
          <button key={t.id} className={`m-tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
            <span className="m-tab-icon">
              <Icon name={t.icon} size={21} />
              {t.id === 'inbox' && inboxFiles.length > 0 && (
                <span className="m-badge">{inboxFiles.length > 99 ? '99+' : inboxFiles.length}</span>
              )}
            </span>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      {renameOpen && (
        <RenameSheet
          initial={device.name}
          onSave={(name) => renameDevice(name)}
          onClose={() => setRenameOpen(false)}
        />
      )}
    </div>
  );
}

function MobileSendTab({
  state,
  device,
  uploader,
  tasks,
}: {
  state: AppState;
  device: DeviceIdentity;
  uploader: UploadManager;
  tasks: UploadTask[];
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const mediaRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length) uploader.enqueue(files, device.id, 'pc');
  };

  const sentFiles = state.files
    .filter((f) => f.from === device.id)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 8);

  return (
    <div>
      <div className="m-drop">
        <div className="m-drop-icon">
          <Icon name="upload" size={30} />
        </div>
        <div className="m-drop-title">发送文件到电脑</div>
        <div className="m-drop-sub">选择文件后会自动上传，支持断点续传</div>
        <button className="btn btn-primary m-big-btn" onClick={() => fileRef.current?.click()}>
          <Icon name="plus" size={18} /> 选择文件
        </button>
        <div className="m-quick">
          <button onClick={() => mediaRef.current?.click()}>
            <Icon name="image" size={21} /> 图片/视频
          </button>
          <button onClick={() => cameraRef.current?.click()}>
            <Icon name="camera" size={21} /> 拍照
          </button>
          <button onClick={() => fileRef.current?.click()}>
            <Icon name="folder" size={21} /> 文件
          </button>
        </div>
        <input ref={fileRef} type="file" multiple hidden onChange={onChange} />
        <input ref={mediaRef} type="file" accept="image/*,video/*" multiple hidden onChange={onChange} />
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={onChange} />
      </div>

      <div className="m-status-line">
        <span className={`dot ${state.pcOnline ? 'on' : 'idle'}`} />
        {state.pcOnline ? '电脑端在线' : '电脑端页面未打开，文件仍会保存到电脑'}
      </div>

      {tasks.length > 0 && (
        <div className="m-section">
          <div className="m-section-title">传输队列（{tasks.length}）</div>
          {tasks.map((t) => (
            <MobileTaskRow key={t.uploadId} task={t} uploader={uploader} />
          ))}
        </div>
      )}

      {sentFiles.length > 0 && (
        <div className="m-section">
          <div className="m-section-title">最近发送</div>
          {sentFiles.map((f) => (
            <div className="m-mini-row" key={f.id}>
              <div className={`file-icon small ${fileKind(f.name, f.mime)}`}>
                <Icon name={iconForKind(fileKind(f.name, f.mime))} size={16} />
              </div>
              <div className="file-main">
                <div className="file-name">{f.name}</div>
                <div className="file-meta">
                  <span>{formatBytes(f.size)}</span>
                  <span>{formatTime(f.createdAt)}</span>
                </div>
              </div>
              <span className="badge">{f.downloadedAt ? '电脑已下载' : '已送达电脑'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function MobileTaskRow({ task, uploader }: { task: UploadTask; uploader: UploadManager }) {
  const pct =
    task.size > 0
      ? Math.min(100, Math.round((task.loaded / task.size) * 100))
      : task.status === 'done'
        ? 100
        : 0;
  const kind = fileKind(task.name, task.mime);
  return (
    <div className="m-card task-card">
      <div className="task-top">
        <div className={`file-icon small ${kind}`}>
          <Icon name={iconForKind(kind)} size={16} />
        </div>
        <div className="task-main">
          <div className="file-name">{task.name}</div>
          <div className="file-meta">
            {task.status === 'uploading' && (
              <span>
                {formatBytes(task.loaded)} / {formatBytes(task.size)}
                {task.speed > 0 ? ' · ' + formatBytes(task.speed) + '/s' : ' · 上传中…'}
              </span>
            )}
            {task.status === 'queued' && <span>等待中 · {formatBytes(task.size)}</span>}
            {task.status === 'done' && <span className="ok-text">上传完成</span>}
            {task.status === 'error' && <span className="err-text">{task.error || '上传失败'}</span>}
          </div>
        </div>
        {(task.status === 'uploading' || task.status === 'queued') && (
          <button className="btn btn-sm btn-icon" title="取消" onClick={() => uploader.cancel(task.uploadId)}>
            <Icon name="x" size={15} />
          </button>
        )}
        {task.status === 'error' && (
          <button className="btn btn-sm" onClick={() => uploader.retry(task.uploadId)}>
            <Icon name="refresh" size={14} /> 重试
          </button>
        )}
      </div>
      {(task.status === 'uploading' || task.status === 'queued' || task.status === 'error') && (
        <div className="progress">
          <i style={{ width: pct + '%' }} />
        </div>
      )}
      {task.status === 'uploading' && <div className="task-pct">{pct}%</div>}
    </div>
  );
}

function MobileInboxTab({ state, files, toast }: { state: AppState; files: FileItem[]; toast: ToastFn }) {
  const [preview, setPreview] = useState<FileItem | null>(null);

  const remove = async (f: FileItem) => {
    if (!window.confirm(`确定移除「${f.name}」吗？\n电脑端保存的文件副本也会被删除。`)) return;
    try {
      await api(`/api/files/${encodeURIComponent(f.id)}?disk=1`, { method: 'DELETE' });
      toast('已移除', 'info');
    } catch (e: any) {
      toast(e?.message || '操作失败', 'error');
    }
  };

  if (files.length === 0) {
    return (
      <div className="empty m-empty">
        <div className="empty-icon">
          <Icon name="inbox" size={28} />
        </div>
        <div className="empty-title">还没有收到文件</div>
        <div className="empty-sub">让电脑端把文件拖到你的设备卡片上，文件会出现在这里。</div>
      </div>
    );
  }

  return (
    <div>
      <div className="m-section-title">收到的文件（{files.length}）</div>
      {files.map((f) => {
        const kind = fileKind(f.name, f.mime);
        const canPreview = ['image', 'video', 'audio', 'pdf'].includes(kind);
        const raw = downloadUrl(f.id, true);
        const dl = downloadUrl(f.id, false);
        const fromName = f.from === 'pc' ? '电脑' : deviceName(state, f.from);
        return (
          <div className="m-file-card" key={f.id}>
            <div className="m-file-top">
              {kind === 'image' ? (
                <button className="m-thumb" onClick={() => setPreview(f)}>
                  <img src={raw} alt={f.name} loading="lazy" />
                </button>
              ) : (
                <div className={`file-icon ${kind}`}>
                  <Icon name={iconForKind(kind)} size={20} />
                </div>
              )}
              <div className="m-file-main">
                <div className="file-name">{f.name}</div>
                <div className="file-meta">
                  <span>{formatBytes(f.size)}</span>
                  <span>来自 {fromName}</span>
                  <span>{formatTime(f.createdAt)}</span>
                </div>
              </div>
            </div>
            <div className="m-file-actions">
              <a className="btn btn-primary btn-sm" href={dl} download={f.name}>
                <Icon name="download" size={15} /> 下载
              </a>
              {canPreview && (
                <button className="btn btn-sm" onClick={() => setPreview(f)}>
                  <Icon name="eye" size={15} /> 预览
                </button>
              )}
              <button className="btn btn-sm btn-icon danger" title="移除" onClick={() => void remove(f)}>
                <Icon name="trash" size={15} />
              </button>
            </div>
          </div>
        );
      })}
      {preview && (
        <PreviewOverlay
          url={downloadUrl(preview.id, true)}
          name={preview.name}
          mime={preview.mime}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}

function MobileTextTab({ state, device, toast }: { state: AppState; device: DeviceIdentity; toast: ToastFn }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const msgs = state.messages
    .filter((m) => m.to === device.id || m.to === 'all' || m.from === device.id)
    .sort((a, b) => b.createdAt - a.createdAt);

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      await api('/api/text', { method: 'POST', body: { from: device.id, to: 'pc', text: t } });
      setText('');
    } catch (e: any) {
      toast(e?.message || '发送失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const copy = async (t: string) => {
    const ok = await copyText(t);
    toast(ok ? '已复制' : '复制失败，请长按文字手动复制', ok ? 'success' : 'error');
  };

  return (
    <div>
      <div className="m-card composer">
        <textarea
          className="textarea"
          rows={3}
          placeholder="输入要发送到电脑的文字、链接或验证码…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn btn-primary m-big-btn" disabled={!text.trim() || busy} onClick={() => void send()}>
          <Icon name="send" size={16} /> {busy ? '发送中…' : '发送到电脑'}
        </button>
      </div>
      <div className="m-section-title">文字记录</div>
      {msgs.length === 0 ? (
        <div className="empty small">
          <div className="empty-title">还没有文字消息</div>
        </div>
      ) : (
        msgs.map((m) => {
          const mine = m.from === device.id;
          const peer = m.from === 'pc' ? '电脑' : deviceName(state, m.from);
          return (
            <div className={`msg ${mine ? 'mine' : 'theirs'}`} key={m.id}>
              <div className="msg-head">
                <span>
                  {mine
                    ? `发送给 ${m.to === 'all' ? '全部设备' : deviceName(state, m.to)}`
                    : `来自 ${peer}`}
                </span>
                <span>{formatTime(m.createdAt)}</span>
              </div>
              <div className="msg-text">{m.text}</div>
              <div className="msg-actions">
                <button className="btn btn-sm" onClick={() => void copy(m.text)}>
                  <Icon name="copy" size={14} /> 复制
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

function RenameSheet({
  initial,
  onSave,
  onClose,
}: {
  initial: string;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const save = () => {
    const n = name.trim();
    if (!n) return;
    onSave(n);
    onClose();
  };
  return (
    <div className="sheet-mask" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">设备名称</div>
        <div className="sheet-sub">电脑端会显示这个名称，方便识别你的手机</div>
        <input
          className="input"
          value={name}
          maxLength={24}
          onChange={(e) => setName(e.target.value)}
          placeholder="例如：我的安卓手机"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
          }}
        />
        <div className="sheet-actions">
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn btn-primary" onClick={save} disabled={!name.trim()}>
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
