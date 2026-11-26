# 本地后端与访问方式

2026-11-08。当前采用本机应用、本地数据库与 BM25 RAG；内网穿透负责把浏览器请求转发到本机应用。

## 数据和检索

- 行程、长期偏好、账号会话、公开资料、版本、事实和检索索引仍由现有 D1 接口读写本机 SQLite。
- 数据目录为 `.wrangler/state/v3/d1/`。本地 D1 由 Miniflare/Wrangler 提供，当前运行不需要开通 Cloudflare 云数据库。保留现有数据库绑定和持久化目录，避免启动成另一份空库。
- 导入资料后，在同一来源事务中保存元数据、事实、分块及词项索引。搜索固定使用 `local-bm25-indexed`，原文读取固定返回 `mode=local`。
- `status.local` 的 `sourceCount/indexedSourceCount` 和 `chunkCount/indexedChunkCount` 表示当前资料及分块的索引覆盖；`missingTextCount` 表示仍需补正文的资料。
- 入库结果的 `status/localStatus` 使用 `ready`、`missing_text`、`historical`；批次结果使用 `local_ready/local_partial`。不再创建云端上传任务。
- DeepSeek 仍负责回答生成，高德和公开搜索仍需网络。检索与数据库在本机不表示整个应用离线运行。

## 启动与维护

在 `mango-cloud` 目录运行：

```sh
npm run dev
npm run knowledge -- status
npm run knowledge -- search '喜洲 建筑' 大理
```

已有数据库无需为这次清理执行迁移。新环境使用 `npm run db:local` 初始化；迁移脚本先备份已有数据库。导入命令保持不变：

```sh
npm run knowledge -- import-places data/knowledge/places.json
npm run knowledge -- import data/knowledge/资料清单.json
npm run knowledge -- reindex
```

上面的文件路径是清单格式示例，以实际已有文件替换。`reindex` 用于存量索引回填，正常入库会同步建立索引。CLI 仅连接本机 HTTP 地址，默认 `http://127.0.0.1:5173`；可通过 `MANGO_LOCAL_URL` 指定本机端口。

`npm run build` 生成本地运行包；`npm run start` 使用 Wrangler 的 `--local --persist-to .wrangler/state` 启动已构建应用。修改代码后先重新打包再使用 start，旧 dist 不是当前源码。维护 CLI 依赖开发预览登录，日常批量维护在 `npm run dev` 下进行。

## 内网穿透准备

穿透目标是本机 HTTP 应用端口。数据库文件由本机进程读取，无需把数据库目录暴露给浏览器。当前尚未创建隧道、配置域名或验证外网访问。

- 应用对写请求校验同源 Origin。代理需让应用识别正确的外部域名与协议；确定隧道方案后核对 Host、HTTPS、Cookie 和流式回复转发。不能通过删除同源校验解决代理配置问题。
- 开发预览存在域名访问限制。选定域名后按运行方式配置确切允许的主机名。
- 本机开发验证码和预览模拟身份只在本机开发地址有效。外部地址可使用已配置的游客入口，但游客不能正式保存行程或参与协作；正式登录需要可用的身份验证方式。当前真实短信和微信登录仍待配置、验收。
- 知识库批量导入、目录维护和重建索引继续限制在本机。已移除用于托管环境的独立远程维护接口。

## 本次清理与数据兼容

已移除 OpenSearch、百炼 embedding、LlamaCloud 的代码适配器、相关环境变量、状态接口、上传同步及云索引创建命令。`KNOWLEDGE_BACKEND` 不再参与路由，知识服务直接使用本地索引。

现有 SQL schema、迁移记录和数据库文件保持原样。旧云端映射列、任务表和设置记录仅作为历史兼容数据保留，运行代码不再读写上传任务或云同步设置。`knowledge_sources.cloud_filename` 是旧结构的必填列，新资料继续填写本地文件名以兼容旧库；该列不会触发上传。

历史采集清单、验证回执和旧版本文件保留；其中的云端状态只说明当时情况，不再是当前配置要求。
