设置开关：`button.mg-toggle[aria-checked]`，点击切换并触发 `mg-change`。

**消费方提供**：初始状态、`aria-label`（与行标题相同）。

- 关闭：轨道 `fill-200`、圆钮 `knob`；打开：轨道 `accent`（芒果色），圆钮仍是 `knob`。
- 圆钮在 `dur-base` 内以 `ease-spring` 滑过去，略微过冲再落定；按住时圆钮拉长 6px，松手回弹。
- 只放在 ListGroup 行的右侧，不单独使用；不加“开/关”文字。
