# 测试与隔离验证
> 工程 ｜ 2026-12-24 ｜ 测试发现、临时夹具与专项运行

以下命令从仓库根目录执行。使用 Python 3.12+、Node.js 22.18+ 和已安装的前端依赖。只用临时账号和隔离数据，HTTP 用例需要本机监听权限。

## 按文件名找入口

| 本目录的命名 | 用途 |
| --- | --- |
| `test_*.py` | Python unittest 发现的用例 |
| `*.test.mjs` | Node 测试，默认检查还包括[网关测试](../services/ai-gateway/test/) |
| `*.browser.cjs` | Playwright 驱动的浏览器专项，先核对夹具和脚本参数 |
| `*.browser.mjs` | 直接通过 Chrome DevTools Protocol（CDP）驱动浏览器 |
| `*_fixture.py` | 为特定场景准备服务和数据，启动参数见调用方 |
| `seed_*.py` | 按场景写入合成数据，仅对对应的隔离夹具使用 |
| [serve.py](serve.py) | 供多个浏览器专项复用的临时平台服务 |

## 选择检查范围

- `node scripts/check.mjs` 运行 17 项检查，包括[本地预检](../README.md#受保护改动)、基线、源码、凭据、Lint、构建、UI、文档、Node 专项和 Python 冒烟。
- `node scripts/check.mjs --full` 在默认检查后追加全量 Python 回归，按[已知失败名单](../scripts/baselines/python-known-failures.txt)区分新增异常。已知项缺失或跳过也会阻断全量检查。
- `node scripts/check.selftest.mjs` 在临时副本构造场景，验证相关检查能否放行或拦截，须单独运行。合并前在干净工作树另跑 `node scripts/check.mjs --full --base v2.0`，逐项核对已提交的受保护差异。要求见[提交钩子与合并](../README.md#提交钩子可信标签与分支合并)。
- [默认检查和全量检查](../scripts/check.mjs)都不运行浏览器专项。按[模块索引](../docs/MODULES.md)选择相关脚本。

## 源码增量检查

[源码检查](../scripts/check_source.py)保留每个文件的历史上限，同时比较 HEAD 和当前受跟踪源码。新文件须先按路径暂存。提交钩子有未暂存改动时检查暂存快照。

- 分文件按间距属性、数值和单位、地址类别和实际值比较，按次数计算。间距增量识别跨行值和函数内的回退值，等值小数不算新增。历史上限仍按原单行规则统计。地址只报类型与位置。
- 同一文件等量替换为不同违规也会拦截。只改变行号不算新增。同文件同值等量移动无法区分。重复片段沿用 8 行、80 个词法单元的匹配阈值。先按文件核对所有满足阈值的匹配块中的 8 行窗口出现次数，再按原配对规则统计历史上限。窗口数与重复对数分列。清理引起的重新配对若超限，须确认该文件相对可信标签未增加窗口且原额度未收紧，才可按配对变化提示。
- 「对比 HEAD」表示本次变化，「可收紧基线」表示与历史上限的差距。提交后再跑只比较新的工作树差异，不能反推整条分支没有新增违规。

## 如何判定与记录

- 默认检查通过只说明所列项目通过。全量回归另列运行数、通过数、跳过、仍失败的已知项和新增异常。已知项转绿须确认实际运行，缺失、改名、跳过或仅标为预期失败不得记作修复。基线交用户本人处理。
- 涉及保存、切换记录或权限时，在隔离环境模拟请求失败、确认期间切换目标、退出再进入、撤销授权。刷新后核对实际写入的对象、版本和历史，确认拒绝或取消未造成错写。
- 在提交说明分别记录自动检查、专项测试、真实浏览器、独立审查与用户结论。列出未验证项和原因。模拟接口、合成协议通过不代表真实模型、执行器或企业授权通过。
- 存量问题按同一检查范围、同一计量单位比较修改前后结果。重复片段对数与按文件计次分列，警告和已知失败单列。优先处理本次触及且可验证的风险，禁止降低标准换取通过。

## 单独运行 Python 或 Node

[Python 检查入口](../scripts/check_python.py)用 `SMOKE` 中的名称筛选源码交付、工作总览和调研转企划相关用例。依次为冒烟、全量、单个文件和两组 Node 测试。

```sh
python3.12 -B scripts/check_python.py
python3.12 -B scripts/check_python.py --full
python3.12 -B -m unittest discover -s tests -p 'test_research.py'
node --test "services/ai-gateway/test/*.test.mjs" "tests/*.test.mjs"
```

## 启动通用夹具

先按[本机启动](../README.md#本机启动)准备构建资源，使用夹具时无需另起常规服务。在终端一运行并保持进程开启。

```sh
python3.12 -B tests/serve.py
```

- 服务使用临时数据目录和动态分配的本机端口，创建管理员 `ai-admin` 、企划普通用户 `ai-planner` 和 UI 普通用户 `ai-designer`，分别完成改密。
- 终端打印权限为 `0600` 的临时 `fixture.json` 路径。文件含地址、数据目录和账号信息。只传路径，严禁将口令或夹具内容写入仓库、截图或验收记录。
- [调度下线回归](scheduler-offline.browser.cjs)使用下方相同的夹具路径与截图目录参数。旧调度浏览器脚本仅留作历史参考，当前平台不再提供其所需的网关及页面。
- 用完在终端一按 Ctrl+C，正常退出会清理临时目录。另行清理专项截图和其他输出。

## Playwright 专项（CJS）

脚本默认加载 `playwright-core`。若模块装在别处，将 `PLAYWRIGHT_MODULE` 设为可供 `require` 加载的模块绝对路径。核对每个脚本的 `executablePath`，部分固定使用 macOS 的 Chrome 路径，只有显式读取 `CHROME_PATH` 的脚本才支持覆盖。

[调研草稿](research-drafts.browser.cjs)从 `process.argv[2]` 读取夹具路径，从 `process.argv[3]` 读取截图目录。在终端二将 `FIXTURE` 设为终端一打印的路径，`SHOTS` 设为仓库外的临时截图目录，再运行以下命令。

```sh
node tests/research-drafts.browser.cjs "$FIXTURE" "$SHOTS"
```

[钉钉登录](dingtalk-login.browser.cjs)自行启动[模拟服务](dingtalk_fixture.py)，无需传通用夹具。运行 `node tests/dingtalk-login.browser.cjs` 验证合成流程，真实企业授权仍需单独验收。

### 正式调研长卷夹具

用 `python3.12 -B tests/serve.py --dossiers` 新建临时库，先备份、恢复再安装长卷表。只对这套一次性夹具运行以下命令。第一项会在临时企划账号上撤回并恢复企划标签、重新登录。不要与同账号的浏览器用例并行。第二项只覆盖正式编辑器，原独立内测界面的导入导出和示例用例留给对应版本。

```sh
node tests/task-dossiers.browser.cjs "$FIXTURE" "$SHOTS"
node tests/dossier.browser.cjs "$FIXTURE" "$SHOTS" --formal-editor
```

运行全量长卷浏览器用例前，在工作树的 `.runtime` 目录准备经授权并人工核对内容与图片的全量声卡包。用 [示例准备脚本](../scripts/prepare_dossier_example.py) 重置标识、清理元数据并检查清单。脚本不会覆盖已有文件。启动 `--dossiers` 时复制该目录下的 `soundcard.dossier.zip` 到一次性数据目录。示例素材单独交付，不纳入源码包。恢复用例涵盖双窗口冲突、恢复后撤销、直接提审、撤回、退回、外部成果下载及重启审批。全量声卡用例包含企划固定引用、模板改名、搜索和普通用户试填。模板用例会设置默认模板，须使用新的隔离夹具，不能与空白建项验证共用。

```sh
python3.12 -B scripts/prepare_dossier_example.py "$EXAMPLE" .runtime
python3.12 -B -m unittest discover -s tests -p 'test_dossier_round.py'
node tests/dossier-recovery.browser.cjs "$FIXTURE" "$SHOTS"
node tests/dossier-round.browser.cjs "$FIXTURE" "$SHOTS"
```

### 正式工作台交互回归

正式接入时，`--formal-editor` 仅执行[编辑器脚本](dossier.browser.cjs)前半段。原内测界面专属的项目列表、导入导出和示例流程留在内测入口。不要用这个参数的结果代替正式工作台的整卷验证。

准备上节全量声卡包后，重新启动 `python3.12 -B tests/serve.py --dossiers`，使用新输出的夹具路径和单独的截图目录。仅在一次性测试库运行。共享声卡项目建好后，每个浏览器场景使用独立上下文，拦截向共享项目的写请求，结束时重新读取并比对正文及版本。冲突测试分别创建空项目和独立的完整长卷，模拟另一个窗口先保存。

```sh
node tests/dossier-inheritance.browser.cjs "$FIXTURE" "$SHOTS"
```

[交互专项](dossier-inheritance.browser.cjs)按场景独立报告。用例名可定位要求和失败截图。

| 范围 | 核对目标 |
| --- | --- |
| 原型与阅读 | 亮暗三档宽度下红旗在标题首行左侧且未被阅读区裁切，顶部和中途双向切换不跳动，同名表题不重复，画廊有可读的图片说明 |
| 编辑与触屏 | 从要点悬停发现插入菜单，隐藏的要点和块操作不能误删，图表控件布局不退化，无标题画廊能补标题，触屏可打开菜单且目录计数可见且不受遮挡 |
| 搜索与看图 | 键盘选择、回车定位、取消、范围内外筛选、单分支定位、名称与摘要、按型号检索参数、切图路径、小图适应与原始大小 |
| 正式业务 | 同页切换与重新打开历史节点时核对对应摘要和阅读位置，返回保留任务来源和列表查询，冲突时草稿可下载，正文、目录、快捷键与上传均停止修改 |

在要点上悬停并选择「添加内容 → 要点」后，新要点紧接当前要点插入，层级相同。已有子要点仍归原要点，撤销后保持原有层级。表格、画廊等独立内容块插在所属顶层要点及其全部子项之后，后续同级项顺延到新列表。键盘和触屏场景分别用独立项目核对嵌套归属、撤销、保存和重载。编辑器用例先悬停到对应内容再操作，透明按钮另测不可命中。

任务转交的在途上传用例模拟平台失效通知并延迟首张图的响应，检查后续文件没有上传、未改写正文。保存拒绝用例分别模拟 401、403 和 404，检查快捷键、重连和自动保存都不会继续写入。另用建项与权限脚本在隔离库实际撤回临时账号的企划标签，验证拒绝访问及版本不存在时原路返回。

键盘定位须验证回车前目标在阅读区外，回车后滚动到目标。透明按钮的命中检查须在阅读区内进行。冲突后的撤销与重做分别用独立项目验证，触发冲突前先确认对应操作可用。

灯箱根据图片、容器和缩放计算实际显示尺寸，检查小图放大、等比适应和恢复原始大小。自动化判据允许舞台留白或限制放大倍率，精确视觉效果仍须对照原型确认。

这些是验收目标。缺样本、执行异常或断言失败均返回非零。按场景区分已有差距和新增退化，不能按失败数量直接推算缺陷数。另跑编辑器、恢复和全量声卡脚本核对内容保存、旧有编辑操作及业务流程。`node scripts/check.mjs` 和 `--full` 均不运行本专项。

## CDP 专项（MJS）

例如[数据管控](data-control-20261214.browser.mjs)自行启动通用夹具和 Chrome，通过调试端口连接。将 `CHROME_PATH` 和 `PYTHON312` 分别设为 Chrome 和 Python 3.12 可执行文件的绝对路径。

```sh
node tests/data-control-20261214.browser.mjs
```

[展会权限](exhibitions-tag-permissions.browser.mjs)使用[专用夹具](exhibitions_fixture.py)。运行前核对各脚本的输出目录，结束后确认浏览器和夹具子进程均已退出。
