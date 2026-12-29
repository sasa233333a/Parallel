# Parallel

**两个人的日历，各自的时间线。** 把待办拖进日历，结束计时后关联计划，按实际用时复盘。一个人可以完全离线使用，两个人只需要搭建一台服务器。

[下载 Windows 安装版](https://github.com/sasa233333a/Parallel/releases/latest/download/Parallel-Setup-x64.exe) · [全部下载](https://github.com/sasa233333a/Parallel/releases/latest) · [选部署方式](#选部署方式) · [没有公网 IP](#没有公网-ip) · [连接和邀请搭档](#连接和邀请搭档) · [常见问题](#常见问题)

![Parallel 双人日历与复盘，示例账户](docs/calendar.png)

## 1.3.3 新功能

- 新增可选的 [管理页](server/ADMIN.md)，查看服务状态、管理账号与配对、发放注册邀请码和检查脱敏日志。客户端创建账号时可以填写注册邀请码。
- 统一日历、弹窗与控件圆角，修复 Windows 托盘计时标题裁切。

### 开启管理页

默认关闭。用密码管理器生成独立的随机令牌，只在服务端设置 `PARALLEL_ADMIN_TOKEN`，重启后打开站点的 `/admin`。公网使用 HTTPS。Docker 用户把变量写入受保护的本机 `.env` 后运行 `docker compose up -d`。参见[详细部署步骤](docs/hosting.md#管理页)。

`PARALLEL_REGISTRATION` 支持 `open`、`invite`、`closed`。在后台保存过策略后，数据库设置优先，下面的环境变量示例仅适用于尚未保存策略的站点。仅在代理独占上游并覆盖转发头时配置 `PARALLEL_TRUST_PROXY`，默认值为 `0`。

## 1.3.2 新功能

- 在「日历显示」的「外观」里可选经典、自嘲熊或咖波。默认使用经典，选择只保存在本机，切换时计时不中断。
- 日视图头像下显示计时或暂停时长。连续暂停、继续时同步更稳定，遇到跨设备计时冲突可逐段核对到秒。
- 可以给搭档的计划和公开记录添加、更换或撤回表情。自建站点需先更新服务和网页。
- 日视图和周视图的当前时间线会避开日程文字、角标和表情。日视图顶部的磨砂背景在滚动时保持连贯。
- 改善 Windows 连续调整窗口大小时的流畅度，修复窗口还原高度和跨屏缩放问题。

自建站点升级前请先[停服并验证备份](#备份和更新)。新服务首次启动会自动创建表情回应所需的数据表。网页异常时请[保留新服务和现有数据，只退回网页或客户端](docs/hosting.md#只退回网页或客户端)。

## 1.3.1 新功能

- 桌面两侧栏改为贴边通高布局。Windows 窗口按钮与右栏在浅色、深色下同色，左上角标志与日历工具栏对齐。
- 计时状态和关联事项合并到一个胶囊中。点击可选择或更换事项，长名称自动省略。
- 开始、暂停和继续时，读数与圆钮保持原位。圆钮平滑展开，暂停时读数变淡，开启「减少动态效果」后关闭动效。
- [界面设计规范](DESIGN_SYSTEM.md)列出了圆角和侧栏尺寸。运行 `npm run verify` 可执行基于 PostCSS 的[圆角检查](tests/radius.test.mjs)和[侧栏检查](tests/panels.test.mjs)。

## 1.2.0 新功能

- 在「日历显示」的外观设置里拖动「文字大小」滑块，可选小（90%）、标准（100%）、大（112%）或特大（124%）。默认使用标准，设置只保存在本机。
- 更换或移除头像后，较早发出的请求不会再把头像改回去。升级自建站点后，即使日程没有变动，搭档的头像、昵称和配对状态也能及时同步。首次启动时服务器会自动升级原有 SQLite 数据库。

## 第一次使用

| 我想做什么 | 从哪里开始 |
| --- | --- |
| 一个人在 Windows 上记录时间 | [安装版](https://github.com/sasa233333a/Parallel/releases/latest/download/Parallel-Setup-x64.exe) 或 [便携版](https://github.com/sasa233333a/Parallel/releases/download/v1.3.3/Parallel-1.3.3-windows-x64.exe)。打开就能用，无需账号和服务器 |
| 已经收到搭档的邀请链接 | 手机直接打开链接。Windows 打开左下角头像 → **双人同步**，粘贴完整链接。[看图文步骤](#连接和邀请搭档) |
| 我来搭建，供两个人远程使用 | [启动服务器](#选部署方式) → [让另一台设备访问](#让另一台设备访问) → [登录和配对](#连接和邀请搭档) |
| 只想在本机浏览器使用 | 任选一种方式启动服务器，打开[本机日历](http://127.0.0.1:8127/) 即可。未登录的记录留在当前浏览器 |

**客户端** 是用来查看和编辑日历的应用。**服务器** 负责保存账号、网页和同步数据。安装 Windows 客户端不会自动搭建服务器。Parallel 没有预设的公共同步站点。

桌面客户端需要 64 位 Windows、.NET Framework 4.8 和 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。其他电脑和手机可以直接用浏览器访问自建站点。安装包与便携版的区别、校验和更新见 [Windows 使用说明](windows/README.md)。

## 选部署方式

选一台能长期开机、联网的设备当服务器。可以用家里的旧电脑、云服务器或支持容器的 NAS。**服务器不限定 Windows，只选下表中的一条路线即可。**

| 设备或环境 | 推荐路线 | 要下载什么 |
| --- | --- | --- |
| Windows 电脑，第一次搭建 | [Windows 部署](#windows-部署) | [自托管包 ZIP](https://github.com/sasa233333a/Parallel/releases/download/v1.3.3/Parallel-1.3.3-self-hosted.zip) |
| Ubuntu 或 Debian，有终端或 SSH | [Linux 部署](#linux-部署) | 同一个自托管包，下文有下载命令 |
| 已安装 Docker 的电脑、服务器或 NAS | [Docker 部署](#docker-部署) | [源码 ZIP](https://github.com/sasa233333a/Parallel/archive/refs/tags/v1.3.3.zip)，包含 `compose.yaml` |
| macOS | 可尝试 [Docker 部署](#docker-部署) | 使用 Docker Desktop，暂未在 macOS 实测 |

以下步骤按 [v1.3.3](https://github.com/sasa233333a/Parallel/releases/tag/v1.3.3) 编写。自托管包已包含编译好的网页和 SQLite 服务端代码，无需安装 Node.js 或单独搭建数据库。Docker 会在容器内构建网页。服务器关机、休眠或断网时，其他设备无法实时同步。

### Windows 部署

**1. 安装 Python。** 从 [Python 官网](https://www.python.org/downloads/windows/) 安装 Python 3，推荐 3.13 或 3.14。安装后重新打开 PowerShell，输入 `py -3 --version`。看到 `Python 3.13.x` 或 `Python 3.14.x` 就可以继续。如果用的是 Python 安装管理器，可运行 `py install 3.13`。电脑有多个版本时，可把下文的 `py -3` 换成 `py -3.13` 选用已安装的 3.13。[Windows 安装说明](https://docs.python.org/3/using/windows.html)

**2. 解压并打开终端。** 下载 [Parallel-1.3.3-self-hosted.zip](https://github.com/sasa233333a/Parallel/releases/download/v1.3.3/Parallel-1.3.3-self-hosted.zip)，右键选择「全部解压」。打开解压后的文件夹，直到能同时看到 `start.py`、`requirements.txt` 和 `dist`。点击资源管理器顶部地址栏，输入 `powershell` 并回车。

**3. 首次运行。** 把下面三行依次粘贴到刚打开的窗口。前两行创建独立的 Python 环境并安装依赖，最后一行启动日历。

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe .\start.py
```

**4. 检查。** 保留这个窗口，在同一台电脑打开 [本机日历](http://127.0.0.1:8127/)。看到日历即成功。按 `Ctrl+C` 停服。仅自己在本机使用时，下次在同一文件夹运行最后一行。已关闭注册的站点请使用[关闭注册的启动命令](#创建账号并关闭注册)。关掉服务窗口也会停服，客户端留在托盘无法代替服务端。

要给搭档使用，请继续到 [让另一台设备访问](#让另一台设备访问)。

### Linux 部署

以下以 Ubuntu、Debian 为例。通过 SSH 登录服务器后，在普通用户的终端执行。后续始终用同一个用户启动，方便找到原来的数据。

**1. 安装工具。** 建议使用提供 Python 3.11 或更高版本的系统。下面用 Python 自带的工具解压 ZIP。

```bash
sudo apt update
sudo apt install -y python3 python3-venv curl
python3 --version
```

**2. 下载安装包。** 如果服务器下载 GitHub 文件很慢，也可以在自己的电脑[下载自托管包](https://github.com/sasa233333a/Parallel/releases/download/v1.3.3/Parallel-1.3.3-self-hosted.zip)，用 SFTP 上传到服务器的 `~/parallel-server/` 目录，命名为 `parallel.zip`，跳过下面的 `curl` 命令。

```bash
mkdir -p "$HOME/parallel-server"
cd "$HOME/parallel-server"
curl -fL --retry 2 --max-time 90 https://github.com/sasa233333a/Parallel/releases/download/v1.3.3/Parallel-1.3.3-self-hosted.zip -o parallel.zip
```

**3. 解压并启动。** 确认下载完成后，在同一个终端执行。

```bash
python3 -m zipfile -e parallel.zip .
cd Parallel-1.3.3
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python start.py
```

**4. 检查。** 保留启动窗口，再开一个 SSH 窗口登录同一台服务器，运行下面的命令。返回的 JSON 中有 `"ok":true` 就表示服务已启动。

```bash
curl -fsS http://127.0.0.1:8127/api/health
```

通过 SSH 操作时，自己电脑浏览器里的 `127.0.0.1` 指向自己，不能直接打开远程主机的本机日历。先看 [让另一台设备访问](#让另一台设备访问)。直接运行的服务可能随 SSH 断开而停止，长期运行可用下面的后台服务。

<details>
<summary>可选步骤 · 用 systemd 保持 Linux 服务运行，重启后自动启动</summary>

适用于使用 systemd 的 Linux 主机。先在运行中的日历[创建两个账号](#创建账号并关闭注册)，再按 `Ctrl+C` 停止前台服务。下方配置会关闭注册，沿用上面的解压路径。如已有同名服务文件，请先备份。

```bash
mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/parallel-calendar.service" <<'EOF'
[Unit]
Description=Parallel calendar

[Service]
WorkingDirectory=%h/parallel-server/Parallel-1.3.3
ExecStart=%h/parallel-server/Parallel-1.3.3/.venv/bin/python start.py
Environment=PARALLEL_REGISTRATION=closed
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now parallel-calendar
systemctl --user status parallel-calendar --no-pager
```

看到 `active (running)` 后，再运行上面的健康检查。需要退出 SSH 后继续运行或开机自启时，由管理员执行 `sudo loginctl enable-linger "$USER"`，这会让当前用户的服务管理器在注销后继续运行。[loginctl 说明](https://man7.org/linux/man-pages/man1/loginctl.1.html) 查看日志用 `journalctl --user -u parallel-calendar -n 50 --no-pager`。

</details>

### Docker 部署

**1. 准备 Docker。** Windows 或 macOS 可安装并启动 [Docker Desktop](https://docs.docker.com/compose/install/)，Linux 可安装 [Docker Engine](https://docs.docker.com/engine/install/) 和 [Compose 插件](https://docs.docker.com/compose/install/linux/)。在终端运行 `docker compose version` 和 `docker info`，确认能看到 Compose 版本和运行中的 Docker 服务信息。Windows 的 Docker Desktop 需要使用 Linux 容器。

**2. 下载源码。** 下载 [v1.3.3 源码 ZIP](https://github.com/sasa233333a/Parallel/archive/refs/tags/v1.3.3.zip) 并完整解压。打开同时包含 `compose.yaml` 和 `Dockerfile` 的目录，在这里打开终端。文件名带 `self-hosted` 的包用于前两种路线，里面没有 Compose 配置。

也可以用 Git 获取同一版本。已经解压源码的用户跳过这两行。

```sh
git clone --branch v1.3.3 --depth 1 https://github.com/sasa233333a/Parallel.git
cd Parallel
```

**3. 构建并在后台启动。** 第一次会下载镜像和构建依赖，需要能访问 Docker 镜像仓库、npm 和 PyPI。

```sh
docker compose up -d --build
docker compose ps
```

**4. 检查。** 等约半分钟再执行 `docker compose ps`。看到 `parallel` 服务为 `healthy` 后，在宿主机打开 [本机日历](http://127.0.0.1:8127/)。如果一直未就绪，运行 `docker compose logs --tail 60 parallel`。远程主机或 NAS 请继续到 [让另一台设备访问](#让另一台设备访问)。

容器里的 `/data` 使用名为 `calendar` 的 Compose 卷。平时用 `docker compose stop` 暂停，`docker compose start` 恢复。请保留原项目目录名和卷，避免启动时连到空数据库。不要用 `docker compose down -v`，它会删除项目数据卷。[Compose 卷说明](https://docs.docker.com/reference/cli/docker/compose/down/)

## 让另一台设备访问

**先选访问方式，再注册。** 默认地址 `http://127.0.0.1:8127` 只在服务器本机有效。把它发给搭档，搭档打开的是自己的设备。两人远程使用需要一个双方都能打开的固定 **HTTPS** 地址。

| 你的情况 | 按这个顺序做 | 搭档需要安装什么 |
| --- | --- | --- |
| 没有公网 IP，也没有域名，只有自己和搭档用 | [Tailscale 私有访问](#tailscale-私有访问) → [创建账号并关闭注册](#创建账号并关闭注册) | Tailscale |
| 没有公网 IP，有自己的域名，想让搭档点开就用 | [创建账号并关闭注册](#创建账号并关闭注册) → [Cloudflare Tunnel](#cloudflare-tunnel) | 浏览器即可 |
| 已有公网 IP 和域名 | [创建账号并关闭注册](#创建账号并关闭注册) → [Caddy 反向代理](#caddy-反向代理) | 浏览器即可 |
| 已有可访问的 Parallel 站点 | 直接看 [连接和邀请搭档](#连接和邀请搭档) | 浏览器或 Windows 客户端 |

### 创建账号并关闭注册

初始状态允许任何能访问站点的人注册。**如果只供两个人使用，请在公开站点前先建好两个账号，再关闭注册。** 关闭注册后，已有账号仍可登录、邀请和配对。

1. **在服务器旁边**，打开[本机日历](http://127.0.0.1:8127/)。使用 Tailscale 的两个人各自打开下文生成的私有 HTTPS 地址。通过 SSH 登录的远程服务器，请展开下方的 SSH 步骤。
2. **两人各建一个账号**。点自己的头像（电脑左下角或日视图顶部）→ **创建账户**，填写昵称、自己的邮箱和至少 8 位的密码。共用一台电脑时，第二个人用浏览器的隐私窗口。异地搭档可以先用 [Tailscale](#tailscale-私有访问) 私下注册。请各自保管密码。
3. **按部署方式关闭注册**。选下面对应的一种。等最终的 HTTPS 地址可以访问后，再从那个地址发邀请。

<details>
<summary>远程服务器没有桌面，怎样通过 SSH 打开注册页？</summary>

保持服务运行。在自己电脑上另开一个 PowerShell 或终端窗口，将 `用户名@服务器地址` 换成平时登录 SSH 用的目标。如果平时用 `ssh myserver` 登录，最后一项就写 `myserver`。

```sh
ssh -N -L 127.0.0.1:18127:127.0.0.1:8127 用户名@服务器地址
```

登录后窗口保持空白是正常的。在自己电脑上打开 [临时注册页](http://127.0.0.1:18127/)，用完后在这个窗口按 `Ctrl+C` 关闭转发。不要用这个临时地址发邀请，也不用把 SSH 账号给搭档。[SSH 端口转发说明](https://man.openbsd.org/ssh)

</details>

**Windows** · 在原服务窗口按 `Ctrl+C`，执行下面两行。环境变量仅对当前 PowerShell 窗口有效。**以后每次新开窗口都要执行这两行**，否则会重新允许注册。

```powershell
$env:PARALLEL_REGISTRATION = 'closed'
.\.venv\Scripts\python.exe .\start.py
```

<details>
<summary>Windows 每次开机都要输入命令吗？可以保存成双击启动文件</summary>

在记事本粘贴下面四行，选择「另存为」，文件类型选「所有文件」，文件名填 `start-closed.cmd`，放到 `start.py` 旁边。以后双击它即可关闭注册并启动服务，运行期间请保留窗口。

```bat
@echo off
cd /d "%~dp0"
set "PARALLEL_REGISTRATION=closed"
".venv\Scripts\python.exe" start.py
```

</details>

**Linux** · 前台运行时按 `Ctrl+C`，以后在含 `start.py` 的目录用下面这行启动。上面的 systemd 配置已经包含关闭注册的设置，启用后不用再手动启动。

```bash
PARALLEL_REGISTRATION=closed .venv/bin/python start.py
```

**Docker** · 在 `compose.yaml` 旁新建名为 `.env` 的纯文本文件，注意不要多出 `.txt`。如果已有该文件，只添加或修改下面这一行。

```dotenv
PARALLEL_REGISTRATION=closed
```

在同一目录执行下面两行。第一行应用新配置，第二行应输出 `closed`。[Compose 环境变量说明](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/)

```sh
docker compose up -d
docker compose exec parallel printenv PARALLEL_REGISTRATION
```

选择好方式后，继续设置 [Tailscale](#tailscale-私有访问)、[Cloudflare Tunnel](#cloudflare-tunnel) 或 [Caddy](#caddy-反向代理)。已有可用地址时直接[连接和邀请搭档](#连接和邀请搭档)。

## 没有公网 IP

下面两种方法都不用在路由器上开放 8127 端口。教程把连接程序安装在运行 Parallel 的**同一台电脑**上。使用 Docker 时，请装在宿主机上，另一个容器里的 `127.0.0.1` 指向该容器自身。

### Tailscale 私有访问

适合没有域名、两人愿意在设备上安装 Tailscale 的情况。只有加入私有网络且具备访问权限的设备能打开日历。

1. 在服务器和自己的手机、电脑上[安装 Tailscale](https://tailscale.com/download) 并登录。建议给两人使用独立的私有网络，避免让搭档访问现有网络中的其他设备。
2. 在 [Tailscale 管理台](https://login.tailscale.com/admin/users)的 **Users → Invite external users** 邀请搭档加入，选择普通成员权限。搭档在自己的设备上安装 Tailscale，使用自己的账号接受邀请，切换到同一个网络。[网络邀请说明](https://tailscale.com/docs/features/sharing/how-to/invite-any-user)
3. 在服务器终端运行 `tailscale serve status`。如果已有其他服务占用 HTTPS 根地址，先保留原有配置。新装的机器可直接执行下方两行。Linux 遇到权限提示时，在命令前加 `sudo`。首次使用按终端提示打开授权链接，启用 HTTPS 证书。

```sh
tailscale serve --bg http://127.0.0.1:8127
tailscale serve status
```

**4. 复制地址。** 在输出中找到以 `https://` 开头、以 `.ts.net` 结尾的完整站点地址。保持两台设备上的 Tailscale 在线，各自在浏览器打开这个地址。看到日历后，[创建账号并关闭注册](#创建账号并关闭注册)，再[发送 Parallel 邀请](#连接和邀请搭档)。

Tailscale 邀请解决网络访问，Parallel 邀请让两个日历账号配对。两次邀请都需要完成。详见 [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) 和 [命令说明](https://tailscale.com/docs/reference/tailscale-cli/serve)。

### Cloudflare Tunnel

适合已有域名、希望手机和电脑直接访问的情况。需要 Cloudflare 账号、已接入 Cloudflare 的域名，以及能够连接 Cloudflare 的服务器。**发布后，互联网上的人可以打开登录页。** 请先[创建账号并关闭注册](#创建账号并关闭注册)。

1. 登录 [Cloudflare 控制台](https://dash.cloudflare.com/)，进入 **Networking → Tunnels → Create a tunnel**，起名 `parallel`。同一台服务器已有正常运行的隧道时，可以直接给它添加一条新路由，保留其他路由。
2. 选择服务器的操作系统，把控制台提供的安装命令复制到**服务器**上执行。命令中包含隧道令牌，请勿公开。等连接成功后点 **Continue**。
3. 选中隧道，进入 **Routes → Add route → Published application**。按下表填写并保存。把 `example.org` 换成自己的域名。

| 控制台字段 | 填什么 |
| --- | --- |
| Subdomain | `calendar`，选择未占用的子域名 |
| Domain | `example.org` |
| Path | 留空，让网页和 `/api/` 一起转发 |
| Service | 类型选 `HTTP`，地址填 `127.0.0.1:8127`。合成一个输入框时填 `http://127.0.0.1:8127` |

**4. 在手机检查。** 保持 Parallel 和隧道运行。用手机关闭 Wi-Fi，测试 `https://calendar.example.org/api/health`。返回 `"ok":true` 后，用 `https://calendar.example.org` [连接和邀请搭档](#连接和邀请搭档)。请替换为刚刚设置的域名。

如果隧道连不上，先检查服务器的出站网络和隧道连接状态。[Cloudflare 官方图文步骤](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/)

## 已有公网 IP 和域名

### Caddy 反向代理

也可以继续使用上面两种方法。要直接通过公网访问，将一个子域名的 DNS A 记录指向服务器的公网 IPv4 地址，保证外部能访问该主机的 TCP 80、443 端口。家用路由器需把这两个端口转发到服务器。8127 只保留本机访问。

[创建账号并关闭注册](#创建账号并关闭注册) 后，在同一台服务器[安装 Caddy](https://caddyserver.com/docs/install)，参考[反向代理入门](https://caddyserver.com/docs/quick-starts/reverse-proxy)。在 `Caddyfile` 中加入下面的站点配置，替换示例域名，保留其他站点的配置。

```caddy
calendar.example.org {
    reverse_proxy 127.0.0.1:8127
}
```

已安装 Caddy 系统服务的 Linux 主机通常编辑 `/etc/caddy/Caddyfile`，保存后执行 `sudo systemctl reload caddy` [重新加载配置](https://caddyserver.com/docs/running)。浏览器打开 `https://calendar.example.org/api/health` 检查结果。如果使用其他代理，转发整个站点，保留至少 30 秒的请求等待时间，并关闭 `/api/` 的共享缓存。

## 连接和邀请搭档

**两人使用同一个站点，各自登录自己的账号。** 只要部署一台服务器。手机和另一台电脑都不用再装服务端。

### 先确认地址

在两台设备的浏览器里分别打开站点和它的 `/api/health`。前者应显示日历，后者应返回包含 `"ok":true` 的 JSON。测试外网时可让手机使用移动数据，走 Tailscale 的设备要保持 Tailscale 连接。

| 你手上有什么 | 应该怎么用 |
| --- | --- |
| `https://calendar.example.org` 或自己的 `https://…ts.net` | **站点根地址**，替换成实际地址，用于 Windows 连接和浏览器登录 |
| `https://calendar.example.org/#invite=…` | **邀请链接**，搭档粘贴或打开完整链接，保留 `#invite=` 及后面的内容 |
| `https://calendar.example.org/api/health` | 仅用于检查服务，不填进客户端 |
| `127.0.0.1`、`localhost`、`http://192.168.…` | 不能用作两人远程连接地址。Windows 客户端仅对本机回环地址允许 HTTP |

### 我来发邀请

1. **Windows 客户端 v1.1.0 及以上**，点左下角头像 → **双人同步**。在「服务器地址或邀请链接」里输入站点根地址 → **下一步**，核对域名后点 **确认连接**。只连接你信任的站点。**手机或电脑浏览器**直接打开同一个 HTTPS 地址。
2. 登录刚才创建的账号。手机上可以点日视图中自己的头像进入账户页。仅进入日历页面并不会登录。
3. 点 **邀请搭档 → 生成邀请链接 → 复制链接**，私下发给对方。可选填对方的登录邮箱来限定谁能加入，仍需自己发送链接。邀请有效期 7 天，只能使用一次，重新生成会让旧链接失效。

### 我收到了邀请

- **Windows 客户端** · 在本机日历左下角点头像 → **双人同步**，粘贴完整邀请链接 → **下一步**，核对服务器地址 → **确认连接**。用自己的账号登录，核对邀请人后点 **确认加入**。也可以先手填站点根地址，登录后再接受邀请。
- **iPhone、Android 和电脑浏览器** · 在 Safari、Chrome 等浏览器直接打开完整邀请链接。用自己的账号登录，核对邀请人，点 **确认加入**。若站点仍允许注册，新用户也可以选 **创建账户**。
- **已登录同一站点** · 点自己的头像 → **接受邀请**，粘贴邀请链接或邀请码 → **查看邀请 → 确认加入**。

| Windows 第一步 · 输入地址或邀请链接 | 第二步 · 确认站点 |
| --- | --- |
| ![服务器地址或邀请链接输入框](docs/server-address.png) | ![核对即将连接的服务器](docs/server-confirm.png) |

**怎么判断同步成功？** 确认加入后会回到日历。两人各自点头像，看到「已配对」后就会自动同步。甲在今天新建一条「测试」日程，乙在双人日视图的搭档一栏应该能看到。乙再建一条，甲也应能看到。待办、备注和复盘笔记只对本人可见，测试时请用日程。

### 本机已有日程怎么办

本机日历与各站点分别保存。切换前先结束计时并等同步完成，在原日历点头像 → **导出我的数据**，保存 JSON 文件。登录目标站点后，点头像 → **导入日程**，选择要迁移的记录。本机内容不会自动上传。

Windows 要更换站点时，点头像 → **同步服务器 → 切回本机**，再从 **双人同步** 连接新地址。切回本机会保留原站点的登录和配对关系。共用电脑时请先退出账号。详见[切换与恢复](windows/README.md#切换与恢复)。

## 备份和更新

升级站点前，等双方设备同步完成，关闭网页和客户端，再停服备份。自定义过数据目录的，请按实际路径备份。

| 数据 | 默认位置 | 怎么备份 |
| --- | --- | --- |
| 本机日历、未登录的网页 | 当前 Windows 用户或当前浏览器 | 换设备、清除浏览器数据或切换站点前，在头像菜单导出 JSON |
| Windows 服务器 | `%USERPROFILE%\.parallel\data` | 在资源管理器地址栏粘贴此路径。先停服，再复制整个 `data` 文件夹 |
| Linux 服务器 | 启动用户的 `~/.parallel/data` | 按 `Ctrl+C` 或执行 `systemctl --user stop parallel-calendar` 停服，备份整个目录 |
| Docker 服务器 | Compose 卷 `calendar`，容器内 `/data` | 在 `compose.yaml` 所在目录执行下方命令，保留生成的备份文件夹 |

```sh
docker compose stop
docker compose cp parallel:/data ../parallel-backup
```

每次备份用新目录。确认备份中有 `calendar.sqlite3`，按[升级和恢复](docs/hosting.md#升级和恢复)验证副本后再升级。只做日常备份的 Docker 用户，验证后用 `docker compose start` 恢复运行。[Docker 复制文件说明](https://docs.docker.com/reference/cli/docker/compose/cp/)

**服务器管理员可以读取站点数据。** 备份中有两个人的日历和登录会话，请保存在受保护的位置。不要将数据库、备份、邀请链接、`.env` 或隧道令牌传到公开仓库。个人导出的 JSON 只用于日程迁移，整站恢复需要服务器备份。

- **Windows 安装版** · 点头像查看版本和 **检查更新**。自动更新默认关闭，手动检查或开启自动更新后从[本仓库的 GitHub Releases](https://github.com/sasa233333a/Parallel/releases) 获取客户端更新。下载完成后点 **重启并更新**。便携版退出托盘后用新版 EXE 替换。详见 [Windows 说明](windows/README.md#更新)。
- **直接部署的服务器** · 先备份，解压新版自托管包到新文件夹，重新创建虚拟环境并安装依赖。用原系统用户和原数据目录[在关闭注册的状态下启动](#创建账号并关闭注册)。使用 systemd 时修改服务文件中的两个版本路径，运行 `systemctl --user daemon-reload` 和 `systemctl --user restart parallel-calendar`。
- **Docker 服务器** · 在原项目目录更新源码，保留 `.env`、项目名和数据卷，再执行 `docker compose up -d --build`。

**先核实服务，再打开网页。** 客户端更新不会升级服务器。在服务器上检查 [健康接口](http://127.0.0.1:8127/api/health) 返回的 `ok` 为 `true`、`version` 为目标版本，再重新打开站点，核对原有日程和配对。

网页出问题时，保留新服务和当前数据，按[只退回网页或客户端](docs/hosting.md#只退回网页或客户端)操作。旧客户端仍可同步日程。不要让旧服务写入升级后的数据库，否则隐藏记录再公开时，原来的表情可能重现。不要用旧备份覆盖新记录。

## 常见问题

| 遇到的情况 | 先检查这里 |
| --- | --- |
| 找不到 `py`，或提示没有 `venv` | Windows 安装 Python 后重新打开 PowerShell。Linux 确认装了 `python3-venv` |
| 找不到 `start.py`、`dist` 或 `compose.yaml` | 先看终端所在文件夹。Python 路线解压 `self-hosted.zip`，Docker 路线解压源码 ZIP |
| 下载依赖超时 | 先确认能访问 PyPI。在原安装命令的 `pip install` 后加 `--timeout 90 --retries 5` 再试。下载仍失败时，核对 Python 版本和网络，再参考 [pip 安装说明](https://pip.pypa.io/en/stable/cli/pip_install/) |
| 8127 已被占用 | 先看看日历是否已启动。Python 可在 `start.py` 后加 `--port 8128`。Docker 可把端口映射改成 `127.0.0.1:8128:8127` 并重新执行 `docker compose up -d`。相应改掉代理目标和本机检查地址 |
| 本机能开，手机打不开，或看到 502 | 先在服务器上检查 `http://127.0.0.1:8127/api/health`，再检查手机上的 HTTPS 地址。确认电脑没休眠，服务、隧道都在运行。Tailscale 用户检查两台设备是否在线且有访问权限 |
| 浏览器能开，Windows 提示无法连接 | 使用有效 HTTPS 证书和站点根地址。检查 `/api/health` 是否直接返回 JSON。额外的网页登录拦截、验证码或重定向可能挡住客户端的连接检查 |
| 提示「本站已关闭注册」 | 已有账号选 **登录**。缺少账号时，部署者先停掉公开入口，在受信任网络内临时设为 `open` 并重启，补齐账号后再关闭注册、恢复入口 |
| 邀请无效，或打开后只看到本机日历 | 确认发起人从双方都能访问的站点生成链接，使用最新完整链接和受邀邮箱。过期或已用过时请重新生成 |
| 换设备后日程为空 | 先核对站点、登录邮箱和同步状态。本机记录需手动导入。服务器升级后先核对启动用户、数据目录或 Docker 项目名，保留原数据 |

更多端口、数据路径及环境变量见[自托管参考](docs/hosting.md)。

## 从记录到复盘

- **安排时间**。日、周、月、年四种视图。拖动空白处安排日程，拖时间块的上下沿调整起止时间。在过去的时段划一段可以直接补记。
- **随时计时**。在主窗口或 Windows 托盘开始、暂停、继续。今天的日视图在头像下显示累计时长，暂停时读数停在当前秒。两台设备同时改动计时时，可在「确认修改」中对照状态、累计时长和起停片段。结束时可以关联计划或单独命名。已关联的记录覆盖当天计划至少 80% 时，原计划收进实际记录卡，原始分段仍可编辑。
- **两个人一起用**。两人各自创建账号，一人从账户页发出邀请，另一人打开链接确认。双方能看到对方的计划和可见记录。待办、备注和复盘笔记留给本人。
- **回应搭档**。在搭档的计划或公开记录上点表情按钮，手机也可以长按。另选表情即可更换，再点一次已选表情即可撤回。双方使用支持回应的客户端并[升级自建站点](docs/hosting.md#升级和恢复)后都能看到回应。
- **离线与备份**。本地编辑先存入 IndexedDB，已登录设备重连后增量同步。遇到冲突可以选择保留哪一版。账户页支持导出和导入 JSON。
- **外观**。支持浅色、深色、跟随系统和[根据日出日落自动切换](docs/SOLAR.md)。在「日历显示」的「计时器皮肤」中可选择经典、自嘲熊或咖波。选择仅保存在当前设备，切换时计时状态和累计时长保持不变。

## 开发和测试

<details>
<summary>从源码启动、运行测试或查看示例数据</summary>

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

`npm run verify` 运行静态检查、生产构建、前后端测试和临时站点验证。测试使用独立的临时数据库。运行 `python tests/preview.py` 可开启一个带示例数据的本机预览，使用 `a@example.test` 和 `only-local-test` 登录。演示数据只由此预览命令创建。

安装 Python Playwright 和 Chromium 或 Chrome 后，运行 `python -B tests/reactions_browser.py` 可在临时站点上验证双端回应、触屏操作和离线重连。无头浏览器截图保存在 `.local/reactions-qa/`。

前端使用 React 和 TypeScript，后端使用 Python 和 SQLite。Windows 客户端使用 C# 与 WebView2。 Windows 打包步骤见 [Windows 构建说明](windows/README.md#从源码构建)。

</details>

## 许可

项目代码使用 [MIT 许可证](LICENSE)。组件、图标、地理数据和 WebView2 适用各自的许可，详见[第三方声明](THIRD_PARTY_NOTICES.md)和 [WebView2 声明](windows/WEBVIEW2-NOTICES.txt)。
