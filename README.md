# 走你！（ManGo！）

走你！是一个帮你排旅行的助手：跟芒果色的小助手「团团」说想去哪、玩几天、和谁去、什么节奏，缺什么团团只补问一句，然后查资料、地点、交通、酒店和天气，排出一份按天分好、不赶路的行程草稿；用户在对话里或「行程画布」上改，确认后保存，可以发只读或协作链接给同行的人，也能生成海报。首页顶部还可以切到「Staycation」（还在打磨）：说城市、每晚预算和入住日期，团团从飞猪挑出预算内的好酒店，选中一家后围绕酒店里的泳池、SPA、下午茶和餐厅排好这一两天。

技术上是 Next.js 写法的 React 页面，由 vinext（基于 Vite）打包，跑在本机的 Cloudflare Workers 运行环境里，数据存在本机 SQLite（D1）。团团用阿里云百炼上的通义千问（`AGENT_PROVIDER=bailian`，Token 套餐地址）：排行程这类要深度思考的一步用 qwen4-max 并联网搜索，读需求、写话、挑酒店用 qwen3.8-flash；主模型额度用完时自动换百炼上的 deepseek-v4.1-flash；联网搜索、语音转文字和行程海报（qwen-image-3.0-pro）也走百炼，只有读网页原文用 DeepSeek（实测比百炼快、给的是原文）；酒店、车次和航班来自飞猪 flyai。对外分享靠 cpolar 内网穿透把本机 8787 端口开出去。

## 评委本地体验（约 10 分钟）

只需要一个**阿里云百炼 API Key**，其余（飞猪、高德、DeepSeek）都不用填。

1. 准备 Node.js 22.13 或更新版本，下载代码并安装：

   ```bash
   git clone https://github.com/Peter1234da/ManGo-for-trip.git
   cd ManGo-for-trip
   npm install
   ```

2. 在项目根目录新建 `.dev.vars` 文件，写入下面四行（`.dev.vars` 不会被提交）：

   ```
   AGENT_PROVIDER=bailian
   BAILIAN_API_KEY=你的百炼 Key
   AUTH_SECRET=随便一串 32 位以上的字母数字
   AUTH_SMS_MODE=development
   ```

   用的是百炼 **Token 套餐**（`sk-sp-` 开头）的 Key，再加一行 `BAILIAN_BASE_URL=https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`；按量付费的 Key 不用加。

3. 准备本机数据库，再启动：

   ```bash
   npm run db:local
   npm run dev
   ```

4. 浏览器打开 http://localhost:5173 ，点登录页底部的「本地调试 · 无需手机号」进入。建议用手机尺寸查看（浏览器开发者工具里切到手机模式）。

5. 试一试：
   - 在首页直接说「云南5天，我跟我女朋友去，轻松一些，要能出片。我从广州出发，下周一开始」，约 3 分钟排好按天的行程后，点「点开在画布里看看、改改」，在画布上看路线、改行程、保存和分享。
   - 首页顶部切到 **Staycation**（还在打磨），说「杭州，每晚 1500 以内，12 月 5 日入住，住 1 晚，想住一晚好酒店」。约半分钟后出三家酒店卡片，左右滑动切换；点「就住这家，帮我排」，团团围绕这家酒店排两天。
   - 想看会员权益：说「就住「上海浦东丽思卡尔顿酒店」，12 月 12 日入住，住 1 晚，我是万豪白金」。

选填：`AMAP_SERVICE_KEY`、`AMAP_JS_KEY`、`AMAP_SECURITY_CODE`（高德，用于国内的地图、定位和更多酒店照片；国外行程的定位和底图用 OpenStreetMap 的公开数据，不用填 Key），`DEEPSEEK_API_KEY`（读网页原文，让酒店详情更全），`FLYAI_API_KEY`（飞猪，不填也能查）。完整配置项见 `.dev.vars.example`。

## 目录

| 目录 | 放什么 |
| --- | --- |
| `app/` | 页面路由（Next.js 按文件名生效）；没有对应页面的请求（`/api/*` 接口、照片等）都由 `app/[...path]/route.ts` 交给 `lib/mango/cloud-api.mjs`。 |
| `components/mango/` | 全部界面组件；`screens/` 是一页一个的页面，`travel/` 是前端状态（`TravelProvider.tsx`）、画布、离线、海报等功能模块。 |
| `lib/mango/` | 服务端逻辑：接口路由、账号登录、团团的对话与排行程流程（`agent.mjs`、`trip-pipeline.mjs`）、搜索、知识库、高德与国外地点（`overseas-places.mjs`）、天气、飞猪等。 |
| `packages/travel-kit/` | 和框架无关的行程编辑器、卡片素材目录和画布模型，前后端共用。 |
| `db/schema.ts`、`drizzle/` | 数据库表结构和迁移文件（迁移只增不删）。 |
| `data/` | 知识库原始资料（`knowledge/`）和各省景点照片（`travel-photos/`）。 |
| `public/` | 直接按网址提供的静态文件：图标、团团头像、启动页图、离线阅读器等。 |
| `scripts/` | 启动、打包、数据库迁移、知识库导入、后台任务进程、飞猪桥接；`eval/` 是团团评测，`user-admin/` 是本机看用户用量的小后台。 |
| `test/` | 自动测试（`node --test`）。 |
| `design/` | 设计稿和设计系统：`mango-design-system/` 里的颜色、字号等 tokens 被 `app/globals.css` 直接引用；其余是团团造型和参考图。 |
| `build/` | 本地运行环境用的 Vite 插件和 Worker 入口。 |
| `docs/` | 各功能的说明。 |

## 启动

第一次在新电脑上：把 `.dev.vars.example` 复制成 `.dev.vars` 填好密钥（真实密钥不要提交），再运行 `npm install` 和 `npm run db:local`（按 `drizzle/` 迁移准备本机数据库，会先备份已有数据库）。

- **开发版**（改代码时用，改完页面自动刷新）：双击 `启动开发版.command`，或运行 `npm run dev`，打开 http://localhost:5173 。登录页有「本地调试」入口，不用手机号。
- **分享版**（给朋友用的正式版）：双击 `重新打包并启动.command` 用最新代码打包并在 8787 端口启动；只想启动、不重新打包时双击 `启动分享版.command`（它用单独的一份 `share-dist/`，并把大图压小）。然后开着 cpolar 把 8787 穿透出去。
- 开发版和分享版默认读写同一个本机数据库，同时开两个容易出错；要同时开时，开发版设 `MANGO_DEV_STATE=<另一份数据目录>` 启动。
- `查看用户用量.command`：在本机 8790 端口打开用户用量后台，只监听本机，不要穿透出去。

两种启动方式都会顺带启动后台任务进程（团团的回复在后台排队生成）和飞猪查询桥接。

## 检查和评测

```bash
npm run typecheck
```

```bash
npm run lint
```

```bash
npm test
```

```bash
npm run build
```

团团评测会像用户一样把 `scripts/eval/cases.json` 里的题目发给本机开发版，跑硬性检查并请模型给“读起来像不像人话”打分，报告写进 `artifacts/evals/<时间>/report.md`。先把开发版启动好，再运行：

```bash
npm run eval -- --label 这次改了什么
```

只跑几题用 `--only 题目id1,题目id2`。评测会真实调用模型，按用量计费；跑的时候别让电脑睡眠。

## 延伸阅读

- [本地后端与访问方式](docs/local-backend.md)：数据库位置、知识库导入和检索命令
- [手机号登录](docs/phone-login-20261113.md)、[后端可靠性](docs/backend-reliability-20261113.md)
- [离线行程](components/mango/travel/OFFLINE.md)、[travel-kit](packages/travel-kit/README.md)
- [设计系统交接说明](design/mango-design-system/交接说明.md)
- 团团的说话规范在仓库上一层的 `AGENTS.md`
