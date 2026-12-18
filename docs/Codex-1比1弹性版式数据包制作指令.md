# 从 PPTX 制作弹性版式包

适用于管理员委托 Agent 制作 `.pc-elastic.zip`。遵循[企划中心基线](企划中心定位与重塑方案-20261209.md)。目标是用嵌套布局树保留原稿构图和可编辑内容，人员在固定结构中填内容。原生单页包另见[OOXML 指令](GPT单页版式数据包制作指令.md)。

## 制作流程

从工程根目录运行[工具脚本](../scripts/elastic_bundle_kit.py)。准备 Python 3.12、Pillow、Node、前端依赖及 [Chrome 渲染器](../scripts/elastic_bundle_render.mjs)所需的 Playwright 和浏览器。必要时设置 `PLAYWRIGHT_MODULE` 与 `CHROME_PATH`。示例工作目录放在源码包排除的 `artifacts/` 下。

```sh
python3.12 scripts/elastic_bundle_kit.py scan source.pptx --out artifacts/layout
python3.12 scripts/elastic_bundle_kit.py extract-assets source.pptx --pages 5,8 --graphic-pages 8 --out artifacts/layout
```

1. 看 `candidate-list.md` 和联系表，区分正文、重复构图、专用封面与过渡页。先报候选页、去重依据和保真限制，确认范围后提取资产。示例中的 5、8 换成实际页码。
2. 在 `artifacts/layout/layouts/` 为每套版式建一个子目录。按原稿逐页编写 `elastic.json`，不要把识别结果机械切成零散 banner。生成清单、预览并关联图片。提取资产命令不代写布局树。
3. 先验证、查看原稿与平台渲染对比图，再打包。报告实际执行的检查和跳过项，不将视觉匹配分数作为业务验收结论。

```sh
python3.12 scripts/elastic_bundle_kit.py verify artifacts/layout/layouts --out artifacts/layout/qa
python3.12 scripts/elastic_bundle_kit.py pack artifacts/layout/layouts --output artifacts/layout/bundle.pc-elastic.zip --qa-dir artifacts/layout/qa
```

## 每套版式

| 文件 | 约定 |
| --- | --- |
| `manifest.json` | 使用 `schema: "qihbg-pc-elastic/v1"`，提供名称、来源、摘要、`layoutType` 和 `recommendedSections`。章节见[页面定义](../backend/planning_center_template.py)。 |
| `elastic.json` | 工具校验要求 `engine: "smart-box-v4"` 与对象 `root`。每节点稳定 ID，分层表达组合和间距。规范化见 [PlanningCenter._normalize_box_node](../backend/planning_center.py)，示例见[嵌套树测试](../tests/test_planning_center_elastic.py)。 |
| `assets/` | 仅单层文件，名称符合 `[A-Za-z0-9._-]{1,80}`。PNG、JPG、JPEG、SVG，每项不超过 8 MiB，最多读取 48 个。SVG 经清理，逐一核对导入后的实际引用。 |
| `preview.png` | 可用 JPG/JPEG。另交原稿、平台渲染图、字段用途及示例、固定数量、替换槽位与表格约束。 |

- 用 `frame`、`vstack`、`hstack` 表达容器，`repeat` 表达固定数量的同构卡片。编辑边界见[禁止操作](企划中心定位与重塑方案-20261209.md#禁止操作)。文字用 `text` 或 `runs` 保留预设格式，装饰用 `shape`。图标对照[业务图标](../底层能力/交互组件/src/ui/ppt-business-icons.ts)。
- 用 `photo` 表示图位，图表及需要完整显示的截图选 `contain`。复杂图形可用 `graphic`，说明实际可编辑粒度。`table` 保留表头、列宽、行数据和计算约束。品牌使用 `accent1`、`accent2` 等主题槽，保留业务固定色。
- 验证 [SmartBoxCanvas](../底层能力/交互组件/src/ui/ppt-box-tree.tsx) 与 [PPTX 解析和导出](../backend/ppt_ooxml.py)的一致性。单包最大 50 MiB、96 个条目。导入支持单包和多目录合集，检查返回的跳过项及资源缺失。

## 工具检查与出包

`run_verify` 仍混合执行结构、资源、反切片、对比度、临时导入与原生导出、浏览器溢出及弹性检查。`pack` 会再次验证，失败可能阻止出包。查看 `verify-summary.json` 和浏览器报告，分列技术错误、工具阻断与人工目视意见。`--no-browser` 和 `--skip-browser-qa` 仅跳过对应浏览器步骤。不得把跳过记为通过。工具检查不改变[企划中心业务规则](企划中心定位与重塑方案-20261209.md#规则)。是否采用由管理员判断。
