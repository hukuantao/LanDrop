# 更新日志

所有重要变更都记录在此文件中。版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)（SemVer）。

## [1.0.0] - 2026-12-21

- Windows 桌面端（Electron）：安装版 / 免安装便携版，托盘常驻、关闭到托盘、应用内退出
- 手机网页端：扫码连接、文件上传下载、文字消息、共享文件夹浏览
- 局域网服务：文件收发、WebSocket 实时同步、访问密码、共享文件夹管理
- 版本管理与发布：`version:bump` 升级版本号并写入 CHANGELOG，`release` 一键提交、打 tag 并发布到 GitHub Releases
- 自动更新：基于 electron-updater，启动后自动检查并下载新版本，退出时自动安装；设置页与托盘菜单支持手动检查与重启安装
