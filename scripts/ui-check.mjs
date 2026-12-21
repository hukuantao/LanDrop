// 浏览器 UI 检查：node scripts/ui-check.mjs
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BASE = process.env.LANDROP_URL || 'http://127.0.0.1:8787';
const OUT = path.resolve('screenshots');
fs.mkdirSync(OUT, { recursive: true });

const exe = path.join(os.homedir(), 'AppData/Local/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-win64/chrome-headless-shell.exe');

const browser = await chromium.launch({ executablePath: exe, headless: true });
const logs = [];

async function newPage(opts) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') logs.push(`[console.error] ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  return { ctx, page };
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

const tmpFile = path.join(os.tmpdir(), 'landrop ui test.txt');
fs.writeFileSync(tmpFile, 'hello from ui test ' + Date.now());

const pc = await newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const phone = await newPage({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
});

await pc.page.goto(BASE + '/?view=pc', { waitUntil: 'networkidle' });
await pc.page.waitForTimeout(800);
await pc.page.screenshot({ path: path.join(OUT, 'pc-initial.png'), fullPage: false });

await phone.page.goto(BASE + '/', { waitUntil: 'networkidle' });
await phone.page.waitForTimeout(1200);
await phone.page.screenshot({ path: path.join(OUT, 'mobile-initial.png'), fullPage: false });

// PC sees phone online
const pcText = await pc.page.locator('body').innerText();
check('PC 显示手机设备', /手机|Pixel|安卓|Android/i.test(pcText), pcText.slice(0, 80).replace(/\n/g, ' '));

// phone send text
await phone.page.locator('.m-tabbar button', { hasText: '文字' }).first().click();
await phone.page.waitForTimeout(300);
const ta = phone.page.locator('textarea').first();
await ta.fill('来自手机的文字测试 hello');
await phone.page.locator('button', { hasText: '发送' }).first().click();
await phone.page.waitForTimeout(700);
await phone.page.screenshot({ path: path.join(OUT, 'mobile-text.png'), fullPage: false });

// PC switches to text tab
await pc.page.getByRole('button', { name: /文字/ }).first().click();
await pc.page.waitForTimeout(600);
const pcText2 = await pc.page.locator('body').innerText();
check('PC 收到手机文字', pcText2.includes('来自手机的文字测试 hello'));
await pc.page.screenshot({ path: path.join(OUT, 'pc-text.png'), fullPage: false });

// phone upload file via input
await phone.page.locator('.m-tabbar button', { hasText: '发送' }).first().click();
await phone.page.waitForTimeout(400);
const fileInputs = phone.page.locator('input[type=file]');
const count = await fileInputs.count();
let picked = false;
for (let i = 0; i < count; i++) {
  const inp = fileInputs.nth(i);
  const accept = (await inp.getAttribute('accept')) || '';
  if (!accept || accept.includes('*') || accept.includes('image') || accept.includes('video') || accept.includes('application')) {
    try {
      await inp.setInputFiles(tmpFile);
      picked = true;
      break;
    } catch {
      /* try next */
    }
  }
}
check('手机文件输入可用', picked, `inputs=${count}`);
await phone.page.waitForTimeout(2500);
await phone.page.screenshot({ path: path.join(OUT, 'mobile-sent.png'), fullPage: false });

// PC inbox
await pc.page.getByRole('button', { name: /收件箱/ }).first().click();
await pc.page.waitForTimeout(800);
const pcText3 = await pc.page.locator('body').innerText();
check('PC 收到文件', pcText3.includes('landrop ui test.txt'), pcText3.slice(0, 200).replace(/\n/g, ' '));
await pc.page.screenshot({ path: path.join(OUT, 'pc-inbox.png'), fullPage: false });

// PC shared tab
await pc.page.getByRole('button', { name: /共享文件夹/ }).first().click();
await pc.page.waitForTimeout(700);
await pc.page.screenshot({ path: path.join(OUT, 'pc-shared.png'), fullPage: false });
const pcText4 = await pc.page.locator('body').innerText();
check('PC 共享页加载', /下载|共享/.test(pcText4));

// PC settings tab
await pc.page.getByRole('button', { name: /设置/ }).first().click();
await pc.page.waitForTimeout(500);
await pc.page.screenshot({ path: path.join(OUT, 'pc-settings.png'), fullPage: false });

// QR modal
await pc.page.getByRole('button', { name: /扫码/ }).first().click();
await pc.page.waitForTimeout(900);
await pc.page.screenshot({ path: path.join(OUT, 'pc-qr.png'), fullPage: false });
const qrVisible = await pc.page.locator('.qr-box img, .qr-img, img[alt*="二维码"], img[src^="data:image/png"]').count();
check('二维码弹窗可见', qrVisible > 0, `imgs=${qrVisible}`);
await pc.page.keyboard.press('Escape');
await pc.page.waitForTimeout(300);

// phone tabs screenshots
await phone.page.locator('.m-tabbar button', { hasText: '收件箱' }).first().click();
await phone.page.waitForTimeout(600);
await phone.page.screenshot({ path: path.join(OUT, 'mobile-inbox.png'), fullPage: false });
await phone.page.locator('.m-tabbar button', { hasText: '共享' }).first().click();
await phone.page.waitForTimeout(800);
await phone.page.screenshot({ path: path.join(OUT, 'mobile-shared.png'), fullPage: false });

check('无控制台错误', logs.filter((l) => !/favicon|Failed to load resource/.test(l)).length === 0, logs.slice(0, 3).join(' | '));

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
if (logs.length) console.log('LOGS:\n' + logs.slice(0, 10).join('\n'));

await browser.close();

// 清理本次测试产生的数据
try {
  await new Promise((r) => setTimeout(r, 400));
  const st = await (await fetch(BASE + '/api/state')).json();
  for (const f of st.files || []) {
    if (f.name === 'landrop ui test.txt') await fetch(`${BASE}/api/files/${encodeURIComponent(f.id)}?disk=1`, { method: 'DELETE' });
  }
  for (const m of st.messages || []) {
    if (m.text === '来自手机的文字测试 hello') await fetch(`${BASE}/api/messages/${encodeURIComponent(m.id)}`, { method: 'DELETE' });
  }
  await new Promise((r) => setTimeout(r, 200));
  for (const d of st.devices || []) {
    if (!d.online && d.name === '我的安卓手机') await fetch(`${BASE}/api/devices/${encodeURIComponent(d.id)}`, { method: 'DELETE' });
  }
} catch {
  /* ignore cleanup errors */
}

if (results.some((r) => !r.ok)) process.exitCode = 1;
