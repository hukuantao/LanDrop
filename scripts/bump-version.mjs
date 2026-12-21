// 版本号管理：node scripts/bump-version.mjs [patch|minor|major|x.y.z]
// 修改 package.json 的 version，并在 CHANGELOG.md 顶部追加一条新版本记录。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG_PATH = path.join(ROOT, 'package.json');
const CHANGELOG_PATH = path.join(ROOT, 'CHANGELOG.md');

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function parse(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v).trim());
  if (!m) throw new Error(`版本号格式不正确：${v}（应为 x.y.z）`);
  return m.slice(1).map(Number);
}

function nextVersion(current, kind) {
  if (/^\d+\.\d+\.\d+$/.test(kind)) return kind;
  const [major, minor, patch] = parse(current);
  switch (kind) {
    case 'major':
      return `${major + 1}.0.0`;
    case 'minor':
      return `${major}.${minor + 1}.0`;
    case 'patch':
      return `${major}.${minor}.${patch + 1}`;
    default:
      throw new Error(`未知的版本类型：${kind}（可用 patch / minor / major / x.y.z）`);
  }
}

function addChangelog(version) {
  let text = '';
  try {
    text = fs.readFileSync(CHANGELOG_PATH, 'utf8');
  } catch {
    text = '# 更新日志\n\n';
  }
  if (new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\]`, 'm').test(text)) return;
  const entry = `## [${version}] - ${today()}\n\n- 待补充更新说明\n\n`;
  const header = '# 更新日志';
  if (text.startsWith(header)) {
    const rest = text.slice(header.length).replace(/^\s+/, '');
    text = `${header}\n\n${entry}${rest}`;
  } else {
    text = `${header}\n\n${entry}${text}`;
  }
  fs.writeFileSync(CHANGELOG_PATH, text);
}

export function bumpVersion(kind = 'patch') {
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
  const from = pkg.version;
  const to = nextVersion(from, kind);
  if (to === from) throw new Error(`新版本号与当前版本相同：${from}`);
  pkg.version = to;
  fs.writeFileSync(PKG_PATH, JSON.stringify(pkg, null, 2) + '\n');
  addChangelog(to);
  return { from, to };
}

// 作为命令行直接运行时
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const kind = process.argv[2] || 'patch';
    const { from, to } = bumpVersion(kind);
    console.log(`版本号已更新：${from} → ${to}`);
    console.log('请编辑 CHANGELOG.md 填写更新说明，然后运行 npm run release 发布。');
  } catch (e) {
    console.error(String(e?.message || e));
    process.exit(1);
  }
}
