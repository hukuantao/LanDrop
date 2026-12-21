// LanDrop Windows 桌面端主进程（Electron，CommonJS 入口）
const { app, BrowserWindow, Tray, Menu, nativeImage, shell, Notification, ipcMain, clipboard, dialog } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  MENU_KEY: CONTEXT_MENU_KEY,
  MENU_LABEL: CONTEXT_MENU_LABEL,
  deviceDisplayName,
  sanitizeMenuLabel,
  menuSnapshot,
  buildPlainMenuOps,
  buildCascadeMenuOps,
  extractSendPaths,
  extractSendTarget,
} = require('./menu-utils.cjs');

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

// ───────────────────────── 资源管理器右键菜单（仅安装版） ─────────────────────────
let rendererReady = false;
/** 渲染进程是否已注册 onSendResult 监听（页面重载后会重置） */
let sendListenerReady = false;
/** 渲染进程尚未就绪时暂存的发送结果，就绪后再补发，避免提示丢失 */
let pendingResults = [];
/** @type {{ paths: string[], to: string }[]} */
let pendingSends = [];
/** @type {NodeJS.Timeout | null} */
let sendTimer = null;
/** 上次写入右键子菜单时的在线设备快照 */
let lastMenuSnapshot = null;

function contextMenuSupported() {
  // 便携版每次运行都会解压到临时目录，注册的路径会失效，因此只支持安装版
  return process.platform === 'win32' && app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE;
}

function regQueryAll(key) {
  try {
    return execFileSync('reg', ['query', key], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

function regAdd(key, valueName, data, type = 'REG_SZ') {
  const args = ['add', key, valueName ? '/v' : '/ve'];
  if (valueName) args.push(valueName);
  args.push('/t', type, '/d', data, '/f');
  execFileSync('reg', args, { windowsHide: true });
}

function regDelete(key) {
  try {
    execFileSync('reg', ['delete', key, '/f'], { windowsHide: true, stdio: 'ignore' });
  } catch {
    /* 本来就不存在 */
  }
}

function regDeleteValue(key, valueName) {
  try {
    execFileSync('reg', ['delete', key, '/v', valueName, '/f'], { windowsHide: true, stdio: 'ignore' });
  } catch {
    /* 本来就不存在 */
  }
}

function regDeleteDefault(key) {
  try {
    execFileSync('reg', ['delete', key, '/ve', '/f'], { windowsHide: true, stdio: 'ignore' });
  } catch {
    /* 本来就不存在 */
  }
}

/** 写入空 REG_SZ（SubCommands="" 需要）。reg.exe 对 /d "" 的解析在部分系统上会报语法错误，改用 .reg 导入 */
function regSetEmptyString(key, valueName) {
  const tmpFile = path.join(os.tmpdir(), `landrop-reg-${process.pid}-${Date.now()}.reg`);
  const content = `Windows Registry Editor Version 5.00\r\n\r\n[${key}]\r\n"${valueName}"=""\r\n`;
  try {
    fs.writeFileSync(tmpFile, '\uFEFF' + content, 'utf16le');
    execFileSync('reg', ['import', tmpFile], { windowsHide: true, stdio: 'ignore' });
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      /* ignore */
    }
  }
}

function logContextMenuError(message) {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'context-menu.log'), `[${new Date().toISOString()}] ${message}\n`);
  } catch {
    /* ignore */
  }
}

function logSend(message) {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'send.log'), `[${new Date().toISOString()}] ${message}\n`);
  } catch {
    /* ignore */
  }
}

function isContextMenuRegistered() {
  if (!contextMenuSupported()) return false;
  const out = regQueryAll(CONTEXT_MENU_KEY);
  if (!out) return false;
  return out.toLowerCase().includes(contextMenuExePath().toLowerCase());
}

function contextMenuExePath() {
  return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}

/** 当前在线的手机设备 */
function onlineDevices() {
  return (serverHandle?.hub?.deviceList?.() || []).filter((d) => d.online && d.id !== 'pc');
}

/** 按菜单操作列表执行注册表写入 */
function runMenuOps(ops) {
  for (const op of ops) {
    switch (op.op) {
      case 'deleteKey':
        regDelete(op.key);
        break;
      case 'deleteValue':
        regDeleteValue(op.key, op.name);
        break;
      case 'deleteDefault':
        regDeleteDefault(op.key);
        break;
      case 'setEmpty':
        regSetEmptyString(op.key, op.name);
        break;
      case 'setValue':
        regAdd(op.key, op.name, op.data);
        break;
      default:
        throw new Error(`unknown menu op: ${op.op}`);
    }
  }
}

/** 普通单条菜单项（v1.1.0 的形态）：直接 --send，不选设备 */
function writePlainContextMenuVerb(exe) {
  runMenuOps(buildPlainMenuOps(CONTEXT_MENU_KEY, exe, CONTEXT_MENU_LABEL));
}

/**
 * 写入右键菜单项：
 * - 没有在线设备：普通单条菜单项（直接发送给默认目标）
 * - 有在线设备：静态级联子菜单，父项不设默认值、只保留 MUIVerb / Icon，
 *   子项放在 ExtendedSubCommandsKey\Shell 下（并把 ExtendedSubCommandsKey 同时写成指向该子键的 REG_SZ 值）
 * 级联写入失败时回退到普通菜单项，避免留下“点了没反应”的死菜单。
 */
function writeContextMenuVerbs(devices) {
  const exe = contextMenuExePath();
  if (!devices.length) {
    writePlainContextMenuVerb(exe);
    return;
  }
  try {
    runMenuOps(buildCascadeMenuOps(CONTEXT_MENU_KEY, exe, devices));
  } catch (err) {
    logContextMenuError(`cascade failed, fallback to plain verb: ${err?.message || err}`);
    try {
      writePlainContextMenuVerb(exe);
    } catch (fallbackErr) {
      logContextMenuError(`plain fallback failed: ${fallbackErr?.message || fallbackErr}`);
    }
    throw err;
  }
}

function syncContextMenuDevices() {
  if (!contextMenuSupported() || !isContextMenuRegistered()) return;
  const devices = onlineDevices();
  const snap = menuSnapshot(devices);
  if (snap === lastMenuSnapshot) return;
  try {
    writeContextMenuVerbs(devices);
    lastMenuSnapshot = snap;
  } catch (err) {
    console.error('[context-menu] sync failed:', err?.message || err);
    logContextMenuError(`sync failed: ${err?.message || err}`);
  }
}

function registerContextMenu() {
  if (!contextMenuSupported()) return false;
  try {
    const exe = contextMenuExePath();
    regAdd(CONTEXT_MENU_KEY, null, CONTEXT_MENU_LABEL);
    regAdd(CONTEXT_MENU_KEY, 'MUIVerb', CONTEXT_MENU_LABEL);
    regAdd(CONTEXT_MENU_KEY, 'Icon', `"${exe}",0`);
    regAdd(CONTEXT_MENU_KEY, 'MultiSelectModel', 'Player');
    regAdd(CONTEXT_MENU_KEY, 'LanDropExe', exe);
    const devices = onlineDevices();
    writeContextMenuVerbs(devices);
    lastMenuSnapshot = menuSnapshot(devices);
    return true;
  } catch (err) {
    console.error('[context-menu] register failed:', err?.message || err);
    logContextMenuError(`register failed: ${err?.message || err}`);
    return false;
  }
}

function unregisterContextMenu() {
  if (process.platform !== 'win32') return false;
  regDelete(CONTEXT_MENU_KEY);
  lastMenuSnapshot = null;
  return true;
}

function contextMenuState() {
  return { supported: contextMenuSupported(), enabled: isContextMenuRegistered() };
}

function queueSendPaths(paths, to = '') {
  const valid = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && p.trim());
  if (!valid.length) return;
  const target = typeof to === 'string' ? to : '';
  const existing = pendingSends.find((x) => x.to === target);
  if (existing) existing.paths.push(...valid);
  else pendingSends.push({ paths: valid, to: target });
  scheduleSendFlush();
}

function scheduleSendFlush(delay = 180) {
  if (sendTimer) clearTimeout(sendTimer);
  sendTimer = setTimeout(() => {
    sendTimer = null;
    if (!rendererReady) return; // 页面加载完成后 did-finish-load 会再次触发
    const batch = pendingSends;
    pendingSends = [];
    for (const item of batch) void sendPathsToPhone(item.paths, item.to);
  }, delay);
}

function notifySendResult(result) {
  logSend(`result ok=${result.ok} message=${result.message}`);
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (sendListenerReady) {
      mainWindow.webContents.send('landrop:send-result', result);
    } else {
      pendingResults.push(result);
      if (pendingResults.length > 20) pendingResults.shift();
    }
  }
  const visible = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized();
  if (visible) return; // 窗口可见时页面内已有提示，避免重复弹系统通知
  try {
    const n = new Notification({
      title: result.ok ? 'LanDrop 已发送' : 'LanDrop 发送失败',
      body: result.message || '',
      icon: iconFile,
    });
    n.on('click', () => showWindow());
    n.show();
  } catch {
    /* 系统通知不可用时忽略 */
  }
}

const SEND_WAIT_MS = 15000;

/** 等待手机上线：刚启动（或手机刚掉线）时设备重连需要几秒，避免立刻判失败 */
function waitForOnlineDevices(toDeviceId = '', timeoutMs = SEND_WAIT_MS) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const tick = () => {
      const devices = onlineDevices();
      const ready = toDeviceId ? devices.some((d) => d.id === toDeviceId) : devices.length > 0;
      if (ready || Date.now() >= deadline) resolve(devices);
      else setTimeout(tick, 250);
    };
    tick();
  });
}

async function sendPathsToPhone(paths, toDeviceId = '') {
  const result = { ok: false, message: '', files: [], failed: [] };
  if (!serverHandle) {
    result.message = 'LanDrop 服务尚未启动';
    notifySendResult(result);
    return result;
  }
  logSend(`send paths=${JSON.stringify(paths)} toDeviceId=${JSON.stringify(toDeviceId)}`);
  const devices = await waitForOnlineDevices(toDeviceId);
  if (!devices.length) {
    result.message = '没有在线的手机，请先用手机扫码连接后再发送';
    showWindow();
    notifySendResult(result);
    return result;
  }
  let to;
  let targetName;
  if (toDeviceId) {
    const target = devices.find((d) => d.id === toDeviceId);
    if (!target) {
      const known = (serverHandle.hub.deviceList?.() || []).find((d) => d.id === toDeviceId);
      result.message = `设备「${known ? deviceDisplayName(known) : '指定设备'}」当前不在线，无法发送`;
      notifySendResult(result);
      return result;
    }
    to = target.id;
    targetName = deviceDisplayName(target);
  } else {
    to = devices.length === 1 ? devices[0].id : 'all';
    targetName = to === 'all' ? `全部设备（${devices.length} 台）` : deviceDisplayName(devices[0]);
  }
  try {
    const res = await fetch(`http://127.0.0.1:${serverHandle.port}/api/send-local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths, to }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    result.files = data.files || [];
    result.failed = data.failed || [];
    result.ok = result.files.length > 0;
    if (result.ok) {
      result.message = `已发送 ${result.files.length} 个文件到「${targetName}」`;
      if (result.failed.length) result.message += `，${result.failed.length} 个失败：${result.failed[0].error}`;
    } else {
      result.message = `发送失败：${result.failed[0]?.error || '未知错误'}`;
    }
  } catch (err) {
    result.message = `发送失败：${String(err?.message || err).split('\n')[0]}`;
  }
  notifySendResult(result);
  return result;
}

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
  mainWindow.webContents.on('did-finish-load', () => {
    rendererReady = true;
    sendListenerReady = false;
    sendUpdateState();
    if (pendingSends.length) scheduleSendFlush(0);
  });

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
    serverHandle.hub.onDevicesChange?.(() => syncContextMenuDevices());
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
  ipcMain.on('landrop:send-ready', () => {
    sendListenerReady = true;
    const queued = pendingResults;
    pendingResults = [];
    if (mainWindow && !mainWindow.isDestroyed()) {
      for (const r of queued) mainWindow.webContents.send('landrop:send-result', r);
    }
    if (pendingSends.length) scheduleSendFlush(0);
  });

  ipcMain.handle('landrop:get-version', () => app.getVersion());
  ipcMain.handle('landrop:get-update-state', () => updateState);
  ipcMain.handle('landrop:check-update', () => checkForUpdates({ manual: true }));
  ipcMain.handle('landrop:install-update', async () => {
    await installUpdate();
    return updateState;
  });
  ipcMain.handle('landrop:get-context-menu', () => contextMenuState());
  ipcMain.handle('landrop:set-context-menu', (_event, enabled) => {
    if (enabled) registerContextMenu();
    else unregisterContextMenu();
    return contextMenuState();
  });

  setupUpdater();

  // 安装版启动时自动注册资源管理器右键菜单（路径变化时更新）
  if (contextMenuSupported() && !isContextMenuRegistered()) registerContextMenu();
  syncContextMenuDevices();
  // 首次通过右键菜单启动：处理命令行里的 --send 文件
  logSend(`start argv=${JSON.stringify(process.argv)}`);
  const initialPaths = extractSendPaths(process.argv);
  if (initialPaths.length) queueSendPaths(initialPaths, extractSendTarget(process.argv));
}

app.on('second-instance', (_event, commandLine) => {
  logSend(`second-instance argv=${JSON.stringify(commandLine)}`);
  const paths = extractSendPaths(commandLine);
  if (paths.length) queueSendPaths(paths, extractSendTarget(commandLine));
  else showWindow();
});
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
