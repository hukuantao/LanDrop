export {};

export type UpdateStatus = 'idle' | 'checking' | 'downloading' | 'not-available' | 'downloaded' | 'error' | 'disabled';

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  latestVersion: string | null;
  percent: number;
  message: string;
  checkedAt: number | null;
}

export interface ContextMenuState {
  supported: boolean;
  enabled: boolean;
}

export interface SendResult {
  ok: boolean;
  message: string;
  files: { id: string; name: string; size: number }[];
  failed: { path: string; error: string }[];
}

declare global {
  interface Window {
    landropDesktop?: {
      isDesktop: boolean;
      quit: () => void;
      showWindow: () => void;
      getVersion: () => Promise<string>;
      getUpdateState: () => Promise<UpdateState>;
      checkForUpdates: () => Promise<UpdateState>;
      installUpdate: () => Promise<UpdateState>;
      onUpdateState: (cb: (state: UpdateState) => void) => () => void;
      getContextMenuState: () => Promise<ContextMenuState>;
      setContextMenu: (enabled: boolean) => Promise<ContextMenuState>;
      onSendResult: (cb: (result: SendResult) => void) => () => void;
    };
  }
}
