import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..', '..');
export const DATA_DIR = process.env.LANDROP_DATA ? path.resolve(process.env.LANDROP_DATA) : path.join(ROOT_DIR, 'data');
export const FILES_DIR = path.join(DATA_DIR, 'files');
export const TMP_DIR = path.join(DATA_DIR, 'tmp');
export const SHARED_DIR = path.join(DATA_DIR, 'shared');
export const WEB_DIST = path.join(ROOT_DIR, 'web', 'dist');
export const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
export const META_PATH = path.join(DATA_DIR, 'meta.json');

function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    return String(pkg.version || '0.0.0');
  } catch {
    return '0.0.0';
  }
}
export const VERSION = readVersion();

for (const d of [DATA_DIR, FILES_DIR, TMP_DIR, SHARED_DIR]) fs.mkdirSync(d, { recursive: true });

function rid(prefix) {
  return prefix + crypto.randomBytes(5).toString('hex');
}

function defaultConfig() {
  const sharedFolders = [];
  try {
    const downloads = path.join(os.homedir(), 'Downloads');
    if (fs.statSync(downloads).isDirectory()) sharedFolders.push({ id: rid('s_'), name: '下载', path: downloads });
  } catch {
    /* 没有下载目录则跳过 */
  }
  sharedFolders.push({ id: rid('s_'), name: '共享', path: SHARED_DIR });
  return {
    port: 8787,
    serverName: 'LanDrop',
    requirePin: false,
    pin: '',
    sharedFolders,
  };
}

function loadConfig() {
  const def = defaultConfig();
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      const merged = { ...def, ...parsed };
      if (!Array.isArray(merged.sharedFolders)) merged.sharedFolders = def.sharedFolders;
      if (typeof merged.requirePin !== 'boolean') merged.requirePin = false;
      return merged;
    }
  } catch (e) {
    console.error('[config] 读取 config.json 失败，使用默认配置：', e.message);
  }
  return def;
}

export const config = loadConfig();

export function saveConfig() {
  try {
    const tmp = CONFIG_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2));
    fs.renameSync(tmp, CONFIG_PATH);
  } catch (e) {
    console.error('[config] 保存 config.json 失败：', e.message);
  }
}

if (!fs.existsSync(CONFIG_PATH)) saveConfig();
