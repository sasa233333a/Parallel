# Parallel

**两个人的日历，各自的时间线。** 把待办拖进日历，计时结束后关联计划。复盘按实际用时统计，暂停不会计入。两人可以共享标签、查看彼此的安排、邀请对方一起做一件事，也可以各自记录。

[下载 Windows 安装版](https://github.com/sasa233333a/Parallel/releases/latest/download/Parallel-Setup-x64.exe) · [全部下载](https://github.com/sasa233333a/Parallel/releases/latest) · [自托管](docs/hosting.md) · [Windows 使用与构建](windows/README.md)

![Parallel 双人日历与复盘，示例账户](docs/calendar.png)

## 选择用法

| 你想做什么 | 如何开始 | 数据放在哪里 |
| --- | --- | --- |
| 一个人离线用 | 下载 Windows 安装版或便携版，直接打开 | 当前 Windows 用户的本机日历 |
| 在浏览器里用 | 解压自托管包，在本机运行 `python start.py` | 未登录时保存在当前浏览器 |
| 和搭档同步 | 在自己的设备上部署一次，两人登录同一站点 | 自建站点的 SQLite 数据库及各设备上的离线缓存 |

项目没有预设公共日历服务器。Windows 版内置页面，首次使用无需联网或账号。需要双人同步时，再选择自己的站点。安装版的 GitHub 更新默认关闭，手动检查或开启自动更新时才会连接本仓库的发布渠道。

## 两个人如何连接

1. **部署者**按[自托管说明](docs/hosting.md)准备一个两人都能访问的 HTTPS 站点。Windows 1.1.0 起，打开左下角头像 → **双人同步**，输入站点地址，核对并确认连接。登录或创建账户后，选择 **邀请搭档** → **生成邀请链接** → **复制链接**。
2. **搭档**在自己的 Windows 客户端同一入口粘贴完整邀请链接，核对服务器地址后连接。手机浏览器可以直接打开链接。使用自己的账户登录或注册，确认邀请人后点 **确认加入**。
3. 配对完成即自动同步。无需单独开启开关。旧的本机日程不会自动上传，可从头像菜单导出后再导入。详见[切换与恢复](windows/README.md#切换与恢复)。

## 从源码启动

推荐 Node.js 24 和 Python 3.13。在 Python 虚拟环境中运行以下命令。

```sh
git clone https://github.com/sasa233333a/Parallel.git
cd Parallel
python -m pip install -r requirements.txt
npm ci --ignore-scripts
npm run build
python start.py
```

打开 [本机日历](http://127.0.0.1:8127/)。也可以在仓库根目录用 `docker compose up -d --build` 启动同一套网页和 API。两种启动方式选一种即可。

## 从记录到复盘

- **安排时间**。日、周、月、年四种视图。拖动空白处安排日程，拖时间块的上下沿调整起止时间。在过去的时段划一段可以直接补记。
- **随时计时**。在主窗口或 Windows 托盘开始、暂停、继续。结束时可以关联计划或单独命名。已关联的记录覆盖当天计划至少 80% 时，原计划收进实际记录卡，原始分段仍可编辑。
- **两个人一起用**。两人各自创建账号，一人从账户页发出邀请，另一人打开链接确认。双方能看到对方的计划和可见记录。待办、备注和复盘笔记留给本人。
- **离线与备份**。本地编辑先存入 IndexedDB，已登录设备重连后增量同步。遇到冲突可以选择保留哪一版。账户页支持导出和导入 JSON。
- **外观**。支持浅色、深色、跟随系统和[根据日出日落自动切换](docs/SOLAR.md)。

## 开发和测试

`npm run verify` 运行静态检查、生产构建、前后端测试和临时站点验证。测试使用独立的临时数据库。运行 `python tests/preview.py` 可开启一个带示例数据的本机预览，使用 `a@example.test` 和 `only-local-test` 登录。演示数据只由此预览命令创建。

前端使用 React 和 TypeScript，后端使用 Python 和 SQLite。Windows 客户端使用 C# 与 WebView2。

## 许可

项目代码使用 [MIT 许可证](LICENSE)。组件、图标、地理数据和 WebView2 适用各自的许可，详见[第三方声明](THIRD_PARTY_NOTICES.md)和 [WebView2 声明](windows/WEBVIEW2-NOTICES.txt)。
