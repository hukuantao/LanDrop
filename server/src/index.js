import { exec } from 'node:child_process';
import QRCode from 'qrcode';
import { startServer } from './app.js';
import { config, FILES_DIR, VERSION } from './config.js';

const requestedPort = Number(process.env.PORT || config.port || 8787);

function openBrowser(url) {
  let cmd;
  if (process.platform === 'win32') cmd = `start "" "${url}"`;
  else if (process.platform === 'darwin') cmd = `open "${url}"`;
  else cmd = `xdg-open "${url}"`;
  exec(cmd, () => {});
}

let handle;
try {
  handle = await startServer({ port: requestedPort });
} catch (err) {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n端口 ${requestedPort} 已被占用。请关闭占用该端口的程序，或在 data/config.json 中修改 port，或设置环境变量 PORT。\n`);
  } else {
    console.error(err);
  }
  process.exit(1);
}

const { port, urls } = handle;
const preferred = urls[0];

console.log('');
console.log('  LanDrop 局域网快传 已启动  v' + VERSION);
console.log('  ─────────────────────────────────────────────');
console.log(`  电脑端访问：http://localhost:${port}`);
if (preferred) {
  console.log(`  手机端访问：${preferred.url}  (${preferred.name})`);
  for (const u of urls.slice(1)) console.log(`               ${u.url}  (${u.name})`);
} else {
  console.log('  未检测到局域网地址，请检查网络连接。');
}
console.log(`  接收文件夹：${FILES_DIR}`);
console.log(`  共享文件夹：${config.sharedFolders.map((r) => `${r.name} → ${r.path}`).join('；') || '（无）'}`);
if (config.requirePin) console.log('  访问密码：已开启');
console.log('  按 Ctrl+C 停止服务');
console.log('');

if (preferred) {
  QRCode.toString(preferred.url, { type: 'terminal', small: true, margin: 1 })
    .then((qr) => {
      console.log(qr);
    })
    .catch(() => {});
}

if (process.argv.includes('--open')) {
  setTimeout(() => openBrowser(`http://localhost:${port}`), 400);
}

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  handle.close().finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
