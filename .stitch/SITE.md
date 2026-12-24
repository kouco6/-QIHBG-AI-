# V2.0 页面与设计索引

本页按工作区列出设计入口。按画面标题查询[设计台账](metadata.json)中的云端项目、设计系统、选稿和验证记录。历史选稿不代表已部署或已通过后端验收。

运行时 Hash、别名、前后端文件、API 与测试见[模块索引](../docs/MODULES.md)。设计与验收按[项目技能](../.agents/skills/v2-stitch-ui/SKILL.md)执行，出稿查[设计系统](DESIGN.md)，交互查[页面与交互规范](UPGRADE-PATTERNS.md)。

| 工作区 | 设计入口 |
| --- | --- |
| 人员、登录、审核 | 人员管理（A 版组织树与资料抽屉）、扫码与本地登录、审核中心的任务重启审核、能力库发布审核与其他事项演示 |
| 模板管理 | 调研模板 `#planning/templates/research`、企划目录模板 `#planning/templates/planning` |
| 企划与调研 | 展会情况（列表和月历）、任务进度（五列看板与列表）、评审项目（分类、记录和会议纪要）、企划项目库与工作台、调研中心项目库 `#planning/research`、专题长卷与任务详情 `#planning/research/{id}` |
| 竞品跑分表 | 个人表库与回收站 `#planning/scorecards`，对比工作台 `#planning/scorecards/{id}`，默认全宽矩阵（B），按需展开「我方分析」侧栏（C）。同页切换分析结果，按指标返回矩阵。表库支持新建导入，工作台支持预览导入、导出与评分设置 |
| 数据管控 | 管理员入口 `#management/data-control`，子视图见[模块索引](../docs/MODULES.md) |
| 管理中心 | 年度任务、管理任务、周报管理、月报管理、其他管理，仅管理员可用 |
| Hub | AI能力广场、个人资产、能力库管理（管理员原链接）。原调度七页已停用，仅保留历史设计 |
