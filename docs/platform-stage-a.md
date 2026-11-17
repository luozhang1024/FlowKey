# 阶段 A：账号、支付和权益服务

> 2026-11-17：前后台目录与管理职责已调整，统一出口节点已接入模型网关。当前架构与功能边界见 [前后台架构与实施计划](platform-split-plan.md)。以下套餐销售和“尚未接入模型网关”等文字仅为历史阶段记录。

本次已更新 LPB3568 的后台程序和 Web 构建，原端口与账号保持兼容。服务与 `/api/health` 验证通过，新增出口配置接口未登录返回 401，部署页面 SHA-256 与本地构建一致。旧程序及数据库备份位于板卡 `/opt/edge-switch-backups/platform-refactor-20261117-093026`（目录名使用板卡时钟），仅管理员可读。真实模型和出口节点仍需由管理员配置，本次未写入测试模型或测试节点。

> alpha.15 已按用户要求取消套餐销售、改用余额充值和统一模型网关，当前规则及部署见 [余额充值与统一模型网关](platform-wallet-gateway.md)。下文保留账号、历史套餐及早期部署说明。

## alpha.14：创建操作接入套餐配额

工作环境上限包含内置 Windows 环境，Plus 共 3 个，即默认 Windows 加最多 2 个新增环境。提示词组在当前安装的所有工作环境、所有工具之间合计，Plus 共 10 组；复制到其他工具会按新增副本计数。不同安装的资源登记使用独立安装标识，服务端按账号统一计数并在单个数据库事务中预留额度，拒绝并发超额。仅上传资源 ID、名称和类型，不上传 SSH 地址、密钥或提示词正文。

新增环境、添加提示词、跨工具复制在原生 IPC 中先检查本机资源清单，再请求服务端预留额度，通过后才保存；缺少登录授权、断网、订阅到期或超过配额时拒绝新增。删除后释放对应额度；保存失败尽力撤销本次预留。已有超限数据、外部工具文件和自动导入内容保留，允许查看、编辑、导出与删除，限制继续新增。用户自有设备上的离线文件和修改后的旧客户端无法由服务端阻止，不宣称可限制外部工具手动写文件。

有效订阅期间，普通购买请求被服务端拒绝，前台订阅按钮显示“已订阅”。手动续费使用独立“续费当前套餐”入口、价格与天数确认及 `intent=renewal`；续费顺延有效期和增加积分，配额不叠加。旧版或并发创建的普通购买订单若在发放时发现已存在订阅，转人工核对，不自动重复发放。

## alpha.13：统一桌面平台与用户详情

正式 Windows 客户端默认连接 `https://qmb3568.tail1f3c61.ts.net:8443/api`，与网页管理后台共用账号、套餐和订单数据库。旧版保存的本机默认地址 `127.0.0.1:8090` / `8091` 会在新版本首次启动时迁移；之后在连接设置中明确填写的自定义地址会保留。开发模式仍默认连接本机，不把开发服务当作正式平台。

订阅页每 15 秒检查已发布套餐，窗口重新获得焦点时立即更新；下单前再次检查套餐版本，发现旧版本已下架时先显示新价格，要求用户重新确认购买，避免按过时页面直接下单。已创建订单继续使用原订单快照。后台保存草稿不影响在售价格，选择“保存并上架”才更新销售版本。

管理后台“注册用户”概览卡可直接进入用户列表，点击“查看详情”可查看邮箱、用户 ID、角色、注册时间、当前订阅、可用积分、订单、登录设备和工作环境。注册仅收集邮箱，没有真实姓名和手机号；详情接口不返回密码哈希、会话令牌或设备绑定键。旧本机数据库与板卡数据库相互独立，切换地址不会自动合并账号或订单。

本次新增独立 Python Backend 与 SQLite 数据库；桌面侧边栏增加「我的订阅」，同一页面也可通过 `account.html` 独立部署。实现遵循拆分方案第 13 节的低成本试运行路径：默认展示管理员收款码，由管理员核实实际到账后确认；自动回调使用隔离的签名沙箱联调。未复制 New API 或社区版后续代码。

## alpha.12：启动入口与默认套餐

打开桌面软件或账号网页首先显示注册/登录页；新用户填写邮箱、密码和确认密码注册，成功后回到登录表单，再手动登录进入工作台。未登录时不挂载工作台、不读取工作环境；退出账号、切换平台或会话失效后返回注册/登录页。已有账号直接切到「登录账号」。首页顶部与导航栏均提供「我的订阅」入口。

后台默认开启邮箱注册登录，首次启动自动发布以下三档固定 **30 天**套餐（不是自动扣款）：

| 套餐 | 默认售价 | API 积分 | 环境上限 | 提示词组上限 | 并发 / 每分钟请求 |
| --- | --- | --- | --- | --- | --- |
| 套餐 1 Plus | ¥29 / 30 天 | 100,000 | 3 | 10 | 1 / 30 |
| 套餐 2 Pro | ¥99 / 30 天 | 500,000 | 10 | 50 | 3 / 60 |
| 套餐 3 Max | ¥299 / 30 天 | 2,000,000 | 30 | 200 | 8 / 120 |

默认值由维护者授权暂定，管理员登录独立管理后台，在「套餐管理」选择编辑套餐，按元调整价格和权益，保存并上架，也可先保存草稿。同名新版本上架会停用旧版销售入口，已购买订单的快照与权益保持原样；重启不会覆盖管理员的设置或重新发布已停用套餐。设 `EDGE_SEED_DEFAULT_PLANS=false` 可关闭初始化；接入统一身份时可设 `EDGE_LOCAL_AUTH=false` 关闭密码登录。

收款二维码默认使用项目 `image/微信收款码.png` 与 `image/支付宝收款码.png`，通过后端提供图片；可在独立管理后台预览、替换 HTTPS 图片地址或停用。普通用户下单可选择微信或支付宝，到账后仍需管理员核对。三档均已接通同一套下单、付款确认与权益服务。平台积分调用模型仍取决于阶段 B 网关。

## 已实现范围与交付边界

- OIDC/OAuth2 Device Authorization Grant（RFC 8628）：一次性授权票据、浏览器授权、服务端轮询、ID Token 签名/发行方/受众/有效期验证。身份服务需支持设备授权并授予 `openid email` scope；例如开启设备授权的 Keycloak 客户端。第三方身份与本地同邮箱账号不自动合并。
- 邮箱注册与密码登录（scrypt），默认开启，可用配置关闭。15 分钟访问令牌、30 天绝对有效期的轮换刷新令牌、刷新重放撤销、退出及设备撤销。仅令牌哈希入库；原始平台访问/刷新令牌仅存在前台内存，重载/退出应用后重新登录。设备绑定键为非凭据，可持久化，同一安装重新登录复用设备并撤销其旧会话，最多 10 台启用设备。
- 管理员 RBAC、可选 TOTP 操作验证、套餐草稿/发布/停用、不可变套餐版本与订单快照。需要改价或调整权益时创建新版本。已内置 Plus、Pro、Max 默认销售套餐。
- 订阅与积分包、整数分计价、积分分批有效期、追加写入账本、当前权益及余额查询、设备与平台工作环境登记上限。
- 订单幂等创建、交易唯一、人工确认与沙箱回调共用到账/发放服务、事务发放、重启/主动查询补偿、延迟到账人工对账、重复通知、人工退款登记与未使用权益收回、管理员审计 API。
- 独立 Web 管理控制台：数据概览、套餐管理、订单处理、微信/支付宝收款设置、用户列表与操作日志。登录自动加载数据；套餐编辑使用元作为价格单位。用户禁用、细分运营权限等完整用户管理留在阶段 C。

**阶段 B 的模型 Gateway、真实模型请求扣费、远程环境令牌尚未实现。** 当前可买套餐并核对权益账本，不能用平台积分调用模型；页面会明确显示此状态。不将本地工具日志或参考单价计入平台扣费，也不因订阅未开通而阻止现有本地/SSH 工作。

**真实自动收款渠道尚未选定。** 沙箱不收取资金，也不冒充支付宝/微信接口。收到商户接口和部署域名后，应增加真实支付适配器、服务端查单及退款适配，并完成真实小额闭环。初期人工核对可使用你已有的收款码，不将截图、用户点击或前端返回页作为到账证据。

## 本机启动

Python 3.12+、Node.js 20+（SQLite 使用 Python 标准库，无需另装数据库）。在仓库根目录运行：

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r backend/requirements.txt
$env:EDGE_LOCAL_AUTH = 'true'
$env:EDGE_DATABASE = 'backend/data/platform.sqlite3'
$env:EDGE_MANUAL_QR_URL = 'https://你的域名/收款码.png'
# 从密码管理器/认证器安全导入一枚随机 Base32 TOTP 种子；不要使用测试种子。
$env:EDGE_ADMIN_TOTP_SECRET = '填入私有随机种子'
.\.venv\Scripts\python -m backend.manage create-admin admin@example.com
.\.venv\Scripts\python -m uvicorn backend.app:app --host 127.0.0.1 --port 8090 --no-access-log --no-proxy-headers
```

另一个终端运行 `npm run dev`，打开 `http://127.0.0.1:1420/account.html`，或从桌面导航进入「我的订阅」。展开「平台连接设置」可修改 API 基址，支持 HTTPS 和本机 HTTP 调试；也可在构建时注入公开的 `VITE_PLATFORM_API_URL`，用户保存的地址优先。改地址会清除内存中的旧平台令牌。持久化的只有公开服务地址与随机设备绑定键。

以管理员登录，展开「平台管理 · 试运行」，输入认证器 6 位验证码，创建套餐草稿并发布。新用户注册后可选套餐下单，看到收款码和订单号。管理员在支付应用核实实际金额与流水后填写对应信息，点击该订单的「确认收款并开通」。用户可主动查询，也会每 5 秒轮询当前待处理订单；关闭应用不影响服务端到账和发放。

正式身份服务启用时配置 `EDGE_OIDC_ISSUER`、`EDGE_OIDC_CLIENT_ID`，并将 `EDGE_LOCAL_AUTH=false`。设备授权由浏览器完成，桌面端可复制授权地址后在系统浏览器打开。新用户首次统一身份登录后，通过本机命令 `python -m backend.manage promote <精确用户ID>` 提升初始运营账号；不能仅凭相同邮箱提升或关联身份。用户 ID 可从 `/me` 获取。设备授权端点与 JWKS 的网络访问需要服务端能访问身份服务。

## 支付与订单状态

`manual` 与 `sandbox` 为首期适配器，统一入口负责核对订单、渠道、币种、实际金额与唯一交易流水。客户端创建订单仅提交 `plan_id`、`channel` 与随机 `idempotency_key`，不能设置价格或权益。幂等键用于重试同一操作，不可用于不同商品。首版订单有效期为 30 分钟。

```text
pending → 已验证到账 → paid_pending_grant → 事务发放 → paid
pending → 用户取消/查询时发现超时 → cancelled
cancelled / 超时订单 → 实际到账 → manual_review
manual_review → 管理员核实并重试发放 → paid_pending_grant → paid
已验证到账订单 → 原渠道退款后登记 → refunded
```

到账持久化与发放使用两次提交：先保证收款记录不丢失，再一次性提交订阅、积分批次、账本和订单最终状态。进程若在两者之间中断，重启扫描、用户查询订单或管理员补发均可恢复。重复确认和重复通知不重复发放。到账金额不符时拒绝发放，保留渠道流水供人工对账；同一交易流水不可用于不同订单。超时/取消后的真实到账会保存付款并进入人工对账，不自动丢弃或自动开通。

退款接口用于**登记已经在原支付渠道核实完成的退款**，不会自行转账。同一退款流水幂等且唯一，事务内追加负向账本并撤销对应订阅。若该批积分出现使用记录，或后续续费依赖此订单有效期，则拒绝简单全额退款，需要先人工核算/按后续订单倒序处理，避免退钱后仍保留可消费额度。首版不支持部分退款和已消耗权益的自动折算。

### 固定周期销售规则

- 同一套餐版本续费：立即增加本次积分，有效期从当前订阅到期日顺延；本次积分到期日为顺延后的到期日。旧积分批次维持原到期日，不自动结转。
- 首次购买或已到期重购：从到账发放时起计算固定天数。
- 积分包：需要有效套餐，不变更套餐等级；积分从发放起按该商品天数独立到期。套餐到期后网关仍须禁止使用，即使某积分批次尚有余额（阶段 B 接入）。
- 暂不支持有效期内跨套餐版本升级/降级或按差价折算；同一用户同时只允许一个未处理的套餐订单。发放时再次核验，冲突转人工对账。
- 不自动扣款续费，不绑定代扣协议；已有环境、提示词组在权益到期/退款或超限后保留，桌面管理操作限制新增，提示词正文仍保存在用户本地，不托管到平台。

### 自动支付沙箱

仅隔离测试服务设置随机 `EDGE_SANDBOX_SECRET` 后启用。创建 `channel=sandbox` 的订单，由测试服务将 UTF-8 JSON 原始请求体的 HMAC-SHA256 十六进制摘要放入 `X-Payment-Signature`，POST 至 `/payments/sandbox/notify`：

```json
{
  "merchant": "edge-sandbox",
  "timestamp": 1794787200,
  "order_id": "服务端返回的订单号",
  "transaction_id": "唯一测试交易流水",
  "amount_cents": 2900,
  "currency": "CNY",
  "status": "success"
}
```

时间戳须在服务端当前时间 ±5 分钟内，签名覆盖完整请求体，重发时保留交易号并用当前时间重新签名。服务端核对签名、商户、订单渠道、成功状态、金额和币种；没有供普通客户端伪造「支付成功」的接口。`npm run test:platform:ui` 已包含完整签名发送和重复通知验证。生产环境留空沙箱密钥，使此渠道关闭。

## API 索引

运行后 `/docs` 提供交互式 OpenAPI 文档。管理员接口需要管理员 Bearer 令牌；仅在 `EDGE_ADMIN_MFA_REQUIRED=true` 时，修改操作额外需要 `X-Admin-TOTP`。

| 类别 | 路径 |
| --- | --- |
| 状态/公开配置 | `GET /health`、`GET /auth/config` |
| 登录 | `POST /auth/register`、`/auth/login`、`/auth/refresh`、`/auth/logout` |
| OIDC 设备授权 | `POST /auth/oidc/start`、`/auth/oidc/poll` |
| 当前账号与设备 | `GET /me`、`GET /devices`、`DELETE /devices/{id}` |
| 套餐/权益/账本 | `GET /plans`、`/subscription`、`/ledger?before=<记录ID>` |
| 用户订单 | `POST /orders`、`GET /orders`、`GET /orders/{id}`、`POST /orders/{id}/cancel` |
| 环境登记 | `GET/POST /workspaces`、`DELETE /workspaces/{id}` |
| 支付沙箱 | `POST /payments/sandbox/notify` |
| 管理套餐 | `GET/POST /admin/plans`、`POST /admin/plans/{id}/publish` |
| 管理订单 | `GET /admin/orders`、`POST /admin/orders/{id}/confirm`、`/retry-grant`、`/refund` |
| 管理审计 | `GET /admin/audit` |
| 管理概览 / 用户 | `GET /admin/overview`、`GET /admin/users` |
| 资源配额 | `POST /entitlements/reserve`、`GET /prompt-groups`、`DELETE /prompt-groups/{id}` |
| 收款配置 / 内置图片 | `GET/POST /admin/settings/payment`、`GET /payments/manual/qr/{wechat或alipay}` |

订单列表最近 100 条、管理订单最近 200 条；账本按 `before` 游标向前读取，每页最多 100 条。审计记录最近 200 条。完整历史保存在数据库，可备份后离线导出。大规模分页、运营查询及对账自动化留在阶段 C。

## LPB3568 / Linux 部署

仓库提供 [服务安装脚本](../scripts/install-platform-service.sh)：在 `/opt/edge-switch` 上传 `backend/` 并准备好 `.venv` 后，以 root 运行。脚本创建独立服务用户、私有环境文件和数据库，初始化默认套餐，启用 systemd 服务。重复运行会保留已有配置、账号和套餐设置。初始管理员邮箱、随机密码和认证器种子仅写入服务器 `/etc/edge-switch/initial-admin.txt`（root 可读），不进入日志或源码；可由管理员通过 SSH 安全读取并保存。

局域网试运行可保持后台只监听 `127.0.0.1:8090`。Windows 双击仓库根目录 `Connect-Board-Backend.cmd` 建立 SSH 本地转发，或运行 `powershell -File scripts/connect-board-platform.ps1 -HostName <板卡地址> -UserName <SSH用户> -LocalPort 8091`。在软件启动页的「平台连接设置」将 API 地址改为 `http://127.0.0.1:8091`，此时实际访问的是板卡服务。隧道依赖 SSH 密钥和板卡网络，电脑重启后重新运行连接脚本；板卡后台由 systemd 独立运行，关闭 MobaXterm 不会停止服务。该连接方式供本机试用，多用户公开访问需另外部署 HTTPS 域名入口。

1. 在 `/opt/edge-switch` 安装代码和 Python 3.12+ 虚拟环境，安装 `backend/requirements.txt`。此后端不依赖桌面/Tauri，也不需要 GPU。
2. 创建独立系统用户 `edge-switch`，将私有环境文件放在 `/etc/edge-switch/platform.env`（权限 `0600`），参考 [环境配置样例](../backend/.env.example)。`EDGE_DATABASE=/var/lib/edge-switch/platform.sqlite3`。所有真实凭据都由服务器注入，不在网页、桌面包或源码里。
3. 安装 [systemd 单元](../backend/edge-switch.service)。服务只监听环回，通过 HTTPS 反向代理或安全隧道发布 API。`--no-proxy-headers` 可防止客户端伪造来源 IP；如确需按用户 IP 限流，部署时仅信任固定的反向代理 IP，再启用代理头。默认限流桶按直连 IP 计算，共享反代入口会共用额度，应按试运行规模调整。
4. `npm run build` 后将 `dist/web` 作为静态站点发布，用户账号入口 `/account.html`；`index.html` 为桌面工作台入口。将前台实际 HTTPS Origin 加入 `EDGE_ORIGINS`，与 HTTPS API 地址对应，不用 `*`。客户端 API 地址可在页面连接设置修改。
5. 为收款码提供固定 HTTPS 图片地址。静态收款码只作展示，由操作员核实支付应用实际流水。默认不保存 SSH 地址/凭据，也不接收上游模型供应商密钥。
6. 保持数据库目录私有（包含 `-wal`、`-shm`）。操作系统磁盘加密与备份权限由部署侧管理。TOTP 为小规模试运行操作员共享种子，分员 MFA、凭据加密托管及更完整 RBAC 在正式运营阶段扩展。

SQLite WAL、`synchronous=FULL` 与事务保证已提交订单的持久化边界；硬件断电安全仍取决于存储与文件系统。使用可靠存储及电源，不把数据库放在不可靠的网络共享/TF 卡上。当前数据库访问集中在 `backend/db.py`，迁移 PostgreSQL 时仍需实现相应 SQL/事务适配，不宣称可以直接替换连接字符串。

### 独立 Web 管理后台与外网入口

`npm run build` 生成独立管理员页面 `dist/web/admin.html`。管理员直接登录；普通用户不能进入管理页，用户注册与订阅入口为 `/account.html`。网页版自动使用同站点 `/api`，无需在浏览器填写板卡回环地址。桌面版仍使用自己的平台连接设置。

当前板卡已部署：

- 外网管理后台：<https://qmb3568.tail1f3c61.ts.net:8443/admin.html>
- 局域网管理后台：<http://192.168.0.168:8092/admin.html>
- 外网用户注册与订阅：<https://qmb3568.tail1f3c61.ts.net:8443/account.html>
- 桌面客户端可配置的平台 API：`https://qmb3568.tail1f3c61.ts.net:8443/api`

管理员账号为 `admin@edge-switch.local`。初始密码与可选认证器 Base32 种子保存在板卡 `/etc/edge-switch/initial-admin.txt`，本机私有副本为 `build/board-deployment/initial-admin.txt`，不入库。管理员登录后自动加载数据，无需输入动态验证码或点击读取。默认 `EDGE_ADMIN_MFA_REQUIRED=false`；如运营者主动设为 `true`，修改操作才需要认证器六位验证码，查询数据仍不需要。管理员角色、登录认证、会话撤销和操作审计始终保留。不要把管理员凭据发给普通用户。

管理页支持套餐草稿、价格/有效期/积分/环境等权益调整、发布套餐、订单人工核对开通、退款登记，以及收款码 HTTPS 图片地址和付款说明。收款配置写入数据库，修改后新订单采用新设置；真实支付渠道签名密钥仍只由服务器配置。此阶段未接入模型网关和供应商管理。

板卡静态站点目录为 `/opt/edge-switch/web`；[Nginx 配置](../backend/edge-switch-web.nginx.conf) 独立监听 `8092`，将 `/api/` 转发到本机 `8090`。更新时先备份数据库，再上传 `backend/` 和构建后的 `dist/web/`，同时将两张收款码部署到 `/opt/edge-switch/image/`，保持原数据库和私有环境文件，重启 `edge-switch` 服务。

安装 Web 入口（需先安装 Nginx）：

```bash
sudo install -m 644 /opt/edge-switch/backend/edge-switch-web.nginx.conf /etc/nginx/sites-available/edge-switch-web
sudo ln -sfn /etc/nginx/sites-available/edge-switch-web /etc/nginx/sites-enabled/edge-switch-web
sudo nginx -t && sudo systemctl reload nginx
sudo tailscale funnel --bg --https=8443 http://127.0.0.1:8092
sudo tailscale funnel status
```

外网使用板卡现有 Tailscale Funnel 的 HTTPS 穿透，不需要路由器端口映射，也不依赖 Windows SSH 转发或 MobaXterm。保留原有 `443 → 8080` 应用，Edge Switch 单独使用 `8443 → 8092`。需要板卡、`edge-switch`、Nginx 和 Tailscale 持续在线，且 Tailscale 身份有效；本次检查板卡身份于 2026-12-14 到期，应由设备管理员届时续期。停止此入口可执行 `sudo tailscale funnel --https=8443 off`，不影响原有 443 入口。

### 备份与恢复

```bash
python -m backend.manage backup /secure-backups/platform-2026-11-16.sqlite3
```

该命令使用 SQLite 在线备份 API 并做 `integrity_check`，不会将活动数据库与 WAL 拆开复制。备份包含账号、密码哈希、短期 OIDC 设备授权数据、订单和账本，应加密后异地保存。恢复时停止服务，将备份复制至**新的数据库路径**（避免旧 WAL 混入），修改 `EDGE_DATABASE`、验证完整性和账号/订单/账本后启动；待确认恢复成功再切换 DNS/API 地址。凭据环境文件单独安全备份。数据库迁移版本记录在 `schema_versions`，初始化幂等。

## 验证命令

```text
npm test
npm run test:platform
npm run test:platform:ui
npm run build
npm run format:check
```

Python 测试需安装 `pytest`，浏览器验证使用 `@playwright/test`（Windows 使用已安装的 Edge；其他平台需安装 Playwright Chromium）。浏览器脚本启动隔离数据库和临时服务，使用测试账号与测试 TOTP 种子，结束后关闭并清理，截图仅保存在忽略的 `build/platform-verification/`。覆盖真实 HTTP API 的管理员发布套餐、用户注册下单、收款确认、权益查询、沙箱重复通知、令牌不落本地存储、重载退出登录与移动端布局。
