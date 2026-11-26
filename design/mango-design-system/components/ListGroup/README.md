设置页的分组列表：白色圆角卡片里一行行设置，分组之间用小标题或留白隔开。

**消费方提供**：每行的标题、可选副标题、右侧（取值 / 箭头 / 外链箭头 / 开关）。

- 放在 `bg-sheet` 上；卡片 `surface`、`radius-card`，不加阴影和外框。
- 行最小高 `size-row`；标题 `body`，副标题 `caption` + `ink-muted`；右侧取值 `secondary` + `ink-muted`。
- 行间分隔线 `hairline`，从左侧 16px 开始；第一行没有。
- 可点的行用 `button.mg-cell`（或 `a.mg-cell`），按下底色换成 `fill-100`。
- 跳出 App 的链接用 `external` 箭头，站内用 `chevron`。
- 退出登录单独成组，用 `.mg-cell--danger`。
