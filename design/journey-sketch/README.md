# ManGo！ · 走你！ · 手绘行程

原有横向日期、纵向时段画布改为轻手帐式展示。对话中的行程预览复用同一个渲染模块，所有内容仍来自当前行程数据。

- 画布：每列 260 px，列间距 38 px；卡片高度、时段高度、缩放与长按拖动的定位模型保持一致。
- 手写标题、细珊瑚色虚线、编号串联顺序；非照片活动使用八种通用活动插画。
- 实景照片只使用已有且地点匹配的照片，通用插画不表示某一真实景点。
- 手绘路径只说明先后顺序；右下角高德入口继续负责真实地理位置、道路和交通路线。
- 修改依然进入草稿，经用户最终确认才保存。
- 展厅只复用渲染，不接入真实 Agent、地图或保存接口。

`concept.png` 是内置 Image Gen 生成的设计参考，不是运行页面的背景图。实现沿用原有导航，不采用参考图额外生成的顶部日期导航和模拟系统状态栏。时间、地点、默认缩放均由真实行程及已有偏好决定，不照抄参考图的示例数据。

## 素材

- `public/assets/journey-motifs.png`：内置 Image Gen 生成，透明 4×2 精灵图。依次为自然醒、咖啡、住宿、火车、步行山景、水边、餐食和折叠地图。CSS 只裁切显示，不将文本或控制烘焙进图片。
- `public/assets/fonts/mango-journey-hand.woff2`：基于 [LXGW WenKai Lite v1.530](https://github.com/lxgw/LxgwWenKai-Lite/releases/tag/v1.530)，转成 WOFF2，改名为 ManGo Journey Hand；保留原字形覆盖和随附 OFL 授权，不对子集化的中文作混搭。
- 实景照片沿用 `public/tour/ASSETS.md` 的出处和许可。

## 图像生成提示词

设计概念：`ui-mockup`；走你！的手机手绘行程无限画布，浅色纸面、现有珊瑚色、横向日期和纵向活动；虚线连接手写标题、编号、少量活动小图案及实景照片；保留返回、保存、缩放、地图；所有文字与控件由 HTML/CSS 实现，避免增加仪表盘和营销区。

插画最终提示词：

> Use case: illustration-story. Asset type: transparent sprite sheet for a Chinese travel itinerary app, exactly four columns and two rows, eight equal square cells, landscape aspect 2:1. Each small illustration is fully contained centered with generous blank transparent margins; no lines or dividers between cells, no labels or text. Consistent delicate pencil and ink hand-drawn travel journal style, very pale sage watercolor touches and tiny sandy/coral accents, soft fine gray-black lines, airy restrained professional. Top row left to right: (1) pillow and small rising sun, meaning wake up slowly; (2) steaming ceramic coffee cup with saucer; (3) small welcoming guesthouse with a potted plant, no writing; (4) simple modern passenger train with two short rail strokes, no logos. Bottom row left to right: (5) a pair of hills with one tree, generic walking/scenic activity; (6) calm lake ripples and little reeds, generic waterside walk; (7) bowl with chopsticks and rising steam, generic meal; (8) simple folded paper map with a tiny location pin. These are generic activity motifs, not depictions of named tourist sights. Every cell same scale and same padding. No extra objects spanning cells, no text, no grid, no dark backdrop. Transparent background.
