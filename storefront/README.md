# FlowKey 独立卡密店铺（测试支付版）

顾客打开店铺链接，选择商品、创建订单、模拟付款后领取卡密，再到 FlowKey 客户端粘贴激活。店铺独立运行，不依赖客户端、旧钱包或账号后台。店主在 `/admin.html` 设置商品名称、说明、价格和上架状态，并批量导入已有 FlowKey 卡密；店铺不会自动生成可激活的卡密。

**当前只有测试支付，没有接入易支付或其他真实收款渠道。测试模式下任何持有订单凭证的人都能模拟付款并取卡，务必只导入虚构测试卡密。正式销售前必须完成真实支付对接和验证。**

## 本地试用

需要维护者电脑安装 Node.js（使用支持当前 Wrangler 的 LTS 版本）和 npm。顾客无需安装。

在本目录运行：

```powershell
npm ci
npm run setup:local
npm run db:local
npm run dev
```

按终端提示打开本地地址（通常为 `http://localhost:8787`），后台为 `/admin.html`。管理密码位于本地生成的 `.dev.vars` 的 `ADMIN_PASSWORD`。该文件已忽略，初始化命令不会覆盖它。管理员 Cookie 要求安全环境，请使用 localhost 或线上 HTTPS，不要使用普通 HTTP 的局域网 IP。

先创建一个商品并勾选上架，导入例如 `augenstern-demo-only-001` 这样的虚构测试卡密，再在首页购买并模拟付款。这类测试字符串不能激活真实客户端。

## Cloudflare 免费计划部署

这是 Workers + D1 项目，使用 Workers 部署，不能只把静态页面上传到 Pages。无需购买 VPS 或域名。Workers/D1 免费额度受 Cloudflare 当时的配额和条款限制；支付商的交易手续费另计。

1. 注册或登录 Cloudflare，选择免费计划。打开 Workers 和 Pages，首次使用时根据提示设置 Workers 子域名。
2. 在本目录终端登录并创建数据库：

   ```powershell
   npx wrangler login
   npx wrangler d1 create flowkey-store
   ```

3. 将创建命令返回的 `database_id` 填入 `wrangler.jsonc` 的 D1 配置，替换 `REPLACE_WITH_YOUR_D1_DATABASE_ID`。保留 `DB` 绑定名称。
4. 逐项配置线上秘密；命令会提示输入值，不要把值直接写进命令行、源码或聊天记录：

   ```powershell
   npx wrangler secret put ADMIN_PASSWORD
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put INVENTORY_KEY
   npx wrangler secret put TEST_PAYMENT_SECRET
   ```

   `ADMIN_PASSWORD` 使用独立强密码；其他值使用密码管理器生成的独立随机值。`SESSION_SECRET` 和 `TEST_PAYMENT_SECRET` 建议至少 32 字节随机值；`INVENTORY_KEY` 必须是 32 字节随机值的 64 位十六进制表示。测试环境和未来生产环境使用不同密钥与数据库。`.dev.vars` 不会自动作为线上秘密上传。

5. 初始化线上数据库并部署：

   ```powershell
   npm run db:remote
   npm run deploy
   ```

6. 终端会输出实际的 `https://flowkey-store.<你的子域名>.workers.dev` 地址，后台在该地址的 `/admin.html`。只导入测试卡密，走完上架、下单、模拟付款、再次取卡流程。本文不代表已经部署成功。

默认 `PAYMENTS_MODE=test`，页面会醒目提示测试。若要关闭购买，将配置改为 `PAYMENTS_MODE=disabled` 后重新部署。任何非 `test` 值都不会启用真实收款；不能仅通过修改这个变量让易支付生效。

## 库存、订单与维护

- 每个订单仅购买一张卡；价格按下单时保存，修改商品不会更改既有订单价格。
- 下单原子占用库存 15 分钟，超时释放；数据库约束和触发器防止并发重复发卡。定时任务每 10 分钟清理，也会在下单、查询时清理。
- 库存使用 AES-256-GCM 加密保存；后台列表不展示明文卡密。重复卡密整批拒绝，每批最多 100 张。
- 顾客需要保存订单号与取卡凭证。当前页面通过 sessionStorage 恢复最近订单；跨浏览器或关闭会话后应凭保存的信息查询。没有账号、邮件找回或售后工单系统。
- 备份 D1 数据库并在独立安全位置备份 `INVENTORY_KEY`；丢失密钥无法恢复库存。已有库存时不能直接替换密钥，需另行实现迁移。更改管理员密码后同时轮换 `SESSION_SECRET`，使既有登录失效。
- 管理后台使用单管理员密码和 8 小时会话，尚无多管理员、双因素登录、退款或支付对账功能。

## 对接真实支付前

需要支付服务商确认支持销售此类卡密，并提供公开接口文档、商户身份与服务端密钥。后续需实现创建真实支付订单、回调验签、核对金额/币种/订单与支付状态、必要的服务端查单，以及退款和超时付款处理。页面跳转成功不能作为到账依据。本版本的 HMAC 测试回调不是易支付接口。

## 验证

```powershell
npm test
npx playwright install chromium
npm run test:ui
npx wrangler deploy --dry-run --outdir test-output/worker
npm audit
```

页面测试默认使用已安装的 Microsoft Edge（可通过 `PLAYWRIGHT_CHANNEL=chromium` 使用 Playwright Chromium）；真实 Worker/D1 模拟器处理请求，测试不访问支付商、不扣款。截图输出到忽略目录 `test-output/`。

代码为本项目独立编写，未复制 EdgeKey 实现。线上 Worker 不依赖第三方运行时包；Wrangler、Miniflare 和 Playwright 仅用于开发、部署与验证。
