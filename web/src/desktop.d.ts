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
    };
  }
}
