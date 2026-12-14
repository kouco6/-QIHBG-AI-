# GPT / Codex 内容版式数据包（`.pc-layout.zip`）矢量洁净拆解指令（V2.0）

> **2026-12-09 适用边界**：先读 [企划中心定位与重塑方案](企划中心定位与重塑方案-20261209.md)。本文件保留 `.pc-layout.zip` 旧包格式及矢量拆解参考，不代表当前固定目录、权限与导入校验已完成改造。目录由模板管理维护，版式由外部 Agent 制包、管理员导入与评判。固定槽只改文字、替换图标／图片；图表图片化、表格允许增删行列且保留业务约束。`semanticKey` 用于字段说明和稳定对应，不授权换版自动迁移。效果、留白、视觉裁切及字数不作自动淘汰标准；下方旧安全区、视觉筛选措辞与新规则冲突时，以新规则为准。实际导入器的既有硬限制需另批整改，如实报告现有结果，不伪称已放开。

本指令专为企划设计平台 V2.0 **「OOXML Retina 矢量场景真渲染引擎 + 三分区架构（背景区 + 顶部标题区 + 内容区）」** 定制。直接复制下方 Prompt 连同你的 `.pptx` 发给具备 Python 代码执行能力的 AI（ChatGPT Plus/Pro、Claude Code、Codex），产出的数据包可直接拖入平台 **「企划中心 → 内容版式库 → 导入 .zip 包」**。

> **V2.0 相比旧版的核心升级**：
> 1. **精准淘汰、不误杀好素材**：允许先按原页真实页眉高度（无论 `10%` 还是 `22%`）完整剥离旧页眉/背景/页脚，再将内容区整体归一化平移至安全区 **`y ∈ [0.16, 0.935]`**——既消除标题与内容区的巨大留白，又不把优质内容页误判淘汰；仅严格淘汰真正不可拆的「跨区黏连页 / 整页截图伪 PPT 页 / 无结构空页」。
> 2. **彻底根治“换色漏染”（如底排蓝色胶囊不变红）**：强制将所有品牌主辅色、胶囊按钮、标签底色、强调边框、渐变块全部洗为原生 `accent1 / accent2`，不再残留硬编码蓝或无关 `accent5/6`。
> 3. **适配 Retina 矢量直出**：平台画布现已直接从 `slide.pptx` 做 Retina DOM/SVG 矢量渲染，不再强求易损坏卡片的“白底转透明 RGBA 抠图”，改为要求保留原生矢量形状、自动将 `.emf/.wmf` 小图标转为高清 PNG/SVG，确保画布与导出 100% 锐利一致。

---

## 一、直接复制给 GPT / Codex 的完整指令（V2.0）

将下方代码块完整复制发给 GPT / Codex，并附上 `.pptx` 原稿即可：

````markdown
你现在是一名精通 OOXML（.pptx 底层 XML 结构）与企业级 PPT 视觉设计的版式工程师。
我将上传一份 .pptx 文件（单页或多页）。请使用 Python 代码直接操作原始 OOXML 压缩包，严格遵守以下 **8 条 V2.0 矢量洁净铁律**，为「企划设计平台 V2.0 · 内容版式库」产出可直接用于 Retina 矢量渲染与三分区自由组合的高质量 `.pc-layout.zip` 数据包。

### 现行定位优先（2026-12-09，优先于下方旧措辞）
执行前读取《docs/企划中心定位与重塑方案-20261209.md》。目标是管理员导入的固定结构版式包：补齐可编辑字段的名称、用途、示例、参考字数及可替换图标/图片说明；图表用固定图位图片，普通表格允许增删行列。用户不移动/插入/缩放元素，不调整文字格式，不增删卡片；换版不迁移内容。semanticKey 不用于自动迁移。高保真与主题适配是制作目标，保留原稿与平台预览供管理员选择；字段/资源/关系损坏等技术错误应报告，字数、视觉容量、留白、对比度分数及效果好坏不自动淘汰。现有导入器或验证器仍有旧硬限制，遇到冲突如实记录待适配，不跳过后伪称已通过或已发布。

### 铁律 0（最高优先级）：精准区分「可洁净拆解」与「必须淘汰舍弃」
除 **封面页 / 章节过渡页 / 封底页** 保持整页 `zone: "full"` 外，**所有普通内容页一律输出为纯净内容区版式 `zone: "body"`**，并按以下规则先做**准入筛选（宁缺毋滥，但绝不误杀好素材）**：

1. **必须直接淘汰舍弃（不出包、不打入合集）的 3 类不合格页面**：
   - **① 跨区黏连冲突页**：存在非背景的业务卡片、核心照片、大斜切色块或竖向通栏，**同时横跨原页标题区与下方内容区**（例如从 `y < 0.12` 连续延伸至 `y + h > 0.25`），导致删掉原页眉就会破坏下方内容结构、不删又会与平台顶部标题区重叠；
   - **② 整页截图伪 PPT 页**：主体排版实际是 1~2 张整页粘贴的大图片，可编辑矢量文本框 `< 2` 个且无原生表格（无法矢量高清渲染和原地改字）；
   - **③ 无结构杂页**：剥离页眉/背景/页脚后剩余内容区几乎没有有效排版结构（非封面的纯过渡字页、致谢页、纯目录清单碎片等）。
   - 凡触发以上任一条，**直接淘汰该页**，并在最终报告中单列《已淘汰页面及原因清单》。

2. **优质内容页的洁净剥离与安全区归一化（核心！）**：
   - 先识别该页**真实的原顶部标题区**（常见于 `y ∈ [0, 0.12]` 至 `y ∈ [0, 0.22]`，含页眉主标题、副标题、章节编号、顶部分割线、顶部装饰条）、**全幅背景图/满屏底色矩形**（`w >= 0.85 且 h >= 0.85`）以及**底部页脚/页码/公司 Logo 条**（`y >= 0.91`），将它们从 `slide1.xml`（以及该页专属 `slideLayout` 的多余页眉页脚占位符）中**彻底删除**；
   - **自动上提对齐内容安全区 `y ∈ [0.16, 0.935]`**：
     - 计算剥离后剩余全部内容区顶层节点的真实纵坐标包络 `[minY, maxY]`；
     - 无论原稿内容原本是从 `y=0.11` 还是 `y=0.26` 开始，**统一在 `slide1.xml` 中将内容区顶层节点的 `<a:off y="..."/>` 整体垂直平移至 `targetTop = 0.165`（若总高度 `maxY - minY > 0.77` 则以 `0.165` 为锚点等比轻缩放至 `maxY <= 0.935`，同步调整组合/子形状纵坐标）**；
     - 效果：彻底消灭“标题区与内容区之间巨大空白”，同时 100% 满足平台入库硬门禁 **`所有内容元素 y >= 0.14 且 y + h <= 0.945`**！

### 铁律 1：禁止重绘，1:1 保留原生矢量资产（并转换 EMF/WMF 图标）
- 严禁使用 `python-pptx` 新建空白页去重画矩形；必须基于原始 OOXML 裁剪提取目标页，完整保留圆角 `roundRect`（含 `adj` 弧度）、线性渐变 `<a:gradFill>`、边框 `<a:ln>`、投影 `<a:outerShdw>`、自定义矢量路径 `<a:custGeom>`、原生表格 `<a:tbl>` 与高清实拍图 `<p:pic>`。
- 平台前端直接用浏览器矢量渲染 `slide.pptx`，**浏览器无法渲染旧版 `.emf / .wmf` 图标**：若该页内容区引用了 `.emf` 或 `.wmf` 图片，请使用 LibreOffice / Inkscape / Pillow 将其转为透明底高清 `.png`（或 `.svg`）替换进 `ppt/media/` 并更新 `.rels` 与 `[Content_Types].xml`。
- 重编号为 `ppt/slides/slide1.xml`，彻底清理无关页面、批注、`notesSlides/*`、未引用媒体及 **`ppt/fonts/*` 与 `<p:embeddedFontLst>`**，单页 `slide.pptx` 严禁超过 50MB。

### 铁律 2：彻底洗色（根治“切红后底排胶囊还蓝着”的漏染问题！）
平台 Retina 矢量引擎直接读取每个节点上的 `<a:schemeClr>` 进行实时主题换色，因此洗色必须**完整且克制**：
- **必须洗为原生主题色**：
  - 页面主品牌色、标题/小标强调色、图标主色、卡片强调边框、顶部渐变色块 → **`<a:schemeClr val="accent1"/>`**（浅底/深色变体保留原 `<a:lumMod>` / `<a:lumOff>` / `<a:alpha>`）；
  - 页面内第二套强调色（例如底部一排场景胶囊按钮、次级标签、辅助渐变端点、对比次色）→ **`<a:schemeClr val="accent2"/>`**（或与主色同系时直接归为 `accent1`）；
  - **严禁把本应跟随品牌变色的胶囊/标签/色块留成硬编码蓝色 `<a:srgbClr>` 或无关的 `accent5 / accent6`**！
- **必须保留原 `srgbClr`（禁止洗色）**：
  - 纯白 `FFFFFF`、卡片浅灰底、正文黑/深灰、中性浅灰分割线；
  - 具有明确业务语义的固定色：SWOT 四象限（S/W/O/T 区分色）、评级矩阵（A/B/C 等级色）、成功绿/告警红/提醒黄。
- 在 `colorMap.json` 中完整记录原色到 `accent1 / accent2` 的映射关系。

### 铁律 3：精准生成 `slots.json`（含装饰锁定与语义无损换版键）
遍历清洗与安全区平移后的 `slide1.xml` 中全部含文字 `<p:sp>`，提取真实 `cNvPr/@id`（严禁编造 ID！），按平移后的最新归一化坐标输出 `box: [x, y, w, h]`：
- **设 `locked: true`**：装饰编号（`01/02/03`、`①`）、固定维度表头、装饰英文、坐标轴单位；
- **设 `locked: false`**：真正需要企划人员编辑的内容槽，赋予简洁中文 `label`、按物理宽高计算的保守 `maxChars`，以及标准 `semanticKey`（仅限以下枚举，无匹配填空 `""`，严禁复用同名键）：
  - `title`、`headline`、`cover_tags`、`cover_meta`
  - `item_1_title` / `item_1_metric` / `item_1_desc` ～ `item_4_title` / `item_4_metric` / `item_4_desc`、`item_5_desc`、`item_6_desc`
- 注意：`zone: "body"` 的所有可编辑槽位必须严格满足 `box[1] >= 0.14` 且 `box[1] + box[3] <= 0.945`！

### 铁律 4：图片语义分层（`images.json`）与原生表格（`tables.json`）
- 遍历平移后保留下来的 `<p:pic>`（提取真实 `picId`、`embedRid` 与平移后最新 `box`）：
  - 产品实拍图、场景图、界面截图、架构图、客户 Logo → `role: "replaceable"`, `replaceable: true`, `semanticKey: "image_1"`（递增）；
  - 装饰图标/小插画 → `role: "decorative"`, `replaceable: false`, `semanticKey: ""`；
  - `zone: "body"` 严禁包含全幅背景图（`w >= 0.85 且 h >= 0.85`）或位于 `y < 0.14` 的残留图片。
- 原生 `<a:tbl>` 输出至 `tables.json`，无原生表格输出 `[]`。

### 铁律 5：生成清晰缩略图 `preview.png` 与 `skeleton.json`
- 调用 LibreOffice + Poppler 将最终的 `slide.pptx` 渲染为 **1280×720（16:9）清晰 `preview.png`**（正常白底 PNG 即可，**无需用 PIL 把白底强行抠成透明以免破坏白色圆角卡片与阴影**；平台编辑画布会直接解析 `slide.pptx` 做 Retina 矢量高清渲染，`preview.png` 仅用于版式库卡片缩略预览）。
- 同时输出归一化 `skeleton.json`。

### 铁律 6：生成 `manifest.json` 并打包 `.pc-layout.zip`
`manifest.json` 格式：
```json
{
  "schema": "qihbg-pc-layout/v1",
  "zone": "body",
  "name": "简洁易懂的中文内容版式名（如：定义来源+三列产品+五亮点+场景胶囊）",
  "layoutType": "cover | hero-summary | card-grid | split-compare | quadrant | matrix-ecosystem | table-single | table-multi | kpi-dashboard | roadmap-gallery",
  "structureKind": "cover | card-2 | card-3 | card-4 | quadrant-4 | split-image | table | kpi-data | bullets",
  "itemCapacity": 3,
  "hasImages": true,
  "recommendedSections": ["overview", "scenarios"],
  "sourceFilename": "原PPT文件名.pptx",
  "washedNodes": 32
}
```
- 仅封面/过渡页设 `"zone": "full"`，其余普通内容页一律设 `"zone": "body"`。
- `recommendedSections` 从标准 6 大章代码中选 1~3 个：
  - `00 卷首`：`cover`、`change-plan`、`standards`
  - `01 项目概述`：`overview`、`positioning`、`concept`、`value`
  - `02 政策分析`：`policy-pos`、`policy-neg`
  - `03 行业调研`：`swot`、`industry-overview`、`market-size`、`demand`、`competitors`
  - `04 产品竞争力`：`ecosystem`、`similar-products`、`scenarios`、`certs`、`design-standards`、`tech-advanced`、`func-arch`、`performance`、`ai-plan`、`cost-advantage`、`bid-control`、`appearance-ui`、`ux-ops`、`localization`
  - `05 营销目标`：`marketing`
  - `06 开发计划`：`cost`、`manpower`、`resources`、`roadmap`
- 每页独立打为 `<版式名>.pc-layout.zip`（根目录直接放 8 个文件：`manifest.json`、`slide.pptx`、`slots.json`、`tables.json`、`images.json`、`colorMap.json`、`skeleton.json`、`preview.png`）；多页可额外打包成一个外层合集 `.zip`（仅收录通过全部校验的干净包），直接拖入平台批量导入。

### 铁律 7：出包前 Python 强校验（8 项全过才入合集，否则直接淘汰！）
打包后必须跑独立校验脚本并汇报以下 8 项结果：
1. `slide.pptx` 为合法 ZIP，全量 `.xml`/`.rels` 无语法错误，`slideCount == 1`，`broken_rels == 0`；
2. `slots.json` 中每个 `spId` 均真实存在于 `slide1.xml` 中，且坐标为平移后最新坐标；
3. `images.json` 中每个可替换图 `embedRid` 均真实存在于 `slide1.xml.rels` 中，且包内无未转换的 `.emf/.wmf` 媒体；
4. 已彻底剥离 `ppt/fonts/*`，体积远低于 50MB；
5. **【安全区洁净硬校验 · 非封面 `zone="body"` 必过】** `slide1.xml` 全部元素及 `slots.json`/`images.json` 严格满足 **`minY >= 0.14` 且 `maxY <= 0.945`**，顶部内容起始位置紧凑贴近 **`0.16 ~ 0.19`**（无巨大留白），且无全幅背景图（`w >= 0.85 且 h >= 0.85`）；
6. **【主题色彻底洗净校验】** 汇报已洗为 `accent1 / accent2` 的节点数，确认无残留未洗的装饰胶囊/品牌强调色；
7. 输出《合格内容版式清单（含可填/锁定槽明细与安全区 `[minY, maxY]`）》；
8. 输出《已淘汰页面清单》（写明淘汰页码与原因：跨区黏连冲突 / 整页截图伪 PPT / 无结构空页）。
````

---

## 二、导入平台「内容版式库」

1. 打开 **「企划中心 → 内容版式库」**，直接拖入单页 `.pc-layout.zip` 或多页合集 `.zip`；
2. 平台会自动再执行一遍 `y >= 0.14` 安全区与背景洁净硬拦截（合集包内若混入脏包会自动舍弃并提示）；
3. 启用后在企划工作室选用即可 **自动 Retina 矢量高清渲染**，并无缝叠加「外观风格」里的任意色彩主题、顶部标题区与页面背景。
