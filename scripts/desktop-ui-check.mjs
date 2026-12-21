// 桌面版界面检查（无头浏览器模拟 preload 注入的 window.landropDesktop）
// 用法：先启动服务，然后 node scripts/desktop-ui-check.mjs
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BASE = process.env.LANDROP_URL || 'http://127.0.0.1:8787';
const OUT = path.resolve('screenshots');
fs.mkdirSync(OUT, { recursive: true });
const exe = path.join(os.homedir(), 'AppData/Local/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-win64/chrome-headless-shell.exe');

const browser = await chromium.launch({ executablePath: exe, headless: true });
const ctx = await browser.newContext({ viewport: { width: 1320, height: 860 }, deviceScaleFactor: 1 });
await ctx.addInitScript(() => {
  window.__landropQuitCalled = 0;
  window.__landropCheckCalled = 0;
  window.__updateCb = null;
  window.__contextMenuEnabled = false;
  window.__sendResultCb = null;
  window.landropDesktop = {
    isDesktop: true,
    quit: () => {
      window.__landropQuitCalled += 1;
    },
    showWindow: () => {},
    getVersion: async () => '1.0.0',
    getUpdateState: async () => ({
      status: 'idle',
      currentVersion: '1.0.0',
      latestVersion: null,
      percent: 0,
      message: '尚未检查更新',
      checkedAt: null,
    }),
    checkForUpdates: async () => {
      window.__landropCheckCalled += 1;
      const s = {
        status: 'not-available',
        currentVersion: '1.0.0',
        latestVersion: '1.0.0',
        percent: 0,
        message: '当前已是最新版本',
        checkedAt: Date.now(),
      };
      window.__updateCb?.(s);
      return s;
    },
    installUpdate: async () => {},
    onUpdateState: (cb) => {
      window.__updateCb = cb;
      return () => {
        window.__updateCb = null;
      };
    },
    getContextMenuState: async () => ({ supported: true, enabled: window.__contextMenuEnabled }),
    setContextMenu: async (enabled) => {
      window.__contextMenuEnabled = !!enabled;
      return { supported: true, enabled: !!enabled };
    },
    onSendResult: (cb) => {
      window.__sendResultCb = cb;
      return () => {
        window.__sendResultCb = null;
      };
    },
  };
});
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`);
});
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

// 预置一台离线设备，用于检查设备列表（IP、备注名、移除）
const uiDevId = 'd_uitest' + Date.now().toString(36);
await fetch(`${BASE}/api/hello`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ deviceId: uiDevId, name: '界面测试手机', type: 'android' }),
});

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

await page.goto(`${BASE}/?view=pc`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.brand-sub', { timeout: 10000 });
const brand = (await page.textContent('.brand-sub')) || '';
check('顶栏显示桌面版标记', brand.includes('桌面版'), brand.trim());

const quitBtn = page.locator('button', { hasText: '退出' });
check('桌面版显示「退出」按钮', (await quitBtn.count()) > 0);
if ((await quitBtn.count()) > 0) {
  await quitBtn.first().click();
  await page.waitForTimeout(300);
  const n = await page.evaluate(() => window.__landropQuitCalled);
  check('点击退出调用 landropDesktop.quit', n === 1, `called=${n}`);
}

// 设备列表：显示 IP 与离线状态、修改备注名、移除离线设备
const uiCard = page.locator('.device-card', { hasText: '界面测试手机' }).first();
await uiCard.waitFor({ timeout: 5000 }).catch(() => {});
const uiCardText = (await uiCard.count()) > 0 ? ((await uiCard.textContent()) || '') : '';
check('设备列表显示 IP 信息', uiCardText.includes('127.0.0.1'), uiCardText.trim());
check('离线设备显示离线状态与移除按钮', uiCardText.includes('离线') && (await uiCard.locator('button[title="移除离线设备"]').count()) === 1);
if ((await uiCard.count()) > 0) {
  await uiCard.locator('button[title="修改备注名"]').click();
  await page.waitForTimeout(150);
  const remarkInput = uiCard.locator('.device-edit .input');
  await remarkInput.fill('我的备用机');
  await uiCard.locator('button', { hasText: '保存' }).click();
  await page.waitForTimeout(400);
  const renamedText = (await uiCard.textContent()) || '';
  check('修改备注名后设备卡片更新', renamedText.includes('我的备用机') && renamedText.includes('设备名：界面测试手机'), renamedText.trim());
  const st = await (await fetch(`${BASE}/api/state`)).json();
  check('备注名保存到服务端', st.devices?.find((d) => d.id === uiDevId)?.remark === '我的备用机');
  await uiCard.locator('button[title="移除离线设备"]').click();
  await page.waitForTimeout(400);
  const gone = await page.locator('.device-card', { hasText: '界面测试手机' }).count();
  const st2 = await (await fetch(`${BASE}/api/state`)).json();
  check('移除离线设备后卡片消失', gone === 0 && !st2.devices?.some((d) => d.id === uiDevId), `cards=${gone}`);
}

// 设置页：软件更新卡片与手动检查更新
await page.locator('.tab', { hasText: '设置' }).click();
await page.waitForTimeout(400);
const cardText = (await page.textContent('.settings')) || '';
check('设置页显示「软件更新」卡片与当前版本', cardText.includes('软件更新') && cardText.includes('当前版本 v1.0.0'), cardText.slice(0, 40));
const checkBtn = page.locator('button', { hasText: '检查更新' });
check('显示「检查更新」按钮', (await checkBtn.count()) > 0);
if ((await checkBtn.count()) > 0) {
  await checkBtn.first().click();
  await page.waitForTimeout(400);
  const called = await page.evaluate(() => window.__landropCheckCalled);
  const status = (await page.textContent('.update-status')) || '';
  check('点击检查更新调用主进程并显示结果', called === 1 && status.includes('已是最新版本'), `called=${called}, status=${status.trim()}`);
}

// 设置页：右键发送到手机卡片
check('设置页显示「右键发送到手机」卡片', cardText.includes('右键发送到手机'));
const menuBtn = page.locator('button', { hasText: '启用右键菜单' });
check('显示「启用右键菜单」按钮', (await menuBtn.count()) > 0);
if ((await menuBtn.count()) > 0) {
  await menuBtn.first().click();
  await page.waitForTimeout(300);
  const enabled = await page.evaluate(() => window.__contextMenuEnabled);
  const removeBtn = page.locator('button', { hasText: '移除右键菜单' });
  check('点击后启用右键菜单', enabled === true && (await removeBtn.count()) > 0, `enabled=${enabled}`);
}
await page.evaluate(() =>
  window.__sendResultCb?.({
    ok: true,
    message: '已发送 1 个文件到「我的手机」',
    files: [{ id: 'f_x', name: 'a.txt', size: 1 }],
    failed: [],
  }),
);
await page.waitForTimeout(300);
const toastText = (await page.textContent('.toasts')) || '';
check('收到发送结果时显示提示', toastText.includes('已发送 1 个文件到「我的手机」'), toastText.trim().slice(0, 60));

await page.screenshot({ path: path.join(OUT, 'pc-desktop.png') });
check('无控制台错误', errors.length === 0, errors.join(' | '));

console.log(`\n${pass} passed, ${fail} failed`);
await fetch(`${BASE}/api/devices/${uiDevId}`, { method: 'DELETE' }).catch(() => {});
await browser.close();
process.exit(fail ? 1 : 0);
