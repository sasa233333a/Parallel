# 在自己的设备上部署 Parallel

网页、账户和同步 API 使用同一个站点根地址。客户端把请求发到当前站点的 `/api/`，邀请链接也用这个地址生成。用本机地址生成的邀请链接只能在同一台电脑打开。两个人使用前，先设置好两台设备都能访问的 HTTPS 地址。

## 直接运行发行包

从 [Releases](https://github.com/sasa233333a/Parallel/releases/latest) 下载带有 `self-hosted` 的压缩包，解压后在包含 `start.py` 的目录运行。建议使用 Python 3.13 和独立虚拟环境。发行包已包含网页，不需要 Node.js。

```sh
python -m pip install -r requirements.txt
python start.py
```

默认只监听 `127.0.0.1:8127`。可通过 `python start.py --port 8128 --data ./data` 指定端口和数据目录。Pillow 用于在服务端重新编码上传的头像。只使用本机离线模式时无需头像功能。

## Docker Compose

在源码仓库根目录运行。

```sh
docker compose up -d --build
docker compose ps
```

默认在宿主机的 `127.0.0.1:8127` 提供服务。数据保存在名为 `calendar` 的 Compose 卷，容器内路径为 `/data`。开放公网访问前，请按下文说明关闭新账号注册。

## 让其他设备访问

给自己的域名配置 HTTPS 反向代理。代理和服务在同一台机器时，以下是一个 Caddy 配置示例，请把示例域名换成自己的。

```caddy
calendar.example.org {
    reverse_proxy 127.0.0.1:8127
}
```

保留根路径并让代理等待同步请求至少 30 秒。不要共享缓存 `/api/`。也可以使用自己已有的 HTTPS 隧道将站点指向这个本机端口。应用不需要知道隧道厂商、域名或令牌。

## 连接客户端

Windows 客户端 1.1.0 起，打开头像 → **双人同步**，输入 HTTPS 站点根地址，确认后登录。浏览器直接打开站点。两人各自使用一个账号。发起人在 **邀请搭档** 中生成并复制链接，搭档在 **双人同步** 中粘贴完整链接，确认站点和邀请人，登录并确认加入。已经登录同一站点的搭档也可从 **接受邀请** 输入邀请码。配对后自动同步。

请使用最终对外地址生成邀请。本机回环地址只指向打开链接的那台设备。不要把邀请链接放进环境变量、工单或公开仓库。详见 [Windows 连接和切换说明](../windows/README.md)。

## 管理页

默认关闭。用密码管理器生成至少 32 个随机字节并编码为 URL 安全文本，作为独立管理令牌。只在服务器保存。Windows 可在启动服务前执行以下命令。

```powershell
$env:PARALLEL_ADMIN_TOKEN = [Net.NetworkCredential]::new('', (Read-Host '管理令牌' -AsSecureString)).Password
python start.py
```

Linux 可用权限为 600 的 systemd EnvironmentFile。Docker Compose 在源码目录的私有 `.env` 中配置下列变量，等号后填入生成的令牌，留空会关闭后台。禁止提交该文件。

```dotenv
PARALLEL_ADMIN_TOKEN=
PARALLEL_REGISTRATION=closed
PARALLEL_TRUST_PROXY=0
```

重启服务或运行 `docker compose up -d` 后访问 http://127.0.0.1:8127/admin 。远程访问使用 HTTPS，禁止缓存后台与 API。只有可信代理独占后端连接、覆盖客户端转发头时才开启代理信任。令牌轮换后重启，旧管理会话失效。详见[后台操作与代理配置](../server/ADMIN.md)。

注册邀请码与配对码用途不同。先创建邀请码，再切换为 `invite`。在后台保存过策略后，SQLite 中的设置优先，此后请直接在管理页修改。下列环境变量步骤适用于尚未在后台保存策略的站点。

## 关闭新账号注册

初次运行允许创建账号。在受信任的网络内先完成注册。准备公开给外网前，把环境变量 `PARALLEL_REGISTRATION` 设为 `closed` 并重启进程。已有账号仍能登录和配对。Compose 用户可以在源码根目录创建 `.env`，写入以下内容后再执行 `docker compose up -d`。

```text
PARALLEL_REGISTRATION=closed
```

## 升级和恢复

1. **停服并验证备份。** 等双方设备同步完成，关闭网页和客户端，按[各平台备份步骤](https://github.com/sasa233333a/Parallel#备份和更新)停服，将整个数据目录复制到新位置。默认目录是启动用户的 `~/.parallel/data`。Docker 在原项目目录运行 `docker compose stop`，再用 `docker compose cp parallel:/data ../parallel-backup` 复制。确认备份中有 `calendar.sqlite3`，用 SQLite 工具只读打开副本，执行 `PRAGMA integrity_check`，结果为 `ok` 再继续。
2. **一起更新服务和网页。** 两者随同一个自托管包或镜像提供。首次启动新服务会自动建好表情回应所需的表。
   - **Windows / Linux** · 将新版自托管包解压到新文件夹，重建虚拟环境并安装依赖。用原系统用户、数据目录、端口和注册设置运行新版 `start.py`。原来用相对路径指定 `--data` 的，改用原目录的绝对路径。systemd 用户更新 `WorkingDirectory` 和 `ExecStart`，执行 `systemctl --user daemon-reload` 和 `systemctl --user restart parallel-calendar`。
   - **Docker** · 在原项目目录更新源码，保留项目名、`.env` 和 `calendar:/data` 卷。运行 `docker compose up -d --build`，用 `docker compose ps` 确认服务为 `healthy`。
3. **先检查服务，再用网页。** 在服务器上访问 `http://127.0.0.1:8127/api/health`（按实际端口调整），确认 `ok` 为 `true`、`version` 为目标版本。双方再重新打开站点，用原账号核对日程、计时片段和配对。

旧客户端接新服务仍可同步日程，新客户端接旧服务会隐藏回应入口。回应仅在当前配对中共享，个人导出文件不含回应。新服务会在删除日程、隐藏记录或解除配对时清除相关回应。

### 只退回网页或客户端

**保留新服务和当前数据。** 不要让旧服务写入升级后的数据库。旧服务不会清理相关回应，删除后撤销、隐藏后重新公开时，原来的表情可能再次出现。

- **Windows / Linux** · 停服，把新版目录中的 `dist` 改名留存。从上一版自托管包复制整个 `dist` 到新版目录，再运行新版 `start.py`。直接运行 `server/duallog_sync_server.py` 时，也可以将 `PARALLEL_WEB` 指向旧版 `dist` 的绝对路径。
- **Docker** · 把上一版自托管包的 `dist` 复制为 `compose.yaml` 旁的 `previous-dist`（里面应有 `index.html`）。在 `services.parallel.volumes` 的 `- calendar:/data` 下方同级加一行 `- ./previous-dist:/app/dist:ro`，用 `docker compose up -d --no-build --force-recreate parallel` 沿用新版镜像。恢复新版网页时移除这一行，再执行同一命令。
- **仅 Windows 客户端异常** · 可先用浏览器打开原站点。连接站点后客户端加载的是站点网页，换 EXE 无法切换站点网页版本。

切换后再检查服务版本并重新打开站点。若确需恢复数据，先停服另存现有数据，在独立目录试恢复并核对升级后的新增和修改。不要直接用旧备份覆盖现有数据。

## 运维和数据

直接运行 `python server/duallog_sync_server.py` 可使用下列环境变量。使用 `start.py` 时监听地址固定为本机，端口和数据目录由命令行指定。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PARALLEL_BIND` | `127.0.0.1` | 监听地址 |
| `PARALLEL_PORT` | `8127` | 监听端口 |
| `PARALLEL_DATA` | `~/.parallel/data` | 数据目录，须位于网页目录之外 |
| `PARALLEL_WEB` | 仓库根目录的 `dist` | 已构建的网页 |
| `PARALLEL_REGISTRATION` | `open` | 开放、邀请码或关闭，后台设置优先 |
| `PARALLEL_ADMIN_TOKEN` | 空 | 留空关闭管理页 |
| `PARALLEL_TRUST_PROXY` | `0` | 可信反向代理设为 `1`，Cloudflare Tunnel 独占时可设为 `cloudflare` |

- 健康检查可访问 `/api/health`。在发行包根目录执行 `python server/verify_bundle.py --origin http://127.0.0.1:8127` 可以比对当前构建的页面资源。
- 服务端将账户、日历、历史修订和会话存放在 SQLite。服务器管理者可以读取服务器上的日历数据。请限制数据目录访问权限。停服后备份整个数据目录，恢复时也要先停服。不要将数据库、备份或环境文件提交到 Git。
- 本机日历和不同站点的账号彼此独立。切换设备或域名前先在原日历导出 JSON，登录自己的站点后通过「导入日程」选择要迁移的记录。已登录时的本地修改请等同步完成后再切换。
