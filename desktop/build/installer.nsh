!macro customUnInstall
  ; 移除当前用户的资源管理器右键菜单（安装版首次启动时会自动注册）
  DeleteRegKey HKCU "Software\Classes\*\shell\LanDrop"
!macroend
