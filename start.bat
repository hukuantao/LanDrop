@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

rem 1) 优先使用已打包好的桌面版（免安装便携版 / 解包目录）
if exist "release\win-unpacked\LanDrop.exe" (
  echo [LanDrop] 正在启动桌面版...
  start "" "release\win-unpacked\LanDrop.exe"
  exit /b 0
)

rem 2) 开发模式：需要 Node.js + 已安装的 Electron 依赖
where node >nul 2>nul
if errorlevel 1 (
  echo [LanDrop] 未检测到 Node.js，请先安装 Node.js 20 或更高版本：https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo [LanDrop] 正在安装依赖（首次需要联网）...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [LanDrop] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

if not exist "web\dist\index.html" (
  echo [LanDrop] 首次启动，正在安装前端依赖并构建页面...
  call npm --prefix web install --no-audit --no-fund
  if errorlevel 1 (
    echo [LanDrop] 前端依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
  call npm --prefix web run build
  if errorlevel 1 (
    echo [LanDrop] 前端构建失败。
    pause
    exit /b 1
  )
)

echo [LanDrop] 正在启动桌面版...
call npm run desktop
if errorlevel 1 (
  echo.
  echo [LanDrop] 桌面版已退出。如果启动失败，可尝试打包：npm run desktop:build
  pause
)
