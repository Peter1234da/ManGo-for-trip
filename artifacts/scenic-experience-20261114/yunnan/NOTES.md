# 云南 32 景体验字段采集说明（2026-11-14）

- **采集范围**：`targets-yunnan.json` 共 32 处云南景点，严格依据 `template.json` 嵌套结构（`experience` 含 `altitude` / `seasonality` / `walkingIntensity` / `food` / `onTheGround`）与分类字段（`official` / `editorial` / `ugc` / `unknown`）生成，未写数据库、未改动任何源码或验收脚本。
- **来源与纪律**：所有引用 `sourceUrls` 均在本轮实际抓取确认 HTTP 200 且剔除 AIGC、广告或 404/验证码页；全量排除票价、开放时间、末班车、预约配额数字与人均消费；已知餐饮条目均标注“店铺可能变动”；`onTheGround` 仅在具备 ≥2 条独立体验来源时写入具体结论，其余诚实写 `未知`。

| # | placeId | 景点名称 | 海拔分级 | 标为「未知」字段及原因 |
|---|---|---|---|---|
| 1 | `cn-yn-lijiang-oldtown` | 丽江古城 | `low` | 全部字段均已采得可靠证据，无未知项 |
| 2 | `cn-yn-lijiang-zhongyi-market` | 丽江古城-古城忠义市场 | `low` | 全部字段均已采得可靠证据，无未知项 |
| 3 | `cn-yn-lijiang-city-museum` | 丽江市博物院 | `low` | food=未知（已核查公开资料未收录馆内/对应正式餐饮记录）；onTheGround=未知（缺少2条以上独立UGC/体验互证来源） |
| 4 | `cn-mct-5a-552` | 丽江市玉龙雪山景区 | `high` | 全部字段均已采得可靠证据，无未知项 |
| 5 | `cn-yn-lijiang-shuhe` | 束河古镇 | `low` | 全部字段均已采得可靠证据，无未知项 |
| 6 | `cn-yn-lijiang-baisha-murals-museum` | 玉龙县白沙壁画博物馆 | `low` | food=未知（已核查公开资料未收录馆内/对应正式餐饮记录）；onTheGround=未知（缺少2条以上独立UGC/体验互证来源） |
| 7 | `cn-yn-lijiang-baisha` | 白沙古镇 | `low` | 全部字段均已采得可靠证据，无未知项 |
| 8 | `cn-yn-lijiang-heilongtan` | 黑龙潭 | `low` | 全部字段均已采得可靠证据，无未知项 |
| 9 | `cn-mct-5a-457` | 保山市火山热海旅游区 | `low` | 全部字段均已采得可靠证据，无未知项 |
| 10 | `cn-mct-5a-26445` | 腾冲市和顺古镇景区 | `low` | 全部字段均已采得可靠证据，无未知项 |
| 11 | `cn-yn-tengchong-volcano-park` | 腾冲火山公园 | `low` | 全部字段均已采得可靠证据，无未知项 |
| 12 | `cn-yn-tengchong-rehai` | 腾冲热海景区 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 13 | `cn-yn-dali-zhoucheng` | 周城 | `low` | onTheGround=未知（缺少2条以上独立UGC/体验互证来源） |
| 14 | `cn-yn-dali-xizhou` | 喜洲古镇 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 15 | `cn-yn-dali-oldtown` | 大理古城 | `low` | 全部字段均已采得可靠证据，无未知项 |
| 16 | `cn-yn-dali-city-museum` | 大理市博物馆 | `low` | onTheGround=未知（缺少2条以上独立UGC/体验互证来源） |
| 17 | `cn-yn-dali-three-pagodas` | 崇圣寺三塔文化旅游区 | `low` | 全部字段均已采得可靠证据，无未知项 |
| 18 | `cn-yn-dali-caicun` | 才村码头 | `none` | onTheGround=未知（缺少2条以上独立UGC/体验互证来源） |
| 19 | `cn-yn-dali-erhai-corridor` | 洱海生态廊道 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 20 | `cn-yn-dali-longkan` | 龙龛码头 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 21 | `cn-mct-5a-451` | 文山州普者黑旅游景区 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 22 | `cn-yn-kunming-ethnic-village` | 云南民族村 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 23 | `cn-yn-kunming-yunnan-museum` | 云南省博物馆 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 24 | `cn-yn-kunming-railway-museum` | 云南铁路博物馆 | `none` | food=未知（已核查公开资料未收录馆内/对应正式餐饮记录）；onTheGround=未知（缺少2条以上独立UGC/体验互证来源） |
| 25 | `cn-mct-5a-480` | 昆明市昆明世博园景区 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 26 | `cn-mct-5a-563` | 昆明市石林风景区 | `low` | 全部字段均已采得可靠证据，无未知项 |
| 27 | `cn-yn-kunming-oldstreet` | 昆明老街 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 28 | `cn-yn-kunming-haigeng-park` | 海埂公园 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 29 | `cn-yn-kunming-haigeng-dam` | 海埂大坝 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 30 | `cn-yn-kunming-cuihu` | 翠湖公园 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 31 | `cn-mct-5a-539` | 西双版纳州中科院西双版纳热带植物园 | `none` | 全部字段均已采得可靠证据，无未知项 |
| 32 | `cn-mct-5a-494` | 迪庆州普达措国家公园 | `high` | 全部字段均已采得可靠证据，无未知项 |

## 重点抽查自检提示
- **带老人去玉龙雪山会不会高反（`cn-mct-5a-552`）**：`altitude` 明确区分甘海子/蓝月谷约2900m、云杉坪约3240–3300m、牦牛坪约3700m与冰川公园大索道上站4506m/栈道4680m的显著高差，并依据景区官方提示指出心脏病、高血压及不适宜人群不得乘冰川公园索道，建议老人先适应古城海拔并视健康状况优先改选蓝月谷或低海拔区域。
- **11月去普达措合适吗（`cn-mct-5a-494`）**：`seasonality.months["11"]` 为 `shoulder`，并结合香格里拉市气象数据（11月均温约2.0℃、平均低温-5.1℃~最高11.3℃）与实测游记说明11月上中旬可见秋尾草甸、中下旬渐入初冬偶有晨雾与初雪且游人稀少，同时重点提醒早晚寒冷、木栈道易结霜湿滑及碧塔海路段需随生态保护动态查询当日实际开放情况。
- **石林要走多少路（`cn-mct-5a-563`）**：`walkingIntensity` 分别量化入口外约1.5–3公里水泥平路（强烈建议乘车跳过）、景区约6.7公里观光车环线（A线4.5公里、B线2.2公里），以及核心大小石林需实际穿行密集岩缝与石阶的约7000步（约4–6公里）、约1.5–3小时步行强度。
