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
  };
});
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`);
});
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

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

await page.screenshot({ path: path.join(OUT, 'pc-desktop.png') });
check('无控制台错误', errors.length === 0, errors.join(' | '));

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
