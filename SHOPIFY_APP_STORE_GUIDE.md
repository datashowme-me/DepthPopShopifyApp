# DepthPop for Shopify — Public App Store 上架操作手册（方式 2）

本仓库已按 **Shopify App Store 公开分发（Public Distribution）** 标准内置以下核心能力：
- `shopify.app.toml`：Managed Installation 嵌入式配置、最小商品权限（`read_products,write_products`）与 3 个强制 GDPR 合规 Webhook 声明。
- `server/shopify.ts`：
  - `POST /api/shopify/webhooks`：原始请求体 HMAC-SHA256 恒定时间签名验证（`customers/data_request`、`customers/redact`、`shop/redact`、`app/uninstalled`）。
  - `GET /api/shopify/products`：通过 App Bridge Session Token + Managed Token Exchange 拉取商家真实商品目录。
  - `POST /api/shopify/staged-upload` & `POST /api/shopify/publish-media`：`stagedUploadsCreate` 浏览器直传 + `productCreateMedia` 一键挂载回商品详情页。
  - `POST /api/shopify/billing/subscribe`：`appSubscriptionCreate` 官方月度订阅结算（服务端锁定 $19 / $49 定价与试用期）。

---

## 上架发布 5 步走

### 第 1 步：通过 GitHub + Cloudflare Pages 零成本部署（推荐）
本仓库已内置完整的 **Cloudflare Pages Functions**（`functions/api/*` 与 `functions/_middleware.ts`）和 `wrangler.toml`，无需维护独立 Node 服务器：
1. 点击聊天中的 **Push to GitHub** 按钮，将代码同步到你的 GitHub 仓库。
2. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**，选择你的仓库。
3. 填写构建配置：
   - **Framework preset**：`None`（或 `Vite`）
   - **Build command**：`npm run build`
   - **Build output directory**：`dist`
4. 在 **Settings → Environment variables（生产与预览环境）** 中添加密钥（切勿写入代码仓库）：
   - `SHOPIFY_API_KEY`：你的 Partners Client ID（例如 `eb712dd5f091c1a1219f64fd78b3e16c`）
   - `SHOPIFY_API_SECRET`：你的 Partners Client Secret（设为 **Encrypt / Secret**）
   - `SHOPIFY_APP_URL`：Cloudflare 分配的 HTTPS 域名（如 `https://depthpop-studio.pages.dev` 或自定义域名）
   - `SHOPIFY_BILLING_TEST`：开发店审核与测试期可设为 `true`，正式对外收费时删除或设为 `false`
   - `GEMINI_API_KEY`：可选，用于云端 AI 语义锁焦（不配置时自动使用浏览器本地离线锁焦）

> 如果你偏好传统 Node.js 平台（Cloud Run / Render / Railway / Fly.io），同样可直接用 `npm run build` + `npm start` 运行 `server.ts`，环境变量完全一致。

### 第 2 步：更新 Shopify Partners 后台应用 URL
部署拿到 `https://你的域名.pages.dev` 后，直接到 **Shopify Partners 后台 → 你的应用 → Configuration（配置）** 更新以下字段并点击 **发布（Release）**（无需本地装 CLI）：
- **App URL**：`https://你的域名.pages.dev`
- **Allowed redirection URL(s)**：`https://你的域名.pages.dev/api/auth/callback`
- **Compliance webhooks（GDPR 强制接口）**：全部指向 `https://你的域名.pages.dev/api/shopify/webhooks`
- **Scopes**：`read_products,write_products`

> 如需使用本地命令行同步，也可更新 `shopify.app.toml` 中的 `application_url` 后执行 `npx @shopify/cli app deploy`。

### 第 3 步：在开发店（Development Store）全链路验收
1. 在 Shopify Partners 后台点击 **Select store** 安装到你的 Development Store。
2. 确认应用在 Shopify Admin iframe 内正常加载，商品目录能正常拉取。
3. 任意上传或选择一个商品视频，完成一次本机 WebGL2 渲染并验证视频成功挂载到该商品的 **Media** 列表。
4. 在「订阅与算力」页点击开通 **Merchant Pro ($19/月)**，确认成功跳转至 Shopify 官方测试订阅确认页。

### 第 4 步：准备 App Store 审核物料
1. **应用图标**：`1200 × 1200` PNG（无透明边角）。
2. **演示视频（Screencast）**：2 分钟内展示「选择商品视频 → 拖动 Before/After 分屏对比 → 切换预设 → 本机渲染并一键回写商品详情页」。
3. **测试账号说明**：告知审核员应用采用 Managed Installation + 浏览器本地 GPU 渲染，安装后无需额外注册即可直接测试。
4. **隐私政策 URL**：使用你的生产域名隐私说明页（应用页脚已内置完整 GDPR 声明）。

### 第 5 步：提交 Public Distribution 审核
在 Partners 后台进入 **Distribution → Choose Shopify App Store → Submit app for review**。审核周期通常为 5–10 个工作日。
