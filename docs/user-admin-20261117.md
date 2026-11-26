# 本机用户与用量管理

双击项目目录内的 `查看用户用量.command`，访问 http://127.0.0.1:8790 。服务只监听回环地址，拒绝非本机 Host；不要给此端口配置公网隧道。浏览器刷新按钮重新读取数据库。页面仅用于所有者本机查看，没有编辑和删除用户功能。

## 数据源与统计口径

直接读取当前项目 `.wrangler/state/v3/d1` 中含 accounts 表的数据库，不复制或重建账号。启动时若有多个候选数据库，必须使用 `python3 scripts/user-admin/server.py --database /绝对路径/实际数据库.sqlite` 指定；不会自动挑选副本。只读连接，不读取对话正文、密码或会话令牌。

- 账号：手机号、昵称、账号 ID、注册时间，区分正式手机号、调试、模拟手机号、游客、旧账号。
- 登录：0013 迁移新增 account_login_events；数据库触发器在 auth_sessions 插入成功后记录，删除会话不删除记录。登录、注册及重置密码后建立新会话均算一次。迁移时现存会话标为补录，过去已经删除的会话不能追溯。无记录不等于未曾登录。
- AI：直接汇总 agent_jobs，累计请求与主模型 Token；每日按 UTC+8 自然日、任务创建时间统计，与 enqueue 的限额一致。失败、取消、排队任务仍占用请求额度。已保存的失败任务 Token 计入，不假设失败不收费。详情单列 metrics_json.decision.usage 中的决策模型 Token；此用量未计入项目现有主模型 Token 限额。
- 地图、搜索：api_limits 中尚未过期的 `service:day:user` 窗口计数及重置时间。窗口是首次调用起 24 小时，不是自然日，也不是历史累计。额度在调用前占用，失败或其他限流拒绝可能已占额度，因此不等于成功调用次数和供应商账单。
- 上限：与项目 limitSetting 一致，从本机 .dev.vars 读取 AGENT_REQUESTS_PER_DAY（默认100）、AGENT_TOKENS_PER_DAY（默认500000）、MAP_REQUESTS_PER_DAY（默认3000）、SEARCH_REQUESTS_PER_DAY（默认200）。如刚改配置，业务服务也要重启才会使用新上限。剩余仅表示该用户日额度，不保证通过分钟、并发或全局限制。
- 未保存的历史模型用量无法补回；短信、图片生成、其他调用费用与人民币账单不在本页统计范围内。供应商实际扣费请看供应商账单。

## 启用与验证

新环境先执行 `node scripts/migrate-local.mjs`，该脚本先备份本地 SQLite，再应用 0013 迁移。已在当前环境应用。服务使用 Python 标准库，无新增依赖；项目重启无需重新打包，关闭管理服务后重新双击启动即可。

按要求仅进行代码逻辑审阅、语法检查与实际页面/API连通检查，不编写回归测试。未进行浏览器视觉验收。未修改 agent.mjs、evidence.mjs、reply-check.mjs、itinerary-creation.mjs 或 web-search.mjs。
