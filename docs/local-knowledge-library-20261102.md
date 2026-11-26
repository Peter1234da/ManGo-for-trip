# 本地知识库与卡片素材库

2026-11-02 初版；2026-11-08 更新为仅本地检索。当前版本 `mango-cloud`，仅后端、资料和维护命令变更，前端页面未修改。

## 当前可用能力

- 本地 D1/SQLite 保存公开来源、历史版本、精确事实及文本分块。固定使用本地 BM25，不需要检索服务凭据或额外模型进程。
- 中文分词、双字词及有限同义词扩展，按 BM25 排序；900 字分块、160 字重叠，每个来源最多返回两块，默认最多八块。来源、采集日期、版本和原文偏移随结果返回。
- 这是本地文本检索 RAG，**没有向量 embedding**。长问句可由 Agent 拆成关键词查询；召回能力受已有摘录覆盖限制。查询只包含旅行条件，不包含私人档案原文。
- 当前 18 份当前版本资料、21 个分块，覆盖昆明/大理/丽江 15 个景点。包含既有 16 份资料和本次新增的两份大理体验资料。只对实际收录内容负责，不表示云南全部景点或实时事实已收齐。
- 复用 `packages/travel-kit/src/seed.mjs` 的 21 张景点卡、39 项可用素材；其中 11 张景点卡有照片，另有餐饮、交通、活动和装饰插画。没有制作新图片，也没有替换现有页面设计。

## Agent 如何调用

本地 `/api/agent/chat` 的 Agent 执行循环已经接线。云端模型提出 tool call，由本地后端查询 SQLite 或素材目录，再将必要结果回传模型。无需公开本机数据库或开公网入口。

| 工具 | 用途 |
| --- | --- |
| `search_travel_knowledge` | 按需求查本地分块，支持城市、准确景点编号、来源类型 |
| `lookup_place_facts` | 查准确景点事实、适用日期、过期/冲突/缺失 |
| `read_knowledge_source` | 读本轮检索命中的本地来源，支持关键词和偏移 |
| `search_card_library` | 按城市、地域、标签或关键词查景点卡，返回 `knowledgePlaceId` |
| `search_material_library` | 查照片、食物、交通、活动插画，支持分类和交通方式 |
| `remember_travel_sources` | 仅积累本轮实际抓取的公开网页，导入后立即本地分块；本地模式不自动上传 |

卡片 `id` 用于推荐 `catalogId` 或行程 `cardId`。`knowledgePlaceId` 用于事实查询；它与素材库 `placeId`、高德 `poiId` 是不同编号，不能互换。餐饮素材 `id` 可写入草稿的 `foodAssetId`。后端检查景点同名同城、餐饮地域与素材状态。生成草稿不保存正式行程，仍由用户确认。

素材的 `src` 为 `/travel-assets/...`，精灵图必须读取 `sprite` 裁切。来源/授权见 `attribution`，已有饮食事实链接见 `factualSources`。插画不是实拍，文案不是已核实知识。

## 维护命令

在 `mango-cloud` 下启动当前本地服务，再执行：

```sh
npm run db:local
npm run knowledge -- status
npm run knowledge -- reindex
npm run knowledge -- search '喜洲古镇 漫步 建筑' 大理
npm run knowledge -- lookup 云南省博物馆 昆明 2026-11-03
npm run knowledge -- read ks-来源编号
npm run knowledge -- library-status
npm run knowledge -- cards 古镇 大理
npm run knowledge -- assets '' 大理 food
npm run knowledge -- import data/knowledge/dali-local-experience-20261102.json
```

若当前命令环境没有 npm，可用本机已有 Node 执行 `scripts/knowledge.mjs`，参数不变。当前 Codex 环境 Node 路径为 `/Users/xuanyuchen/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node`。

`db:local` 在迁移前使用 SQLite 在线备份，原数据保留在 `.wrangler/local-migrations/backups/`。本次新增表为 `knowledge_chunks`，只保存派生分块，`reindex` 不更改原始来源与历史版本。新导入/重复导入均更新分块，搜索会补齐旧资料缺失的索引。PDF 必须有已取得的正文/摘录才能参与本地文本检索；此实现不包含 OCR。

`status.local` 报告本地当前来源、缺正文资料和索引覆盖情况。`reindex` 重建本地派生索引；已移除云端切换、上传、同步及其状态字段。历史资料和旧数据库记录保留。当前运行说明见 [本地后端](local-backend.md)。

可直接使用以下已登录、同源 API（保留现有身份验证；不向网页暴露 API 密钥）：

- `GET /api/knowledge/status`、`GET /api/library/status`
- `POST /api/knowledge/search`：`{"query":"喜洲古镇 建筑","city":"大理"}`
- `POST /api/knowledge/read`：`{"sourceId":"检索结果的 sourceId"}`
- `POST /api/library/cards`：`{"query":"古镇","city":"大理"}`
- `POST /api/library/assets`：`{"city":"大理","category":"food"}`
- `POST /api/knowledge/reindex`：`{}`，仅本地维护

新增素材继续维护共享 `seed.mjs` 目录及对应 `public/travel-assets/` 文件，保持稳定编号、实际文件、地域与授权信息；前端上传到浏览器私有存储的自定义素材并未自动转成公共后端目录。

## 新增资料与边界

两份资料已在本次打开原网页后，保存必要短摘录和明确标注的整理摘要，清单在 `data/knowledge/dali-local-experience-20261102.json`：

- [文化和旅游部：大理非遗路线](https://zhuanti.mct.gov.cn/fymstslvxlzs/xl_detail/9701.html)，页面发布日期 2026-02-06。
- [中旅国际：大理洱海生态廊道](https://www.ctgii.com/scenic/holiday/967)，未给出明确发布日期，保留为未知。

采集日期均为 2026-11-02。摘要不是逐字原文；有关老人适宜性、无障碍、实时人流、班次与预约余量的缺失不能被检索分数补足。易变事项继续通过精确事实和出发前公开查询复核。相关片段会发送给现有云端回答模型，因此整个应用不是完全离线运行。

## 本次验证记录

没有编写或运行回归测试。做了代码逻辑审查、语法/TypeScript/ESLint 检查及真实本地接口观察：

- 增量迁移成功；18/18 份有正文的当前资料完成索引，21 个分块。
- 大理偏好查询返回两份带来源的资料；昆明博物馆查询命中服务开放信息；东京筛选返回 `empty`。
- 精确事实查询与本地原文读取 HTTP 200，原文读取 `mode=local`。
- 大理古镇卡、当地食物和火车素材查询成功；39 项素材均返回 HTTP 200 且为图片类型。
- 实际 DeepSeek Agent 经 `/api/agent/chat` 完成本地检索、原文读取和卡片/餐饮素材查询，返回 `dali-xizhou` 与 `food-dali-breakfast`。查询回合未更改长期偏好，未保存行程。
- 另一次真实 Agent 调用的工具记录确认执行了两项素材查询；返回的临时草稿分别包含 `cardId=dali-xizhou` 和 `foodAssetId=food-dali-breakfast`，未定位景点保持无坐标，长期偏好未变化，也未调用正式保存接口。
- 前端 `app/`、`components/`、`public/` 共 207 个文件与开工快照哈希一致。

本次未做浏览器视觉验收，因为页面未修改；没有云端发布。

## 2026-11-02 后续完善

以下是初版完成后的增量修改，上面的实际调用记录属于初版。本轮按用户要求仅做代码逻辑审查与静态检查，不编写或运行回归测试，也未重新调用云端模型或浏览器验收。

- 继续使用现有 D1 和 BM25，没有新增数据库、迁移、embedding API 或模型进程。未改行程、长期偏好、结构化事实的表结构和保存逻辑。
- 已通过 `city` 筛选时，城市词不再单独支撑另一个主题的命中。例如 `query=大理 滑雪, city=大理` 需要匹配滑雪主题。城市单独查询仍可浏览已收录资料。标题与正文分别计分，标题权重较低；返回原始词命中、扩展词命中、词项覆盖率，分数不表示事实可信度。高度重叠的同来源片段不重复占上下文。
- 只对本轮查询命中的来源登记读取权限，同时接受片段 `id` 与资料 `sourceId/knowledgeSourceId`。引用仍使用具体片段的 `id` 和原文；没有放开任意来源读取。
- `read` 返回 `patternFound`，找不到关键词时明确报告缺失，不把资料预览当成命中；本地读取返回 `endOffset/nextOffset` 支持继续阅读。资料中的“整理摘要”不能当成来源逐字原话。
- 每条入库结果分开报告 `localStatus`、`status` 和 `chunkCount`。`ready` 才可参加本地当前版本检索；`missing_text` 表示文件已保存但需要正文；`historical` 表示历史版本保留、不参加默认检索。同一批次存在多个版本时按最终当前版本判断。
- 本地入库顶层状态为 `local_ready` 或 `local_partial`；`status.local` 新增 `totalSourceCount/missingTextCount`，不再隐藏无正文 PDF。原 `sourceCount` 仍指有正文的当前来源数量。页面入库进度按本地状态显示。
- 维护命令可按景点/来源类型查询，并按偏移读下一段：

```sh
npm run knowledge -- search '喜洲 建筑' 大理 cn-yn-dali-xizhou official
npm run knowledge -- read ks-来源编号 '' 5000
```

本轮不新增或删除原始资料，不执行数据库重建；现有分块可直接复用。检索仍属于词法 RAG，不能当成完整语义理解或实时事实核验。回答生成继续使用现有云端模型，整个应用并非完全离线。
