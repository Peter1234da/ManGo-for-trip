> **形象已换成团团（2026-11-06）**：见 `design/tuantuan/README.md`。下面的规则仍然适用，把“芒果”读作团团，圆片用 `tuantuan-avatar-*.png`。

助手头像：把芒果放进固定方框，右下角可带一个芒果色的星芒角标，表示“这是 Bot”。

**消费方提供**：尺寸 `--mg-avatar`、类型（活体 / 圆片）、是否带角标。

- 助手卡片（如个人主页里的“我的助手”入口）：`.mg-bot-card` 里放 72px 活体 `.mg-avatar` + `<mango-bot static>` + `.mg-avatar__badge`，名字用 `label` 样式放在下方。
- 标题胶囊 28px、列表 36px：用 `.mg-avatar--disc` + 资源组 Mascot 的 `mango-avatar-bg-*.png`（奶油色 `mango-cream` 底），不要放活体，太小时动画只会显得抖。
- 角标底色 `mango`，星芒用 `ink`（10.9:1），外圈 2px `bg-page` 描边把它从芒果上切出来。
- 一个屏幕只放一个活体芒果；首页的大芒果用 HomeHero，不用这个组件。
