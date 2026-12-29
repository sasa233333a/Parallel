# Parallel 同步管理

后台与日历共用一个 HTTP 服务，入口为 `/admin`，管理 API 前缀为 `/api/admin/`。请一起安装 `duallog_sync_server.py`、`calendar_store.py`、`admin.py` 和完整的 `dist/`。前端由 `admin.html` 与 `src/admin/` 构建，引用日历的 `src/index.css`。创建账户的注册邀请码输入框位于 `src/Account.tsx`，由 `src/sync.ts` 传给原有的注册接口。

登录后，`GET /api/admin/overview` 返回账号数、配对数、日程数、注册策略与可写状态。

## 使用发布包或 Docker

发布包已有 dist，在解压目录安装 requirements.txt 后设置下方三个管理变量并运行 `python start.py`。Docker Compose 使用源码目录下的私有 `.env`，示例见[部署文档](../docs/hosting.md#管理页)。切勿将令牌写入 Dockerfile、镜像、命令行参数或版本控制。

## 本地启动

在项目根目录安装依赖后，使用 PowerShell 执行下列命令。在密码管理器里生成并保存一个独立的随机令牌，例如 32 字节随机数的 URL 安全编码。下列命令会提示输入令牌。

```powershell
npm run build
$env:PARALLEL_BIND = '127.0.0.1'
$env:PARALLEL_PORT = '8127'
$env:PARALLEL_WEB = (Resolve-Path -LiteralPath './dist').Path
$env:PARALLEL_DATA = Join-Path (Get-Location) '.local/admin-dev'
$env:PARALLEL_ADMIN_TOKEN = [Net.NetworkCredential]::new('', (Read-Host '管理令牌' -AsSecureString)).Password
python -B server/duallog_sync_server.py
```

访问 [本机管理页](http://127.0.0.1:8127/admin)，输入刚才保存的令牌。停止后可运行 `Remove-Item Env:PARALLEL_ADMIN_TOKEN` 清除当前终端的变量。

## 配置

| 环境变量 | 默认值 | 行为 |
| --- | --- | --- |
| `PARALLEL_ADMIN_TOKEN` | 空 | 空值关闭管理页并拒绝登录。只在服务器进程中提供，切勿放入网页或 Vite 变量。更换后重启服务。 |
| `PARALLEL_REGISTRATION` | `open` | 无数据库设置时使用。可选 `open`、`invite`、`closed`。未知值按关闭处理。 |
| `PARALLEL_TRUST_PROXY` | `0` | 仅当可信代理独占后端连接并覆盖转发头时设为 `1`。由 Cloudflare Tunnel 独占转发时可设为 `cloudflare`，此时登录限流只读取 `CF-Connecting-IP`，忽略 `X-Real-IP`。 |

服务直接读取进程环境变量。使用 systemd 时可在单元的 EnvironmentFile 中设置这些值，并限制文件读取权限。公网请由 HTTPS 反向代理统一转发页面、静态资源和 API，关闭管理接口缓存与跨域访问，禁止直接访问后端端口。通用代理模式下让代理覆盖 `X-Forwarded-Proto` 和 `X-Real-IP`，分别传入外部协议和真实客户端地址。避免记录请求体和 Cookie。

登录采用独立的管理员令牌。每分钟每个来源最多尝试 10 次，整个进程最多 100 次。浏览器通过 HttpOnly、SameSite=Strict 的 Cookie 访问管理接口。直接 TLS、HTTPS 浏览器 Origin 或受信代理的 HTTPS 转发头均会启用 Secure。管理会话为单进程内存状态，8 小时后过期，后续请求清理过期会话，退出或重启立即失效。现有公开健康接口保持原行为。

## 数据口径

- 后台修改注册策略后以 SQLite 为准，重启后保留。切换到仅限邀请码之前，请先创建注册邀请码并更新客户端。旧客户端可以登录，无法提交新字段 `registrationCode`。开放注册可不填，填写时仍会校验并消耗次数。注册和记次在同一事务中完成。邀请码可复制，数据库保留原码和使用记录，停用后立即失效。配对邀请仍走原流程。
- 配对按对计，活跃会话按未过期的登录凭证计。会话编号仅供管理定位，重启后变化。重置密码会结束该账号所有会话。解除配对保留双方各自的日程，并按原流程清理互动和共享邀请状态。
- 日程统计计划条目，总记录包含日程和其他未删除的非标签条目。数据库体积为 SQLite 分页总量，不含 WAL 和 SHM。时间按查看者的本地时区展示。旧库启动时自动增加创建和同步时间列，历史缺失值显示为“未记录”。
- 近期日志最多保留 2,000 条。同步结果按请求状态统计，耗时包含长轮询等待。日志只存时间、账号标识、事件分类、级别、HTTP 状态和耗时，展示时关联账号邮箱。存储故障导致无法写库时，通过服务进程输出检查错误类型。

## 验证

运行 `npm run verify` 检查构建、类型、服务、前端和本机静态资源。额外安装 Python Playwright 并具备本机 Chrome 时，可运行 `python -B tests/admin_preview.py`，脚本仅启动本机临时实例和无头 Chrome，截图索引写入 `.local/admin-qa/index.html`。
