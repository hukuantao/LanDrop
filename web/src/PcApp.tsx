import { useEffect, useRef, useState, type DragEvent } from 'react';
import { api, downloadUrl, setPin, type AppState, type Device, type FileItem, type TextMsg } from './api';
import { copyText, fileKind, formatBytes, formatTime } from './util';
import { deviceName, iconForKind, type AppCommon, type ToastFn } from './shared';
import { useUploads } from './uploader';
import { Icon } from './components/Icon';
import { Logo } from './components/Logo';
import { QrModal } from './components/QrModal';
import { SharedBrowser } from './components/SharedBrowser';
import { PreviewOverlay } from './components/PreviewOverlay';
import type { ContextMenuState, UpdateState } from './desktop';

type PcTab = 'inbox' | 'sent' | 'shared' | 'text' | 'settings';

export function PcApp({ state, setState, refresh, uploader, wsUploads, wsOnline, toast }: AppCommon) {
  const [tab, setTab] = useState<PcTab>('inbox');
  const [qrOpen, setQrOpen] = useState(false);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [preview, setPreview] = useState<FileItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingToRef = useRef<string>('all');
  const uploadSnap = useUploads(uploader);

  const pcTasks = uploadSnap.tasks.filter((t) => t.from === 'pc');
  const phoneUploads = wsUploads.filter((u) => u.from !== 'pc');
  const onlineDevices = state.devices.filter((d) => d.online);
  const preferredUrl = state.urls[0]?.url || `http://localhost:${state.port}`;

  const sendFiles = (files: File[], to: string) => {
    if (!files.length) return;
    uploader.enqueue(files, 'pc', to);
    toast(`开始发送 ${files.length} 个文件到「${deviceName(state, to)}」`, 'info');
  };

  const pickFilesFor = (to: string) => {
    pendingToRef.current = to;
    fileInputRef.current?.click();
  };

  const onFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    sendFiles(files, pendingToRef.current);
  };

  const renameDevice = async (id: string, remark: string) => {
    try {
      const r = await api<{ device: Device }>(`/api/devices/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { remark },
      });
      setState((s) =>
        s ? { ...s, devices: s.devices.map((d) => (d.id === id ? { ...d, remark: r.device.remark } : d)) } : s,
      );
      toast(remark ? `已修改备注为「${remark}」` : '已清除备注名', 'success');
    } catch (e: any) {
      toast(e?.message || '修改备注失败', 'error');
    }
  };

  const removeDevice = async (id: string) => {
    try {
      await api(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setState((s) => (s ? { ...s, devices: s.devices.filter((d) => d.id !== id) } : s));
      toast('已移除离线设备', 'success');
    } catch (e: any) {
      toast(e?.message || '移除设备失败', 'error');
    }
  };

  useEffect(() => {
    const prevent = (e: Event) => {
      const de = e as unknown as DragEvent;
      if (de.dataTransfer && Array.from(de.dataTransfer.types || []).includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  // 桌面端右键菜单 / 命令行 --send 的发送结果提示
  useEffect(() => {
    const d = window.landropDesktop;
    if (!d?.onSendResult) return;
    return d.onSendResult((r) => {
      if (!r?.message) return;
      toast(r.message, r.ok ? 'success' : 'error');
    });
  }, [toast]);

  const dropProps = (to: string) => ({
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDragOver(to);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
        setDragOver((cur) => (cur === to ? null : cur));
      }
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOver(null);
      const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
      sendFiles(files, to);
    },
  });

  const copyUrl = async () => {
    const ok = await copyText(preferredUrl);
    toast(ok ? '访问地址已复制' : '复制失败，请手动复制', ok ? 'success' : 'error');
  };

  const isDesktop = typeof window !== 'undefined' && !!window.landropDesktop?.isDesktop;

  return (
    <div className="pc-shell">
      <header className="topbar">
        <div className="brand">
          <Logo size={38} />
          <div>
            <div className="brand-name">{state.name}</div>
            <div className="brand-sub">局域网文件快传{isDesktop ? ' · 桌面版' : ''}</div>
          </div>
        </div>
        <div className="topbar-right">
          <span className={`conn ${wsOnline ? 'on' : 'off'}`}>
            <span className="dot" /> {wsOnline ? '服务在线' : '连接中断，正在重连…'}
          </span>
          <button className="btn btn-primary" onClick={() => setQrOpen(true)}>
            <Icon name="qr" size={17} /> 手机扫码连接
          </button>
          {isDesktop && (
            <button className="btn" onClick={() => window.landropDesktop?.quit()} title="退出 LanDrop（手机将无法继续连接）">
              <Icon name="x" size={15} /> 退出
            </button>
          )}
        </div>
      </header>

      <div className="pc-grid">
        <aside className="panel side">
          <div className="panel-title">
            <Icon name="wifi" size={15} /> 本机地址
          </div>
          <div className="url-row">
            <code className="url">{preferredUrl}</code>
            <button className="btn btn-sm btn-icon" title="复制地址" onClick={copyUrl}>
              <Icon name="copy" size={14} />
            </button>
          </div>
          <div className="side-hint">手机连接同一 Wi-Fi 后扫码或输入地址</div>

          <div className="panel-title mt">
            <Icon name="users" size={15} /> 在线设备 <span className="count">{onlineDevices.length}</span>
          </div>
          <div className="device-list">
            {state.devices.map((d) => (
              <DeviceCard
                key={d.id}
                device={d}
                dragOver={dragOver === d.id}
                dropProps={dropProps(d.id)}
                onPick={() => pickFilesFor(d.id)}
                onRename={(remark) => void renameDevice(d.id, remark)}
                onRemove={() => void removeDevice(d.id)}
              />
            ))}
            <button
              className={`device-card all ${dragOver === 'all' ? 'drag' : ''}`}
              onClick={() => pickFilesFor('all')}
              {...dropProps('all')}
            >
              <span className="avatar all">
                <Icon name="send" size={16} />
              </span>
              <span className="device-info">
                <span className="device-name">全部设备</span>
                <span className="device-meta">拖入文件，发送给所有在线设备</span>
              </span>
            </button>
          </div>
          {state.devices.length === 0 && (
            <div className="side-empty">
              还没有手机连接。点击右上角「手机扫码连接」，用手机扫一下二维码即可开始。
            </div>
          )}
          <input ref={fileInputRef} type="file" multiple hidden onChange={onFilePicked} />
        </aside>

        <main className="panel main">
          <nav className="tabs">
            {(
              [
                ['inbox', '收件箱', 'inbox'],
                ['sent', '已发送', 'send'],
                ['shared', '共享文件夹', 'folder'],
                ['text', '文字消息', 'chat'],
                ['settings', '设置', 'settings'],
              ] as [PcTab, string, any][]
            ).map(([id, label, icon]) => (
              <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
                <Icon name={icon} size={16} /> {label}
              </button>
            ))}
          </nav>

          {phoneUploads.length > 0 && (
            <div className="active-transfers">
              <div className="at-title">
                <Icon name="upload" size={15} /> 正在接收（{phoneUploads.length}）
              </div>
              {phoneUploads.map((u) => {
                const pct = u.size > 0 ? Math.min(100, Math.round((u.received / u.size) * 100)) : 100;
                return (
                  <div className="at-row" key={u.uploadId}>
                    <div className="at-main">
                      <div className="at-name">
                        <span className="at-file">{u.name}</span>
                        <span className="at-meta">
                          {deviceName(state, u.from)} → 电脑 · {formatBytes(u.received)} / {formatBytes(u.size)}
                        </span>
                      </div>
                      <div className="progress">
                        <i style={{ width: pct + '%' }} />
                      </div>
                    </div>
                    <div className="at-pct">{pct}%</div>
                  </div>
                );
              })}
            </div>
          )}

          {pcTasks.length > 0 && (
            <div className="active-transfers">
              <div className="at-title">
                <Icon name="send" size={15} /> 正在发送（{pcTasks.length}）
              </div>
              {pcTasks.map((t) => {
                const pct = t.size > 0 ? Math.min(100, Math.round((t.loaded / t.size) * 100)) : t.status === 'done' ? 100 : 0;
                return (
                  <div className="at-row" key={t.uploadId}>
                    <div className="at-main">
                      <div className="at-name">
                        <span className="at-file">{t.name}</span>
                        <span className="at-meta">
                          {t.status === 'uploading' &&
                            `发往 ${deviceName(state, t.to)} · ${formatBytes(t.loaded)} / ${formatBytes(t.size)}${
                              t.speed > 0 ? ' · ' + formatBytes(t.speed) + '/s' : ''
                            }`}
                          {t.status === 'queued' && `等待中 · ${formatBytes(t.size)}`}
                          {t.status === 'done' && `已发送到 ${deviceName(state, t.to)}`}
                          {t.status === 'error' && (t.error || '发送失败')}
                        </span>
                      </div>
                      {(t.status === 'uploading' || t.status === 'queued' || t.status === 'error') && (
                        <div className="progress">
                          <i style={{ width: pct + '%' }} />
                        </div>
                      )}
                    </div>
                    {t.status === 'uploading' || t.status === 'queued' ? (
                      <button
                        className="btn btn-sm btn-icon"
                        title="取消上传"
                        onClick={() => uploader.cancel(t.uploadId)}
                      >
                        <Icon name="x" size={14} />
                      </button>
                    ) : t.status === 'error' ? (
                      <button className="btn btn-sm" onClick={() => uploader.retry(t.uploadId)}>
                        <Icon name="refresh" size={14} /> 重试
                      </button>
                    ) : (
                      <div className="at-pct">{pct}%</div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="tab-body">
            {tab === 'inbox' && (
              <PcFilesTab mode="inbox" state={state} toast={toast} onPreview={setPreview} />
            )}
            {tab === 'sent' && (
              <PcFilesTab mode="sent" state={state} toast={toast} onPreview={setPreview} />
            )}
            {tab === 'shared' && (
              <div>
                <div className="tab-head">
                  <div>
                    <h2 className="tab-title">共享文件夹</h2>
                    <div className="tab-sub">手机端可以浏览并下载这里列出的文件夹（在「设置」中管理）</div>
                  </div>
                </div>
                <SharedBrowser state={state} toast={toast} />
              </div>
            )}
            {tab === 'text' && <PcTextPanel state={state} toast={toast} />}
            {tab === 'settings' && <PcSettings state={state} refresh={refresh} toast={toast} isDesktop={isDesktop} />}
          </div>
        </main>
      </div>

      {qrOpen && <QrModal state={state} onClose={() => setQrOpen(false)} toast={toast} />}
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

function DeviceCard({
  device,
  dragOver,
  dropProps,
  onPick,
  onRename,
  onRemove,
}: {
  device: Device;
  dragOver: boolean;
  dropProps: any;
  onPick: () => void;
  onRename: (remark: string) => void;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const displayName = device.remark || device.name;

  const startEdit = () => {
    setValue(device.remark || '');
    setEditing(true);
  };
  const save = () => {
    onRename(value.trim());
    setEditing(false);
  };

  return (
    <div
      className={`device-card ${dragOver ? 'drag' : ''} ${device.online ? '' : 'offline'}`}
      {...dropProps}
    >
      <button
        type="button"
        className="device-main"
        onClick={onPick}
        title={device.online ? '点击选择文件发送，或把文件拖到这里' : '该设备当前未在线'}
      >
        <span className={`avatar ${device.type === 'ios' ? 'ios' : 'android'}`}>
          <Icon name="phone" size={17} />
        </span>
        <span className="device-info">
          <span className="device-name">
            {displayName}
            <span className={`dot ${device.online ? 'on' : 'off'}`} />
          </span>
          <span className="device-meta">
            {device.online ? '在线' : '离线'}
            {device.ip ? ` · ${device.ip}` : ''}
            {device.online ? ' · 点击或拖入文件发送' : ''}
          </span>
          {device.remark && <span className="device-sub">设备名：{device.name}</span>}
        </span>
      </button>
      <span className="device-actions">
        <button type="button" className="device-action" title="修改备注名" onClick={startEdit}>
          <Icon name="edit" size={13} />
        </button>
        {!device.online && (
          <button type="button" className="device-action danger" title="移除离线设备" onClick={onRemove}>
            <Icon name="trash" size={13} />
          </button>
        )}
      </span>
      {editing && (
        <div className="device-edit">
          <input
            autoFocus
            className="input"
            value={value}
            maxLength={24}
            placeholder={`备注名（留空显示「${device.name}」）`}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') setEditing(false);
            }}
          />
          <button type="button" className="btn btn-sm btn-primary" onClick={save}>
            保存
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setEditing(false)}>
            取消
          </button>
        </div>
      )}
    </div>
  );
}

function PcFilesTab({
  mode,
  state,
  toast,
  onPreview,
}: {
  mode: 'inbox' | 'sent';
  state: AppState;
  toast: ToastFn;
  onPreview: (f: FileItem) => void;
}) {
  const files = state.files
    .filter((f) => (mode === 'inbox' ? f.to === 'pc' : f.from === 'pc'))
    .sort((a, b) => b.createdAt - a.createdAt);

  const openFolder = async (fileId?: string) => {
    try {
      await api('/api/open-folder', { method: 'POST', body: fileId ? { fileId } : {} });
    } catch (e: any) {
      toast(e?.message || '打开文件夹失败', 'error');
    }
  };

  const remove = async (f: FileItem) => {
    if (!window.confirm(`确定删除「${f.name}」吗？\n（会同时删除服务器上保存的文件副本）`)) return;
    try {
      await api(`/api/files/${encodeURIComponent(f.id)}?disk=1`, { method: 'DELETE' });
    } catch (e: any) {
      toast(e?.message || '删除失败', 'error');
    }
  };

  return (
    <div>
      <div className="tab-head">
        <div>
          <h2 className="tab-title">{mode === 'inbox' ? '收件箱' : '已发送'}</h2>
          <div className="tab-sub">
            {mode === 'inbox'
              ? '手机发来的文件都保存在电脑的接收文件夹里'
              : '你发送给手机的文件（手机下载后会显示「已下载」）'}
          </div>
        </div>
        <div className="tab-actions">
          <button className="btn" onClick={() => void openFolder()}>
            <Icon name="folder-open" size={16} /> 打开接收文件夹
          </button>
        </div>
      </div>
      {files.length === 0 ? (
        <div className="empty">
          <div className="empty-icon">
            <Icon name={mode === 'inbox' ? 'inbox' : 'send'} size={28} />
          </div>
          <div className="empty-title">{mode === 'inbox' ? '还没有收到文件' : '还没有发送过文件'}</div>
          <div className="empty-sub">
            {mode === 'inbox'
              ? '在手机上打开 LanDrop 页面，点击「发送」选择文件，就会出现在这里。'
              : '把文件拖到左侧的设备卡片上，或点击设备卡片选择文件。'}
          </div>
        </div>
      ) : (
        <div className="file-list">
          {files.map((f) => {
            const kind = fileKind(f.name, f.mime);
            const peer = mode === 'inbox' ? deviceName(state, f.from) : deviceName(state, f.to);
            return (
              <div className="file-row" key={f.id}>
                <div className={`file-icon ${kind}`}>
                  <Icon name={iconForKind(kind)} size={20} />
                </div>
                <div className="file-main clickable" onClick={() => onPreview(f)}>
                  <div className="file-name" title={f.name}>
                    {f.name}
                  </div>
                  <div className="file-meta">
                    <span>{formatBytes(f.size)}</span>
                    <span>
                      {mode === 'inbox' ? '来自' : '发送给'} {peer}
                    </span>
                    <span>{formatTime(f.createdAt)}</span>
                    {mode === 'sent' && (
                      <span className={`badge ${f.downloadedAt ? '' : 'wait'}`}>
                        {f.downloadedAt ? '已下载' : '待下载'}
                      </span>
                    )}
                  </div>
                </div>
                <div className="file-actions">
                  <a className="btn btn-sm" href={downloadUrl(f.id, true)} target="_blank" rel="noreferrer">
                    <Icon name="eye" size={15} /> 打开
                  </a>
                  <a className="btn btn-sm" href={downloadUrl(f.id, false)}>
                    <Icon name="download" size={15} /> 下载
                  </a>
                  <button className="btn btn-sm btn-icon" title="在文件夹中显示" onClick={() => void openFolder(f.id)}>
                    <Icon name="folder-open" size={15} />
                  </button>
                  <button className="btn btn-sm btn-icon danger" title="删除" onClick={() => void remove(f)}>
                    <Icon name="trash" size={15} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PcTextPanel({ state, toast }: { state: AppState; toast: ToastFn }) {
  const [text, setText] = useState('');
  const [target, setTarget] = useState('all');
  const [busy, setBusy] = useState(false);
  const effectiveTarget = target === 'all' || state.devices.some((d) => d.id === target) ? target : 'all';
  const msgs = state.messages
    .filter((m) => m.from === 'pc' || m.to === 'pc')
    .sort((a, b) => b.createdAt - a.createdAt);

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      await api('/api/text', { method: 'POST', body: { from: 'pc', to: effectiveTarget, text: t } });
      setText('');
    } catch (e: any) {
      toast(e?.message || '发送失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const copy = async (t: string) => {
    const ok = await copyText(t);
    toast(ok ? '已复制' : '复制失败，请手动选择文字复制', ok ? 'success' : 'error');
  };

  return (
    <div>
      <div className="tab-head">
        <div>
          <h2 className="tab-title">文字消息</h2>
          <div className="tab-sub">在电脑和手机之间快速互传文字、链接和验证码</div>
        </div>
      </div>
      <div className="composer pc-composer">
        <textarea
          className="textarea"
          rows={3}
          placeholder="输入要发送的文字，Ctrl + Enter 发送"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') void send();
          }}
        />
        <div className="composer-row">
          <select className="select" value={effectiveTarget} onChange={(e) => setTarget(e.target.value)}>
            <option value="all">全部设备</option>
            {state.devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <button className="btn btn-primary" disabled={!text.trim() || busy} onClick={() => void send()}>
            <Icon name="send" size={16} /> 发送
          </button>
        </div>
      </div>
      {msgs.length === 0 ? (
        <div className="empty small">
          <div className="empty-title">还没有文字消息</div>
        </div>
      ) : (
        <div className="msg-list">
          {msgs.map((m) => (
            <PcMsg key={m.id} m={m} state={state} onCopy={copy} />
          ))}
        </div>
      )}
    </div>
  );
}

function PcMsg({ m, state, onCopy }: { m: TextMsg; state: AppState; onCopy: (t: string) => void }) {
  const mine = m.from === 'pc';
  const head = mine
    ? `发送给 ${m.to === 'all' ? '全部设备' : deviceName(state, m.to)}`
    : `来自 ${deviceName(state, m.from)}`;
  return (
    <div className={`msg ${mine ? 'mine' : 'theirs'}`}>
      <div className="msg-head">
        <span>{head}</span>
        <span>{formatTime(m.createdAt)}</span>
      </div>
      <div className="msg-text">{m.text}</div>
      <div className="msg-actions">
        <button className="btn btn-sm" onClick={() => onCopy(m.text)}>
          <Icon name="copy" size={14} /> 复制
        </button>
      </div>
    </div>
  );
}

function PcSettings({
  state,
  refresh,
  toast,
  isDesktop,
}: {
  state: AppState;
  refresh: () => Promise<void>;
  toast: ToastFn;
  isDesktop: boolean;
}) {
  const [serverName, setServerName] = useState(state.name);
  const [folders, setFolders] = useState<{ name: string; path: string }[]>(
    state.sharedFolders.map((r) => ({ name: r.name, path: r.path })),
  );
  const [newName, setNewName] = useState('');
  const [newPath, setNewPath] = useState('');
  const [pinOn, setPinOn] = useState(state.requirePin);
  const [pin, setPinVal] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setServerName(state.name);
    setFolders(state.sharedFolders.map((r) => ({ name: r.name, path: r.path })));
    setPinOn(state.requirePin);
  }, [state.name, state.requirePin, state.sharedFolders]);

  const addFolder = () => {
    const p = newPath.trim();
    if (!p) {
      toast('请输入文件夹的完整路径，例如 D:\\资料', 'error');
      return;
    }
    if (folders.some((f) => f.path.toLowerCase() === p.toLowerCase())) {
      toast('该文件夹已在列表中', 'info');
      return;
    }
    const nm = newName.trim() || p.split(/[\\/]/).filter(Boolean).pop() || p;
    setFolders([...folders, { name: nm.slice(0, 24), path: p }]);
    setNewName('');
    setNewPath('');
  };

  const save = async () => {
    if (pinOn && pin.trim() && !/^\d{4,8}$/.test(pin.trim())) {
      toast('访问密码需为 4-8 位数字', 'error');
      return;
    }
    setSaving(true);
    try {
      const body: any = { serverName, sharedFolders: folders };
      if (pinOn) {
        body.requirePin = true;
        if (pin.trim()) body.pin = pin.trim();
      } else {
        body.requirePin = false;
      }
      const res = await api<{ ok: boolean; requirePin: boolean }>('/api/settings', { method: 'POST', body });
      if (body.requirePin) {
        if (body.pin) setPin(body.pin);
      } else {
        setPin('');
      }
      setPinVal('');
      toast('设置已保存', 'success');
      await refresh();
    } catch (e: any) {
      toast(e?.message || '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const openReceive = async () => {
    try {
      await api('/api/open-folder', { method: 'POST', body: {} });
    } catch (e: any) {
      toast(e?.message || '打开文件夹失败', 'error');
    }
  };

  return (
    <div>
      <div className="tab-head">
        <div>
          <h2 className="tab-title">设置</h2>
          <div className="tab-sub">服务名称、共享文件夹与访问密码</div>
        </div>
      </div>
      <div className="settings">
        <div className="set-card">
          <div className="set-title">服务名称</div>
          <div className="set-desc">显示在手机端页面顶部</div>
          <input
            className="input"
            value={serverName}
            maxLength={24}
            onChange={(e) => setServerName(e.target.value)}
            placeholder="LanDrop"
          />
        </div>

        <div className="set-card">
          <div className="set-title">接收文件夹</div>
          <div className="set-desc">手机发来的文件保存位置</div>
          <div className="path-row">
            <code className="path">{state.receiveDir}</code>
            <button className="btn btn-sm" onClick={() => void openReceive()}>
              <Icon name="folder-open" size={14} /> 打开
            </button>
          </div>
        </div>

        <div className="set-card">
          <div className="set-title">共享给手机的文件夹</div>
          <div className="set-desc">手机端「共享」页可以浏览并下载这些文件夹里的内容（仅限电脑本机路径）</div>
          {folders.length === 0 && <div className="set-empty">还没有共享文件夹</div>}
          {folders.map((f, i) => (
            <div className="folder-row" key={f.path}>
              <span className="folder-icon">
                <Icon name="folder" size={16} />
              </span>
              <div className="folder-info">
                <div className="folder-name">{f.name}</div>
                <div className="folder-path">{f.path}</div>
              </div>
              <button
                className="btn btn-sm btn-icon danger"
                title="移除"
                onClick={() => setFolders(folders.filter((_, idx) => idx !== i))}
              >
                <Icon name="trash" size={15} />
              </button>
            </div>
          ))}
          <div className="add-folder">
            <input
              className="input"
              placeholder="显示名称（可选）"
              value={newName}
              maxLength={24}
              onChange={(e) => setNewName(e.target.value)}
            />
            <input
              className="input"
              placeholder="完整路径，例如 D:\\资料 或 C:\\Users\\你的用户名\\Downloads"
              value={newPath}
              onChange={(e) => setNewPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addFolder();
              }}
            />
            <button className="btn" onClick={addFolder}>
              <Icon name="plus" size={15} /> 添加
            </button>
          </div>
        </div>

        <div className="set-card">
          <div className="set-title">访问密码</div>
          <div className="set-desc">开启后，手机和其他电脑访问时需要输入 4-8 位数字密码</div>
          <label className="switch-row">
            <input type="checkbox" checked={pinOn} onChange={(e) => setPinOn(e.target.checked)} />
            <span>需要访问密码</span>
          </label>
          {pinOn && (
            <input
              className="input pin-set-input"
              inputMode="numeric"
              maxLength={8}
              value={pin}
              onChange={(e) => setPinVal(e.target.value.replace(/\D/g, ''))}
              placeholder="设置 4-8 位数字密码（已设置过可留空保持不变）"
            />
          )}
        </div>

        {isDesktop && <PcUpdateCard />}
        {isDesktop && <PcContextMenuCard toast={toast} />}

        <div className="settings-actions">
          <button className="btn btn-primary btn-lg" disabled={saving} onClick={() => void save()}>
            {saving ? '保存中…' : '保存设置'}
          </button>
        </div>
      </div>
    </div>
  );
}

function PcUpdateCard() {
  const [upd, setUpd] = useState<UpdateState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const d = window.landropDesktop;
    if (!d) return;
    let alive = true;
    const pending = d.getUpdateState?.();
    if (pending) {
      void pending.then((s) => {
        if (alive) setUpd(s);
      }).catch(() => {});
    }
    const off = d.onUpdateState?.((s) => setUpd(s));
    return () => {
      alive = false;
      off?.();
    };
  }, []);

  const check = async () => {
    const d = window.landropDesktop;
    if (!d || busy) return;
    setBusy(true);
    try {
      const s = await d.checkForUpdates();
      if (s) setUpd(s);
    } catch {
      /* 主进程会通过事件推送错误 */
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    const d = window.landropDesktop;
    if (!d) return;
    setBusy(true);
    try {
      await d.installUpdate();
    } catch {
      setBusy(false);
    }
  };

  const status = upd?.status || 'idle';
  const busyNow = status === 'checking' || status === 'downloading' || busy;
  const version = upd?.currentVersion || '—';

  return (
    <div className="set-card">
      <div className="set-title">软件更新</div>
      <div className="set-desc">
        当前版本 v{version}。发现新版本后会自动下载，退出或重启应用时自动安装；也可以随时手动检查。
      </div>
      <div className="update-row">
        <span className={`update-status ${status}`}>{upd?.message || '尚未检查更新'}</span>
        <div className="update-actions">
          <button
            className="btn btn-sm"
            disabled={busyNow || status === 'downloaded' || !window.landropDesktop?.checkForUpdates}
            onClick={() => void check()}
          >
            {status === 'checking' ? '检查中…' : '检查更新'}
          </button>
          {status === 'downloaded' && (
            <button className="btn btn-sm btn-primary" onClick={() => void install()}>
              重启并安装
            </button>
          )}
        </div>
      </div>
      {status === 'downloading' && (
        <div className="update-bar">
          <div className="update-bar-inner" style={{ width: `${Math.min(100, Math.max(0, upd?.percent || 0))}%` }} />
        </div>
      )}
    </div>
  );
}

function PcContextMenuCard({ toast }: { toast: ToastFn }) {
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const d = window.landropDesktop;
    if (!d?.getContextMenuState) return;
    let alive = true;
    void d
      .getContextMenuState()
      .then((s) => {
        if (alive) setMenu(s);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const toggle = async () => {
    const d = window.landropDesktop;
    if (!d?.setContextMenu || busy || !menu) return;
    setBusy(true);
    try {
      const next = await d.setContextMenu(!menu.enabled);
      setMenu(next);
      toast(next.enabled ? '已启用右键发送到手机' : '已移除右键发送到手机', 'success');
    } catch (e: any) {
      toast(e?.message || '操作失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const enabled = !!menu?.enabled;
  const supported = !!menu?.supported;

  return (
    <div className="set-card">
      <div className="set-title">右键发送到手机</div>
      <div className="set-desc">
        在资源管理器里选中文件后右键，选择「使用 LanDrop 发送到手机」，文件会直接发送到在线的手机（Windows 11
        中位于「显示更多选项」菜单）。暂不支持直接发送文件夹。
      </div>
      <div className="update-row">
        <span className={`update-status ${enabled ? 'downloaded' : ''}`}>
          {!supported ? '仅安装版可用' : enabled ? '已启用' : '未启用'}
        </span>
        <div className="update-actions">
          <button className="btn btn-sm" disabled={!supported || busy} onClick={() => void toggle()}>
            {enabled ? '移除右键菜单' : '启用右键菜单'}
          </button>
        </div>
      </div>
    </div>
  );
}
