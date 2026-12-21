import fs from 'node:fs';
import { META_PATH } from './config.js';

function emptyMeta() {
  return { devices: [], files: [], messages: [] };
}

function loadMeta() {
  try {
    if (fs.existsSync(META_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(META_PATH, 'utf8'));
      return { ...emptyMeta(), ...parsed };
    }
  } catch (e) {
    console.error('[store] 读取 meta.json 失败，已使用空数据：', e.message);
  }
  return emptyMeta();
}

export const meta = loadMeta();

let timer = null;

function writeNow() {
  try {
    const tmp = META_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(meta, null, 2));
    fs.renameSync(tmp, META_PATH);
  } catch (e) {
    console.error('[store] 保存 meta.json 失败：', e.message);
  }
}

/** 防抖保存（约 80ms 合并一次写入） */
export function saveMeta() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    writeNow();
  }, 80);
}

export function saveMetaNow() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  writeNow();
}

export function publicFile(f) {
  const { storedName, ...rest } = f;
  return rest;
}
