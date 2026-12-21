import { Fragment, useEffect, useState } from 'react';
import { api, sharedUrl, type AppState, type SharedEntry } from '../api';
import { fileKind, formatBytes, formatTime } from '../util';
import { iconForKind, type ToastFn } from '../shared';
import { Icon } from './Icon';
import { PreviewOverlay } from './PreviewOverlay';

type ListResp = { entries: SharedEntry[]; path: string; name: string };

export function SharedBrowser({ state, toast }: { state: AppState; toast: ToastFn }) {
  const roots = state.sharedFolders;
  const rootsKey = roots.map((r) => `${r.id}:${r.path}`).join('|');
  const [rootId, setRootId] = useState(roots[0]?.id || '');
  const [cwd, setCwd] = useState('');
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<SharedEntry | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!roots.some((r) => r.id === rootId)) {
      setRootId(roots[0]?.id || '');
      setCwd('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootsKey]);

  useEffect(() => {
    if (!rootId) {
      setData(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setError('');
    api<ListResp>(`/api/shared/list?root=${encodeURIComponent(rootId)}&path=${encodeURIComponent(cwd)}`)
      .then((d) => {
        if (alive) setData(d);
      })
      .catch((e: any) => {
        if (alive) {
          setError(e?.message || '读取文件夹失败');
          setData(null);
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [rootId, cwd, rootsKey, tick]);

  if (roots.length === 0) {
    return (
      <div className="empty">
        <div className="empty-icon">
          <Icon name="folder" size={28} />
        </div>
        <div className="empty-title">还没有共享文件夹</div>
        <div className="empty-sub">在电脑端「设置」里添加要共享给手机的文件夹。</div>
      </div>
    );
  }

  const segments = cwd ? cwd.split('/') : [];
  const rootName = roots.find((r) => r.id === rootId)?.name || '根目录';

  return (
    <div className="shared">
      <div className="root-chips">
        {roots.map((r) => (
          <button
            key={r.id}
            className={`chip ${r.id === rootId ? 'active' : ''}`}
            onClick={() => {
              setRootId(r.id);
              setCwd('');
            }}
          >
            <Icon name="folder" size={14} /> {r.name}
          </button>
        ))}
      </div>
      <div className="crumbs">
        <button
          className="crumb"
          onClick={() => {
            setCwd('');
          }}
        >
          {rootName}
        </button>
        {segments.map((seg, i) => (
          <Fragment key={i}>
            <Icon name="chevron-right" size={13} className="crumb-sep" />
            <button
              className="crumb"
              onClick={() => {
                setCwd(segments.slice(0, i + 1).join('/'));
              }}
            >
              {seg}
            </button>
          </Fragment>
        ))}
        <button
          className="btn btn-sm btn-ghost"
          style={{ marginLeft: 'auto' }}
          onClick={() => setTick((v) => v + 1)}
          disabled={loading}
          title="重新读取文件夹"
        >
          <Icon name="refresh" size={14} /> 刷新
        </button>
      </div>
      {error && <div className="error-box">{error}</div>}
      {loading && !data && <div className="loading-line">加载中…</div>}
      {data &&
        (data.entries.length === 0 ? (
          <div className="empty small">
            <div className="empty-title">这个文件夹是空的</div>
          </div>
        ) : (
          <div className="file-list">
            {data.entries.map((en) => {
              const url = sharedUrl(rootId, en.rel);
              const kind = en.isDir ? 'folder' : fileKind(en.name, en.mime);
              const canPreview = !en.isDir && ['image', 'video', 'audio', 'pdf'].includes(kind);
              const openEntry = () => {
                if (en.isDir) setCwd(en.rel);
                else if (canPreview) setPreview(en);
                else window.open(url, '_blank');
              };
              return (
                <div className="file-row" key={en.rel}>
                  <button
                    className={`file-icon ${en.isDir ? 'folder' : kind}`}
                    onClick={openEntry}
                    title={en.isDir ? '打开文件夹' : '预览'}
                  >
                    <Icon name={en.isDir ? 'folder' : iconForKind(kind)} size={20} />
                  </button>
                  <div className="file-main clickable" onClick={openEntry}>
                    <div className="file-name" title={en.name}>
                      {en.name}
                    </div>
                    <div className="file-meta">
                      <span>{en.isDir ? '文件夹' : formatBytes(en.size)}</span>
                      <span>{formatTime(en.mtime)}</span>
                    </div>
                  </div>
                  <div className="file-actions">
                    {en.isDir ? (
                      <button className="btn btn-sm" onClick={() => setCwd(en.rel)}>
                        <Icon name="folder-open" size={15} /> 打开
                      </button>
                    ) : (
                      <>
                        {canPreview && (
                          <button className="btn btn-sm" onClick={() => setPreview(en)}>
                            <Icon name="eye" size={15} /> 预览
                          </button>
                        )}
                        <a
                          className="btn btn-sm"
                          href={url}
                          onClick={() => {
                            // 手机端下载时给出轻提示
                            toast(`开始下载 ${en.name}`, 'info');
                          }}
                        >
                          <Icon name="download" size={15} /> 下载
                        </a>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      {preview && (
        <PreviewOverlay
          url={sharedUrl(rootId, preview.rel, true)}
          name={preview.name}
          mime={preview.mime}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}
