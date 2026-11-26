首页与列表的筛选胶囊行：可横向滚动，选中项由一块 `emphasis` 暖色块滑过去，而不是瞬间换色。

**消费方提供**：选项文字、可选 `data-value`、初始选中项（`aria-selected="true"`）。

- 墨块在 `dur-base` 内以 `ease-spring` 平移并改变宽度，文字颜色同时在 `dur-fast` 内换到 `on-emphasis`。静态稿或不跑脚本时，给选中项加 `.is-on` 即可。
- 选中项会自动滚进可视区；监听 `mg-change` 拿到值。
- 胶囊 32px 高、`label` 字样，未选中底色 `fill-100`。
- 不放图标，不放计数角标；超过 7 个改用别的导航。
