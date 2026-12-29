# Parallel 的 Apple 平台试验版

0.4.0（4）可在「日历显示」选择经典、自嘲熊或咖波计时器，计时显示精确到秒。见[试用包安装说明](INSTALL.md)。

延续 0.2.0 的交互，在计划和实际记录中统一使用本地年月日和 24 小时时间。点按数值打开系统选择器。软键盘出现时可在标题和操作按钮之间滚动，横屏小窗口的操作按钮位于右侧。Mac 使用透明标题栏，保留系统三键、拖动区域和窗口名称。

这个分支复用日历、待办、计时、标签和复盘。首次启动只载入 App 内的资源，生成三项示例计划和一项待办。示例可编辑、删除，日历清空后不会重新填充。每台设备各自保存，登录、配对、服务器选择、在线更新和同步均未启用。

## 试用

1. 打开 Parallel，点击日期两侧的箭头换日。点击加号创建计划，点开时间块可以改名、改时间或删除。
2. 点击播放键开始计时，暂停后可退出并重新打开。点继续，再点停止，选择关联计划或「其他事项」，填入名称并保存记录。
3. 打开「复盘」查看今天的记录和标签分布，输入复盘笔记。宽屏直接显示右侧复盘。保存后的日程和笔记存在本机。
4. 在「日历显示」切换浅色、深色或跟随系统，可调文字大小和时间刻度。iPhone 和窄窗口使用底栏。iPad 常规宽度使用左侧月历导航，宽屏同时显示待办、日程与计时复盘。

## iPhone 和 iPad

需要安装 Xcode 和 iOS 模拟器运行时的 Mac，以及 Node.js 24。以下命令均在仓库根目录执行。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build:ios
python3 ios/ci/accept.py
```

也可在生成资源后打开 `ios/Native/Parallel.xcodeproj`，选中 Parallel scheme 和 iPhone 或 iPad 模拟器运行。iOS 17.5 起支持。脚本创建临时设备，运行完即清理本次创建的设备，截图写入 `.local/ios-simulator/`。模拟器包不能直接安装到手机或平板。真机需另外在 Xcode 配置自己的签名。

验收脚本通过 `xcodebuild` 开启仅模拟器可编译的 `CALENDAR_CHECKS` 检查，使用 `simctl` 安装、启动、截屏和结束进程。测试在真实 WKWebView 内点击控件和填写表单，通过 XCUITest 旋转设备，在独立进程间读取模拟器中已保存的文件核对结果。默认的 Xcode 运行和真机编译均不含这个驱动。工程另附手动可选的表单 XCUITest，用于系统键盘和辅助功能测试。

## macOS

Apple Silicon 和 Intel 通用包，macOS 14.5 及以上。将测试压缩包解压后运行 Parallel.app。试验包使用 arm64 链接器的本机签名，无开发者身份签名或公证。系统可能阻止下载的 App 运行，可在自己的 Mac 上从审核过的源码构建。先执行上面的依赖安装和 `npm run build:ios`，然后运行下列命令。

```sh
python3 ios/Mac/build.py
```

生成 `.local/mac/Parallel-macOS-universal.zip`。添加 `--test` 会在临时目录中用模拟数据启动同一程序两次，检查窗口缩放、关窗重开、编辑、计时、复盘和冷启动恢复。验收由 AppKit 操作窗口，通过 WKWebView 内的 DOM 操作现有日历。测试只截取自身窗口。文件名以 window 开头的图含标题栏，以 web 开头的图只含 WebKit 内容。

使用 ⌘N 新建、⌘T 回今天、⌘1 到 ⌘4 切换视图、⌘, 打开显示设置、⌘W 关窗、⌘0 重开窗口。关窗后可从程序坞重开，⌘Q 完全退出。

## 本地检查

`npm run qa:ios` 会重新打包、检查工程和圆角，并通过 Python Playwright 驱动无头 Chrome。需预先安装 Python、Playwright 和 Chrome。浏览器截图和布局测量位于 `.local/browser/`。浏览器测试用模拟的安全区、键盘和存储桥，单独核对保存失败、空日历和进程重启。

`ios/Native` 是 UIKit 通用工程，`ios/Mac` 是独立 AppKit 工程，二者仅需要构建生成的 Web 文件和图标。离线适配和构建入口在 `ios/Pilot`。原生宿主只读取随包文件、拦截网络，页面用 CSP 禁止联网。重启测试使用这一隔离策略，运行器自身保持联网。只有显式加上 `#preview` 的本地文件才支持模拟浏览器存储。

本分支的 Actions 只监听 `ios/apple-pilot-20261227` 的推送，使用标准 macOS 运行器、只读权限和超时限制。只记录模拟测试选定的截图、报告、Mac 压缩包、独立 Xcode 工程和未签名真机包，不上传原始设备目录或测试数据库。可通过以下命令在新的空目录中恢复证据并逐份验证长度与 SHA-256。

```sh
gh run view RUN_ID --log | python3 ios/ci/evidence.py --restore .local/results-RUN_ID
```
