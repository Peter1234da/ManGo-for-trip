# 离线行程交付与手动核对

新增 public/offline.html、offline.js、offline.css、mango-offline-sw.js、components/mango/travel/offline.ts；修改 TodayScreen.tsx 入口。原 Today 备份 /private/tmp/mango-offline-stage/TodayScreen.before.tsx。

## 已实现的契约

- 仅“保存离线副本”点击后导出 state.trip；trip 必须有 id 和正整数 revision。未确认 draft 不导出。
- IndexedDB mango-offline-v1 / trips，以 trip.id 作 key；保存同一行程更新副本，保留其保存版本和本地保存时刻。
- 只保存用于阅读的标题、日期、活动、时段、地址、事实/来源；不导出对话、账号凭据、长期记忆、任意扩展对象或分享 token。
- 独立离线阅读器不依赖 React、字体下载、地图SDK、API。通过 fragment 选择行程，可切换本机其他副本、打印、明确确认后清除单份副本。
- SW 只拦截同源 GET /offline.html、/offline.css、/offline.js，缓存键只包含固定路径；应用正常路由、所有 /api、认证与第三方请求不处理。
- SW安装时验证HTTP成功、返回路径及Content-Type，避免将登录/错误页当离线壳。active且三个壳缓存存在才声称可断网打开。
- SW未支持或安装失败时保留文字记录，但明确提示下载HTML备用；下载HTML自包含样式和文本、无JavaScript、无自动远程请求。
- “已发起下载”不宣称文件保存成功。离线阅读不宣称AI、实时地图、天气可用。

## 检查结果

offline.js、mango-offline-sw.js 已通过 node --check。进行了数据白名单、HTML转义、DOM textContent、单份清除、SW精确匹配、网络失败和安装流程的逻辑审查。没有写/跑回归测试，没有浏览器实测，不宣称离线已验收。

## Terra 手动核对步骤

1. 本地已保存行程打开 /today；点击“保存离线副本”，确认提示带真实revision。
2. 在同浏览器打开 /offline.html#trip=<当前id>，核对全部天数、活动、地址与来源；未确认草稿不出现。
3. 断开网络或关闭本地服务后刷新此离线地址（不要只在已打开页停留）；应可显示壳和该副本。AI/天气/地图不应发出离线可用承诺。
4. 恢复网络；确认在线首页/API仍走网络，SW没有返回离线壳替代API。
5. 修改并确认保存一次行程，再次点击保存离线副本，核对同id覆盖为新revision。另一行程副本不变。
6. 在离线页点击清除，取消不变；确认只清当前副本，不改线上行程、不删下载文件。
7. 点击下载行程文件，在独立file浏览器离线打开，确认中文、全部天、事实和来源可读；来源链接仅用户点击后打开。
8. Service Worker 不可用环境必须提示下载fallback，不显示“断网后可打开离线行程”假成功。
