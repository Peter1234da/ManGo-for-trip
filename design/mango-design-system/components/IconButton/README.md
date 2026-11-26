40px 圆形图标按钮，界面里所有“只有图标”的操作都用它。

**消费方提供**：图标名（`data-mg-icon`）、`aria-label`、变体。

- 默认玻璃（`glass` + `shadow-float`）：浮在内容上的返回、新建、更多、关闭。
- `--solid`（`accent` 芒果色填充、`on-accent` 图标）：一个屏幕最多一个，给语音/发送这种主操作。
- `--plain`：放在输入栏、搜索栏内部，不再叠玻璃。
- `--sm` 32px：只在输入栏左侧的 + 使用。
- 一律加 `mg-press`：按下 `dur-press` 缩到 0.94，松手用 `ease-spring` 在 `dur-release` 内弹回。
- 图标 20px、线宽 1.8、圆头，颜色继承 `currentColor`。
