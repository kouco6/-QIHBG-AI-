# Codex 1:1 嵌套弹性版式数据包制作指令（V3.0 Figma Auto-Layout 原语 + 视觉硬门禁）

> **2026-12-09 现行规则覆盖说明**：执行前必须阅读 [企划中心定位与重塑方案](企划中心定位与重塑方案-20261209.md)。版式由 Codex／Antigravity 等按 PPT 与指令制作数据包，管理员人工导入、审稿及发布；用户只在固定结构中修改文字、替换图标／图片，图表按固定图位图片替换，表格可增删行列并保留必要业务约束。后文“工作室增删卡片”“删卡拉伸必须通过”等属于旧方向，不再是普通制作能力或发布要求。字数、容量、视觉裁切、对比度分数及美观交由管理员判断，不作为效果硬拦截；字段规范完整、资源可用、数据对应正确和 PPTX 技术完整性仍需检查。
>
> **工具状态**：本文下方保留 V3.0 包结构、原语及命令参考；现有 `verify/pack` 仍会按旧规则将删卡、溢出等计入失败，尚未完成技术错误与效果评审分类。本批仅固化规范，不宣称脚本已符合新规则；不得通过跳过检查伪造通过结果，也不得为迎合旧门禁新增用户复杂操作。制包时如遇这类不一致，如实记录工具结果与待适配项。

> **用途**：把设计师提供的 `.pptx`（单页或整套 50~80 页企划方案）交给 Codex / 编程 Agent，通过仓库内置工具链 [scripts/elastic_bundle_kit.py](../scripts/elastic_bundle_kit.py) 与 **Figma Auto-Layout 自由组合原语（`smart-box-v4`）**，稳定产出 **字号/排版/视觉样式 1:1 高还原、构图去重精炼、增删卡片自动等宽拉伸、一键全稿换肤、行内段级点击改字、原生可编辑 PPTX 导出** 的 `.pc-elastic.zip` 精品版式数据包。
> 生成后直接拖入平台 **「企划中心 → 母版与版式库 → 内容版式 → 自建与导入 → 导入 .zip / .pptx」** 即可批量入库（默认草稿态，与 `系统内置 (9)` 完全隔离；支持工具栏「批量启用」与「批量删除草稿」）。

---

## 一、直接复制给 Codex 的总指令（两段式防翻车 Prompt · V3.0）

将下面整段提示词连同你的 `.pptx` 路径一起发给 Codex：

```text
请读取我提供的 PPTX 文件：<替换为你的 .pptx 路径>
严格按照《docs/Codex-1比1弹性版式数据包制作指令.md》（V3.0 Figma Auto-Layout 原语 + 视觉硬门禁）以及仓库内置工具 `scripts/elastic_bundle_kit.py` 执行制作任务。

【现行定位优先 — 2026-12-09】
先读取《docs/企划中心定位与重塑方案-20261209.md》。本段优先于下面保留的 V3.0 旧措辞：
1. 输出管理员导入的固定结构版式包，附字段名称、用途、示例、参考字数、固定数量及可替换图标/图片说明；表格行列按普通表格或业务约束说明。
2. 用户端只改文字、换图标和图片、编辑表格及增删行列；不要要求开放元素移动、插入、缩放、文字格式调整或增删卡片。repeat 等仍可作为版式构造原语。
3. 图表使用保持原图位大小的可替换图片槽，优先完整呈现原图。切换版式不迁移业务内容，版式原稿不得混入当前企划的用户内容。
4. 尽可能高保真并提供原稿/平台对比图。技术错误与主观效果分开报告，管理员决定效果取舍；字数、溢出、留白、对比度分数及删卡弹性不作为现行效果硬门槛。
5. 现有工具仍可能按旧门槛失败，必须如实记录，不跳过后伪称通过，不擅自把工具整改当作已授权的制包步骤。

【绝对红线 — 严禁违背】
1. 严禁写“通用几何坐标自动切块脚本”把整套 PPT 批量拍成零散 `banner` 文本块！
2. 严禁把设计师的独特排版硬塞进固定死模子（不要把所有页都强行改写成同一套 `tier-cards` / `banner`，更不要把原稿 24~72pt 大数字、悬浮胶囊、满宽色带头、图底半透明浮标、行内变色文字统统压扁成普通 11pt 卡片）！
3. 必须严格按“两段式”执行：阶段一完成后**立即停下**，向我展示《去重候选版式清单》和总览缩略图，等我确认最终页码后再进入阶段二。

### 阶段一：审稿、构图去重与候选清单（先执行并汇报给我确认）
1. 运行官方扫描工具生成高清中文 1280×720 原稿图、总览缩略图、OOXML 真实字号/坐标 JSON 和聚类清单：
   `python3.12 scripts/elastic_bundle_kit.py scan "<PPTX路径>" --out "<工作目录>"`
2. 亲眼查看 `<工作目录>/contact-*.png` 和 `<工作目录>/candidate-list.md`，结合视觉判断做二次校准：
   - 封面 / 目录 / 章节过渡 / 封底 → 跳过；
   - 构图完全相同的重复页（如多页数据大屏、多页应用场景、多页人力附表）→ **只保留视觉最标准的 1 页**作为代表版式；
   - 标准图文/卡片/流程/指标/常规表页 → 标记为 **「Figma Auto-Layout 原语 1:1 精编」**；
   - 复杂系统架构图 / 多 SKU 产品全景图 → 标记为 **「框架 + 可换色原稿 SVG（graphic）」**；
   - 极度项目特化的超密异形文字墙或超大合并表 → 跳过并在清单注明原因。
3. 把整理好的《候选版式清单》（通常 10~20 套精品版式）发给我确认，等待我回复“确认/增删页码”后再继续。

### 阶段二：逐页 1:1 原语精编、实机视觉自检与打包（待我确认清单后执行）
1. 用官方工具提取确认页的裁剪图片和复杂页主题换色 SVG 资产：
   `python3.12 scripts/elastic_bundle_kit.py extract-assets "<PPTX路径>" --pages <页码列表> --graphic-pages <架构/全景页码> --out "<工作目录>"`
2. 逐页阅读 `<工作目录>/previews/PXX.png`（原稿图）与 `<工作目录>/scenes/PXX.json`（真实坐标、原文、精确字号 `sizePt`、列宽），用 **Figma Auto-Layout 原语（`frame` / `text`+`runs` / `shape` / `repeat` / `photo`+浮标 / `table` / `graphic`）** 手工编写 `manifest.json` 与 `elastic.json`，并复制对应 `previews/PXX.png` 为该子目录的 `preview.png`：
   - **剥离母版装饰，100% 复刻内容区设计语言**：去掉顶部 0%~14.5% 页眉、底部 ≥94% 页脚及母版背景装饰色块；但内容区内所有结构视觉元素（悬浮渐变胶囊、满宽双栏色带头、图底半透明浮标、36~68pt 大序号/大数字、同段行内变色/变大 `runs`、圆点/圆圈序号、无框分割线、蓝底套多白卡、无缝深浅双栏等）**必须 1:1 复刻**；
   - **真实字号 1:1 还原（`9~180pt`）**：对照 `scenes/PXX.json` 中的真实字号设置 `pt`（例如 152pt 过渡页大序号、72pt 目录标题、64pt 总成本大数字、36pt 大序号、24pt KPI 数字、20pt 副标题、11~16pt 正文），**绝不人为统一缩成小字**；
   - **高饱和与严格几何对齐铁律（严禁出现“内容偏移 / 卡片下空大片”）**：
     - 平台 `SmartBoxCanvas` 外壳已自带安全边距（`1.6cqw`），根节点 `pad` 严禁再叠加厚重留白（常规正文根节点 `pad` 控制在 `0.1~0.4cqw`），确保常规正文内容宽覆盖率 `fillW ≥ 94%`、高覆盖率 `fillH ≥ 88%`；
     - **严禁擅自增删/替换原稿装饰元素**：原稿是纯渐变块绝不强塞图标，原稿是逐行带圆标列表（如 SWOT）绝不拍扁成纯文本段落；短卡片按原稿真实高宽比定高，绝不拉成空洞长条盒；
     - **基准线强对齐**：多栏并排同级标题一律 `align: 'start'` + `justify: 'start'` 顶齐（严禁左右行数不同时各自 `justify: 'center'` 导致一高一低）；漏斗/金字塔/多行指标必须拆成「定宽中轴列 + 定宽数值列 + 定宽标签列」锁死竖线对齐；同页上中下区块统一左边界基准线；
   - **弹性与完整原稿兼顾**：凡重复卡片组/指标卡/多列列表，**优先使用 `repeat`（自定义任意子卡结构）或 `tier-cards`**，确保在工作室点 `+ 加一卡` / `删此卡` 后自动等宽拉伸；完整保留原稿真实中文内容与原稿示例图（大屏/架构截图设 `fit: "contain"`）；
   - **严格映射主题色槽与对比度**：主色 `accent1`、辅色 `accent2`、深底 `dark`、浅底 `soft`、白底 `card`、框线 `border`、正文 `dk1`、辅文 `muted`；渐变白字必须以 `from: "accent1"` 起笔（不可用浅蓝 `accent2` 垫白字）；矢量图标必须使用平台内置 42 套标准 `iconId`（见第四节）。
3. 运行官方 5 大硬门禁校验与真实画布视觉对比：
   `python3.12 scripts/elastic_bundle_kit.py verify "<工作目录>/layouts" --out "<工作目录>/qa"`
4. **必须亲眼逐张检查** `<工作目录>/qa/compare-sheet-*.png` 与 `<工作目录>/qa/qa-elastic-red-theme.png`（左：原稿参考图 vs 右：真实平台 `SmartBoxCanvas` 渲染）：
   - 发现任何字号偏小、图标缺失、卡片结构失真、留白怪异、文字溢出或换肤对比度异常，立刻修改对应 `elastic.json` 并重跑 `verify`，直至 0 错误且每页肉眼接近 1:1 复刻。
5. 运行官方打包工具输出最终可导入 ZIP，并把文件路径、SHA256 和视觉对比摘要发给我：
   `python3.12 scripts/elastic_bundle_kit.py pack "<工作目录>/layouts" --output "<输出.zip路径>" --qa-dir "<工作目录>/qa"`
```

---

## 二、5 大硬门禁标准（`scripts/elastic_bundle_kit.py verify` 自动拦截）

任何未通过以下 5 项硬门禁的版式包，工具将直接返回非零退出码并拒绝打包：

| 门禁 | 检查内容 | 失败判定红线 |
|---|---|---|
| **1. 协议与后端闭环** | `manifest.json` 合法章节 code、`preview.png` 尺寸 `1280×720`、临时 `PlanningCenter.import_layout_zip` 真实导入、原生 `.pptx` 导出 | 任意字段/code 非法、`skipped > 0` 或 `brokenRels > 0` |
| **2. 结构规范与防硬切红线** | 统计每页 `smart-box-v4` 节点类型与层级深度 | 单页 `banner > 6`、总节点数 `> 96`、嵌套深度 `> 10`，或无任何弹性/原语内容节点 |
| **3. 双主题对比度门禁** | 在「深海科技蓝」与「党政红金」两套主题下，对全部节点（含 `text.runs` 每段行内富文本、`shape` 文字、`photo.overlayTitle`）逐项计算 WCAG 对比度 | 任意文字与背景对比度 `< 3.0`（拦截浅底白字 / 浅蓝渐变白字 / 深底深字） |
| **4. 实机画布 DOM 验收** | 启动真实 `SmartBoxCanvas`（Chrome 1280×720）逐页渲染，并自动执行 `repeat` / `tier-cards` 删卡弹性拉伸 + 红金换肤测试 | 存在 `pageerror`、破图、露出默认占位字、DOM/表格裁切溢出，或删卡未等宽拉伸 |
| **5. 左右视觉对比留证** | 自动生成 `qa/compare/<folder>.png`、`qa/compare-sheet-*.png` 与 `qa/qa-elastic-red-theme.png` | 交付前必须逐页目视核对「左原稿 vs 右平台实机渲染」 |

---

## 三、数据包目录结构与 `manifest.json` 规范

整套合集 `.zip`（推荐 10~20 套去重精品版式，平台单次支持最多 60 套）：

```text
output-elastic-bundle.zip
├── 01-P05-项目概述与全幅实拍/
│   ├── manifest.json          # 必填：版式名称、构图分类、标准章节 code
│   ├── elastic.json           # 必填：smart-box-v4 Figma Auto-Layout 弹性树
│   ├── preview.png            # 必填：1280×720 清晰中文原稿参考图（供「原稿叠看」）
│   └── assets/                # 可选：裁剪原图、单卡图标、主题换色 SVG
│       └── photo_p05_01.jpg
└── 11-P25-七层系统架构矢量图/
    ├── manifest.json
    ├── elastic.json
    ├── preview.png
    └── assets/
        └── graphic_p25.svg
```

`manifest.json` 示例：

```json
{
  "schema": "qihbg-pc-elastic/v1",
  "name": "1:1 原稿复刻 · 悬浮胶囊 + 三列柔影价值卡",
  "layoutType": "three-pillar",
  "structureKind": "cards",
  "hasImages": false,
  "recommendedSections": ["value", "positioning"],
  "summary": "1:1 复刻原稿：顶部综述 + 三列独立悬浮渐变胶囊标题 + 柔和弥散阴影大白卡（支持删卡自动等宽拉伸）",
  "sourceFilename": "【企划】平安校园企划方案-20260729-V5.0.pptx#P06"
}
```

- `structureKind` 枚举：`cards`（卡片）、`process`（流程/图文）、`table`（表格）、`bullets`（要点纵排）、`metrics`（指标大数字）。

---

## 四、`elastic.json`（`smart-box-v4`）Figma Auto-Layout 原语与积木体系

### 1. 五大核心原子原语（1:1 视觉高还原首选）

| `type` | 用途 | 关键专属属性 |
|---|---|---|
| `frame` | **万能 Auto-Layout 容器**（替代死板外框，可任意嵌套白卡、满宽蓝头、蓝底套三白卡、无缝拼合栏等） | `direction`: `'h'\|'v'`, `justify`: `'start'\|'center'\|'end'\|'between'`, `align`: `'stretch'\|'start'\|'center'\|'end'`, `overflow`: `'hidden'\|'visible'`, `gapCqw`, `pad`: `[上, 右, 下, 左]`（cqw 四边独立内边距）, `widthCqw`, `heightCqw`, `weight`, `heightMode`: `'hug'\|'fill'`, `children`, `skin`（支持 `shadow: 'soft'` 弥散柔影、`gradient`、`accentBar`） |
| `text` | **自由字号 + 行内富文本块**（完整支持 `9~96pt` 原稿真实字号，工作室支持单段点击原地改字） | `text`（纯文本）**或** `runs`: `[{ text, pt?, bold?, color? }]`（同行多色/多字号/粗细混排，如 `64pt` 数字 + `20pt` 单位、同行蓝字高亮数字、红字强调短语），`pt` (`9~96`), `bold`, `color`, `lineHeight` (`1.0~2.5`), `widthCqw`, `pad`, `skin.align`: `'left'\|'center'\|'right'` |
| `shape` | **纯视觉几何原语**（悬浮胶囊、圆点轴、圆圈序号、渐变方标、横/竖分割线、箭头连接符） | `shapeKind`: `'pill'\|'circle'\|'rect'\|'hline'\|'vline'\|'dot'\|'chevron'`, `widthCqw`, `heightCqw`, `text`, `pt`, `bold`, `iconId` / `iconAsset` / `iconTint`, `pad`, `skin` |
| `repeat` | **自定义卡片弹性容器**（工作室点 `+ 加一卡` 自动深克隆最后一张子卡结构，`删此卡` 后剩余卡等宽拉满） | `direction`: `'row'\|'col'\|'grid'`, `columns` (`1~6`, `grid` 时生效), `gapCqw`, `heightMode`, `children[]`（每项为任意 `frame` 子树） |
| `photo` | **实拍/效果图/大屏截图位（支持图底半透明浮标）** | `defaultPhotoAsset`, `fit`: `'cover'\|'contain'`（大屏/架构截图必设 `contain`）, `widthPct` (`25~100`), `widthCqw`, `heightCqw`, `overlayTitle`（图底/图顶内嵌半透明文字条）, `overlayPosition`: `'bottom'\|'top'`, `overlayBg`（如 `rgba(15,23,42,0.68)`）, `overlayPt` (`9~32`), `caption` |

### 2. 常用业务复合积木（与原子原语无缝混排）

| `type` | 用途 | 关键专属属性 |
|---|---|---|
| `table` | 主题同步原生数据表（**比例列宽，最高 16 行 × 10 列 × 240 字**） | `headers: string[]`, `colWidths: number[]`（如 `[12, 28, 60]`）, `rows: string[][]`, `skin.bodyPt` |
| `graphic` | 复杂架构/拓扑/全景图矢量位（随主题实时换色） | `assetPath` (`assets/*.svg`) 或 `svgCode`, `tintWithTheme`, `caption` |
| `tier-cards` | 预置弹性卡片组（向下兼容快速构图） | `columns`, `thumbPosition`: `'left'\|'top'\|'none'`, `fit`, `connector`, `items[]`（缺省正文直接省略 `desc`） |
| `stage-flow` / `split-bar` / `icon-list` / `tag-bar` / `group` / `vstack` / `hstack` / `banner` | 语义流程条 / 左标竖线条 / 图标要点列 / 标签条 / 分组框 / 纵横堆叠 / 综述条（`banner` 单页严控 `≤ 6`） | 与原有 `smart-box-v4` 协议完全兼容 |

### 3. 主题色槽、`VisualSkin` 与内置 42 套矢量图标规范

- **主题色槽映射**：原稿品牌主色 → `'accent1'`，辅助色 → `'accent2'`，深色底 → `'dark'`，浅色底 → `'soft'`，纯白底 → `'card'`，浅灰框线 → `'border'`，正文深灰 → `'dk1'`，次级灰字 → `'muted'`；如需保留特定警示/高亮色（如红字重点、青绿首行），可使用规范 `#RRGGBB` 并确保在深蓝/红金双主题下对比度 `≥ 3.0`。
- **阴影与圆角**：卡片柔光弥散阴影优先用 `skin.shadow: 'soft'`，大圆角 `radiusCqw: 0.9 ~ 1.6`，纯平无缝拼接设 `radiusCqw: 0, shadow: 'none'`。
- **对比度铁律**：
  - `bg` 为 `'accent1' / 'dark' / 'dk2'` 或 `gradient.from: 'accent1'` 时，文字 `color` / `textColor` **必须为 `'card'` 或 `'#FFFFFF'`**；
  - 严禁在 `bg: 'accent2'` 或 `gradient.from: 'accent2'`（浅青 `#0EA5E9`）上放白色文字（对比度 2.77 低于 3.0 会被门禁拦截）；
  - `bg` 为 `'card' / 'soft' / 'transparent'` 时，文字 **必须为 `'dk1' / 'accent1' / 'muted'`**。
- **内置 42 套矢量图标 `iconId` 速查**（严禁臆造 Lucide 名称，否则会回退为默认星标）：
  - **AI 与技术**：`ai-sparkles`, `cpu-chip`, `cloud-platform`, `database`, `layers-arch`, `network-nodes`, `code-dev`, `shield-sec`, `zap-perf`, `signal-wifi`, `lock-privacy`
  - **业务与目标**：`target-goal`, `trend-up`, `bar-chart`, `pie-share`, `lightbulb-idea`, `award-cert`, `diamond-value`, `wallet-cost`, `compass-dir`, `scale-compare`, `flag-milestone`
  - **用户与场景**：`users-team`, `building-gov`, `mic-audio`, `monitor-ui`, `globe-eco`, `school-campus`, `camera-vision`, `chat-comm`, `briefcase-biz`, `star-highlight`
  - **运维与交付**：`rocket-launch`, `settings-ops`, `check-circle`, `clock-cycle`, `calendar-plan`, `package-product`, `file-spec`, `refresh-loop`, `wrench-support`, `puzzle-eco`
- **SVG 资产规范**：复杂架构/全景 SVG 使用 `{{accent1}}`、`{{accent2}}`、`{{dk1}}` 占位色槽，严禁 `<script>` / `<foreignObject>`。

---

## 五、标准企划页面章节代码表（`recommendedSections` 唯一合法值）

| 章节 | 标准 `code` | 中文页面名称 |
|---|---|---|
| 00 卷首 / 过渡 / 卷尾 | `cover` / `change-plan` / `standards-ref` / `standards` / `toc` / `divider` / `divider-01`~`divider-06` / `page-stats` / `ending` | 封面 / 项目变革规划 / 企划标准三阶段 / 12大维度评定 / 目录 / 章节过渡(01–06) / 页面统计 / 封底 |
| 01 项目基本情况 | `overview` / `positioning` / `concept` / `value` | 项目概述 / 项目定位 / 项目理念 / 项目价值 |
| 02 政策与市场调研 | `policy-pos` / `policy-neg` / `swot` / `industry-overview` / `market-size` / `market-bids` / `demand` / `competitors` | 政策分析 / 消极政策 / SWOT / 行业概况 / 大市场分析 / 标书与销售 / 需求分析 / 竞品分析 |
| 03—04 产品竞争力与规范 | `ecosystem` / `similar-products` / `scenarios` / `certs` / `design-standards` / `func-arch` / `scorecard` / `tech-advanced` / `bid-control` / `bid-response` / `cost-advantage` / `performance` / `ai-plan` / `appearance-ui` / `ui-design` / `ux-ops` / `ux-engineering` / `ops-data` / `localization` | 生态全景 / 同类产品 / 应用场景 / 证书资质 / 设计标准 / 功能架构 / 跑分表 / 技术先进 / 控标 / 应标 / 成本对比 / 性能稳 / AI规划 / 外观设计 / UI设计 / 用户体验 / 工程体验 / 运维数据 / 国产化 |
| 05—06 营销与开发计划 | `marketing` / `marketing-strategy` / `cost` / `roi` / `manpower` / `resources` / `hardware-resources` / `roadmap` | 营销目标 / 营销策略 / 研发总成本 / 投入产出 / 人力周期 / 技术与人才 / 硬件资源 / 迭代规划 |

---

## 六、官方工具链命令速查

```sh
# 阶段一：扫描 PPTX -> 生成高清中文 1280x720 原稿预览 + 缩略总览图 + 真实字号坐标 JSON + 去重候选清单
python3.12 scripts/elastic_bundle_kit.py scan "<PPTX路径>" --out "<工作目录>"

# 阶段二-1：按确认页码提取原稿裁剪图片 + 复杂架构/全景页主题换色 SVG
python3.12 scripts/elastic_bundle_kit.py extract-assets "<PPTX路径>" \
  --pages 5,6,8,10,12,14,18,21,23,40,47,50,51,52,55,56,58,62 \
  --graphic-pages 17,25 \
  --out "<工作目录>"

# 阶段二-2：执行 5 大硬门禁 + 真实 SmartBoxCanvas Chrome 渲染 + 生成左右视觉对比图与红金换肤图
python3.12 scripts/elastic_bundle_kit.py verify "<工作目录>/layouts" --out "<工作目录>/qa"

# 阶段二-3：门禁通过后打包干净 .pc-elastic.zip 并打印字节数与 SHA256
python3.12 scripts/elastic_bundle_kit.py pack "<工作目录>/layouts" \
  --output "<输出.zip路径>" \
  --qa-dir "<工作目录>/qa"
```
