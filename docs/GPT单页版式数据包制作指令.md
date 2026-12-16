# 从 PPTX 制作原生单页版式包

交给具备 OOXML 处理能力的 Agent，随附获准使用的 PPTX 和页码范围。交付 `.pc-layout.zip`，由管理员导入和审稿。需要嵌套布局树时用[弹性版式指令](Codex-1比1弹性版式数据包制作指令.md)。两种格式都遵循[固定版式规则](企划中心定位与重塑方案-20261209.md)。

## 可直接使用的制作指令

1. 逐页识别正文、背景、页眉和页脚。正文页使用 `zone: "body"`，去掉全幅底图、标题条和页脚装饰，按 16:9 保留正文的相对构图。封面、目录、过渡和封底等整页设计用 `full`。无法分离的素材单列原因交管理员决定，不裁掉有效正文冒充完成。
2. 每页输出独立、可打开的 `slide.pptx`。保留真实形状、文字 runs、原生表格、图片裁剪、组合变换、关系与媒体。转换不兼容图片时检查引用和预览。禁止用整页截图代替可编辑对象。
3. 品牌主辅色映射到 `accent1`、`accent2`，保留亮度、透明度、渐变、固定业务色与中性色。检查标签、胶囊和图标换色。按最终坐标记录槽位，锁定装饰编号与固定表头。图表使用固定图片槽，保持比例和完整图例。
4. 每个可编辑字段给出稳定 ID、中文名、用途、示例、参考字数。说明固定数量、可替换资源、表格可变行列及业务约束。参考字数与语义键仅描述字段，不能用作容量限制或跨版迁移依据。原稿示例不能混入用户项目内容。
5. 提供原稿、平台渲染对比图和导出检查记录。逐页列出生成、跳过、失败及原因。效果交管理员判断，区分技术失败和未验证项。

## 包结构与解析

ZIP 根级放 `manifest.json` 和 `slide.pptx`。示例清单如下，章节代码按[页面定义](../backend/planning_center_template.py)选择。

```json
{
  "schema": "qihbg-pc-layout/v1",
  "name": "三列产品价值",
  "zone": "body",
  "layoutType": "card-grid",
  "structureKind": "card-3",
  "itemCapacity": 3,
  "hasImages": true,
  "recommendedSections": ["overview"],
  "sourceFilename": "example.pptx"
}
```

| 附件 | 约定 |
| --- | --- |
| `slots.json` | 对应真实形状 ID，标注 `label`、`locked`、`sample` 和归一化 `box: [x,y,w,h]`。 |
| `images.json` | 保持 `picId`、`embedRid` 与实际关系一致。区分 `replaceable` 和 `decorative`，标明可替换性。 |
| `tables.json`、`skeleton.json` | 表格与几何骨架按原生结构提取。与文字、图片清单一起核对，缺少这些清单时解析器会尝试从 PPTX 补取。 |
| `colorMap.json`、`preview.png` | 记录主题映射和真实预览。也可用 JPG/JPEG，解析器仅接收 64 字节至 10 MiB 的预览。 |

代码以 [ppt_ooxml.py](../backend/ppt_ooxml.py) 的 `build_layout_zip`、`parse_layout_zip`、`validate_body_zone_cleanliness` 及 [PlanningCenter.import_layout_zip](../backend/planning_center.py) 为准。单包上限 50 MiB、64 个条目，外层上传上限 150 MiB。拒绝绝对路径和父级穿越。多页原生包可把各单页 `.pc-layout.zip` 放入合集，核对返回的跳过项。

正文区检查会拒绝顶端小于 0.135 的相关对象、宽高均至少 0.85 的全幅背景及起点不低于 0.945 且高度不超过 0.06 的底部装饰条。按实际对象和槽位检查，不能将这些条件概括为所有对象的统一底边限制。用[企划单测](../tests/test_planning_center.py)核对包往返、媒体与导出。
