# ManGo！旅行卡片、素材与流程画布代码包

> 2026-10-30 接入更新：本包现已用于 `mango-cloud` 的 React 画布、卡片查询、交通缓存、保存和海报。下文“等待前端/尚未接入”记录的是首次独立交付时的状态，现在都已接入。地域美食12张和交通8张独立插画现已补齐，不能把旧说明中的模块能力等同于全部运行验收。

本包先交付数据与交互逻辑，等待当前前端完成后接入。它没有改动任何现有页面、路由、样式、依赖配置或数据库，也没有发布应用。

## 已包含

- **景点卡库**：21 个地点，包含云南八天行程的 14 个地点。11 个地点复用原有照片，其余为有名字、地域与稳定编号的信息卡。照片严格匹配具体地点，不用洱海照片冒充龙龛码头实拍。
- **素材库**：11 张原有照片、同一精灵图中的 8 个通用手绘元素。地域按省/城市管理，可查询、登记成品和导出目录。另有12张按昆明/大理/丽江登记的美食插画、8张独立交通贴图，菜名地域有资料依据；文件与完整提示词见 `assets/illustrations/20261030/production.json`。
- **编辑核心**：同日换序、跨天移动、从库中加入、暂存、恢复、字段修改、撤销和重做。拖动只改草稿，最后明确确认保存。
- **画布投影**：每一天一列、每列从上到下。节点、虚线、交通图标中点与方向、插入位置、相机换算均输出数据，前端使用自己的设计语言绘制。
- **交通与时间**：受影响的连接失效，其他连接复用；过期或较旧回包不会覆盖当前结果。已提供现有 `/api/route` 的步行/驾车/打车适配器，其他交通继续显示待查。只根据明确时间和真实耗时推算，旧 `time` 文案保持说明文本。
- **海报出口**：只从显式保存结果生成手帐海报的数据。默认不含住宿节点、地址、坐标和精确时刻，保留所用图片署名。此处是海报数据模型，尚未生成或接入海报渲染界面。
- **本地持久化**：可选 Node 文件仓库，把完整行程和扩展数据一起保存。调用时才写文件，不自动迁移现有行程。

## 前端接入顺序

1. 将本包作为本地模块引入。根入口为 `src/index.mjs`，同目录有完整 `.d.mts` 声明；不需要安装运行时依赖。Node 文件仓库单独从 `src/repository.mjs` 引入，不应进入浏览器或 Cloudflare Worker 的打包入口。
2. 沿用新前端的卡片和画布样式。用 `createTravelLibrary()` 获取目录，用 `createTripEditor(trip, extras)` 管理草稿。已有记录重新打开时必须传入一并保存的 `extras.stash/connections`。
3. 用 `buildCanvasModel(editor.snapshot(), { library })` 取得节点与线。React 可通过 `useSyncExternalStore(editor.subscribe, editor.snapshot, editor.snapshot)` 订阅稳定快照，勿把快照拷贝成另一份可变状态。
4. 接入 `createDragController()`。在 `pointerdown` 传入 item/card/stash 来源，后续 `pointermove/up` 传画布视口内坐标；前端负责 pointer capture、边缘滚动、绘制拖动预览。`pointercancel`、Escape、组件卸载调用 `cancel()`。触摸拖动区由前端设置适当的 touch-action。缩放/平移相机与渲染使用同一份数据。
5. 松手后按需调用 `refreshTransport`。失败列表交给页面显示，不把查询失败解释为耗时为零。交通方式未选或地点未定位时不猜测。只读界面将 `canEdit` 返回 false，并继续由服务器验证写权限。
6. 用户点“确认并保存”时调用 `createSaveAction` 返回的保存函数。`persist` 必须等 **trip 与 extras 都实际保存成功** 后返回 `{revision}`；不要仅保存旧接口接受的字段。页面制作海报时使用此保存函数返回的不可变行程内容与版本。

`examples/integration.mts` 提供可复制的连线示例，不会启动服务、发送请求或自动保存。它是未来接入参考，不是已经接入的页面。

## 图片与地域规则

默认资源由 `new URL(..., import.meta.url)` 交给前端打包器处理。若采用统一静态目录，将本包的 `assets/` 原样复制到前端 `public/travel-kit-assets/`，并传入 `assetBaseUrl: '/travel-kit-assets'`。本次没有执行这一步。Node 服务直接序列化目录供浏览器使用时，也必须提供浏览器可访问的 `assetBaseUrl`，不能输出本地 file URL。

`assetPresentation(asset)` 给出普通图片属性，或精灵图的 backgroundSize/backgroundPosition。精灵图必须在独立元素中裁切显示，不能直接把整张图当单个贴图。`motif-landscape` 是山丘与树木，不是步行小人；只有 `motif-train` 被登记为可用交通插画。

美食查询：`library.findAssets({category:'food', regionId:'dali'})`。默认只返回已制作素材；`status:'all'` 可查看待制作项。省级适用素材可以在其城市使用，城市美食不能借给其他城市。通用餐碗需显式 includeGeneric 才出现在地域查询，画布回退时也保留 generic 标识，不冒充当地特色菜。

后续每道真实美食单独登记：稳定 id、菜名 dishName、地域 regionIds、独立图片 src、作者/来源、style、status。成品必须有实际图片地址。新地域先 registerRegion，再 registerAsset/registerCard。登记是内存操作，调用 exportCatalog 后交给仓库保存，重新打开时作为 catalog 传入。

景点绑定用内部 `placeId: mango:...`，不冒充高德 POI ID。真实导航依赖 `item.location` 中经过定位的高德 ID 和 GCJ-02 坐标。

## 数据与保存契约

旧格式仍接受 `day=0..20`、`period=0/1/2` 以及原有六类活动。数组在 day/period 内保持稳定顺序；每次到访有独立 item.id，同一景点可以多次加入。

新增可选字段：`cardId`、`placeId`、`foodAssetId`、`activityKind: 'stay'|'coffee'`、`timing: {startMinute,durationMinutes,locked}`。时刻以当天零点起的分钟表示，是用户计划，不代表已经预订或核实营业。地点、日期、明确时间或交通方式改变后，相应路段数据会失效。

`snapshot()` 返回冻结对象：`{trip, stash, connections, version, dirty, canUndo, canRedo}`。不要直接写入其中的数组或字段。`dispatch` 更新业务，`undo/redo` 操作用户编辑历史；交通请求回包不占一个撤销步骤。每次变更最多保留 50 步。

`prepareSave()` 返回 `{token, trip, extras:{schemaVersion:1,stash,connections}}`，不会自行保存；`acknowledgeSave(token,{revision})` 只能在实际持久化成功后调用。保存途中继续编辑，新的编辑仍保持 dirty。创建编辑器时传入的内容作为基线，未保存新建行程也可以明确点击保存，而不应仅依据 dirty 隐藏保存按钮。

当前旧 `normalizeTripDocument` 会过滤新增字段。若未来继续用旧服务，`splitLegacySave` 给出旧字段与扩展字段两部分，服务端必须同事务写入并以同一 revision 返回，随后 `mergeLegacySave` 合并。此包没有声称现有 D1 接口已支持扩展字段。

本地文件仓库 `createFileRepository(directory)` 可先保存完整数据：`saveTrip(id,payload,{expectedRevision})`。新文件版本为 0，成功返回递增版本，冲突报 REVISION_CONFLICT；同一进程的实例共享写队列。适用于本地单进程服务，不是跨进程/云端多人协作数据库。现有行程与个人档案不会被自动导入或移动。

## 核查与剩余接入

已对编辑、保存、异步交通、地域匹配、海报字段投影进行代码逻辑审查；检查 `.mjs` 语法及所有类型声明和接入示例的 TypeScript 类型。按用户要求未新增或运行回归测试。

待 Claude 完成前端后：接入事件和渲染、挂载素材目录、接好实际保存接口、使用已有高德服务获取路段，最后由用户在本地浏览器验收拖动和视觉效果。此次没有启动新的页面或调用真实高德请求，不能把静态检查当作浏览器运行已验收。
