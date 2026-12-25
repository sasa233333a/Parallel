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

## 关闭新账号注册

初次运行允许创建账号。在受信任的网络内先完成注册。准备公开给外网前，把环境变量 `PARALLEL_REGISTRATION` 设为 `closed` 并重启进程。已有账号仍能登录和配对。Compose 用户可以在源码根目录创建 `.env`，写入以下内容后再执行 `docker compose up -d`。

```text
PARALLEL_REGISTRATION=closed
```

## 运维和数据

直接运行 `python server/duallog_sync_server.py` 可使用下列环境变量。使用 `start.py` 时监听地址固定为本机，端口和数据目录由命令行指定。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PARALLEL_BIND` | `127.0.0.1` | 监听地址 |
| `PARALLEL_PORT` | `8127` | 监听端口 |
| `PARALLEL_DATA` | `~/.parallel/data` | 数据目录，须位于网页目录之外 |
| `PARALLEL_WEB` | 仓库根目录的 `dist` | 已构建的网页 |
| `PARALLEL_REGISTRATION` | `open` | 仅 `open` 允许注册 |

- 健康检查可访问 `/api/health`。在发行包根目录执行 `python server/verify_bundle.py --origin http://127.0.0.1:8127` 可以比对当前构建的页面资源。
- 服务端将账户、日历、历史修订和会话存放在 SQLite。服务器管理者可以读取服务器上的日历数据。请限制数据目录访问权限。停服后备份整个数据目录，恢复时也要先停服。不要将数据库、备份或环境文件提交到 Git。
- 本机日历和不同站点的账号彼此独立。切换设备或域名前先在原日历导出 JSON，登录自己的站点后通过「导入日程」选择要迁移的记录。已登录时的本地修改请等同步完成后再切换。
