// LanDrop Windows 桌面端主进程（Electron，CommonJS 入口）
const { app, BrowserWindow, Tray, Menu, nativeImage, shell, Notification, ipcMain, clipboard, dialog } = require('electron');
const path = require('node:path');

// 自动更新组件（electron-updater）。未安装时降级为「更新不可用」，不影响应用启动。
let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch {
  autoUpdater = null;
}

const buildDir = path.join(__dirname, 'build');
// 打包后图标放在 resources/icons（extraResources），避免从 asar 读取原生图片资源的不确定性
const assetDir = app.isPackaged ? path.join(process.resourcesPath, 'icons') : buildDir;
const iconFile = path.join(assetDir, 'icon.ico');
const trayFile = path.join(assetDir, 'tray.png');

// 安装版数据目录放到 %APPDATA%/LanDrop/data（可写）；开发时沿用项目 ./data
if (!process.env.LANDROP_DATA && app.isPackaged) {
  process.env.LANDROP_DATA = path.join(app.getPath('userData'), 'data');
}

app.setAppUserModelId('com.landrop.desktop');
// 窗口隐藏 / 最小化时保持 WebSocket 与上传下载活跃
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {Tray | null} */
let tray = null;
/** @type {{ port: number, urls: { name: string; address: string; url: string }[], close: () => Promise<void> } | null} */
let serverHandle = null;
let quitting = false;
let trayTipShown = false;

// ───────────────────────── 自动更新（GitHub Releases） ─────────────────────────
const UPDATE_CHECK_INTERVAL = 6 * 60 * 60 * 1000; // 每 6 小时自动检查一次
const UPDATE_STARTUP_DELAY = 4 * 1000; // 启动 4 秒后检查一次

/** @type {{ status: 'idle'|'checking'|'downloading'|'not-available'|'downloaded'|'error'|'disabled', currentVersion: string, latestVersion: string | null, percent: number, message: string, checkedAt: number | null }} */
let updateState = {
  status: 'idle',
  currentVersion: app.getVersion(),
  latestVersion: null,
  percent: 0,
  message: '尚未检查更新',
  checkedAt: null,
};
/** @type {NodeJS.Timeout | null} */
let updateTimer = null;

function sendUpdateState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('landrop:update-state', updateState);
  }
  updateTrayMenu();
}

function setUpdateState(patch) {
  updateState = { ...updateState, ...patch };
  sendUpdateState();
}

function updateTrayLabel() {
  if (updateState.status === 'checking') return '正在检查更新…';
  if (updateState.status === 'downloading') {
    return `正在下载 v${updateState.latestVersion || ''} ${updateState.percent || 0}%`;
  }
  return '检查更新';
}

function setupUpdater() {
  if (!autoUpdater) {
    updateState = { ...updateState, status: 'disabled', message: '未找到更新组件（electron-updater）' };
    return;
  }
  if (!app.isPackaged) {
    updateState = { ...updateState, status: 'disabled', message: '开发模式下不检查更新，安装版启动后会自动检查' };
    return;
  }

  autoUpdater.autoDownload = true; // 发现新版本后自动下载
  autoUpdater.autoInstallOnAppQuit = true; // 退出应用时自动安装已下载的更新
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = console;

  autoUpdater.on('checking-for-update', () => {
    setUpdateState({ status: 'checking', message: '正在检查更新…', percent: 0 });
  });
  autoUpdater.on('update-available', (info) => {
    setUpdateState({
      status: 'downloading',
      latestVersion: info?.version || null,
      percent: 0,
      message: `发现新版本 v${info?.version || ''}，正在下载…`,
    });
  });
  autoUpdater.on('update-not-available', () => {
    setUpdateState({
      status: 'not-available',
      latestVersion: updateState.currentVersion,
      percent: 0,
      message: '当前已是最新版本',
      checkedAt: Date.now(),
    });
  });
  autoUpdater.on('download-progress', (p) => {
    setUpdateState({
      status: 'downloading',
      percent: Math.round(p?.percent || 0),
      message: `正在下载新版本 v${updateState.latestVersion || ''}…`,
    });
  });
  autoUpdater.on('update-downloaded', (info) => {
    setUpdateState({
      status: 'downloaded',
      latestVersion: info?.version || updateState.latestVersion,
      percent: 100,
      message: `新版本 v${info?.version || ''} 已下载，重启后自动安装`,
      checkedAt: Date.now(),
    });
    try {
      const n = new Notification({
        title: 'LanDrop 更新已就绪',
        body: `新版本 v${info?.version || ''} 已下载完成，点击查看并重启安装。`,
        icon: iconFile,
      });
      n.on('click', () => showWindow());
      n.show();
    } catch {
      /* 系统通知不可用时忽略 */
    }
  });
  autoUpdater.on('error', (err) => {
    setUpdateState({
      status: 'error',
      percent: 0,
      message: `更新失败：${String(err?.message || err).split('\n')[0]}`,
      checkedAt: Date.now(),
    });
  });

  setTimeout(() => void checkForUpdates(), UPDATE_STARTUP_DELAY);
  updateTimer = setInterval(() => void checkForUpdates(), UPDATE_CHECK_INTERVAL);
}

async function checkForUpdates({ manual = false } = {}) {
  if (!app.isPackaged || !autoUpdater) {
    if (manual) setUpdateState({ status: 'disabled', message: '开发模式下不检查更新，安装版启动后会自动检查' });
    return updateState;
  }
  if (updateState.status === 'checking' || updateState.status === 'downloading' || updateState.status === 'downloaded') {
    return updateState;
  }
  try {
    setUpdateState({ status: 'checking', message: '正在检查更新…', percent: 0 });
    await autoUpdater.checkForUpdates();
  } catch (err) {
    setUpdateState({
      status: 'error',
      percent: 0,
      message: `更新失败：${String(err?.message || err).split('\n')[0]}`,
      checkedAt: Date.now(),
    });
  }
  return updateState;
}

async function installUpdate() {
  if (!autoUpdater || updateState.status !== 'downloaded') return;
  try {
    await serverHandle?.close();
  } catch {
    /* ignore */
  }
  quitting = true;
  autoUpdater.quitAndInstall(false, true);
}

function updateTrayMenu() {
  if (!tray) return;
  /** @type {import('electron').MenuItemConstructorOptions[]} */
  const items = [
    { label: '打开 LanDrop', click: () => showWindow() },
    { label: `手机访问：${lanUrl()}`, enabled: false },
    {
      label: '复制手机访问地址',
      click: () => {
        const u = lanUrl();
        if (u) clipboard.writeText(u);
      },
    },
    { type: 'separator' },
  ];
  if (app.isPackaged) {
    if (updateState.status === 'downloaded') {
      items.push({ label: `重启并安装 v${updateState.latestVersion || ''}`, click: () => void installUpdate() });
    } else if (updateState.status === 'checking' || updateState.status === 'downloading') {
      items.push({ label: updateTrayLabel(), enabled: false });
    } else {
      items.push({ label: '检查更新', click: () => void checkForUpdates({ manual: true }) });
    }
    items.push({ type: 'separator' });
  }
  items.push({ label: '退出 LanDrop', click: () => void quitApp() });
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

function lanUrl() {
  return serverHandle?.urls?.[0]?.url || (serverHandle ? `http://localhost:${serverHandle.port}` : '');
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function quitApp() {
  if (quitting) return;
  quitting = true;
  try {
    await serverHandle?.close();
  } catch {
    /* ignore */
  }
  app.quit();
}

function createTray() {
  let img = nativeImage.createFromPath(trayFile);
  if (img.isEmpty()) img = nativeImage.createFromPath(iconFile);
  tray = new Tray(img);
  tray.setToolTip('LanDrop · 局域网快传');
  updateTrayMenu();
  tray.on('click', () => showWindow());
  tray.on('double-click', () => showWindow());
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1040,
    minHeight: 680,
    title: 'LanDrop · 局域网快传',
    icon: iconFile,
    backgroundColor: '#f4f6fb',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  // 关闭按钮 = 最小化到托盘，手机仍可继续传输
  mainWindow.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    mainWindow?.hide();
    if (!trayTipShown) {
      trayTipShown = true;
      try {
        new Notification({
          title: 'LanDrop 仍在后台运行',
          body: '手机仍可继续访问和传输文件。右键托盘图标可退出。',
          icon: iconFile,
        }).show();
      } catch {
        /* 系统通知不可用时忽略 */
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // 外部链接用系统浏览器打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const base = `http://127.0.0.1:${serverHandle?.port}`;
    if (!url.startsWith(base)) {
      e.preventDefault();
      if (/^https?:/i.test(url)) void shell.openExternal(url);
    }
  });
  // 页面加载完成后推送一次当前更新状态
  mainWindow.webContents.on('did-finish-load', () => sendUpdateState());

  const base = `http://127.0.0.1:${serverHandle.port}`;
  void mainWindow.loadURL(`${base}/?view=pc`);
}

function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        {
          label: '打开接收文件夹',
          click: () => {
            const base = `http://127.0.0.1:${serverHandle?.port}`;
            void fetch(`${base}/api/open-folder`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: '{}',
            }).catch(() => {});
          },
        },
        { type: 'separator' },
        { label: '退出', accelerator: 'Alt+F4', click: () => void quitApp() },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '检查更新',
          click: () => void checkForUpdates({ manual: true }),
        },
        { type: 'separator' },
        {
          label: '关于 LanDrop',
          click: () => {
            void dialog.showMessageBox({
              type: 'info',
              title: '关于 LanDrop',
              message: 'LanDrop · 局域网快传',
              detail: `版本 ${app.getVersion()}\n\n手机与电脑在同一 Wi-Fi 下，通过浏览器扫码即可互传文件、文字，并可浏览共享文件夹。\n\n手机访问地址：${lanUrl()}`,
              buttons: ['确定'],
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function start() {
  await app.whenReady();

  try {
    // 必须在设置 LANDROP_DATA 之后再加载服务端模块（ESM 动态导入）
    const { startServer } = await import('../server/src/app.js');
    serverHandle = await startServer({ fallbackPort: true });
  } catch (err) {
    dialog.showErrorBox('LanDrop 启动失败', String(err?.message || err));
    app.exit(1);
    return;
  }

  buildMenu();
  createTray();
  createWindow();

  ipcMain.on('landrop:quit', () => void quitApp());
  ipcMain.on('landrop:show', () => showWindow());

  ipcMain.handle('landrop:get-version', () => app.getVersion());
  ipcMain.handle('landrop:get-update-state', () => updateState);
  ipcMain.handle('landrop:check-update', () => checkForUpdates({ manual: true }));
  ipcMain.handle('landrop:install-update', async () => {
    await installUpdate();
    return updateState;
  });

  setupUpdater();
}

app.on('second-instance', () => showWindow());
app.on('before-quit', () => {
  quitting = true;
});
app.on('window-all-closed', () => {
  // 保持托盘常驻；退出由托盘菜单或应用内「退出」按钮触发
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void start();
}
