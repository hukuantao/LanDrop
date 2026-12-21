import { useEffect } from 'react';
import { fileKind } from '../util';
import { Icon } from './Icon';

export function PreviewOverlay({
  url,
  name,
  mime,
  onClose,
}: {
  url: string;
  name: string;
  mime?: string;
  onClose: () => void;
}) {
  const kind = fileKind(name, mime || '');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="preview-mask" onClick={onClose}>
      <div className="preview-head" onClick={(e) => e.stopPropagation()}>
        <span className="preview-name">{name}</span>
        <div className="preview-actions">
          <a className="btn btn-sm" href={url} target="_blank" rel="noreferrer">
            <Icon name="download" size={14} /> 新窗口打开
          </a>
          <button className="btn btn-sm" onClick={onClose}>
            <Icon name="x" size={14} /> 关闭
          </button>
        </div>
      </div>
      <div className="preview-body" onClick={(e) => e.stopPropagation()}>
        {kind === 'image' && <img src={url} alt={name} />}
        {kind === 'video' && <video src={url} controls autoPlay playsInline />}
        {kind === 'audio' && <audio src={url} controls autoPlay />}
        {kind === 'pdf' && <iframe src={url} title={name} />}
        {(kind === 'archive' || kind === 'doc' || kind === 'sheet' || kind === 'code' || kind === 'file') && (
          <div className="preview-none">
            <Icon name="file" size={40} />
            <div>该文件不支持在线预览，请下载后查看。</div>
            <a className="btn btn-primary" href={url} target="_blank" rel="noreferrer">
              <Icon name="download" size={16} /> 下载文件
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
