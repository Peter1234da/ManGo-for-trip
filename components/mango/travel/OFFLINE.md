# 离线行程

`offline.ts` 只接收已保存的 `Trip`（revision >= 1），显式保存或下载时才快照。只复制行程字段，不复制会话、用户档案或认证凭据。旧 IndexedDB `mango-offline-v1/trips` 原件保留，旧副本经明确认领后继续可读。

保存和下载时（`buildOfflineTrip()`）先等待 `ensureTravelCatalog()`，再从动态 `getTravelLibrary()` 解析素材。本地导入的 raster data URL 与同源 `/travel-assets/`、`/assets/` 素材被内嵌到副本；图片字节按 src 去重，保留 sprite 与完整 attribution。外部图片不下载，失败或未收录时逐项提示。来源网页仍需联网。

路线经过 `createTripEditor` 重新校验当前相邻节点及签名。只导出 ready、明确为 GCJ-02、带来源和查询时间且有实际坐标的同日路段；示意图不含地图底图，也不连接未知路段。它不是实时导航。旧查询是否仍适合出行，应联网核对。

入口：「今天」页的「离线保存」调用 `saveOfflineTrip()`；行程画布右上角 ⋯ 菜单的「下载行程文件」调用 `downloadOfflineTrip()`，下载的是已保存的版本。

`saveOfflineTrip()` 返回 `{ record, summary, offlineReady }`。`downloadOfflineTrip()` 现在是 async，返回 `{ record, summary }`，生成含图片 data URL、路线 SVG 和内联样式的自包含 HTML。不能把 `offlineReady` 为 false 或部分图片缺失说成完整离线可用。存储失败不覆盖旧副本，可选择下载文件。

## 共享渲染同步

唯一可编辑源为 `components/mango/travel/offline-view.mjs`；在线下载器从源码导入。`public/offline-view.mjs` 是生成副本（不进版本管理），供独立离线页面使用。修改源文件后运行：

```sh
node scripts/sync-offline-view.mjs
```

`scripts/run-framework.mjs` 的 dev/build 启动链会自动调用同一命令；开发服务运行期间修改渲染器时，也需手动运行一次同步命令。若修改离线页面/渲染器的缓存行为，需同步更新 `offline.ts` 和 `public/mango-offline-sw.js` 的 cache 版本及 shell 列表，避免旧缓存混用。服务工作线程仅缓存显式离线壳，不缓存 API、密钥、聊天、用户档案、在线地图或第三方请求。

## 账户隔离与离线身份

IndexedDB `mango-offline-v1` 升到版本 2。旧 `trips` 原件保留；新副本进入 `trips-by-account`，以 `encodeURIComponent(ownerId) + ':' + tripId` 为主键并建立 ownerId 索引。

保存与下载捕获 identity.ts 当前已确认账号，每个异步阶段后检查账号和操作是否仍有效。身份变化、跨标签信号或重新获得焦点会取消旧操作；事务失效时尝试中止写入，下载触发前再次核对。HTML 是用户主动导出的独立文件，之后无需登录；文件不嵌入账号标识或认证信息。

独立阅读器在线调用 `/api/session`，只查询当前账号索引。无法在线确认时，仅允许 active 非 null 的已确认设备提示，经用户点击后读取该账号本地副本；页面明确说明这不是在线认证。active 为 JSON null 表示明确退出，必须联网登录，不读取 last-confirmed 历史记录。storage、BroadcastChannel、focus 与重新可见事件立即清空 DOM/数据，代次和归属检查拒绝旧结果。

旧 trips 没有归属，默认不展示。只有在线确认账号、明确声明归属并逐份勾选后，才复制到当前账号；已有主键跳过，原件保留。Today 个人完成记录也按 userId 分区，旧版 key 只对当前行程提供明确确认后的复制，不覆盖已有记录。

“今天”页面会更新已经安装的离线阅读器。新缓存激活后只刷新 `/offline.html` 和分享版对应的 `/offline`，两者共用同一份静态页面。重新联网后，未登录的用户可从阅读器进入 `/login`，登录后回到今天的行程。缓存版本和文件列表由 `offline-shell.test.mjs` 核对。
