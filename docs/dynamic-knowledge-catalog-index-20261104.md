# 动态景点目录与本地预建检索索引

日期：2026-11-04；2026-11-08 更新为仅本地检索。适用范围：当前 `mango-cloud` 本地开发副本。

本次把知识景点目录交给数据库管理，把正文分词和词频生成移到入库、维护阶段。继续使用 DeepSeek、本地 D1/SQLite 和现有事实核对流程。行程、长期偏好、原始资料及历史版本仍使用原有 SQL 存储；前端页面不在此次修改范围。

目录现在可以登记其他城市的景点，但这不表示全国资料已经收集完成。照片卡和插画库仍是独立素材库；没有照片卡的景点也可以有目录记录和知识资料。

## 数据与调用关系

```mermaid
flowchart LR
    A[维护人员登记景点] --> B[knowledge_places 数据库目录]
    C[采集公开原文] --> D[knowledge_sources 原文与版本]
    B --> E[景点与来源关联]
    D --> E
    D --> F[分块并预建词项索引]
    Q[用户问题] --> G[DeepSeek Agent]
    G --> H[查询目录与检索候选]
    B --> H
    F --> H
    H --> I[SQL 精确事实与原文核对]
    D --> I
    I --> J[带来源的回复或行程提案]
```

`knowledge_places` 是目录记录的主存。名称、城市和稳定 `id` 不再由业务代码中的云南常量列表授权。目录支持 `aliases`、`province`、`district`、`adcode`、`updated_at`；省区信息未知时可省略，不要求猜测。

目录维护保留已有编号和来源关联。已有编号不能直接改指另一城市或另一规范名称；别名按增量合并，省略的地区字段保留，显式 `null` 可清空地区字段。正式更名或地点合并应另做数据迁移。同名景点使用城市、区县筛选或直接选择已返回的编号。

| 标识 | 用途 |
| --- | --- |
| 目录 `id` / `placeId` / `knowledgePlaceId` | 指向 `knowledge_places`，用于关联资料和精确查事实 |
| 检索结果 `id` | 指向资料片段，用于本轮引用 |
| `sourceId` / `knowledgeSourceId` | 指向原始资料的具体版本，用于读原文 |
| `catalogId` / `cardId` | 指向照片或景点卡素材 |
| `foodAssetId` | 指向餐饮插画素材 |
| 高德 `poiId` | 用于真实地点定位和路线查询 |

这些编号不能互换。目录命中只说明登记过地点，不证明有资料，也不证明景点当前开放。

## 目录接口与 Agent 工具

- `GET /api/knowledge/places`：支持 `query`、`city`、`province`、`district`、`adcode`、`limit`、`offset`，返回 `places` 与 `nextOffset`；单页最多 100 条。
- `POST /api/knowledge/places`：本机维护接口，请求 `{ "places": [...] }`，每批 1–50 条。保留现有登录、同源和本机访问限制。
- Agent 工具 `search_knowledge_places`：只读目录发现，可按名称或别名寻找统一景点编号，并分页读取。Agent 没有目录批量维护工具。
- `search_card_library`：查询素材后再按数据库目录关联 `knowledgePlaceId`；素材数量不限制知识目录范围。

维护命令会通过已有本地开发登录流程取得会话，不读取或打印模型密钥。

```bash
cd '/Users/xuanyuchen/Documents/ChatGPT/ManGo！/mango-cloud'
npm run knowledge -- places 博物馆 昆明
npm run knowledge -- places '' 大理 0
npm run knowledge -- import-places data/knowledge/places.json
```

`import-places` 接受数组或 `{ "places": [...] }`，自动按 50 条分批。以下只是清单格式示例，不表示已执行导入：

```json
{
  "places": [
    {
      "id": "cn-yn-kunming-yunnan-museum",
      "city": "昆明",
      "name": "云南省博物馆",
      "aliases": ["云博"],
      "province": "云南"
    }
  ]
}
```

新地点先登记目录，再按已有 `import` 命令录入带 `placeIds` 的真实公开资料。目录登记本身不会生成攻略、事实或来源。

## 迁移与索引回填

新增迁移 `drizzle/0006_dynamic_catalog_search_index.sql` 在原有表上添加目录元数据和索引，并新增两个派生表：

| 表 | 内容 |
| --- | --- |
| `knowledge_search_documents` | 分块编号、资料编号、分词总数、索引版本 |
| `knowledge_search_terms` | 词项到分块的倒排关系、正文词频和标题命中 |

迁移保留现有资料、事实和关联；历史迁移文件不被改写。新环境也补齐原始云南种子目录中的云南省博物馆记录。结构迁移与存量正文回填是两个步骤：

```bash
npm run db:local
npm run knowledge -- reindex
npm run knowledge -- status
```

先使用现有本地迁移脚本备份数据库并执行结构迁移。预览服务可用后，`reindex` 每批处理 10 份当前版本资料；接口单批最多 20 份，返回 `nextCursor`、`complete` 和 `indexVersion`。CLI 持续处理后续批次，有累计进度，游标不前进时停止；一次命令最多处理 10000 批。中断后可从已知游标继续：

```bash
npm run knowledge -- reindex '<上次返回的 nextCursor>'
```

回填只重建派生分块和词项索引，不重写来源正文、来源版本或事实引文。索引按单份资料原子替换；旧分块对应的派生索引通过外键级联清理。之后正常导入资料时同步构建索引；来源登记、标题修正、事实更新与对应索引在同一事务中提交，失败则一并回滚。历史资料仍保留，默认检索只使用当前来源版本及当前索引版本。

搜索请求只读索引，不会偷偷回填或重建缺失数据。`status.local` 中应检查：

- `method` 为 `local-bm25-indexed`，`indexVersion` 与当前代码常量一致。
- `indexedSourceCount` 应覆盖当前有正文的 `sourceCount`。
- `indexedChunkCount` 应覆盖当前来源的 `chunkCount`。
- `needs_index` 表示仍需回填；`needs_text` 表示有资料缺少可检索正文；`ready` 表示当前正文的索引覆盖完整。

`ready` 不表示旅行事实全部核实。仅图片的 PDF 仍需要正文或后续 OCR；此次不会自动替 PDF 生成文字。当前只报告本地索引状态。

## 检索实际做什么

`lib/mango/knowledge-index.mjs` 提供 `indexSource`、`searchIndex`。入库时按 `Intl.Segmenter` 的词项边界分词，一次真实出现只计一次，不再额外叠加跨词相邻双字来抬高词频；正文中真实重复出现的词仍正常累计。标题命中单独保留。ICU 仍可能把名词切开；问题包含较完整词项时，单字汉字碎片不再计入覆盖率，纯单字查询仍保留。

提问时只对问题分词。SQL 根据预存词频、词项命中和当前城市/景点/来源范围计算 BM25，先排序并限制候选，再读取少量正文。不会把范围内所有正文取回应用进程重新分词。统计与排序仍有数据库计算成本；这次改造不等于任意规模下都能保持固定延迟。

结果带 `matchedOriginalTerms`、`matchedExpansionTerms`、`queryCoverage`、`matchType`。低词项覆盖候选在检索层筛除；少量扩展词召回仍可能出现，须按结果标记核对。`queryCoverage` 是词项覆盖率，不是语义理解分数、事实可信度或用户所有要求的满足比例。

当前仍是词项/BM25 检索，`embeddings: false`；同义表达的召回能力有限。开放时间、预约、价格等结论仍需 `lookup_place_facts`、`read_knowledge_source` 与必要的实时公开资料核对。分词规则或索引格式更新后，需要更换索引版本并回填。

## 当前部署方向

2026-11-08 起固定使用本地 D1/SQLite 和 BM25。OpenSearch、百炼向量化及 LlamaCloud 的适配器、切换配置、同步接口与维护命令已移除。后续采用内网穿透访问本机应用，原始资料、历史版本及既有 SQL 数据继续保留；不再以云端联调作为本地 RAG 的交付前提。

维护方式与穿透限制见 [本地后端与访问方式](local-backend.md)。下方为原交付日期的历史记录。

## 本地交付记录

2026-11-04 完成结构迁移、存量索引回填和现有资料回读，记录见 [verification.json](../artifacts/knowledge-index-20261104/verification.json)。

- 迁移 0006 已应用。迁移脚本的 SQLite 一致性备份保存在 `.wrangler/local-migrations/backups/2026-11-04T08-17-21-207Z-37915/`。
- 目录现有 15 个景点；24 份当前资料、27 个当前分块均已建立 `zh-words-v3` 索引，共 2269 条词项到分块的关系。状态为 `ready`；另有 4 个历史来源版本保留。
- 迁移前后摘要一致：28 条来源版本、37 条来源景点关联、23 条事实、15 条原景点记录，以及 2 个行程、1 个长期偏好档案均保留；讨论、投票和文件分片也未改变。SQLite 完整性检查为 `ok`，外键违规为 0。
- 已回读目录分页、翠湖素材卡到数据库景点的关联；博物馆“开放时间”检索返回 2 条结果，能按规范来源编号读取原文版本。当前博物馆资料没有预约正文，“博物馆预约”返回空，未把仅命中景点名称的弱候选当成预约资料。
- 本地状态确认 DeepSeek `deepseek-flash` 已配置，OpenAI 决策层关闭，知识检索使用 `local`。前端文件摘要及文件清单未变。
- 完成代码逻辑审阅，修正资料与索引事务一致性、编号空格处理、单字碎片覆盖率及短查询同义词兜底问题。语法、定向 ESLint、TypeScript 检查通过；未编写或运行回归测试。

这些记录证明当前本地数据已迁移且维护、读取链路可用；没有进行全国规模的性能压测，也没有连接阿里云或部署公网。后续新增资料仍需采集、核对来源和适用日期。
