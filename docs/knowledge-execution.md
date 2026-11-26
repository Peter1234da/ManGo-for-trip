# 精确知识库的执行规则

本模块保存公开资料中的规则。公开周规则、有明确日期的公告、当天实际状态是不同信息；入库或命中不证明正在营业、尚有名额或已经预约。

## 真实入口

- 本地命令：`npm run knowledge -- import 实际清单.json`。
- 本地接口：`POST /api/knowledge/import`，调用同一个 `importSources`。
- 清单顶层为 `sources`。沿用 `contentFetched: true`、`provenance: curated_public_source`、真实来源 URL、采集日期、正文或必要摘录、目录内的 `placeIds`；结构化规则放在该来源的 `facts[].execution`。
- `import` 保存本地来源、事实、分块和检索索引，不调用云端服务。历史任务表保留不表示仍有云端上传流程。
- `rememberTravelSources` 仍只接收本轮服务端实际读取的网页，强制 `facts: []`。这次没有开放任意正文、聊天或个人档案入库。

当前新版没有原 CLI 默认指向的 `data/knowledge/yunnan-seed.json`，因此导入命令要求显式提供文件路径，避免误认为默认资料已经存在。

## 结构字段

父事实仍有 `kind`、`text`（兼容 `field` / `value`）、`quote`、可选 `validFrom` / `validUntil`。执行规则引文最多 500 字；主引文及子引文必须对应同一份实际正文，允许共享解析器统一换行与连续空白，不能拼接或删改限定条件。

`subject` 记录经原文核对的适用对象：`{type:"venue"}` 为整个目录景点，`{type:"part",name:"神乐署"}` 为明确分区或设施，`{type:"mixed"}` 表示一条事实仍混有多个未拆分对象。省略表示尚未核对，不根据名称关键词自动推断。分区名称必须出现在来源正文；仅添加标记不能代替人工核对原文。公园大门与内部展馆的时段应分别入库。

分区和混合事实保留正文与日期，但不能携带整个景点的 `execution`。导入、精确查询、Agent 证据和行程核对均保留适用对象，局部关闭不能生成全园关闭约束。原有未带 `subject` 的有效结构化规则保持既有语义，后续逐批补核。

`execution` 的字段由 `lib/mango/execution.mjs` 统一校验：

| 字段 | 含义 |
| --- | --- |
| `scope` | `venue` 为场所，`access` 为道路或进入通道 |
| `openingWindows` | `{startMinute,endMinute}[]`，原文明确的开放时段 |
| `lastEntryMinute` | 原文明确的停止入馆/园/场时间，与闭馆或停止售票分开 |
| `closed` | 原文明确关闭或恢复开放/通行 |
| `reservationRequired` | 原文明确是否需预约，不表示名额或预约结果 |
| `weekly` | `{weekdays:[1..7],quote,...规则字段}[]`，周一为 1、周日为 7 |
| `exceptions` | `{from,until,quote,...规则字段}[]`，使用原文明确的完整日期 |

`basis` 和 `unresolvedConditions` 由共享解析器根据原文计算，不信任导入方的自我确认。无完整有效期的周规则保留为 `published_rule`；节假日、天气或另行通知等条件未解决时仍阻断对应自动约束。明确日期例外按字段优先，不能把未提供的开放时段、最晚入馆或预约要求一起当成已解决。

仅日期例外与查询日不相交时不会返回当日 `sourced`；全部明确例外已经过去则为 `expired`，未来未到或未命中则为 `unverified`。不使用采集日、查询日填补来源有效期。

## 保存、重读与状态

`knowledge_facts.execution` 和 `knowledge_facts.subject` 是可空 JSON 文本。旧文字事实保留，未加结构不会自动推测规则。显式提交的结构如果不能通过真实原文、来源类型或日期校验，会返回 400，避免成功导入后静默丢失规则。

精确查询会重新运行同一校验器，并返回 `fact.execution`、`applicableOn` 和状态：

- `published_rule`：有来源的公开周规则，未提供完整有效起止日。可检查星期与计划冲突，出发前仍需复核。
- `sourced`：有对应日期原文或非易变文字事实依据；不等于当日服务已确认。
- `unverified`、`expired`、`conflict`：继续待核实，不自动消解。

`missing` 表示连可引用的 `sourced` / `published_rule` 都没有的字段；`needsReview` 额外包含只有公开周规则、尚无明确日期依据的字段。该统计按字段存在性计算，局部事实出现不代表整个景点已核实；使用方仍需读取 `subject`。

冲突先按适用对象分组，再按查询日期、场所/道路、具体字段和例外优先级比较。不同分区不因时间不同互报冲突；对象未知或混合的易变事实保持待核，并返回 `comparisonNote`，不凭两句话不同就认定冲突。明确提交的 `conflict` 不会因此清除。同一已知对象的未结构化文字仍保守比较，尚不具备语义等价、部分重叠区域、不同票种和人群条件的完整自动判定。

Agent 的来源 `factChecks` 传递 `quote`、`subject`、`execution`、状态与适用日期。证据层只有在同一规范化引文精确对应时才采用公开规则；同来源同类型的另一句文字不能借此获准。已有对象核验与模型声明不一致时保留待核。后续证据按事实类型及适用对象替换，避免一条分区资料覆盖其他区域的事实。来源原有 `provenance` 一并返回以便追溯。

同一 URL 与正文内容继续去重。为既有事实补充或纠正规则时，使用既有 `curated_public_source` + `replaceFacts: true` 流程；它重建该来源的派生事实，不替换历史原文或原始采集时间。普通重复导入不会悄悄覆盖原条目。

## 数据库迁移

`drizzle/0004_knowledge_execution.sql` 仅添加 `execution` 可空列，并以 `INSERT OR IGNORE` 加入实际已采集的云南省博物馆地点编号 `cn-yn-kunming-yunnan-museum`。原行程、档案、来源和文字事实保留。

`drizzle/0008_knowledge_fact_subject.sql` 添加可空的 `subject` 列；不回填推测值。2026-11-08 已在本地执行，并通过新增来源版本为 16 条事实补核对象，天坛和颐和园的混合时段各拆为两条；旧来源和旧事实保留。详见 `artifacts/knowledge-collection/2026-11-08-fact-subject/report.md`。

通过既有 `npm run db:local` 执行本地迁移；该脚本会先做 SQLite 一致性备份，不包含远程模式。仅写好迁移文件不代表已经执行，执行与真实资料回读结果记录在当轮迁移报告中。
