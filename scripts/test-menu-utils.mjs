// 右键菜单纯逻辑单测：菜单操作列表、命令行解析、以及模拟注册表状态（避免“死菜单”）
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const m = require('../desktop/menu-utils.cjs');

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name} — ${err.message}`);
  }
}

const EXE = 'C:\\Users\\me\\AppData\\Local\\Programs\\LanDrop\\LanDrop.exe';

/** 模拟注册表：keys 里每个键是一个 values 对象（'' 表示默认值），另有子键集合 */
function makeRegistry() {
  const keys = new Map();
  const ensure = (k) => {
    if (!keys.has(k)) keys.set(k, {});
    return keys.get(k);
  };
  return {
    keys,
    apply(ops) {
      for (const op of ops) {
        switch (op.op) {
          case 'deleteKey': {
            const prefix = `${op.key}\\`;
            keys.delete(op.key);
            for (const k of [...keys.keys()]) if (k === op.key || k.startsWith(prefix)) keys.delete(k);
            break;
          }
          case 'deleteValue': {
            const v = keys.get(op.key);
            if (v) delete v[op.name];
            break;
          }
          case 'deleteDefault': {
            const v = keys.get(op.key);
            if (v) delete v[''];
            break;
          }
          case 'setEmpty':
            ensure(op.key)[op.name] = '';
            break;
          case 'setValue':
            ensure(op.key)[op.name ?? ''] = op.data;
            break;
          default:
            throw new Error(`unknown op ${op.op}`);
        }
      }
    },
  };
}

const KEY = m.MENU_KEY;

check('普通菜单项：默认值+MUIVerb+command，且无 SubCommands/shell', () => {
  const reg = makeRegistry();
  reg.apply(m.buildPlainMenuOps(KEY, EXE, m.MENU_LABEL));
  const parent = reg.keys.get(KEY);
  assert.equal(parent[''], m.MENU_LABEL);
  assert.equal(parent.MUIVerb, m.MENU_LABEL);
  assert.equal(parent.SubCommands, undefined);
  assert.equal(reg.keys.has(`${KEY}\\shell`), false);
  assert.equal(reg.keys.get(`${KEY}\\command`)[''], `"${EXE}" --send "%1"`);
});

check('级联菜单：父项无默认值、无 command、无 SubCommands，子项在 ExtendedSubCommandsKey\\Shell 下', () => {
  const reg = makeRegistry();
  const devices = [
    { id: 'd_abc', name: '小米 14', remark: '我的手机', ip: '192.168.1.20' },
    { id: 'd_def', name: 'Pixel 8', ip: '' },
  ];
  reg.apply(m.buildCascadeMenuOps(KEY, EXE, devices));
  const parent = reg.keys.get(KEY);
  assert.equal(parent[''], undefined, '级联父项不能有默认值');
  assert.equal(reg.keys.has(`${KEY}\\command`), false, '级联父项不能有 command 子键');
  assert.equal(parent.SubCommands, undefined, '旧 SubCommands 值必须清掉');
  assert.equal(parent.MUIVerb, m.MENU_LABEL);
  assert.equal(parent['ExtendedSubCommandsKey'], '*\\shell\\LanDrop\\ExtendedSubCommandsKey');
  const shell = `${KEY}\\ExtendedSubCommandsKey\\Shell`;
  assert.equal(reg.keys.has(`${KEY}\\shell`), false, '旧版 shell 子键必须清掉');
  const allKey = `${shell}\\all`;
  assert.equal(reg.keys.get(allKey)[''], undefined, '子项默认值不设，显示名用 MUIVerb');
  assert.equal(reg.keys.get(allKey).MUIVerb, '全部在线设备');
  assert.equal(reg.keys.get(`${allKey}\\command`)[''], `"${EXE}" --send "%1"`);
  const dev1 = `${shell}\\dev_d_abc`;
  assert.equal(reg.keys.get(dev1).MUIVerb, '我的手机 (192.168.1.20)');
  assert.equal(reg.keys.get(`${dev1}\\command`)[''], `"${EXE}" --send-to "d_abc" --send "%1"`);
  const dev2 = `${shell}\\dev_d_def`;
  assert.equal(reg.keys.get(dev2).MUIVerb, 'Pixel 8');
  assert.equal(reg.keys.get(`${dev2}\\command`)[''], `"${EXE}" --send-to "d_def" --send "%1"`);
});

check('从 v1.2.1 的错误布局切到新级联：清掉 SubCommands 值与 shell 子键', () => {
  const reg = makeRegistry();
  // 模拟 v1.2.1 写入的布局
  reg.keys.set(KEY, { '': undefined, MUIVerb: m.MENU_LABEL, SubCommands: '' });
  reg.keys.set(`${KEY}\\shell\\all`, { '': '全部在线设备', MUIVerb: '全部在线设备' });
  reg.keys.set(`${KEY}\\shell\\all\\command`, { '': `"${EXE}" --send "%1"` });
  reg.apply(m.buildCascadeMenuOps(KEY, EXE, [{ id: 'd_abc', name: '手机', ip: '1.2.3.4' }]));
  const parent = reg.keys.get(KEY);
  assert.equal(parent.SubCommands, undefined);
  assert.equal(reg.keys.has(`${KEY}\\shell`), false);
  assert.equal(reg.keys.get(`${KEY}\\ExtendedSubCommandsKey\\Shell\\all\\command`)[''], `"${EXE}" --send "%1"`);
});

check('从级联切回普通：清掉 ExtendedSubCommandsKey、shell 与 SubCommands，恢复默认值与 command', () => {
  const reg = makeRegistry();
  reg.apply(m.buildCascadeMenuOps(KEY, EXE, [{ id: 'd_abc', name: '手机', ip: '1.2.3.4' }]));
  reg.apply(m.buildPlainMenuOps(KEY, EXE, m.MENU_LABEL));
  const parent = reg.keys.get(KEY);
  assert.equal(parent[''], m.MENU_LABEL);
  assert.equal(parent.SubCommands, undefined);
  assert.equal(parent.ExtendedSubCommandsKey, undefined);
  assert.equal(reg.keys.has(`${KEY}\\shell`), false);
  assert.equal(reg.keys.has(`${KEY}\\ExtendedSubCommandsKey`), false);
  assert.equal(reg.keys.get(`${KEY}\\command`)[''], `"${EXE}" --send "%1"`);
});

check('从普通切到级联：默认值与旧 command 被清掉', () => {
  const reg = makeRegistry();
  reg.apply(m.buildPlainMenuOps(KEY, EXE, m.MENU_LABEL));
  reg.apply(m.buildCascadeMenuOps(KEY, EXE, [{ id: 'd_abc', name: '手机', ip: '1.2.3.4' }]));
  const parent = reg.keys.get(KEY);
  assert.equal(parent[''], undefined);
  assert.equal(parent.SubCommands, undefined);
  assert.equal(reg.keys.has(`${KEY}\\command`), false);
});

check('sanitizeMenuLabel 去掉引号/控制字符并截断', () => {
  assert.equal(m.sanitizeMenuLabel('  a"b\tc\n  d  '), 'abc d');
  assert.equal(m.sanitizeMenuLabel('x'.repeat(100)).length, 48);
  assert.equal(m.sanitizeMenuLabel(''), '手机');
});

check('extractSendPaths 解析 --send / --send= / 多文件 / 跳过 argv[0]', () => {
  assert.deepEqual(m.extractSendPaths([EXE, '--send', 'D:\\a b.txt']), ['D:\\a b.txt']);
  assert.deepEqual(m.extractSendPaths([EXE, '--send', 'a.txt', 'b.txt', '--other']), ['a.txt', 'b.txt']);
  assert.deepEqual(m.extractSendPaths([EXE, '--send=c.txt']), ['c.txt']);
  assert.deepEqual(m.extractSendPaths(['--send', 'x.txt']), ['x.txt'], 'second-instance 的 argv 可能不含 exe 路径');
  assert.deepEqual(m.extractSendPaths([EXE]), []);
  assert.deepEqual(m.extractSendPaths([EXE, '--send-to', 'd_abc123', '--send', 'D:\\a b.txt']), ['D:\\a b.txt']);
});

check('extractSendTarget 解析 --send-to 并拒绝非法值', () => {
  assert.equal(m.extractSendTarget([EXE, '--send-to', 'd_abc123', '--send', 'a.txt']), 'd_abc123');
  assert.equal(m.extractSendTarget([EXE, '--send-to=d_xyz', '--send', 'a.txt']), 'd_xyz');
  assert.equal(m.extractSendTarget(['--send-to', 'd_abc123', '--send', 'a.txt']), 'd_abc123', '无 exe 路径时也能解析');
  assert.equal(m.extractSendTarget([EXE, '--send-to', 'pc', '--send', 'a.txt']), '');
  assert.equal(m.extractSendTarget([EXE, '--send-to', 'all', '--send', 'a.txt']), '');
  assert.equal(m.extractSendTarget([EXE, '--send-to', 'a b', '--send', 'a.txt']), '');
  assert.equal(m.extractSendTarget([EXE, '--send', 'a.txt']), '');
});

check('menuSnapshot 随设备名/备注/IP 变化', () => {
  const a = [{ id: 'd_1', name: '手机', remark: '', ip: '1.1.1.1' }];
  const b = [{ id: 'd_1', name: '手机', remark: '新备注', ip: '1.1.1.1' }];
  const c = [{ id: 'd_1', name: '手机', remark: '', ip: '1.1.1.2' }];
  assert.notEqual(m.menuSnapshot(a), m.menuSnapshot(b));
  assert.notEqual(m.menuSnapshot(a), m.menuSnapshot(c));
  assert.equal(m.menuSnapshot(a), m.menuSnapshot([{ ...a[0] }]));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
