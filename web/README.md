# V2.0 前端开发

完成 [AGENTS.md](../AGENTS.md) 必读层后，前端任务读本文及[项目技能](../.agents/skills/v2-stitch-ui/SKILL.md)。设计台账只按屏幕名查所需条目，不通读。

本机联调按[启动说明](../README.md)构建并启动独立后端，另开终端运行 `npm --prefix web run dev`。默认代理目标为 `http://127.0.0.1:8780`，其他端口设置 `VITE_PLATFORM_TARGET`。Vite 代理和入口见 [vite.config.ts](vite.config.ts)，生产环境由独立后端提供 `web/dist`。

## 定位代码

- [App.tsx](src/App.tsx)负责会话、顶部栏、模块、路由和离开保护。[侧栏](src/components/app-sidebar.tsx)和[搜索](src/components/search-command.tsx)同步维护。页面、接口与测试按[模块索引](../docs/工程边界.md)查找。
- [platform-api.ts](src/lib/platform-api.ts)封装平台请求。保存沿用各模块 revision、草稿、重试、冲突和权限协议。切换路由保留未保存提示。管理工作台使用[专用代理](src/lib/data-control-workbench.ts)。
- 调度另有 [scheduler.html](scheduler.html) 入口。保留原控制器、DOM 钩子与消息协议。保护 [PPT 画布](../底层能力/交互组件/src/ui/ppt-box-tree.tsx)、[富文本和绘图](../docs/docmost/维护与独立部署.md)。
- [主题与字体](src/index.css)统一浅暗令牌和离线 Noto Sans SC。共享控件从 [底层能力/交互组件/src/ui](../底层能力/交互组件/src/ui/) 通过 [`@capability-ui/*`](../底层能力/交互组件/README.md) 引用，通用列表用 [@capability-table/data-table](../底层能力/表格组件/README.md)。别名同步维护 Vite、[TypeScript](tsconfig.app.json) 和 Tailwind 扫描范围。

## 页面开发与验收

1. 修改前运行 `npm --prefix web run build`。页面或视觉变更按 [v2-stitch-ui](../.agents/skills/v2-stitch-ui/SKILL.md) 的任务组合表、流程补充与卡点执行。
2. 外框、主题、字体、共享组件、全部既有及新增业务状态语义、评审阶段色和重交互内核按项目技能的前端开发约束执行。设计与交互另见 [DESIGN](../.stitch/DESIGN.md) 和[交互规范](../.stitch/UPGRADE-PATTERNS.md)。
3. 改后从根目录运行 `node scripts/check.mjs`，构建与 Lint 须通过，令牌新增违规为零。存量由 `scripts/baselines/` 登记，只许减少。
4. 用临时账号和隔离数据验证键盘焦点、溢出、权限、保存与异常路径。主题、宽度、截图与台账按[项目技能的流程补充](../.agents/skills/v2-stitch-ui/SKILL.md#流程补充)和卡点 2 执行，截图放在 `artifacts/stitch-tmp/`。仅当前状态或未决事项变化时更新[进度与规则](../进度&规则.md)。过程、验收和测试结果写进提交说明。
