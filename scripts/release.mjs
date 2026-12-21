// 一键发布：node scripts/release.mjs [patch|minor|major|x.y.z]
// 1. （可选）升级版本号并写入 CHANGELOG.md
// 2. 提交改动、打 git tag、推送到 GitHub
// 3. 构建前端并打包 Windows 安装包
// 4. 用 electron-builder 发布到 GitHub Releases（上传安装包与 latest.yml）
import { execSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, bumpVersion } from './bump-version.mjs';

const pkgPath = path.join(ROOT, 'package.json');

function run(cmd, args, { env, allowFail } = {}) {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32' && (cmd === 'npm' || /\.cmd$/i.test(cmd)),
    env: { ...process.env, ...env },
  });
  if (r.status !== 0 && !allowFail) {
    console.error(`\n命令失败（退出码 ${r.status}）：${cmd} ${args.join(' ')}`);
    process.exit(r.status || 1);
  }
  return r;
}

// 优先用当前 Node 自带的 npm-cli.js，避免 Windows 上 PATH 里的 npm 垫片干扰
function runNpm(args) {
  const candidates = [
    process.env.npm_execpath && /npm-cli\.js$/i.test(process.env.npm_execpath) ? process.env.npm_execpath : '',
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].filter(Boolean);
  for (const cli of candidates) {
    if (fs.existsSync(cli)) return run(process.execPath, [cli, ...args]);
  }
  return run('npm', args);
}

function git(args, opts) {
  return run('git', args, opts);
}

function gitOut(args) {
  try {
    return execSync(`git ${args.join(' ')}`, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

/** 从 CHANGELOG.md 取当前版本的更新说明，作为 GitHub Release 的正文 */
function releaseNotesFor(version) {
  try {
    const text = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
    const lines = text.split(/\r?\n/);
    const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
    if (start < 0) return '';
    const out = [];
    for (let i = start + 1; i < lines.length; i++) {
      if (/^## \[/.test(lines[i])) break;
      out.push(lines[i]);
    }
    const body = out.join('\n').trim();
    return body && body !== '- 待补充更新说明' ? body : '';
  } catch {
    return '';
  }
}

function main() {
  const arg = process.argv[2];

  // 是否在 git 仓库中
  if (!fs.existsSync(path.join(ROOT, '.git'))) {
    console.error('当前目录不是 git 仓库，请先初始化并关联 GitHub 远程仓库。');
    process.exit(1);
  }
  // 未配置 git 凭据助手时，尝试用 gh 登录态让 git push 免密
  if (!gitOut(['config', '--get', 'credential.helper']) && !gitOut(['config', '--get', 'credential.https://github.com.helper'])) {
    try {
      execSync('gh auth setup-git', { cwd: ROOT, stdio: 'ignore' });
    } catch {
      /* 忽略：用户可自行配置凭据或使用 SSH */
    }
  }

  // 1. 版本号
  if (arg) {
    const { from, to } = bumpVersion(arg);
    console.log(`版本号已更新：${from} → ${to}`);
  }
  const version = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
  const tag = `v${version}`;

  // 2. 提交改动并打 tag
  const dirty = gitOut(['status', '--porcelain']);
  if (dirty) {
    git(['add', '-A']);
    git(['commit', '-m', `chore(release): ${tag}`]);
  } else {
    console.log('工作区干净，跳过提交。');
  }
  if (gitOut(['tag', '--list', tag])) {
    console.log(`tag ${tag} 已存在，跳过创建。`);
  } else {
    git(['tag', '-a', tag, '-m', `LanDrop ${tag}`]);
  }
  // 推送当前分支与 tag
  git(['push', 'origin', 'HEAD']);
  git(['push', 'origin', tag]);

  // 3. 构建前端
  runNpm(['--prefix', 'web', 'run', 'build']);

  // 4. 取 GitHub Token 并发布
  let token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  if (!token) {
    try {
      token = execSync('gh auth token', { cwd: ROOT, encoding: 'utf8' }).trim();
    } catch {
      /* ignore */
    }
  }
  if (!token) {
    console.error('未找到 GitHub Token：请设置环境变量 GH_TOKEN，或先执行 gh auth login。');
    process.exit(1);
  }

  // 先用 --publish never 完成本地打包，再由脚本统一创建 Release 并上传附件。
  // electron-builder 会为 nsis / portable 两个目标各发布一次，容易并发创建出重复 Release
  // 或因 already_exists 报 422；交给脚本上传可以彻底避免这个问题。
  const builderCli = path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js');
  const r = run(process.execPath, [builderCli, '--win', '--publish', 'never'], {
    env: { GH_TOKEN: token },
  });
  if (r.status !== 0) process.exit(r.status || 1);

  const repo = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).repository?.url || '';
  const m = /github\.com[/:]([^/]+)\/([^/.]+)/.exec(repo);
  if (m) {
    const apiEnv = { ...process.env, GH_TOKEN: token };
    try {
      // 保证 latest.yml 与本次安装包一致（electron-builder 在 --publish never 时可能不更新它）
      const setupName = `LanDrop-Setup-${version}.exe`;
      const setupPath = path.join(ROOT, 'release', setupName);
      if (fs.existsSync(setupPath)) {
        const buf = fs.readFileSync(setupPath);
        const sha = crypto.createHash('sha512').update(buf).digest('base64');
        const yml = `version: ${version}\nfiles:\n  - url: ${setupName}\n    sha512: ${sha}\n    size: ${buf.length}\npath: ${setupName}\nsha512: ${sha}\nreleaseDate: '${new Date().toISOString()}'\n`;
        fs.writeFileSync(path.join(ROOT, 'release', 'latest.yml'), yml);
      }

      // 创建（或复用）Release
      let exists = true;
      try {
        execSync(`gh release view ${tag} --repo ${m[1]}/${m[2]}`, { env: apiEnv, stdio: 'ignore' });
      } catch {
        exists = false;
      }
      if (!exists) {
        execSync(`gh release create ${tag} --repo ${m[1]}/${m[2]} --title "LanDrop ${tag}" --generate-notes`, { env: apiEnv, stdio: 'inherit' });
      }
      // 用 CHANGELOG 里本版本的说明覆盖自动生成的 Release 正文
      const notes = releaseNotesFor(version);
      if (notes) {
        const notesFile = path.join(ROOT, 'release', `.notes-${tag}.md`);
        fs.mkdirSync(path.dirname(notesFile), { recursive: true });
        fs.writeFileSync(notesFile, `${notes}\n`);
        execSync(`gh release edit ${tag} --repo ${m[1]}/${m[2]} --notes-file "${notesFile}"`, { env: apiEnv, stdio: 'inherit' });
      }

      // 上传本次产物（覆盖同名附件）
      const uploadFiles = [
        'latest.yml',
        setupName,
        `${setupName}.blockmap`,
        `LanDrop-${version}-portable.exe`,
      ]
        .map((f) => path.join('release', f))
        .filter((f) => fs.existsSync(path.join(ROOT, f)));
      if (uploadFiles.length) {
        execSync(`gh release upload ${tag} ${uploadFiles.map((f) => `"${f}"`).join(' ')} --clobber --repo ${m[1]}/${m[2]}`, { env: apiEnv, stdio: 'inherit' });
      }

      // 如果仍存在同名 tag 的重复 Release，保留附件最多的一条并删除其余
      const list = JSON.parse(execSync(`gh api "repos/${m[1]}/${m[2]}/releases?per_page=100"`, { encoding: 'utf8', env: apiEnv }));
      const rels = list.filter((x) => x.tag_name === tag).sort((a, b) => b.assets.length - a.assets.length);
      if (rels.length) {
        const keep = rels[0];
        for (const dup of rels.slice(1)) {
          execSync(`gh api -X DELETE "repos/${m[1]}/${m[2]}/releases/${dup.id}"`, { env: apiEnv, stdio: 'ignore' });
          console.log(`已删除重复 Release #${dup.id}（附件：${dup.assets.map((a) => a.name).join(', ') || '无'}）`);
        }
        execSync(`gh api -X PATCH "repos/${m[1]}/${m[2]}/releases/${keep.id}" -f make_latest=true`, { env: apiEnv, stdio: 'ignore' });
      }
    } catch (err) {
      console.warn('发布 / 清理 Release 失败（不影响已发布的文件）：', err.message);
    }
    console.log(`\n发布完成：https://github.com/${m[1]}/${m[2]}/releases/tag/${tag}`);
  } else {
    console.log(`\n发布完成：${tag}`);
  }
}

main();
