'use strict';

/**
 * 资源管理器右键菜单的纯逻辑（不依赖 Electron / 注册表），便于在 Node 中单测。
 * 注册表写入由 desktop/main.cjs 执行，本模块只生成操作列表。
 */

const MENU_KEY = 'HKCU\\Software\\Classes\\*\\shell\\LanDrop';
const MENU_SHELL = `${MENU_KEY}\\shell`;
const MENU_LABEL = '使用 LanDrop 发送到手机';

function deviceDisplayName(d) {
  return String(d?.remark || d?.name || '手机');
}

function sanitizeMenuLabel(text) {
  return String(text || '').replace(/[\u0000-\u001f\u007f"]/g, '').replace(/\s+/g, ' ').trim().slice(0, 48) || '手机';
}

function menuSnapshot(devices) {
  return JSON.stringify(devices.map((d) => [d.id, deviceDisplayName(d), d.ip || '']));
}

/**
 * 普通单条菜单项（v1.1.0 的形态）：父项默认值即命令名，command 子键里是 `--send "%1"`。
 */
function buildPlainMenuOps(key, exe, label) {
  return [
    { op: 'deleteValue', key, name: 'SubCommands' },
    { op: 'deleteKey', key: `${key}\\shell` },
    { op: 'deleteKey', key: `${key}\\command` },
    { op: 'setValue', key, name: null, data: label },
    { op: 'setValue', key, name: 'MUIVerb', data: label },
    { op: 'setValue', key: `${key}\\command`, name: null, data: `"${exe}" --send "%1"` },
  ];
}

/**
 * 静态级联子菜单：
 * - 父项不能有默认值（官方文档要求级联父项 Default 为空），只保留 MUIVerb；
 * - SubCommands 为空 REG_SZ（由 main.cjs 用 .reg 导入写入，避免 reg.exe 解析 /d "" 的问题）；
 * - 子项放在 shell 子键下：shell\all（全部在线设备）与 shell\dev_<id>（指定设备）。
 */
function buildCascadeMenuOps(key, exe, devices) {
  const shell = `${key}\\shell`;
  const ops = [
    { op: 'deleteKey', key: `${key}\\command` },
    { op: 'deleteKey', key: shell },
    { op: 'deleteDefault', key },
    { op: 'setEmpty', key, name: 'SubCommands' },
  ];
  const allKey = `${shell}\\all`;
  ops.push(
    { op: 'setValue', key: allKey, name: null, data: '全部在线设备' },
    { op: 'setValue', key: allKey, name: 'MUIVerb', data: '全部在线设备' },
    { op: 'setValue', key: `${allKey}\\command`, name: null, data: `"${exe}" --send "%1"` },
  );
  for (const d of devices) {
    const label = sanitizeMenuLabel(`${deviceDisplayName(d)}${d.ip ? ` (${d.ip})` : ''}`);
    const k = `${shell}\\dev_${d.id}`;
    ops.push(
      { op: 'setValue', key: k, name: null, data: label },
      { op: 'setValue', key: k, name: 'MUIVerb', data: label },
      { op: 'setValue', key: `${k}\\command`, name: null, data: `"${exe}" --send-to "${d.id}" --send "%1"` },
    );
  }
  return ops;
}

/** 从命令行参数中提取 `--send` 后面的文件路径 */
function extractSendPaths(argv) {
  const args = Array.isArray(argv) ? argv.slice(1) : [];
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = String(args[i]);
    if (a === '--send') {
      for (let j = i + 1; j < args.length; j++) {
        const p = String(args[j]);
        if (p.startsWith('--')) break;
        if (p) out.push(p);
      }
      break;
    }
    if (a.startsWith('--send=')) {
      const p = a.slice('--send='.length);
      if (p) out.push(p);
    }
  }
  return out;
}

/** 从命令行参数中提取 `--send-to` 指定的设备 ID */
function extractSendTarget(argv) {
  const args = Array.isArray(argv) ? argv.slice(1) : [];
  for (let i = 0; i < args.length; i++) {
    const a = String(args[i]);
    let v = '';
    if (a === '--send-to') v = String(args[i + 1] || '');
    else if (a.startsWith('--send-to=')) v = a.slice('--send-to='.length);
    else continue;
    v = v.trim();
    return /^[A-Za-z0-9_-]{1,64}$/.test(v) && v !== 'pc' && v !== 'all' ? v : '';
  }
  return '';
}

module.exports = {
  MENU_KEY,
  MENU_SHELL,
  MENU_LABEL,
  deviceDisplayName,
  sanitizeMenuLabel,
  menuSnapshot,
  buildPlainMenuOps,
  buildCascadeMenuOps,
  extractSendPaths,
  extractSendTarget,
};
