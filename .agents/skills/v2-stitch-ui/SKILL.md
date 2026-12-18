---
name: v2-stitch-ui
description: >-
  用于企划设计平台 V2.0 的现有页面翻新、新建单页、数据看板与统计大屏、多页模块开发、
  外部平台并入、全站 Design System 同步和前端令牌检查。按任务选择 Stitch 技能与 MCP 工具，
  执行设计稿评审、React 落地和工程验收。
---

# V2.0 前端开发的 Stitch 工作流程

使用本技能选择与任务对应的 Stitch 技能和 MCP 工具。只按屏幕名查询 `.stitch/metadata.json` 所需条目，不通读，使用 `.stitch/DESIGN.md` 与 `web/src/index.css` 对齐设计规范与主题令牌，先评审设计稿（S 级微调除外，见 AGENTS.md 任务分级），React 落地后再做工程验收。

---

## 流程补充

- 除 S 级外，页面任务都须生成 Stitch 变体，由用户选稿。
  - **G03 存量页面基准屏**。翻新前按屏幕标题在 Stitch 主项目查询并复用同名 `DESIGN` 画面。若不存在，按现状页面结构和已绑定的主设计系统，用 `generate_screen_from_text` 创建 `DESIGN` 基准屏。
  - 核实基准屏的真实 `screenId` 后再调用 `generate_variants`。禁止用生成 `DOCUMENT` 或 `IMAGE` 的上传脚本替代，以免无法生成变体或遗留废画面。
- 选稿后立即在 `.stitch/metadata.json` 登记 `selected`、`userConfirmed`、`screenId`、`baselineScreenId`、`scope`、`artifacts`，再进入实现。
- M 级及以上须在浏览器中分别验证浅色、深色主题，每种主题都覆盖 1440、1024、390 三种视口宽度，逐一截图。
- 实现与验证完成后，由用户按验收单亲自验收（卡点 3）。
  - **卡点 3 · 独立点击验收 + 用户拍板**。除 S 级外，自动检查与独立代码审查通过后、用户拍板前，由未参与实现的独立对话执行只读点击验收。
  - 用 `tests/serve.py` 启动隔离环境，以隔离普通账号登录真实浏览器，按用户验收单逐项点击，验证核心交互、状态切换和刷新重置，确认仅有一个可见 `h1`、页面无横向溢出、登录后控制台零报错。
  - 关键交互瞬间截图存入 `artifacts/stitch-tmp/`，不入库。严禁泄露密码，验收结束后停止并清理隔离服务。
  - 用户结合截图和逐条结论亲自拍板，按需可一键打开已登录的隔离页面供用户操作。AI 不得代为宣布完成。
  - 涉及核心业务、权限、保存或 L 级任务时，另将关键点击步骤固化为持久化回归脚本 `tests/*.browser.cjs`。

## 前端开发任务与 Stitch 技能组合表

完成 `AGENTS.md` 必读层后，前端任务读 `web/README.md` 和本文。出稿查 `.stitch/DESIGN.md`，交互和多页任务按需查 `.stitch/UPGRADE-PATTERNS.md` 和 `.stitch/SITE.md`。按任务类型查表，用 1–2 句话说明适用的开发流程、拟使用的技能和 MCP 工具，再按表中步骤执行。表中列出六类开发任务及演示视频这一项附加交付。

| 用户需求 | 任务类型 | 技能与 MCP 工具的执行顺序 | 执行要求 |
| --- | --- | --- | --- |
| 优化/翻新/重绘 V2.0 **现有存量页面**（含 Batch 1A–3C） | **存量页面翻新** | `v2-stitch-ui` → 查 `.stitch/UPGRADE-PATTERNS.md` 注入升级处方 → Stitch 入库基准屏 → **`generate_variants` 阶梯探索**（常规页 `EXPLORE+LAYOUT` 2 变体 / 核心标杆页 `EXPLORE+[LAYOUT,COLOR_SCHEME]` 3 变体）→ 按需 `edit_screens` 补交互状态子屏 → **【卡点 1 选优拍板】**（S 级微调除外，见 AGENTS.md 任务分级） → 仅在用户明确授权全站升级时 `design-md` 反抽 + `update_design_system` 升版并 `apply_design_system` 广播 → `stitch::react-components` 落地 + 按配方激活精密克制微交互 → **【卡点 2】** | 默认仅评审和修改用户指定范围，探索产物不得写入业务页。已授权多页翻新建议每批 3–5 页，不为凑数扩页。全站翻新须用户明确授权。重交互页仅翻新外壳与外围面板，严保内核挂点；每批结束反哺新模式进 `UPGRADE-PATTERNS.md` |
| 从零开发 **单个新业务页**（列表、表单、详情、配置、弹窗流） | **新建单页** | `v2-stitch-ui` → 查 `UPGRADE-PATTERNS.md` 选页面类型处方 → `enhance-prompt` → `stitch::generate-design`（`generate_screen_from_text` + 核心页 `generate_variants` 2 变体对比）→ **【卡点 1】** → `stitch::react-components` + `shadcn-ui`（按需）→ **【卡点 2】** | 复杂下拉/抽屉/弹窗/Tabs 结合 `shadcn-ui` 补齐无障碍交互 |
| 开发 **数据看板 / 统计报表 / 监控大盘** 类页面 | **数据看板** | `v2-stitch-ui` → 查 `UPGRADE-PATTERNS.md` 看板处方 → `enhance-prompt` → `stitch::generate-design`（基准屏 + `generate_variants` 2–3 方案 PK）→ **【卡点 1】** → **`react-vite-dashboard`** → **【卡点 2】** | 优先复用 V2.0 已安装的 `@tanstack/react-query` 与 `recharts` 规范 |
| 一次性连续开发 **整套多页新模块 / 子系统**（≥ 3 个联动新页面） | **多页模块开发** | `v2-stitch-ui` → **`site-md`** → **`stitch-loop`** → 分批 **【卡点 1】** → `stitch::react-components` → **【卡点 2】** | 只在 `.stitch/SITE.md` 增量维护模块地图，禁止整页替换，再逐页出稿 |
| 把 **外部不同风格平台** 并入 V2.0（React/Vue/HTML 源码、线上 URL 或截图） | **外部页面并入** | **有源码**：`v2-stitch-ui` → `stitch::extract-static-html` → `stitch::upload-to-stitch` → `stitch::manage-design-system`（`apply_design_system`）→ `stitch::generate-design`（`edit_screens` 拆旧导航）→ **【卡点 1】** → `stitch::react-components` → **【卡点 2】**<br>**仅网址/截图**：第一步改用 `stitch::extract-design-md`（Live-URL 抓图/结构，**严禁覆写主 Design System**）或 `stitch::upload-to-stitch` 传图，后续同左 | 统一原生化为 V2.0 React 页面，挂载统一外框并切至 `/platform/session` 身份 |
| 用户在 Stitch UI 手工调优后，需 **反向同步/升级全站风格** | **全站设计系统升级** | `design-md`（反抽 Stitch 标杆页）→ 同步 `.stitch/DESIGN.md` & `web/src/index.css` → `stitch::manage-design-system`（更新云端资产并批量 `apply_design_system`） | 仅在用户明确要调整全站视觉基线时触发 |
| 需要把已完成页面做成 **演示视频 / 汇报录屏** | **演示视频（附加交付）** | `remotion` | 基于 Stitch 画面生成平滑动效 walkthrough 视频 |

### Stitch 技能使用约束

1. **新页生成 Prompt 严禁重复写色值与字体**：因主项目 `17408671404498208033` 已绑定云端 Design System（`assets/13036036657926565597`），在新建单页、数据看板和多页模块开发中调用 `enhance-prompt` 与 `stitch::generate-design`（`generate_screen_from_text`）时，**只描述布局骨架、页面分区、组件类型与业务内容**，不要把 hex 色值或字体名塞进生成 Prompt，避免与云端 Design System 冲突（仅在 `edit_screens` 局部微调时才允许指定精确色值）。
2. **禁止使用 `taste-design` 覆写 `.stitch/DESIGN.md`**：`taste-design` 强制禁用蓝紫配色并强制 Zinc + Geist，与 V2.0 锁定的蓝紫体系 + `Noto Sans SC` 冲突；仅可参考其空状态/骨架屏/防堆砌的克制原则。
3. **并入外部平台禁止直接整套执行 `stitch::code-to-design`**：`code-to-design` 默认会把外部项目的旧风格抽成新 Design System 覆盖主规范；外部并入时仅借用 `stitch::extract-static-html` + `stitch::upload-to-stitch`，随后直接对上传的 Screen 执行主项目的 `apply_design_system` 将其同化为 V2.0 风格。

---

## 一、前端开发约束

1. **双端唯一真相源（SSOT）**：
   - 视觉与令牌总源：`web/src/index.css` 与 `.stitch/DESIGN.md`；
   - 云端主项目与页面台账：`.stitch/metadata.json`（单一主项目 `QIHBG-Platform-V2`，唯一云端 Design System 资产）；
   - 页面命名规范：一律以平台路由路径作为 Stitch Screen Title（如 `/login`、`/planning/overview`、`/ai/worksite`、`/ext-crm/list`）。
2. **强锁定边界 vs 允许自由区**：
   - **必须锁定**：`web/src/App.tsx` 顶栏 + `web/src/components/app-sidebar.tsx` 侧栏外框、`web/src/index.css` 语义令牌与离线 `Noto Sans SC` 字体、亮/暗双主题（`.dark`）、业务状态色（以 `底层能力/交互组件/src/ui/status-catalog.ts` 为准）与评审阶段色（内审紫罗兰 `#7c3aed`、终审深紫 `#4c1d95`）。
   - **允许自由直出**：Stitch 可直接生成页面内部 React 组合和局部布局。业务页中的卡片、表格、徽标、表单与弹窗只组合共享组件，不重复实现基础控件。
3. **重交互内核保护（严禁拆毁重写）**：
   - **企划中心（`/planning/center`）**：外壳/项目库/顶部栏/内容填写表单/弹窗可翻新，严禁破坏 `SmartBoxCanvas` 16:9 弹性渲染画布与 `.pptx` 1:1 导出协议；
   - **调研中心（`/planning/research`）**：列表/目录侧栏/顶部栏/历史抽屉可翻新，严禁破坏 Docmost/Tiptap 富文本正文与 Draw.io 绘图内核；
   - **AI 调度中心（`/ai/*`）**：外层布局与面板视觉可翻新，严禁删除原任务控制器所需的 DOM 钩子与通信协议。
4. **安全与打包边界**：
   - 严禁将任何 Stitch API Key 或敏感凭据写入 `.stitch/` 或仓库任意文件；
   - 临时提取的静态 HTML、中间截图一律写入 `artifacts/stitch-tmp/`（已被 `scripts/package_source.py` 自动排除），不污染源码包。

---

## 二、双卡点执行规范

### 卡点 1 · 设计稿人工先审（强制暂停）
- 凡涉及 Stitch 视觉出稿或 `apply_design_system` 换肤后，必须先调用 `get_screen` + `download_file` 拉取渲染截图至 `artifacts/stitch-tmp/` 并向用户展示；
- **未获用户目视拍板确认前，严禁开始改写 React 业务代码**。 S 级微调除外，见 AGENTS.md 任务分级。

### 卡点 2 · 三道自动化门禁（代码落地后全部通过方可交付）
1. **门禁 1 · 令牌合规静态扫描**：
   ```bash
   node scripts/audit_ui_tokens.mjs <本次修改或新增的文件路径...>
   ```
   要求新增违规为零。存量由 `scripts/baselines/` 登记，只许减少。最终以 `node scripts/check.mjs` 为准。
2. **门禁 2 · 前端构建与 Lint**：
   ```bash
   npm --prefix web run build
   npm --prefix web run lint
   ```
   要求构建 0 错误、lint 退出码 0。
3. **门禁 3 · 亮/暗双主题与隔离回归**：
   - 在临时账号/隔离数据环境下打开目标路由，分别核验 **浅色模式** 与 **深色模式（`html.dark`）**；
   - 确认无白底刺眼色块、无暗底黑字、页面本身无横向溢出，宽表只允许在自身容器内横向滚动、核心业务交互与既有回归测试通过；
   - 更新 `.stitch/metadata.json` 对应路由的 `screenId` / `status`。仅当前状态或未决事项变化时更新 `进度&规则.md`。过程、验收和测试结果写进提交说明。

---

## 三、Stitch → V2.0 强制令牌映射规范（保亮/暗双主题）

Stitch 产出的 HTML 默认带有固定色值（如 `#edf2ff`、`#ffffff`、`#111d49`、`bg-slate-50`、`text-gray-600`），落地到 V2.0 React 时**必须全部替换为以下语义类或 CSS 变量**：

| 视觉角色 | Stitch 常见写死写法（禁止直接保留） | V2.0 必须替换的目标令牌 |
| --- | --- | --- |
| 页面画布底色 | `#edf2ff` / `bg-slate-50` / `bg-gray-50` | `bg-background` / `var(--background)` |
| 卡片/面板/弹窗底色 | `#ffffff` / `bg-white` | `bg-card` / `bg-popover` / `var(--card)` |
| 弱化容器/表头/胶囊底 | `#e4ebff` / `bg-slate-100` / `bg-gray-100` | `bg-muted` / `bg-muted/50` / `var(--muted)` |
| 主文字/标题 | `#111d49` / `text-slate-900` / `text-gray-900` | `text-foreground` / `text-card-foreground` |
| 次级说明文字/图标 | `#5c6b8a` / `text-slate-500` / `text-gray-500` | `text-muted-foreground` |
| 边框/分割线/输入描边 | `#d5def5` / `border-slate-200` / `border-gray-200` | `border-border` / `border-input` |
| 品牌主交互色 | `#2c76f5` / `bg-blue-600` / `text-blue-600` | `bg-primary text-primary-foreground` / `text-primary` |
| 品牌辅色（紫） | `#8156f5` / `bg-violet-600` | 容器背景用 `bg-secondary text-secondary-foreground`；紫色文字/图标/色点用 `var(--status-review-fg)`（因 `.dark` 下 `--secondary` 为深底色） |
| 浅青高亮底/字 | `#e5f8fb` / `#0e7490` / `bg-cyan-50` | `bg-accent text-accent-foreground` |
| 危险/删除语义 | `#dc2626` / `bg-red-600` / `text-red-600` | `text-destructive` / `bg-destructive/10 text-destructive` |
| 状态徽标（通用） | 任意写死绿/黄/红/蓝十六进制 | `var(--status-success-fg)` / `--status-warning-fg` / `--status-danger-fg` / `--status-info-fg` / `--status-progress-fg` / `--status-neutral-fg` |
| 内部评审阶段 | 写死紫色 | `var(--review-internal-fg)` / `--review-internal-bg` / `--review-internal-border` |
| 最终评审阶段 | 写死深紫 | `var(--review-final-fg)` / `--review-final-bg` / `--review-final-border` |
| 字体家族 | `font-['Inter']` / `font-['Plus_Jakarta_Sans']` | 移除自定义字体，统一继承 `font-sans`（`var(--font-sans)` / `Noto Sans SC`） |

> 业务代码零写死色值。固定品牌图标、非主题装饰和 PPT 导出画布原则上也不允许例外。确有必要须先获用户批准，并登记位置、原因和范围，不得自行行内忽略。
