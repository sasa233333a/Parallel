# Parallel for Windows

从 [GitHub Releases](https://github.com/sasa233333a/Parallel/releases/latest) 下载安装包 `Parallel-Setup-x64.exe` 或名称含 `windows-x64` 的单文件版。需要 64 位 Windows、.NET Framework 4.8 和 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。本机已具备运行时就能离线首次启动。

## 本机日历

打开即可使用。网页资源随 EXE 一起分发，默认没有同步地址。安装目录为 `%LOCALAPPDATA%\Programs\ParallelOpen`，开始菜单快捷方式为 Parallel Open。单文件版和安装版共享当前用户的 `%LOCALAPPDATA%\ParallelOpen` 数据。移动 EXE 不会携带日程，换机器时请先在账户页导出 JSON。

关闭主窗口会保留托盘图标。单击图标打开计时抽屉，双击打开日历，右键菜单可以彻底退出。

## 接入自己的双人日历

按[自托管说明](../docs/hosting.md)部署站点。请只填写自己信任的站点，客户端将加载该站点提供的应用页面并允许它使用桌面功能。

从托盘退出后，在 PowerShell 里运行以下两行。将示例地址替换为自己的 HTTPS 根地址。单文件版请把第二行改为实际的 EXE 路径。

```powershell
$env:PARALLEL_SERVER_URL = 'https://calendar.example.org'
& "$env:LOCALAPPDATA\Programs\ParallelOpen\Parallel.exe"
```

该命令只在当前终端会话中设置地址。长期使用时，可在 Windows 的用户环境变量中添加 `PARALLEL_SERVER_URL`，在新会话中启动。仅回环地址可用 HTTP，例如 `http://127.0.0.1:8127`。地址不能包含用户名、密码、子路径、查询或片段。

要返回本机日历，请彻底退出，删除设置过的用户环境变量，并在当前终端执行以下命令。

```powershell
Remove-Item Env:PARALLEL_SERVER_URL -ErrorAction SilentlyContinue
& "$env:LOCALAPPDATA\Programs\ParallelOpen\Parallel.exe"
```

本机日历和每个独立站点分别保存数据。首次切换不会把原有记录上传到新站点。需要迁移时，先在原日历导出，再登录新站点导入。

## 更新

安装版在头像菜单中提供版本和更新设置。自动更新默认关闭，手动检查或开启自动更新后从本仓库的 GitHub Releases 下载。客户端验证更新清单签名及安装包 SHA-256。单文件版可直接下载新版替换。首版 EXE 未做 Windows Authenticode 签名，首次启动可能出现系统提示。可用 `Get-FileHash` 对照发布页的 `SHA256SUMS.txt`。

## 从源码构建

使用 Windows x64、PowerShell 7.4+、Node.js 24 和 .NET Framework 的 x64 编译器。在仓库根目录运行。脚本从 NuGet 获取指定版本的构建工具并核验摘要。

```powershell
npm ci --ignore-scripts
pwsh -File windows/build.ps1
pwsh -File windows/package.ps1
```

单文件程序输出到 `.local/windows/`，安装包输出到其中的 `installer-版本号` 子目录。只构建安装包时可省略单独运行 build.ps1。构建安装包会使用 Inno Setup，发布前请阅读[第三方声明](../THIRD_PARTY_NOTICES.md)。

普通构建无需发布密钥。自行分发修改版时，请更换应用标识、安装与数据目录、更新仓库和校验公钥，或关闭更新功能。仓库中的 `update-public.txt` 仅包含公钥。
