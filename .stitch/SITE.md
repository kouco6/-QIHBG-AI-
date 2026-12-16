# V2.0 页面与设计索引

云端项目、Design System 资产、选稿和历次验证见 [metadata.json](metadata.json)。台账的路径是 Screen 标题，运行时 Hash、菜单、API 和代码入口见[模块索引](../docs/工程边界.md)。历史选稿状态只说明当次评审，不能用于推断服务部署或后端验收。

- 使用[项目技能](../.agents/skills/v2-stitch-ui/SKILL.md)中的任务组合表与双卡点。[设计系统](DESIGN.md)用于出稿，[主题文件](../web/src/index.css)控制实际令牌和字体，[交互规范](UPGRADE-PATTERNS.md)记录复用方法。设计截图只放在本机工件目录，源码包不依赖截图。
- 锁定顶栏、侧栏与浅暗主题。页面内部可使用独立 React 组件和局部布局，保留会话、离开保护、版本冲突、工作台原有控制器与保存协议。参见[前端开发](../web/README.md)。

| 工作区 | 当前页面与约束 |
| --- | --- |
| 人员、登录、审核 | 人员用 A 版组织树、状态导航、宽表与资料抽屉。区分扫码与本地账号、来源资料和平台权限。重启审核由 TaskApprovalWorkspace 承接，其他演示事项不作真实审批。 |
| 模版管理 | `#planning/templates/research` 和 `#planning/templates/planning` 分别管理调研模板与企划目录模板。列表展开历史版本，查看、临时试填、草稿、发布和应用分开。旧十二维预览稿只作历史设计记录。 |
| 企划与调研 | 从任务进度建项。企划保留 16:9 画布与 PPTX，遵循[固定版式规则](../docs/企划中心定位与重塑方案-20261209.md)。调研保留 Docmost/Tiptap 和绘图。 |
| 数据管控 | `#management/data-control` 下分 `tasks`、`tasks/research`、`tasks/planning`、`reviews`、`people`、`outputs`、`trash`、`events`、`executions`。保留单一管理员入口、精简默认列、宽抽屉、人员行内展开和异步预检。已接[真实服务](../backend/data_control_http.py)，验收边界见[任务与数据管控](../docs/任务与数据管控.md)。 |
| Hub 与 AI 调度 | Hub 的广场、个人工作台、管理与调度七页分别定位。保留独立权限、原生控制器挂点和通信。未经证实的设计稿 ID 留空。 |
