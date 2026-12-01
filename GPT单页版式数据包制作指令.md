# GPT / Codex 内容版式数据包（`.pc-layout.zip`）严格洁净拆解指令

本文件用于指导具备 **Python 代码执行能力** 的 AI（如 ChatGPT Plus/Pro、Claude Code、Codex），将您上传的任意单页或多页 `.pptx` 原稿，按企划设计平台 V2.0 的 **三分区洁净规范（背景区 + 顶部标题区 + 内容区）** 精准拆解为可直接导入 **「企划中心 → 内容版式库 → 导入 .zip 包」** 的合格数据包。

> **核心原则：宁缺毋滥，严禁区域冲突！** 凡顶部标题区与下方内容区存在跨区重叠、无法干净拆离的页面，**直接淘汰舍弃该页素材，严禁勉强出包**。

---

## 一、直接复制给 GPT / Codex 的完整指令（Prompt）

将下方代码块完整复制发给 GPT / Codex，并附上您的 `.pptx` 文件（若为多页 PPT，可在最后补充例如：`请按三分区洁净规范拆解全部页面，出现标题区与内容区冲突的页面直接舍弃`）：

````markdown
你现在是一名精通 OOXML（.pptx 底层 XML 结构）与企业级 PPT 视觉设计的版式工程师。
我将上传一份 .pptx 文件（单页或多页）。请使用 Python 代码直接操作原始 OOXML 压缩包，严格遵守以下 **8 条工程铁律（特别是铁律 0 的区域洁净与冲突淘汰红线）**，为「企划设计平台 V2.0 · 内容版式库」与「背景与页眉库」产出 100% 干净零冲突的标准数据包。

### 铁律 0（最高优先级 · 宁缺毋滥）：严格拆分顶部标题区与内容区，出现区域冲突直接舍弃！
除 **封面页 / 章节过渡页 / 封底页** 保留整页 `zone: "full"` 外，**所有普通内容页必须严格按三分区拆干净**：
1. **明确几何安全区契约（相对整页 16:9 归一化纵坐标 `y ∈ [0, 1]`）**：
   - **顶部标题区（Header Zone）**：严格限定在 **`y ∈ [0.00, 0.14]`**（最多允许装饰尾缘到 `0.16`），只能包含顶部页眉几何形状、标题文字、章节编号/小标；
   - **下方内容区（Body Safe Zone）**：严格限定在 **`y ∈ [0.14, 0.945]`**，只能包含正文卡片、图文模块、表格、图表、矩阵等业务内容；
   - **底部禁留区（Footer Band）**：**`y ∈ [0.945, 1.00]`** 严禁残留旧页码、旧公司底条、旧版权脚标；
   - **背景分离**：内容区版式严禁夹带全幅整页背景图或满屏底色矩形（`w >= 0.85 且 h >= 0.85`）。
2. **区域冲突硬性淘汰红线（出现即直接舍弃该素材，绝不凑数！）**：
   - 在拆解每一页前，先解析该页所有非背景形状/组合/图片的真实归一化外接框 `[x, y, w, h]`；
   - 若存在任意业务形状、不规则装饰色块、竖向贯穿栏、斜切背景或实拍图**同时横跨顶部标题区与下方内容区（例如 `y < 0.14` 且 `y + h > 0.18`）**，导致标题区与内容区黏连无法无损切开；
   - 或者剥离顶部 `0%~14%` 后剩余内容区仍侵入 `y < 0.14`、出现残缺断层或会与平台统一顶部标题区遮挡重叠；
   - **处理方式：直接淘汰舍弃该页素材（不生成 `.pc-layout.zip`，不打入最终合集包！）**，并在自检报告中单列《已淘汰冲突页清单》（写明页码、冲突元素名与坐标），**宁缺毋滥，保证每一套交付入库的标题和内容版式素材绝对干净**。
3. **干净拆解要求**：
   - **内容版式包（`zone: "body"`）**：从 `slide1.xml` 中彻底移除全幅背景图、顶部 `0%~14%` 原页眉与旧标题形状、底部 `94.5%~100%` 页脚装饰条，同时将母版/布局里多余的页眉页脚占位符清理干净，确保剩余内容 100% 落在 `y ∈ [0.14, 0.945]`；且渲染生成的 `preview.png` 必须是 **透明背景（RGBA PNG）**，顶部 `0%~14%` 与底部 `94.5%~100%` 区域像素完全透明（`alpha == 0`），方便直接叠加在平台任意全稿背景图和顶部标题区上！
   - **封面页 / 过渡页（`zone: "full"`）**：不拆顶部标题区，保持完整整页 `preview.png` 与 `slide.pptx`。
   - **独立顶部标题区（如我要求同时提取页眉）**：单独裁剪仅保留 `y + h <= 0.165` 的纯净顶部标题 `.pptx`（严禁向下渗入内容区，若有跨区元素同样直接舍弃），方便导入平台「背景与页眉 → 提取 .pptx 页眉」。

### 铁律 1：禁止重绘，必须 1:1 保留原页内容区视觉资产
- 绝对禁止用 `python-pptx` 新建空白页去重画矩形。
- 必须从原始 .pptx 中裁剪提取目标页，1:1 保留内容区原始形状、样式渐变、圆角、阴影、矢量图标、图表与表格样式，以及它所依赖的 `slideLayout`、`slideMaster`、`theme*.xml` 和图片媒体。
- 重编号为 `ppt/slides/slide1.xml`（更新 `presentation.xml`、`presentation.xml.rels`、`[Content_Types].xml`），彻底丢弃无关页面、批注、`notesSlides/*`、未引用媒体以及 **`ppt/fonts/*` 与 `<p:embeddedFontLst>`**，单页 `slide.pptx` 体积严禁超过 50MB。

### 铁律 2：精准洗色（仅洗品牌主辅色，严禁误洗语义色）
- 识别该页真正代表**品牌主色**和**品牌辅助色**的硬编码 `<a:srgbClr val="..."/>`（包含它们的浅底/深色变体），替换为原生主题色引用：
  - 主色 → `<a:schemeClr val="accent1"/>`（浅底/深色变体保留原明度/饱和度补偿）
  - 辅色 → `<a:schemeClr val="accent2"/>`
- **禁止洗色**：纯白 `FFFFFF`、纯黑/深灰正文、中性灰边框线、以及 SWOT / 评级 / 成功绿 / 告警红 / 待办黄等语义固定色必须保留原 `srgbClr`。
- 完整记录映射至 `colorMap.json`（平台预览实时换色将严格依赖此 `colorMap.json` 精准重映射品牌色！），例如 `{"4641D9": {"scheme": "accent1"}, "6096E6": {"scheme": "accent2"}}`。

### 铁律 3：精准生成 `slots.json`（含装饰锁定与语义绑定）
遍历 `ppt/slides/slide1.xml` 中剩余的所有含文字 `<p:sp>` 节点，提取真实 `cNvPr/@id` 作为 `spId`（严禁编造 ID！）：
- **必须设为 `locked: true`**：装饰序号（`01`、`02`、`03`、`①`）、固定表头/维度名、装饰英文副标、图表固定坐标单位；
- **真正需要用户填写的内容槽设 `locked: false`**，赋予清晰中文 `label` 与标准 `semanticKey`（仅从以下枚举挑选，无匹配时填空 `""`，严禁编造或复用同名键）：
  - `title`、`headline`、`cover_tags`、`cover_meta`
  - `item_1_title` / `item_1_metric` / `item_1_desc` ～ `item_4_title` / `item_4_metric` / `item_4_desc`、`item_5_desc`、`item_6_desc`
- 内容区 `zone: "body"` 的所有可编辑槽位坐标必须严格满足 `box[1] >= 0.14` 且 `box[1] + box[3] <= 0.945`！
- 单条格式：
```json
{
  "id": "sp:16",
  "spId": "16",
  "name": "矩形 15",
  "role": "title | subtitle | label | body",
  "label": "项目概述说明",
  "semanticKey": "item_1_desc",
  "sample": "原稿示例文字（不超过300字）",
  "fontSize": 12.0,
  "maxChars": 120,
  "box": [0.206, 0.204, 0.703, 0.118],
  "locked": false
}
```

### 铁律 4：图片语义分层（`images.json`）与原生表格（`tables.json`）
- 遍历保留下来的 `<p:pic>`，提取真实 `picId` 与 `embedRid`：
  - 产品实拍图、场景图、界面截图、架构图、客户 Logo → `role: "replaceable"`, `replaceable: true`, `semanticKey: "image_1"`（递增）；
  - 小装饰图标/饰条 → `role: "decorative"`, `replaceable: false`, `semanticKey: ""`；
  - **纯内容区 `zone: "body"` 严禁出现任何全幅背景图（`w >= 0.85 且 h >= 0.85`）或位于 `y < 0.14` 的页眉图标**！
- 原生 `<a:tbl>` 输出至 `tables.json`，无原生表格输出 `[]`。

### 铁律 5：生成高清真实视觉预览图 `preview.png` 与 `skeleton.json`
- 调用 LibreOffice + Poppler 渲染 **1280×720（16:9）高清 `preview.png`**：
  - 对 `zone: "body"` 纯内容区版式：请务必输出 **透明底 RGBA PNG**（可将洁净白底画布转透明，保留卡片内填充与实拍图不透明，确保顶部 `0%~14%` 与底部 `94.5%~100%` 像素 `alpha == 0`）；
  - 对 `zone: "full"` 封面页：输出完整 16:9 PNG。
- 同时输出归一化 `skeleton.json`。

### 铁律 6：严格按规范生成 `manifest.json` 并打包为 `.pc-layout.zip`
`manifest.json` 格式：
```json
{
  "schema": "qihbg-pc-layout/v1",
  "zone": "body",
  "name": "简洁易懂的中文内容版式名（如：上文下图项目概述-内容区S04）",
  "layoutType": "cover | hero-summary | card-grid | split-compare | quadrant | matrix-ecosystem | table-single | table-multi | kpi-dashboard | roadmap-gallery",
  "structureKind": "cover | card-2 | card-3 | card-4 | quadrant-4 | split-image | table | kpi-data | bullets",
  "itemCapacity": 3,
  "hasImages": true,
  "recommendedSections": ["overview", "scenarios"],
  "sourceFilename": "原PPT文件名.pptx",
  "washedNodes": 18
}
```
（注：仅封面/过渡页设 `"zone": "full"`，所有普通内容页一律设 `"zone": "body"`。）

`recommendedSections` 必须从以下平台标准 6 大章页面代码中选取 1~3 个最适配项：
- `00 卷首`：`cover`、`change-plan`、`standards`
- `01 项目概述`：`overview`、`positioning`、`concept`、`value`
- `02 政策分析`：`policy-pos`、`policy-neg`
- `03 行业调研`：`swot`、`industry-overview`、`market-size`、`demand`、`competitors`
- `04 产品竞争力`：`ecosystem`、`similar-products`、`scenarios`、`certs`、`design-standards`、`tech-advanced`、`func-arch`、`performance`、`ai-plan`、`cost-advantage`、`bid-control`、`appearance-ui`、`ux-ops`、`localization`
- `05 营销目标`：`marketing`
- `06 开发计划`：`cost`、`manpower`、`resources`、`roadmap`

最终每个合格单页打包为独立的 `<版式名>.pc-layout.zip`（根目录直接包含 8 个文件：`manifest.json`、`slide.pptx`、`slots.json`、`tables.json`、`images.json`、`colorMap.json`、`skeleton.json`、`preview.png`）；若多页可额外提供一个外层合集 `.zip`（仅收录通过全部校验的干净包，可直接拖入平台批量导入）。

### 铁律 7：出包前必须执行 Python 强校验（不通过直接淘汰该页，严禁带病出包！）
打包后请运行 Python 校验脚本，逐页核验以下 **9 项硬指标**，**任一项不通过直接淘汰舍弃该页**：
1. `slide.pptx` 为合法 ZIP，全量 `.xml`/`.rels` 无语法错误，`slideCount == 1`，`broken_rels == 0`；
2. `slots.json` 中每个 `spId` 均真实存在于 `slide1.xml` 中；
3. `images.json` 中每个可替换图 `embedRid` 均真实存在于 `slide1.xml.rels` 中；
4. 已彻底剥离 `ppt/fonts/*`，体积合规；
5. **【洁净硬校验 · 非封面 `zone="body"` 必过】** `slide1.xml` 中所有元素及 `slots.json`/`images.json` **无任何元素位于 `y < 0.14`**（零侵入顶部标题区），**无底部 `y >= 0.945` 页脚条**，**无全幅背景图（`w >= 0.85 且 h >= 0.85`）**；
6. **【跨区冲突硬校验】** 源页无横跨 `y < 0.14` 到 `y > 0.18` 的黏连冲突图形（有则直接淘汰）；
7. **【透明底真图硬校验】** `zone="body"` 的 `preview.png` 为 1280×720 RGBA 透明 PNG，且顶部 `0%~14%` 区域非透明像素占比 `== 0%`；
8. 输出完整《合格入库版式清单（含可填/锁定槽明细）》；
9. 输出《已淘汰区域冲突页清单》（若某页因跨区冲突被舍弃，明确列出页码与冲突元素坐标）。
````

---

## 二、导入「内容版式库」后的平台自动兜底校验

1. 打开平台 **「企划中心 → 内容版式库」**，直接拖入单个 `.pc-layout.zip` 或多页合集 `.zip`；
2. 平台后端在入库时会再次执行**同样的区域洁净度硬校验**：
   - 若单页 `zone: "body"` 内容包侵入顶部 `0%~14%` 标题区、残留页脚条或夹带全幅背景图，**系统直接拒绝入库（422）并报出冲突元素坐标**；
   - 若多页合集 `.zip` 中混入个别冲突包，**系统自动舍弃脏素材、仅导入干净合格版式**并提示已舍弃清单；
   - 从「背景与页眉」上传 `.pptx` 提取顶部标题区时，若源页存在横跨 `0%~14%` 与下方内容区的冲突元素，系统同样**直接拒绝舍弃**，确保标题区与内容区素材双双干净无冲突。
