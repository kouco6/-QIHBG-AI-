---
name: v2-stitch-ui
description: >-
  用于企划设计平台 V2.0 的现有页面翻新、新建单页、数据看板与统计大屏、多页模块开发、
  外部平台并入、全站 Design System 同步和前端令牌检查。按任务选择 Stitch 技能与 MCP 工具，
  执行设计稿评审、React 落地和工程验收。
---

# V2.0 前端开发的 Stitch 工作流程

按任务选择 Stitch 技能与 MCP 工具。只按屏幕名查询 `.stitch/metadata.json` 所需条目，不通读。任务分级见 [AGENTS.md](../../../AGENTS.md#任务分级)。

---

## 流程补充

- 先按 [AGENTS.md](../../../AGENTS.md#任务分级) 分级。S 微调和纯逻辑修复免出稿。仅恢复既定交互且不改变版式或视觉结构的修复仍须确认方案、保留关键操作证据和独立审查、独立点击。其余涉及界面的任务先确认方案，再按类型生成变体，依次执行[三卡点](#三卡点执行规范)。
- 读 [前端说明](../../../web/README.md)。出稿查 [DESIGN](../../../.stitch/DESIGN.md)，按[交互规范](../../../.stitch/UPGRADE-PATTERNS.md)选处方和探索档位。用一两句话说明本次要用的技能和工具。
- 先确认本机有所需外部技能，Stitch MCP 能访问主项目和设计系统，能生成、读取和下载画面。按下文只核对本次所需能力。

### Stitch 不可用时

1. 报告失败步骤、已有成果和受影响范围。临时错误可重试一次，生成超时先查询结果，避免重复创建。权限不足时停止相关调用。
2. 默认暂停受影响的出稿、选稿和页面实现。继续查组件、理清交互、准备测试等不依赖该工具的已授权工作。已确认且可核对的同范围设计稿可继续使用。
3. 用户可选择等待恢复、指定已有设计稿或明确批准本次免出稿。说明各方案对视觉确认和交付的影响。不得自行降级。只有替代方案改变已确认的范围、操作或验收标准才重新确认相应部分。
4. 恢复后从中断处继续。复用设计稿仍须核对选稿依据。免出稿时在提交说明记录授权和范围，不伪造屏幕 ID、台账或选稿记录。任何例外均保留实现后的检查、独立审查和验收。

## 前端开发任务与 Stitch 技能组合表

| 任务 | 出稿与实现要点 |
| --- | --- |
| 存量页面翻新 | 复用同名基准屏，按需用 `edit_screens` 补状态。用 `stitch::react-components` 组合实现和微交互 |
| 新建单页 | `enhance-prompt` 整理需求，`stitch::generate-design` 出稿。用 `stitch::react-components`，复杂弹窗等按需结合 `shadcn-ui` 补足无障碍操作 |
| 数据看板 | 按看板处方增强提示并生成设计，选稿后用 `react-vite-dashboard`，优先复用 `@tanstack/react-query` 与 `recharts` |
| 多页新模块 | 三页及以上联动新页用 `site-md` 增量更新 [SITE](../../../.stitch/SITE.md)，禁止整页覆盖。用 `stitch-loop` 逐页出稿，分批选稿后用 `stitch::react-components` |
| 外部页面并入 | 按下方来源处理，选稿后用 `stitch::react-components` 挂载统一外框并接入 `/platform/session` |
| 全站设计系统升级 | 仅用户明确授权时执行下方升级流程 |
| 附加演示视频 | 用户需要时用 `remotion` 基于已完成画面制作 |

### 基准屏与变体

- **G03 存量页面基准屏** 按路由标题查主项目同名 `DESIGN`。缺失时用 `generate_screen_from_text` 按现状和已绑定设计系统创建。禁止用上传生成的 `DOCUMENT` 或 `IMAGE` 替代。
- 新页和看板用 `generate_screen_from_text` 创建基准屏。核实真实 `screenId` 后用 `generate_variants` 按探索档位出变体。选稿后再实现。
- 翻新只改用户指定范围。多页翻新建议每批 3–5 页，不凑数扩页。重交互页只改外壳和外围面板，保护内核。新模式按需补入交互规范，探索产物不得写入业务页。

### 外部并入与全站升级

- 外部源码用 `stitch::extract-static-html` 提取，截图用 `stitch::upload-to-stitch` 上传，网址用 `stitch::extract-design-md` 查结构。只上传获准素材，静态页面提取后再上传。不得覆盖主设计系统。
- 用 `stitch::manage-design-system` 对目标屏执行 `apply_design_system`，目视确认后用 `stitch::generate-design` 的 `edit_screens` 拆旧导航，再出变体选稿。
- 全站升级先用代表页出变体请用户确认，再用 `design-md` 反抽，同步设计规范和运行时令牌。用 `update_design_system` 升版并按授权范围应用，重新目视确认后落地。

### Stitch 技能使用约束

1. **新页生成 Prompt 严禁重复写色值与字体**：因主项目 `17408671404498208033` 已绑定云端 Design System（`assets/13036036657926565597`），在新建单页、数据看板和多页模块开发中调用 `enhance-prompt` 与 `stitch::generate-design`（`generate_screen_from_text`）时，**只描述布局骨架、页面分区、组件类型与业务内容**，不要把 hex 色值或字体名塞进生成 Prompt，避免与云端 Design System 冲突（仅在 `edit_screens` 局部微调时才允许指定精确色值）。
2. **禁止使用 `taste-design` 覆写 `.stitch/DESIGN.md`**：`taste-design` 强制禁用蓝紫配色并强制 Zinc + Geist，与 V2.0 锁定的蓝紫体系 + `Noto Sans SC` 冲突；仅可参考其空状态/骨架屏/防堆砌的克制原则。
3. **并入外部平台禁止直接整套执行 `stitch::code-to-design`**：`code-to-design` 默认会把外部项目的旧风格抽成新 Design System 覆盖主规范；外部并入时仅借用 `stitch::extract-static-html` + `stitch::upload-to-stitch`，随后直接对上传的 Screen 执行主项目的 `apply_design_system` 将其同化为 V2.0 风格。

---

## 前端开发约束

1. **令牌、设计资产与台账**：
   - 运行时令牌的唯一权威是 [web/src/index.css](../../../web/src/index.css)。[DESIGN.md](../../../.stitch/DESIGN.md) 用于 Stitch 出稿。
   - 云端主项目与页面台账：`.stitch/metadata.json`（单一主项目 `QIHBG-Platform-V2`，唯一云端 Design System 资产）；
   - 页面命名规范：一律以平台路由路径作为 Stitch Screen Title（如 `/login`、`/planning/overview`、`/ai/worksite`、`/ext-crm/list`）。
2. **平台外框与页面内容**：
   - **锁定外框与样式，不锁经用户确认的新业务菜单**。顶栏（`web/src/App.tsx`）与侧栏（`web/src/components/app-sidebar.tsx`）的布局、尺寸、主题配色和交互框架锁定不可改。经用户确认的新业务任务可按规范新增菜单项，须同步更新路由、搜索与权限。
   - 保留语义令牌、离线 `Noto Sans SC` 字体及浅色与深色（`.dark`）双主题。业务状态语义以 `底层能力/交互组件/src/ui/status-catalog.ts` 为准，内审和终审使用各自的阶段色。
   - **页面内容**：Stitch 可直接生成页面内部 React 组合和局部布局。业务页中的卡片、表格、徽标、表单与弹窗只组合共享组件，不重复实现基础控件。
3. **重交互内核保护（严禁拆毁重写）**：
   - **企划中心（`/planning/center`）**：页面外壳/项目库/页内工具栏/内容填写表单/弹窗可翻新，严禁破坏 `SmartBoxCanvas` 16:9 弹性渲染画布与 `.pptx` 1:1 导出协议；
   - **调研中心（`/planning/research`）**：列表/目录侧栏/页内工具栏/历史抽屉可翻新，严禁破坏 Docmost/Tiptap 富文本正文与 Draw.io 绘图内核；
   - **AI 调度中心（`/ai/*`）** 已在 V2 运行时下线，仅保留源码，不作为现役可翻新页面。严禁删除原任务控制器所需的 DOM 钩子与通信协议。
4. **安全与打包边界**：
   - 严禁将任何 Stitch API Key 或敏感凭据写入 `.stitch/` 或仓库任意文件；
   - 临时提取的静态 HTML、中间截图一律写入 `artifacts/stitch-tmp/`（已被 `scripts/package_source.py` 自动排除），不污染源码包。

---

## 三卡点执行规范

接入、还原或优化已有页面时，按[既有功能与回归保护](../../../AGENTS.md#既有功能与回归保护)逐项对照。三个卡点沿用各任务原有适用范围。

### 卡点 1 · 设计稿人工先审（强制暂停）
- 明确原型或用户要求与最近获认可版本之间的差异，分别说明拟保留、补齐或改变的效果。免出稿时记录可复查的对照来源及批准范围，继续核对原有操作和视觉要求。
- 凡涉及 Stitch 视觉出稿或 `apply_design_system` 换肤后，必须先调用 `get_screen` + `download_file` 拉取渲染截图至 `artifacts/stitch-tmp/` 并向用户展示；
- **需要选稿时，未获用户目视确认前严禁改写 React 业务代码**。 免出稿和已有设计稿按[流程补充](#流程补充)处理。
- 选稿后立即在 `.stitch/metadata.json` 登记 `selected`、`userConfirmed`、`screenId`、`baselineScreenId`、`scope`、`artifacts`，再进入实现。

### 卡点 2 · 实现后的三道门禁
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
   - 用临时账号和隔离数据打开目标路由。M 级及以上任务凡涉及视觉变更（含经授权免出稿的视觉改动），均在浏览器中验证浅色、深色（`html.dark`）各 1440、1024、390 三种视口宽度，六种组合逐一截图。
   - 确认无白底刺眼色块、无暗底黑字、页面本身无横向溢出，宽表只允许在自身容器内横向滚动、核心业务交互与既有回归测试通过；
   - 在相同样本、角色、视口、主题、滚动位置和操作状态下对比前后效果。按风险补查悬停、焦点、展开、切态、吸顶、弹窗、失败与只读。移动端另用触屏环境核对。关键位置用边界和命中断言保护，配合关键瞬间截图。缺少可比画面时说明限制，保留可执行的验证。
   - 有真实选稿记录时更新 `.stitch/metadata.json` 对应路由的 `screenId` / `status`。

### 卡点 3 · 独立点击验收与用户拍板

- 按任务分级需要独立点击时，自动检查与独立代码审查通过后、用户拍板前，由未参与实现的独立对话执行只读点击验收。
- 用 `tests/serve.py` 或对应专项夹具启动隔离环境，以匹配业务权限的临时账号登录真实浏览器，按用户验收单逐项点击，验证核心交互、状态切换和刷新重置，确认仅有一个可见 `h1`、页面无横向溢出、登录后控制台零报错。
- 普通页用获授权普通账号验证。管理页用临时管理员走通正向流程，普通账号直达和请求接口均应被拒。涉及角色或归属时另测撤权、跨账号访问和拒绝后无写入。
- 有视觉变更时，关键交互瞬间截图存入 `artifacts/stitch-tmp/`，不入库。严禁泄露密码，验收结束后停止并清理隔离服务。
- 仅修复既有页面行为时免六组视口和强制截图，记录关键步骤、实际反馈、刷新后的结果及回归用例。纯后端且不影响页面行为时不适用本卡点。
- 独立点击时从页面可见入口开始，逐项验证如何发现控件、触发操作、取消和恢复。对照原型及获认可版本记录实际差异，包括没有修改源码但受共享依赖影响的页面。用户确认变更与未确认退化分开报告。
- 用户结合操作证据和逐条结论亲自拍板，按需可一键打开已登录的隔离页面供用户操作。AI 不得代为宣布完成。
- 涉及核心业务、权限、保存或 L 级页面时，实现阶段将关键点击步骤固化为持久化回归脚本 `tests/*.browser.cjs`。
- 用户拍板验收通过且已合回 `v2.0` 后，核对目录归属和内容，仅清理 `artifacts/stitch-tmp/` 下本次任务生成的临时验收截图子目录，严禁误删备份、源码或真实数据。

进度更新与交接见 [AGENTS.md 的文档与收尾](../../../AGENTS.md#文档与收尾)。

---

## Stitch 令牌映射

将 Stitch 输出用于 React 页面时，按视觉角色把固定色值和固定色类替换为语义类或 CSS 变量。

| 视觉角色 | Stitch 写法 | 语义类或变量 |
| --- | --- | --- |
| 页面画布底色 | `bg-slate-50` / `bg-gray-50` | `bg-background` / `var(--background)` |
| 卡片/面板/弹窗底色 | `bg-white` | `bg-card` / `bg-popover` / `var(--card)` |
| 弱化容器/表头/胶囊底 | `bg-slate-100` / `bg-gray-100` | `bg-muted` / `bg-muted/50` / `var(--muted)` |
| 主文字/标题 | `text-slate-900` / `text-gray-900` | `text-foreground` / `text-card-foreground` |
| 次级说明文字/图标 | `text-slate-500` / `text-gray-500` | `text-muted-foreground` |
| 边框/分割线/输入描边 | `border-slate-200` / `border-gray-200` | `border-border` / `border-input` |
| 品牌主交互色 | `bg-blue-600` / `text-blue-600` | `bg-primary text-primary-foreground` / `text-primary` |
| 品牌辅色（紫） | `bg-violet-600` | 容器背景用 `bg-secondary text-secondary-foreground`；紫色文字/图标/色点用 `var(--status-review-fg)`（因 `.dark` 下 `--secondary` 为深底色） |
| 浅青高亮底/字 | `bg-cyan-50` | `bg-accent text-accent-foreground` |
| 危险/删除语义 | `bg-red-600` / `text-red-600` | `text-destructive` / `bg-destructive/10 text-destructive` |
| 状态徽标（通用） | 固定的绿、黄、红、蓝色值 | `var(--status-success-fg)` / `--status-warning-fg` / `--status-danger-fg` / `--status-info-fg` / `--status-progress-fg` / `--status-neutral-fg` |
| 通用评审 | 写死紫色 | `var(--status-review-fg)` |
| 内部评审阶段 | 写死紫色 | `var(--review-internal-fg)` / `--review-internal-bg` / `--review-internal-border` |
| 最终评审阶段 | 写死深紫 | `var(--review-final-fg)` / `--review-final-bg` / `--review-final-border` |
| 字体家族 | `font-['Inter']` / `font-['Plus_Jakarta_Sans']` | 移除自定义字体，统一继承 `font-sans`（`var(--font-sans)` / `Noto Sans SC`） |

> 业务代码零写死色值。固定品牌图标、非主题装饰和 PPT 导出画布原则上也不允许例外。确有必要须先获用户批准，并登记位置、原因和范围，不得自行行内忽略。
