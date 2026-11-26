# N1 诊断：为什么生成行程草稿时回复正文只剩套话模板？

## 一句话结论

**三者叠加，其中“被 `reply-check` 误判冲突后整段丢弃并替换为代码模板”是基线题 1、题 3 的直接触发原因；同时提示词本身抑制了逐天展开，且代码在模型回复通过时缺少统一的尾部天气/变更拼接。**

---

## 1. 直接原因：`replyConflicts` 误判冲突 → 模型正文被 `creationReplyText` 模板整段覆盖

### 代码链路（改前行号）
1. `lib/mango/agent.mjs:332`（`finalFields`）：模型提交 `propose_itinerary` 时，其实传入了自己写的 `args.reply`，并经过 `softenPending` 处理。
2. `lib/mango/agent.mjs:891-893`：在 `compileItineraryCreation` 生成最终卡片后，代码调用 `replyConflicts` 核对模型回复与卡片是否一致，一旦 `conflicts.length > 0`，**直接整段丢弃 `fields.reply`**，替换为固定模板 `creationReplyText(...)`：
   ```js
   const conflicts = replyConflicts(fields.reply, compiled.proposal, compiled.creationSummary, [...weatherResults.values()]);
   replyCheck = { source: conflicts.length ? 'code' : 'model', conflicts };
   fields.reply = conflicts.length ? creationReplyText(compiled.creationSummary, [...weatherResults.values()], calculatedBudgets) : fields.reply;
   ```
3. `lib/mango/itinerary-creation.mjs:36-59`（`creationReplyText`）：该兜底模板只输出四段固定套话（“先按你的想法顺了一版草稿出来…”、天气预报、已知预算、“每天的具体安排都放在下面卡片里了…出发前记得顺手再对一遍”），**完全不读取任何景点资料或看点**。
4. `lib/mango/agent.mjs:948-950`：因为 `replyCheck.source === 'code'`，末尾再追加 `creationSummaryText`（`lib/mango/itinerary-creation.mjs:267-273`：“这版草稿一共 N 天、M 晚…” + 顺延/备选说明）。
5. `lib/mango/agent.mjs:945`（`attachItineraryProfiles`）：在草稿生成后把六项静态资料挂进 `candidate.evidence` 与卡片 `item.evidence`，因此参考资料折叠栏里有完整资料，而正文已被模板替换为空话。

### 基线实测数据库记录印证（2026-11-15 本地 D1 `agent_jobs`）
- **题 1（丽江两天，Job `699a1124-570d-458f-9686-718d56b6fe67`）**：
  - `replyCheck`：`{"source":"code","conflicts":["回复把“丽江古城”说在第二天，卡片上是第1天"]}`
- **题 3（成都三天亲子，Job `56a1041b-32c5-4add-9bee-2c16e5164429`）**：
  - `replyCheck`：`{"source":"code","conflicts":["回复把“人民公园”说在第一天，卡片上是第2天","回复把“成都博物馆”说在第一天，卡片上是第3天"]}`
  - 同时该条记录的正文天气直接出现了英文 `11-15 Smoky haze 14—18℃`（`lib/mango/weather.mjs:10-20` 的 `DESC_ZH` 未覆盖 `haze` / `smoky haze`）。

两道排行程题中，模型原本写的正文**全部在 `agent.mjs:893` 被 `replyConflicts` 判冲突丢弃**。

---

## 2. 为什么 `reply-check.mjs` 会把正常的行程解说判成冲突？

问题出在 `lib/mango/reply-check.mjs:29-39`（`dayMarkers`）与 `lib/mango/reply-check.mjs:59-71`（第 3 条景点归属日检查）：

1. **日期标记跨段落无限向后延伸（`reply-check.mjs:66`）**：
   - 原代码 `const marker = markers.filter(entry => entry.at < at).at(-1);` 在全文范围内取前一个 `第N天` / `M月D日`，**不感知自然段边界**。
   - 题 1 中，第 1 天是丽江古城、第 2 天是玉龙雪山；模型按天讲完后，在结尾总结段（如说明住宿留在丽江古城周边、或对比前一天丽江古城海拔）再次提到“丽江古城”。此时全文最后一个 `marker` 仍是“第二天”，导致总结段里的“丽江古城”被误判为“说在第二天”。
2. **泛指日期过渡词与“最后一天/次日”不会更新或重置 `marker`（`reply-check.mjs:31-37`）**：
   - `dayMarkers` 只匹配 `第N天` 和 `M月D日`。
   - 题 3 中，第 1 天下午抵达成都只安排休息和晚饭（无 `place` 卡片），第 2 天去大熊猫基地与人民公园，第 3 天去成都博物馆与宽窄巷子。当模型写“第一天下午刚到先歇口气，后面两天再去熊猫基地、人民公园和成都博物馆”（或用“后两天 / 接下来 / 最后一天”）时，`第一天` 被记录为唯一 `marker`，“后面两天 / 最后一天”未被识别，后续出现的“人民公园”“成都博物馆”全部继承了 `第一天` 标记而触发误报。
   - 此外，`第1天和第2天` 因 `第(${NUMERAL})` 未兼容前一个 `天` 字（`reply-check.mjs:31`），会被拆成两个单日标记，第二个标记之后只剩 `[1]`；出发/住宿/对比语境（如“第二天从丽江古城出发去玉龙雪山”）也会把起点/参照地误判为当天游览景点。

---

## 3. 提示词与回复拼接层面的另外两处原因

1. **提示词本身不鼓励逐天写具体看点（`lib/mango/agent.mjs:208, 699`）**：
   - `agent.mjs:208` 写有：“每日路线已在 items 里，不再逐天复述，避免两份日程不一致。”
   - `agent.mjs:699` 只强调不要与卡片冲突，没有要求模型在草稿 `reply` 中写出“为什么这样排 + 每天重点看什么/怎么玩（结合本轮查到的库内资料，每天至少一句有依据的具体内容）”。
2. **当模型正文保留时（`replyCheck.source === 'model'`），尾部说明缺少天气预报（`lib/mango/agent.mjs:949`、`lib/mango/itinerary-creation.mjs:263-265`）**：
   - `creationChangeNotes` 只拼了预算与顺延/备选/待定位说明，天气预报原本只存在于兜底模板 `creationReplyText`（`itinerary-creation.mjs:48-51`）中。
   - 若模型在正文里自己写气温而四舍五入或写了区间外的体感词，又可能触发 `reply-check.mjs:89-93` 的气温冲突。把预报统一归入代码尾部说明（模型未写时自动附上），即可形成“模型写排程理由与每日看点玩法在前 + 代码写顺延/备选/预报等变更说明在后”的稳定结构。

---

## 4. 附带相关项定位（N1 其余条目）

- **自动提醒重复（题 2 出现 4 次）**：`lib/mango/evidence.mjs:187-206` 的 `remindUnverifiedReply` 在 `sentences.map(...)` 内逐句追加 `（…出发前顺手再看一眼…）`，未做整条回复去重合并。
- **出现“资料里/编辑建议”字样**：`lib/mango/agent.mjs:225, 227` 明确要求模型“建议仍标编辑建议”“`classification=editorial` 必须说明为编辑建议，`official` 也只是官方资料摘要”，直接诱导模型在正文中说出“资料里给的建议”。
- **英文天气词（`Smoky haze`）**：`lib/mango/weather.mjs:10-20` 的 `DESC_ZH` 映射表缺少 `haze` / `smoke` / `drizzle` / `shower` / `sleet` 等常见英文天气描述。
