# V2.0 独立工程开发规则

本工程是独立运行的企划设计平台，由 React 前端、Python 后端和按账号隔离的 Node 调度服务组成。

## 阅读顺序

**每次开工必读**，依次读以下三项。

1. 本文件。
2. [进度与规则](进度&规则.md)。
3. 工程边界的[数据与兼容边界](docs/工程边界.md#数据与兼容边界)一节。

**按任务读**

- 前端任务主动打开 `web/README.md` 和 `.agents/skills/v2-stitch-ui/SKILL.md`，不依赖技能自动加载。
- 建项、评审、成果、回收与清理看 `docs/任务与数据管控.md`。
- 企划中心开发、优化、制包与验收遵循[企划中心定位与重塑方案](docs/企划中心定位与重塑方案-20261209.md)（效果由用户或管理员判断）。

**按需查**

- 查共享组件与状态目录看 [组件索引](docs/COMPONENTS.md)。
- 查全仓核心源码文件与导出看 [源码索引](docs/INDEX.md)。
- 定位页面对应文件时才查[模块索引表](docs/工程边界.md#模块索引表)。
- 启动、制包和专题索引看根 `README.md`。
- 设计出稿查 `.stitch/DESIGN.md`。
- 交互查 `.stitch/UPGRADE-PATTERNS.md`。
- 多页地图查 `.stitch/SITE.md`。
- `.stitch/metadata.json` 只按屏幕名查询所需条目，不通读。

## 开工与实现

- 先搜后写，开工前查共享组件和同类实现。
- 动手前向用户说明复用什么、新增什么。
- 替换即删除旧代码，禁止注释掉留存。
- 构建、启动、测试和打包不得依赖父目录旧工程。
- 未确认的研究执行方案和未迁移业务不得按菜单自行实现。
- 模板导入与应用分开，默认只读。
- 临时编辑不写真实项目。
- 保留历史、版本冲突、沙箱与旧包读取兼容。
- 禁止修改 `scripts/baselines/` 和检查脚本。
- 禁止新增 `check-allow`。
- 放宽基线须用户本人批准。
- 未经用户明确要求禁止 `git push`。

## 前端与企划

- 修改前端前运行 `npm --prefix web run build`。
- Stitch 页面与视觉变更流程适用于存量优化或翻新、新建单页、看板与大屏、多页模块、外部平台并入和全站升级。
- 页面或视觉变更先查项目技能的「前端开发任务与 Stitch 技能组合表」。
- 向用户说明所选流程、技能与 MCP 工具。
- 按表执行双卡点（卡点 1 为设计稿人工先审，卡点 2 为代码落地后的三道自动化门禁）。
  - 卡点 1 必须暂停，等用户目视确认设计稿后再改 React。
  - 卡点 2 须通过令牌合规静态扫描、前端构建与 Lint、亮/暗双主题与隔离回归，方可交付。
- 默认只做用户指定范围。
- 探索产物不得写入业务页。
- 全站翻新须用户明确授权。
- 业务页面只组合共享组件。
- `底层能力/交互组件/src/ui` 通过 `@capability-ui/*` 引用。
- 通用列表用 `@capability-table/data-table`。
- Stitch 可生成页面内部 React 组合与局部布局，不另造基础控件。
- 锁定 `App.tsx` 顶栏与 `app-sidebar.tsx` 侧栏。
- 锁定 `web/src/index.css` 的主题、字体与令牌。
- 兼容 `.dark` 暗色模式。
- 业务代码禁止硬编码颜色、间距及 Tailwind 任意值。
- 保留全部既有及新增业务状态语义，以 `底层能力/交互组件/src/ui/status-catalog.ts` 为准。
- 保留评审阶段紫罗兰/深紫规范。
- 保留保存协议。
- 保留重交互内核挂点（16:9 PPT 弹性画布、Docmost/Draw.io 富文本、AI 调度业务控制器）。
- 企划中心禁止恢复自由移动、插入、缩放、文字格式精调及卡片增删。

## 冻结区

- 身份校验、禁止恢复旧门户、体验模块或旧企划服务器以及 DIM-03 摘要锁定要求见[数据与兼容边界](docs/工程边界.md#数据与兼容边界)。
- 未经用户同意，不得修改或迁移以下企划文件。
  - `web/src/components/planning-center-wps-overlay.tsx`
  - `web/src/components/planning-center-wps-pane.tsx`
  - `web/src/components/planning-center-wps-table.tsx`
  - `web/src/components/planning-center-wps-toolbar.tsx`
  - `web/src/lib/planning-center-wps-geometry.ts`
  - `web/src/components/planning-center-v4-content-editor.tsx`
  - `web/src/components/planning-center-layout-compare-modal.tsx`

## 文档与收尾

- 新增写死间距、重复代码、写死网址会被检查拦下；须批准后由用户本人更新基线。
- 根目录放入口、协作规则和现状。
- `docs/` 放长期业务、工程与运维规范。
- 子目录 README 就近说明。
- `.agents/` 放技能。
- `.stitch/` 放设计规范和台账。
- 新增 `.md` 须先获用户同意，并由用户本人登记白名单。
- 文档与代码事实不符时，按代码修正文档。
- 长期规则就近维护。
- 仅当前状态或未决事项变化时更新 `进度&规则.md`，`/handoff` 同样适用。
- 过程、方案、验收、核对和进度流水不进仓库文件，连同测试结果写进提交说明。
- 禁止为单个任务新增进度、验收或核对文件。
- 每批工作和每次交接都在提交说明里写明日期、用户确认、代码入口、完成与待办、验证范围、失败、真实数据影响和部署状态。
- 只用临时账号和隔离数据。
- 区分合成协议验证与真实模型、执行器验收。
- 后端改动运行相关独立测试。
- 收尾必须运行 `node scripts/check.mjs`，全部检查通过才算完成。
- 默认检查含令牌、构建、Lint、专项测试与 Python 冒烟。
- `--full` 追加全量 Python 回归。
