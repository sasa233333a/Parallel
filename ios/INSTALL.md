# Parallel 0.4.0（4）Apple 离线试用版

每台设备单独保存日程、计时和复盘。首次启动带有可删除的示例。没有账号、配对、同步或自动更新。沿用 0.2.0 的存储位置和包标识。已有数据请先备份，不要卸载旧版或清除应用数据。

本版统一日程、表单与菜单圆角，Mac 日历延伸到窗口顶部并避让系统窗口按钮。

## Mac

下载名称含 macOS-universal 的 ZIP，解压后将 Parallel.app 放入「应用程序」，打开试用。支持 Apple Silicon 与 Intel，最低 macOS 14.5。未使用 Developer ID 签名，未经公证，系统可能阻止打开。遇到拦截请保留系统安全设置，可从本版本源码自行构建。

## iPhone 和 iPad

两者使用同一款 App，最低 iOS 或 iPadOS 17.5。推荐下载名称含 iOS-Xcode 的 ZIP，内含网页、图标和所需依赖，无需安装 Node.js。需要一台 Mac 和支持设备系统版本的 Xcode。

1. 解压，打开 Parallel.xcodeproj，在顶部选择 Parallel。只想体验界面时选 iPhone 或 iPad 模拟器，按 ⌘R。
2. 安装到自己的设备时，在 Xcode 设置的 Apple Accounts 中登录自己的 Apple 账户。选中左侧蓝色工程图标，在 TARGETS 下选择 Parallel，打开 Signing & Capabilities，勾选 Automatically manage signing，Team 选择自己的团队或 Personal Team。
3. 首次安装如默认的 local.parallel.pilot 不可用，改用属于自己的唯一 Bundle Identifier，例如 com.yourname.parallelpilot。覆盖更新需沿用原 Team 和 Bundle Identifier，换标识会使用另一份本地数据。
4. 连接并解锁设备，按系统提示信任 Mac 和启用开发者模式。选中该设备，按 ⌘R 构建并安装。免费 Personal Team 的描述文件有效期为 7 天，到期需重新构建安装。参见 [Apple 个人团队说明](https://developer.apple.com/help/account/basics/about-your-developer-account)。

名称含 unsigned 的 IPA 是供开发者核验的未签名 Release 真机包。没有证书或描述文件，不能直接安装。真机签名安装尚未实测。

## 试一下

点加号新建日程，轻点开始和结束值调整日期时间。点「日历显示」选择计时器皮肤。开始计时后暂停，退出并重新打开，继续计时，点停止并保存记录，在复盘中查看。
