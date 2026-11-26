> **已被团团取代（2026-11-06）**：产品主形象现在是团团，见 `design/tuantuan/README.md`。下面描述的 `<mango-bot>` 不再被产品使用，组件 API 仍沿用这份说明里的五个状态。

ManGo 的活体吉祥物 `<mango-bot>`：一颗尖角朝下、头顶叶子的芒果，用五个状态陪用户走完一轮对话。

**消费方提供**：宽度（CSS `width`，高度按 400:480 自动算）、`state`、可选 `palette`。

| 时机 | 调用 | 表现 |
|---|---|---|
| 空闲 | `bot.set('idle')` | 呼吸、眨眼、东张西望，偶尔轻跳 |
| 用户刚发消息 | `bot.set('surprised')` | 眼睛睁大、身体拉高，约 1.4 秒后回 idle |
| 等待模型 / 规划行程 | `bot.set('thinking')` | 头顶三个小点，眼珠绕圈（循环） |
| 回复完成 | `bot.set('happy')` | 笑眼、脸红、跳一下，约 1.8 秒后回 idle |
| 行程生成完毕 | `bot.set('arrived')` | 连跳两下、落地涟漪，约 2.6 秒后回 idle |

- 用 `ManGo.converse()` 串起 surprised → thinking → happy，惊讶会停留 480ms 再切思考。
- 出错时一定 `set('idle')`，不要让它卡在 thinking。
- 列表、头像里加 `static`：不跟随指针、不自己跳。
- 产品默认 `palette="mango"`；其他配色只用于活动或用户自选。
- **不要**改动造型、配色或动画参数；不要用 GIF 或图片替代活体组件（静态位置用 Mascot 资源组里的 PNG）。
- 监听 `mango-state` 事件同步外部 UI（一次性状态结束时也会触发）。
- 深色界面设 `--mango-shadow: rgba(0,0,0,.5)`。
