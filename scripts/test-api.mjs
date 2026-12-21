// LanDrop API 端到端测试：node scripts/test-api.mjs [baseUrl]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import WebSocket from 'ws';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

async function req(pathname, { method = 'GET', body, headers = {}, raw = false } = {}) {
  const h = { ...headers };
  let payload;
  if (body instanceof Uint8Array || body instanceof Buffer) {
    payload = body;
  } else if (body !== undefined) {
    h['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + pathname, { method, headers: h, body: payload });
  const ct = res.headers.get('content-type') || '';
  if (raw) {
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, buf, headers: res.headers };
  }
  let json = null;
  const text = await res.text();
  if (ct.includes('json')) {
    try {
      json = JSON.parse(text);
    } catch {
      /* ignore */
    }
  }
  return { status: res.status, json, text, headers: res.headers };
}

function openWs(query) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws?${query}`);
    const events = [];
    ws.on('message', (d) => {
      try {
        events.push(JSON.parse(d.toString()));
      } catch {
        /* ignore */
      }
    });
    ws.on('open', () => resolve({ ws, events }));
    ws.on('error', reject);
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 1. ping & state
  let r = await req('/api/ping');
  check('ping', r.status === 200 && r.json?.ok === true);
  r = await req('/api/state');
  check('state', r.status === 200 && Array.isArray(r.json?.urls) && Array.isArray(r.json?.sharedFolders), `urls=${r.json?.urls?.length}`);
  const origState = r.json;
  const sharedRoot = origState.sharedFolders.find((f) => f.name === '共享') || origState.sharedFolders[0];

  // 2. hello validation
  r = await req('/api/hello', { method: 'POST', body: { deviceId: 'bad id!', name: 'x' } });
  check('hello rejects invalid deviceId', r.status === 400, `status=${r.status}`);
  const devId = 'd_test' + crypto.randomBytes(4).toString('hex');
  r = await req('/api/hello', { method: 'POST', body: { deviceId: devId, name: '测试手机', type: 'android' } });
  check('hello registers device', r.status === 200 && r.json?.device?.id === devId && r.json?.device?.name === '测试手机');
  check('hello records device ip', typeof r.json?.device?.ip === 'string' && r.json.device.ip.length > 0, `ip=${r.json?.device?.ip}`);
  r = await req('/api/state');
  check('device appears in state', r.json.devices.some((d) => d.id === devId && d.name === '测试手机'));
  r = await req(`/api/devices/${devId}`, { method: 'PATCH', body: { remark: '我的测试机' } });
  check('device remark can be set', r.status === 200 && r.json?.device?.remark === '我的测试机', `status=${r.status} remark=${r.json?.device?.remark}`);
  r = await req('/api/state');
  check('device remark appears in state', r.json.devices.find((d) => d.id === devId)?.remark === '我的测试机');
  r = await req('/api/hello', { method: 'POST', body: { deviceId: devId, name: '改名后的手机', type: 'android' } });
  check(
    'hello keeps remark and updates name',
    r.status === 200 && r.json?.device?.remark === '我的测试机' && r.json?.device?.name === '改名后的手机',
    `name=${r.json?.device?.name} remark=${r.json?.device?.remark}`,
  );
  r = await req(`/api/devices/${devId}`, { method: 'PATCH', body: { remark: '' } });
  check('device remark can be cleared', r.status === 200 && !r.json?.device?.remark);
  r = await req('/api/devices/not_exist', { method: 'PATCH', body: { remark: 'x' } });
  check('device remark unknown device 404', r.status === 404, `status=${r.status}`);

  // 3. websocket
  const pc = await openWs('deviceId=pc');
  const dev = await openWs(`deviceId=${devId}`);
  await wait(150);
  r = await req('/api/state');
  check('pcOnline true with pc ws', r.json.pcOnline === true);
  check('device online in list', r.json.devices.find((d) => d.id === devId)?.online === true);
  check('devices broadcast on connect', pc.events.some((e) => e.type === 'devices'));
  r = await req(`/api/devices/${devId}`, { method: 'DELETE' });
  check('cannot delete online device', r.status === 409, `status=${r.status}`);

  // 4. upload with resume
  const payload = crypto.randomBytes(9 * 1024 * 1024 + 123);
  const uploadId = 'u_test' + crypto.randomBytes(4).toString('hex');
  r = await req('/api/upload/init', {
    method: 'POST',
    body: { uploadId, name: '测试 文件.bin', size: payload.length, mime: 'application/octet-stream', from: devId, to: 'pc' },
  });
  check('upload init offset 0', r.status === 200 && r.json.offset === 0 && !r.json.done);
  const chunk = 4 * 1024 * 1024;
  r = await req(`/api/upload/chunk?uploadId=${uploadId}&offset=0`, {
    method: 'PUT',
    body: payload.subarray(0, chunk),
    headers: { 'Content-Type': 'application/octet-stream' },
  });
  check('chunk 1 accepted', r.status === 200 && r.json.offset === chunk && !r.json.done, `offset=${r.json?.offset}`);
  r = await req(`/api/upload/chunk?uploadId=${uploadId}&offset=12345`, {
    method: 'PUT',
    body: payload.subarray(0, 10),
    headers: { 'Content-Type': 'application/octet-stream' },
  });
  check('wrong offset -> 409 with offset', r.status === 409 && r.json?.offset === chunk, `status=${r.status} offset=${r.json?.offset}`);
  r = await req('/api/upload/init', {
    method: 'POST',
    body: { uploadId, name: '测试 文件.bin', size: payload.length, mime: 'application/octet-stream', from: devId, to: 'pc' },
  });
  check('re-init resumes at offset', r.status === 200 && r.json.offset === chunk && !r.json.done, `offset=${r.json?.offset}`);
  r = await req(`/api/upload/chunk?uploadId=${uploadId}&offset=${chunk}`, {
    method: 'PUT',
    body: payload.subarray(chunk, 2 * chunk),
    headers: { 'Content-Type': 'application/octet-stream' },
  });
  check('chunk 2 accepted', r.status === 200 && r.json.offset === 2 * chunk && !r.json.done);
  check('upload progress broadcast', pc.events.some((e) => e.type === 'upload' && e.upload?.uploadId === uploadId));
  r = await req(`/api/upload/chunk?uploadId=${uploadId}&offset=${2 * chunk}`, {
    method: 'PUT',
    body: payload.subarray(2 * chunk),
    headers: { 'Content-Type': 'application/octet-stream' },
  });
  check('final chunk done', r.status === 200 && r.json.done === true, `status=${r.status}`);
  await wait(200);
  check('ws file event', pc.events.some((e) => e.type === 'file' && e.file?.name === '测试 文件.bin'));
  check('ws upload:done event', pc.events.some((e) => e.type === 'upload:done' && e.uploadId === uploadId));
  r = await req('/api/state');
  const file = r.json.files.find((f) => f.name === '测试 文件.bin');
  check('file in state with metadata', !!file && file.from === devId && file.to === 'pc' && file.size === payload.length && file.downloadedAt === null);
  check('storedName hidden from public file', file && !('storedName' in file));

  // 5. download / range / raw
  const dl = await req(`/api/files/${file.id}/download`, { raw: true });
  check('download full content matches', dl.status === 200 && dl.buf.equals(payload), `bytes=${dl.buf.length}`);
  check('download is attachment', (dl.headers.get('content-disposition') || '').includes('attachment'));
  await wait(100);
  r = await req('/api/state');
  check('downloadedAt marked after full download', r.json.files.find((f) => f.id === file.id)?.downloadedAt != null);
  check('ws file:updated event', pc.events.some((e) => e.type === 'file:updated' && e.file?.id === file.id));
  const rg = await req(`/api/files/${file.id}/raw`, { raw: true, headers: { Range: 'bytes=0-99' } });
  check('range request 206', rg.status === 206 && rg.buf.length === 100 && rg.buf.equals(payload.subarray(0, 100)), `status=${rg.status} len=${rg.buf.length}`);
  check('raw is inline', (rg.headers.get('content-disposition') || '').includes('inline'));

  // 6. send to all & delete
  r = await req('/api/upload/init', { method: 'POST', body: { uploadId: 'u_all' + crypto.randomBytes(3).toString('hex'), name: 'all.txt', size: 5, mime: 'text/plain', from: 'pc', to: 'all' } });
  check('pc->all upload init', r.status === 200);
  // delete file with disk
  const diskPath = path.join('D:/AICoding/LanDrop/data/files', file.storedName || '');
  r = await req(`/api/files/${file.id}?disk=1`, { method: 'DELETE' });
  check('delete file', r.status === 200 && r.json?.ok === true);
  await wait(150);
  r = await req('/api/state');
  check('file removed from state', !r.json.files.some((f) => f.id === file.id));
  check('ws file:deleted event', pc.events.some((e) => e.type === 'file:deleted' && e.id === file.id));
  const left = fs.readdirSync('D:/AICoding/LanDrop/data/files').filter((n) => n.includes('测试'));
  check('file removed from disk', left.length === 0, left.join(','));

  // 7. cancel upload
  const cancelId = 'u_cancel' + crypto.randomBytes(3).toString('hex');
  r = await req('/api/upload/init', { method: 'POST', body: { uploadId: cancelId, name: 'c.bin', size: 100, mime: 'application/octet-stream', from: devId, to: 'pc' } });
  r = await req(`/api/upload/${cancelId}`, { method: 'DELETE' });
  check('cancel upload', r.status === 200 && r.json?.ok === true);
  await wait(100);
  check('ws upload:cancel event', pc.events.some((e) => e.type === 'upload:cancel' && e.uploadId === cancelId));
  r = await req(`/api/upload/chunk?uploadId=${cancelId}&offset=0`, { method: 'PUT', body: Buffer.from('x'), headers: { 'Content-Type': 'application/octet-stream' } });
  check('chunk after cancel -> 404', r.status === 404, `status=${r.status}`);

  // 8. text messages
  r = await req('/api/text', { method: 'POST', body: { from: devId, to: 'pc', text: '你好 hello 123' } });
  check('send text', r.status === 200 && r.json?.message?.text === '你好 hello 123');
  const msgId = r.json.message.id;
  await wait(120);
  check('ws text event', pc.events.some((e) => e.type === 'text' && e.message?.id === msgId));
  r = await req('/api/state');
  check('text in state', r.json.messages.some((m) => m.id === msgId));
  r = await req(`/api/messages/${msgId}`, { method: 'DELETE' });
  check('delete text', r.status === 200);
  await wait(100);
  check('ws text:deleted event', pc.events.some((e) => e.type === 'text:deleted' && e.id === msgId));

  // 9. shared folder
  if (sharedRoot) {
    const shareDir = sharedRoot.path;
    fs.mkdirSync(path.join(shareDir, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(shareDir, 'hello.txt'), 'hello shared');
    fs.writeFileSync(path.join(shareDir, 'sub', 'nested.txt'), 'nested');
    r = await req(`/api/shared/list?root=${sharedRoot.id}&path=`);
    check('shared list root', r.status === 200 && r.json.entries.some((e) => e.name === 'hello.txt') && r.json.entries.some((e) => e.name === 'sub' && e.isDir), `entries=${r.json?.entries?.length}`);
    r = await req(`/api/shared/list?root=${sharedRoot.id}&path=sub`);
    check('shared list subdir', r.status === 200 && r.json.entries.some((e) => e.name === 'nested.txt'));
    r = await req(`/api/shared/list?root=${sharedRoot.id}&path=${encodeURIComponent('../../..')}`);
    check('shared traversal blocked', r.status === 400 || r.status === 403, `status=${r.status}`);
    r = await req(`/api/shared/download?root=${sharedRoot.id}&path=${encodeURIComponent('hello.txt')}`, { raw: true });
    check('shared download', r.status === 200 && r.buf.toString() === 'hello shared');
    r = await req(`/api/shared/download?root=${sharedRoot.id}&path=${encodeURIComponent('../../package.json')}`);
    check('shared download traversal blocked', r.status === 400 || r.status === 403 || r.status === 404, `status=${r.status}`);
    fs.rmSync(path.join(shareDir, 'sub'), { recursive: true, force: true });
    fs.rmSync(path.join(shareDir, 'hello.txt'), { force: true });
  } else {
    check('shared root exists', false, 'no shared folder');
  }

  // 10. qr
  r = await req('/api/qr?url=' + encodeURIComponent('http://192.168.18.133:8787'));
  check('qr data url', r.status === 200 && String(r.json?.dataUrl || '').startsWith('data:image/png;base64,'));

  // 11. PIN flow
  r = await req('/api/settings', {
    method: 'POST',
    body: {
      serverName: origState.name,
      sharedFolders: origState.sharedFolders.map((f) => ({ name: f.name, path: f.path })),
      requirePin: true,
      pin: '2468',
    },
  });
  check('enable pin', r.status === 200 && r.json?.requirePin === true);
  r = await req('/api/state');
  check('state 401 without pin', r.status === 401 && r.json?.code === 'PIN_REQUIRED', `status=${r.status}`);
  r = await req('/api/state', { headers: { 'x-pin': '2468' } });
  check('state 200 with pin header', r.status === 200);
  r = await req('/api/files');
  check('files 401 without pin', r.status === 401);
  r = await req('/api/files?pin=2468');
  check('files 200 with pin query', r.status === 200);
  // ws without pin rejected
  const badWs = await new Promise((resolve) => {
    const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws?deviceId=pc`);
    ws.on('close', (code) => resolve(code));
    ws.on('error', () => {});
  });
  check('ws without pin closed 4001', badWs === 4001, `code=${badWs}`);
  const pc2 = await openWs('deviceId=pc&pin=2468');
  check('ws with pin connects', pc2.ws.readyState === 1);
  // disable pin
  r = await req('/api/settings', {
    method: 'POST',
    headers: { 'x-pin': '2468' },
    body: {
      serverName: origState.name,
      sharedFolders: origState.sharedFolders.map((f) => ({ name: f.name, path: f.path })),
      requirePin: false,
    },
  });
  check('disable pin', r.status === 200 && r.json?.requirePin === false);
  r = await req('/api/state');
  check('state 200 after disable', r.status === 200);

  // 12. open-folder errors
  r = await req('/api/open-folder', { method: 'POST', body: { fileId: 'nope' } });
  check('open-folder unknown file 404', r.status === 404, `status=${r.status}`);

  // 12.5 send-local（桌面端资源管理器右键菜单发送本机文件）
  const localSrc = path.join(os.tmpdir(), `landrop-send-${Date.now()}.txt`);
  fs.writeFileSync(localSrc, 'hello from local');
  r = await req('/api/send-local', { method: 'POST', body: { paths: [localSrc], to: devId } });
  check(
    'send-local copies and broadcasts local file',
    r.status === 200 && r.json?.ok === true && r.json?.files?.length === 1 && r.json.files[0].from === 'pc' && r.json.files[0].to === devId,
    `status=${r.status} files=${r.json?.files?.length}`,
  );
  const localSent = r.json?.files?.[0];
  if (localSent) {
    const dl = await req(`/api/files/${localSent.id}/download`, { raw: true });
    check('send-local file content downloadable', dl.status === 200 && dl.buf.toString() === 'hello from local', `status=${dl.status}`);
    await req(`/api/files/${localSent.id}?disk=1`, { method: 'DELETE' });
  }
  r = await req('/api/send-local', { method: 'POST', body: { paths: [path.join(os.tmpdir(), `landrop-missing-${Date.now()}.txt`)], to: 'all' } });
  check('send-local reports missing file', r.status === 200 && r.json?.ok === false && r.json?.failed?.length === 1, `status=${r.status}`);
  r = await req('/api/send-local', { method: 'POST', body: { paths: [] } });
  check('send-local rejects empty paths', r.status === 400, `status=${r.status}`);
  try {
    fs.unlinkSync(localSrc);
  } catch {
    /* ignore */
  }

  pc.ws.close();
  dev.ws.close();
  pc2.ws.close();
  await wait(200);

  // 13. cleanup: delete test device (must be offline)
  r = await req(`/api/devices/${devId}`, { method: 'DELETE' });
  check('delete offline device', r.status === 200 && r.json?.ok === true, `status=${r.status}`);
  r = await req('/api/state');
  check('device removed from state', !r.json.devices.some((d) => d.id === devId));
  check(
    'test leftovers cleaned',
    !r.json.files.some((f) => f.name === '测试 文件.bin') && !r.json.messages.some((m) => m.text === '你好 hello 123'),
    `files=${r.json.files.length} msgs=${r.json.messages.length}`,
  );

  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    console.log('FAILED: ' + failed.map((f) => f.name).join(' | '));
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error('TEST ERROR', e);
  process.exitCode = 1;
});
