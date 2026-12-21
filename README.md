# LanDrop · 局域网快传

在同一个 Wi-Fi / 局域网内，让**电脑**和**安卓 / iPhone 手机**互相传文件、传文字。电脑端是一个 Windows 桌面应用（Electron），手机用浏览器扫码打开即可，无需安装 App、无需注册账号、不经过外网。

GitHub 仓库：<https://github.com/hukuantao/LanDrop> · 下载最新版：[Releases](https://github.com/hukuantao/LanDrop/releases)

![电脑端](screenshots/pc-inbox.png)
![手机端](screenshots/mobile-initial.png)

## 功能

- **手机 → 电脑**：选择文件 / 图片 / 视频 / 拍照，自动上传到电脑；4 MB 分片、断点续传、失败自动重试、可取消。
- **电脑 → 手机**：在电脑端把文件拖到设备卡片（或「全部设备」）上，手机「收件箱」里下载或预览。设备列表显示每台设备的 IP 与在线状态，可给设备改备注名，离线设备可一键移除。
- **右键发送到手机**：在资源管理器选中文件（可多选）→ 右键 →「使用 LanDrop 发送到手机」（Windows 11 在「显示更多选项」里）；菜单会列出「全部在线设备」和每台在线手机（备注名 / 名称 + IP），点哪台就直接发到哪台，无需再选文件或设备；仅安装版可用，可在设置页启用 / 移除。
- **共享文件夹**：在电脑上指定要共享的目录（默认：系统「下载」文件夹和 `data/shared`），手机端可以像文件管理器一样浏览、预览、下载。
- **文字消息**：电脑和手机之间互发文字、链接、验证码，一键复制。
- **实时同步**：基于 WebSocket，设备上下线、新文件、上传进度、文字消息实时刷新。
- **手机端适配**：自动识别手机浏览器并进入移动视图；可「添加到主屏幕」当 App 用；支持 PWA manifest 与图标。
- **可选访问密码（PIN）**：在设置里开启后，手机打开页面和所有接口、WebSocket 都需要输入密码。
- **局域网内直连**：所有文件只在本机与局域网设备之间传输，不经过任何服务器。

## 快速开始（Windows）

### 方式一：安装桌面版（推荐）

1. 从 [GitHub Releases](https://github.com/hukuantao/LanDrop/releases) 下载最新的安装包 `LanDrop-Setup-x.y.z.exe`（或免安装的 `LanDrop-x.y.z-portable.exe`），按提示安装并启动；也可以运行本地打包输出 `release/` 中的同名文件。
2. 启动后 LanDrop 会出现在窗口和系统托盘；点右上角 × 只会最小化到托盘，手机仍可继续访问，右键托盘图标选择「退出 LanDrop」才会真正退出。
3. 确保手机和电脑连在**同一个 Wi-Fi**（同一局域网）。
4. 在电脑端右上角点「手机扫码连接」，用手机相机 / 浏览器扫描二维码，或直接在手机浏览器输入窗口中显示的地址（例如 `http://192.168.18.133:8787`）。
5. 手机页面打开后：
   - 「发送」页：选文件、选图片/视频或拍照，自动上传到电脑；
   - 「收件箱」页：查看电脑发来的文件，可预览或下载；
   - 「共享」页：浏览电脑共享的文件夹；
   - 「文字」页：给电脑发文字。

### 方式二：源码运行 / 开发

1. 安装 [Node.js](https://nodejs.org/) 20 或更高版本。
2. 双击项目根目录的 **`start.bat`**：若已有打包产物会直接启动桌面版；否则首次会自动安装依赖、构建前端并启动 Electron 桌面端。
3. 也可以手动执行：

```bash
npm install                 # 安装服务端依赖与 Electron
npm --prefix web install    # 安装前端依赖
npm run build               # 构建前端到 web/dist
npm run desktop             # 启动桌面版（electron .）
npm run desktop:build       # 打包 Windows 安装包 / 便携版到 release/
```

### 命令行方式

```bash
npm start                   # 仅启动 Web 服务并打开浏览器（= node server/src/index.js --open）
npm run serve               # 只启动不打开浏览器
npm run dev:web             # 前端开发模式（Vite，自动代理 /api 与 /ws 到 8787）
```

环境变量：`PORT` 可覆盖端口（默认 8787）；`LANDROP_DATA` 可覆盖数据目录（默认 `./data`）。

## 版本管理与发布（GitHub）

版本号采用 SemVer（`主版本.次版本.修订号`），唯一来源是 `package.json` 的 `version`；服务端、桌面端与更新检查都读取它，`CHANGELOG.md` 记录每个版本的变更。

```bash
npm run version:bump            # 默认升级修订号（patch），支持 patch / minor / major / x.y.z
npm run version:bump -- minor   # 升级次版本号
npm run release                 # 提交改动 → 打 tag → 推送 → 构建前端 → 发布到 GitHub Releases
npm run release -- patch        # 先升级版本号再发布
npm run publish                 # 仅重新上传已有构建到 GitHub Releases
```

- 升级版本号时会在 `CHANGELOG.md` 顶部自动插入 `## [x.y.z] - 日期` 条目，发布前请补全更新说明。
- `npm run release` 需要 GitHub 登录（`gh auth login`）或环境变量 `GH_TOKEN`；流程为：升级版本号（可选）→ `git commit` + `git tag vX.Y.Z` → 推送分支与 tag → 重新构建前端 → electron-builder 打包并上传 GitHub Releases（安装包、便携版、`latest.yml`、blockmap）。
- 发布使用 `package.json` 中 `build.publish` 配置（`provider: github`，`owner: hukuantao`，`repo: LanDrop`），Release 为正式版（非草稿、非预发布）。
- 如果本机通过本地代理访问 GitHub 并提示 `unable to verify the first certificate`，可先安装代理的根证书，或临时以 `NODE_TLS_REJECT_UNAUTHORIZED=0 npm run release` 运行发布。

## 自动更新

桌面安装版内置 [electron-updater](https://www.electron.build/auto-update)，从 GitHub Releases 获取更新：

- **自动检查**：应用启动约 4 秒后检查一次，之后每 6 小时自动检查；发现新版本自动下载，下载完成后弹出系统通知。
- **自动安装**：已下载的更新会在退出应用时自动安装；也可在「设置 → 软件更新」点击「重启并安装」立即更新。
- **主动检查**：在「设置 → 软件更新」点击「检查更新」，或右键托盘图标 / 菜单栏「帮助 → 检查更新」。
- **状态显示**：设置页显示当前版本，以及检查中 / 下载进度 / 已是最新 / 更新失败等信息；托盘菜单会显示「正在下载」或「重启并安装 vX.Y.Z」。
- 更新源为本仓库 GitHub Releases 的最新正式版本；`latest.yml` 由发布流程自动生成，无需手工维护。
- 免安装便携版同样可以检查和下载更新，但便携版不会自动改写安装目录，建议使用安装版享受自动安装。

## 手机端（安卓 / iPhone）

- 直接用手机浏览器（Chrome / 系统浏览器 / Safari）打开电脑给出的地址即可，**不需要安装 APK**。
- 在手机浏览器菜单中选择「添加到主屏幕」，之后可以像 App 一样从桌面图标打开。
- 如果手机打不开：
  1. 确认手机和电脑在同一个 Wi-Fi（没有连到访客网络或开了 APN 流量）；
  2. 检查 Windows 防火墙是否放行了 LanDrop（首次启动弹出提示时选择「允许」；专用网络即可）；
  3. 电脑端如果装了 VMware / 虚拟机网卡，扫码弹窗里可以手动切换「网络地址」为 WLAN 的 IP；
  4. 确认手机和电脑不在同一个路由器的「AP 隔离」下。

## 数据与目录

```
LanDrop/
├─ start.bat               一键启动桌面版
├─ CHANGELOG.md            版本变更记录
├─ desktop/                桌面端（Electron 主进程、preload、图标）
│  ├─ main.cjs             主进程：启动内置服务、窗口、托盘、菜单、自动更新
│  └─ preload.cjs          向页面注入 window.landropDesktop（含更新接口）
├─ release/                打包输出（安装包 / 便携版 / 解包目录）
├─ server/src/             服务端（Express + ws）
│  ├─ app.js               startServer()：静态资源、端口（桌面端与命令行共用）
│  ├─ index.js             命令行入口
│  ├─ api.js               所有 HTTP 接口
│  ├─ ws.js                WebSocket 连接与广播
│  ├─ store.js             元数据（设备、文件、消息）持久化
│  ├─ config.js            配置读写（data/config.json）
│  └─ util.js              校验、文件名清洗、局域网地址、Content-Disposition
├─ web/                    前端（React + Vite + TypeScript）
│  ├─ src/App.tsx          入口：判断 PC / 手机视图、WebSocket、PIN 门禁
│  ├─ src/PcApp.tsx        电脑端界面
│  ├─ src/MobileApp.tsx    手机端界面
│  ├─ src/uploader.ts      分片上传管理器（断点续传、重试、取消）
│  └─ src/components/      图标、弹窗、二维码、预览、共享浏览器等
├─ data/                   运行时数据（可整体备份 / 删除）
│  ├─ config.json          端口、名称、共享文件夹、PIN
│  ├─ meta.json            设备、文件记录、文字消息
│  ├─ files/               电脑收到的文件（接收文件夹）
│  ├─ tmp/                 上传中的临时分片（启动时清空）
│  └─ shared/              默认共享目录「共享」
├─ scripts/
│  ├─ test-api.mjs         接口 + WebSocket 端到端测试（57 项）
│  ├─ ui-check.mjs         无头浏览器界面测试与截图
│  ├─ desktop-ui-check.mjs 桌面版界面（桌面标记 / 退出按钮）检查
│  ├─ bump-version.mjs     升级版本号并写入 CHANGELOG.md
│  └─ release.mjs          一键提交、打 tag、构建并发布到 GitHub Releases
└─ screenshots/            界面截图
```

## 设置说明（电脑端「设置」页）

- **服务名称**：显示在电脑端和手机端标题上的名字。
- **接收文件夹**：手机发来的文件保存在数据目录下的 `files` 子目录，可点「打开」在资源管理器里查看。桌面安装版的数据目录在 `%APPDATA%\LanDrop\data`（源码运行时为项目 `data/`），也可通过环境变量 `LANDROP_DATA` 迁移到别处。
- **共享文件夹**：添加或移除手机端可浏览的目录。默认共享系统「下载」文件夹和 `data/shared`；可添加任意本机目录，移除只取消共享、不删除文件。
- **访问密码**：开启后，手机首次打开需要输入密码；之后请求与 WebSocket 都需携带该 PIN。密码保存在 `data/config.json`，请勿把该项目直接暴露到公网。
- **软件更新**（仅桌面版）：显示当前版本与更新状态，可手动「检查更新」或「重启并安装」已下载的新版本。
- **右键发送到手机**（仅安装版）：启用后可在资源管理器右键任意文件直接发送到指定的在线手机（菜单自动列出当前在线设备，离线设备不会出现）；关闭后移除菜单项。

## 安全说明

- 服务默认监听 `0.0.0.0:8787`，只应在可信的家庭 / 办公局域网内使用。
- 开启 PIN 后，所有 `/api` 接口与 `/ws` 都需要 PIN；未带 PIN 的 WebSocket 会被关闭（4001）。
- 共享文件夹接口对路径做了规范化与越界校验，禁止 `..` 穿越；上传文件名会清洗非法字符并随机化存储名，下载时再还原原始文件名。
- 在界面里删除文件会同时删除磁盘上的文件（接口层面默认只移除记录，传 `disk=1` 才删磁盘文件）。

## 测试

```bash
npm test                  # 需要服务已启动在 http://127.0.0.1:8787
npm run ui-check          # 需要 playwright-core 与本地 Chromium headless shell，截图输出到 screenshots/
node scripts/desktop-ui-check.mjs   # 桌面版界面检查（同样需要服务已启动）
```

## 常见问题

- **端口被占用**：关闭占用 8787 的程序，或修改 `data/config.json` 中的 `port`（也可设环境变量 `PORT`）。
- **手机上传到一半断了**：重新选择同一文件会自动从已上传位置继续（断点续传），或直接重试队列中的任务。
- **手机看到的共享列表不是最新的**：点共享页右上角的「刷新」，列表会重新读取磁盘。
- **想换一个接收文件夹**：设置环境变量 `LANDROP_DATA` 指向新目录后启动，数据会整体存放到那里（旧文件不会自动迁移）。
- **右键菜单没出现**：Windows 11 的右键菜单需要点「显示更多选项」；若使用便携版则不注册菜单，请改用安装版并在「设置 → 右键发送到手机」中启用。
- **右键菜单里没有某台手机**：菜单只列出当前在线的设备；等手机连接后再试，或先发送一次以刷新设备状态。给设备改备注名后菜单会自动更新。
