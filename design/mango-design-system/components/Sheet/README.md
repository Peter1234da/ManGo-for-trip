从底部升起的大弹层，用于账户与设置、助手资料等“离开当前任务一会儿”的内容。

**消费方提供**：内容（HTML 字符串或节点，通常是 ListGroup）；`ManGo.sheet(content, {top})` 或按钮上 `data-mg-sheet="<template id>"`。

- 打开：`dur-sheet` + `ease-sheet` 从屏幕下方升起，`scrim` 遮罩同时淡入。
- 跟手：按住任意空白处向下拖，弹层跟着走、遮罩跟着变淡；向上拖有 0.18 的橡皮筋阻尼。松手时拖过 25% 高度或速度 > 0.6px/ms 就顺势关掉，否则以 `ease-spring` 弹回。
- 关闭键是左上角玻璃 ×；点遮罩、按 Esc 也能关。关闭用 `ease-in`，速度越快动画越短。
- 地面 `bg-sheet`，内容卡片 `surface`；顶部圆角 `radius-sheet`。
