import { useEffect, useState } from 'react';
import { api, type AppState } from '../api';
import { copyText } from '../util';
import type { ToastFn } from '../shared';
import { Icon } from './Icon';

export function QrModal({ state, onClose, toast }: { state: AppState; onClose: () => void; toast: ToastFn }) {
  const urls =
    state.urls.length > 0
      ? state.urls
      : [{ name: '本机', address: '127.0.0.1', url: `http://localhost:${state.port}` }];
  const [idx, setIdx] = useState(0);
  const cur = urls[Math.min(idx, urls.length - 1)];
  const [qr, setQr] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    setQr('');
    setErr('');
    api<{ dataUrl: string }>(`/api/qr?url=${encodeURIComponent(cur.url)}`)
      .then((r) => {
        if (alive) setQr(r.dataUrl);
      })
      .catch((e: any) => {
        if (alive) setErr(e?.message || '二维码生成失败');
      });
    return () => {
      alive = false;
    };
  }, [cur.url]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const copy = async () => {
    const ok = await copyText(cur.url);
    toast(ok ? '地址已复制' : '复制失败，请手动复制', ok ? 'success' : 'error');
  };

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal qr-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>手机扫码连接</h3>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="关闭">
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="qr-box">
          {qr ? (
            <img src={qr} alt="连接二维码" width={240} height={240} />
          ) : (
            <div className="qr-placeholder">{err || '生成中…'}</div>
          )}
        </div>
        <div className="qr-url-row">
          <code className="qr-url">{cur.url}</code>
          <button className="btn btn-sm" onClick={copy}>
            <Icon name="copy" size={14} /> 复制
          </button>
        </div>
        {urls.length > 1 && (
          <div className="qr-ips">
            <label>网络地址：</label>
            <select className="select" value={idx} onChange={(e) => setIdx(Number(e.target.value))}>
              {urls.map((u, i) => (
                <option key={u.address} value={i}>
                  {u.address}（{u.name}）
                </option>
              ))}
            </select>
          </div>
        )}
        {state.requirePin && (
          <div className="qr-note">
            <Icon name="lock" size={14} /> 已开启访问密码，手机打开后需输入密码。
          </div>
        )}
        <ol className="qr-steps">
          <li>确保手机和电脑连接同一个 Wi-Fi / 局域网</li>
          <li>用手机相机或浏览器扫描上方二维码（或手动输入地址）</li>
          <li>打开后可在浏览器菜单里选择「添加到主屏幕」，像 App 一样使用</li>
        </ol>
      </div>
    </div>
  );
}
