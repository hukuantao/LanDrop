import type { Dispatch, SetStateAction } from 'react';
import type { AppState, UploadProgress } from './api';
import type { UploadManager } from './uploader';
import type { IconName } from './components/Icon';
import type { FileKind } from './util';

export type ToastKind = 'info' | 'success' | 'error';
export type ToastFn = (text: string, kind?: ToastKind) => void;

export type AppCommon = {
  state: AppState;
  setState: Dispatch<SetStateAction<AppState | null>>;
  refresh: () => Promise<void>;
  uploader: UploadManager;
  wsUploads: UploadProgress[];
  wsOnline: boolean;
  toast: ToastFn;
};

export function deviceName(state: AppState, id: string): string {
  if (id === 'pc') return '电脑';
  if (id === 'all') return '全部设备';
  const d = state.devices.find((x) => x.id === id);
  return d?.remark || d?.name || '未知设备';
}

export function iconForKind(kind: FileKind): IconName {
  switch (kind) {
    case 'image':
      return 'image';
    case 'video':
      return 'video';
    case 'audio':
      return 'music';
    case 'archive':
      return 'archive';
    case 'folder':
      return 'folder';
    default:
      return 'file';
  }
}
