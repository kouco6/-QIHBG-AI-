"""Versioned industry research starting point. Existing projects are never reseeded."""
import json
import secrets

TEMPLATE_ID = 'industry-research'
TEMPLATE_VERSION = '1.2'
TEMPLATE_NAME = '行业调研模板'
TEMPLATE_DESCRIPTION = '覆盖行业概况、市场分析、招投标分析、龙头企业分析、产品分析与总结六大模块的标准行业调研结构。'
COMMON = '关键数据及结论注明来源、发布日期或数据期间；说明地域、单位和统计口径。推算值注明方法与假设；未查得的数据明确标注，不按零填写。'


def table(columns, rows):
    def cell(value='', header=False):
        return {'type': 'tableHeader' if header else 'tableCell', 'content': [{'type': 'paragraph', **({'content': [{'type': 'text', 'text': value}]} if value else {})}]}
    return {'type': 'table', 'content': [
        {'type': 'tableRow', 'content': [cell(c, True) for c in columns]},
        *[{'type': 'tableRow', 'content': [cell(v, i == 0 and bool(v)) for i, v in enumerate(row)]} for row in rows]]}


def blank(columns, count=1):
    return table(columns, [[''] * len(columns) for _ in range(count)])


def metrics(label, names, periods):
    return table([label, *periods, '来源 / 口径'], [[n, *([''] * (len(periods) + 1))] for n in names])


# Sections are genuine directory nodes. Fields/metrics stay in native tables;
# repeatable companies, products, cases and directions each start with one subtree.
def chapter(title, requirement, blocks=None, children=None):
    return (title, requirement, blocks or [], children or [])


SECTIONS = [
 ('行业概况', [
  chapter('行业定义', '界定行业定义、研究地域、时间范围及纳入/排除的产品和业务。'),
  chapter('发展历程', '梳理关键发展阶段、事件及其对行业的影响。'),
  chapter('产品分类', '说明产品分类依据、主要类型及差异。'),
  chapter('核心技术', '说明核心技术原理、路线、成熟度及主要壁垒。'),
  chapter('资质认证', '汇总公司资质与产品认证的适用范围及差异。', children=[
   chapter('公司资质', '列出公司经营所需资质，逐项说明申请条件、费用及必要性。', [blank(['公司资质', '申请条件', '费用 / 单位', '必要性', '来源'])]),
   chapter('产品认证', '列出产品所需认证，逐项说明认证条件、费用及必要性。', [blank(['产品认证', '认证条件', '费用 / 单位', '必要性', '来源'])]),
  ]),
  chapter('发展趋势', '综合下级技术需求与市场趋势，说明主要变化及判断依据。', children=[
   chapter('技术需求', '分析技术需求变化、技术路线及成熟度，说明需求驱动与依据。'),
   chapter('市场趋势', '分析市场增长、结构变化及客户需求趋势，说明期间及依据。'),
  ]),
  chapter('政策背景', '综合利好、利空政策及适用范围，区分已发布政策与征求意见稿。', children=[
   chapter('利好政策', '列出政策名称、发布日期、主要内容及利好影响。', [blank(['政策名称', '发布日期', '主要内容', '适用范围 / 利好影响', '来源'])]),
   chapter('利空政策', '列出政策名称、发布日期、主要内容及限制或不利影响。', [blank(['政策名称', '发布日期', '主要内容', '适用范围 / 不利影响', '来源'])]),
  ]),
 ]),
 ('市场分析', [
  chapter('市场规模', '汇总总体及细分市场规模，核对两者的统计范围及可比性。', children=[
   chapter('总体市场规模', '提供近五年规模图表及数据，说明规模及趋势；无直接数据时说明推算方法、依据和假设。', [blank(['年份', '地域 / 市场范围', '市场规模', '单位', '统计 / 推算', '来源及口径'], 5)]),
   chapter('细分市场规模', '按分类说明细分市场规模、占比及趋势；核对分类是否重叠及与总体的口径差异。', [blank(['年份', '细分市场', '市场规模', '单位', '占比', '来源及口径'])]),
  ]),
  chapter('市场供求', '综合供应与需求两侧情况，判断供需匹配及主要矛盾。', children=[
   chapter('供应侧', '分析供应侧现状及特点，列出主流产品、服务和方案。'),
   chapter('需求侧', '分析需求侧现状及特点，说明不同客户的核心需求。'),
  ]),
  chapter('产业链', '综合上中下游的业务关系及价值流转。', children=[
   chapter('上游', '说明上游主要业务类型及主要供应商。'),
   chapter('中游', '说明中游主要业务类型及主要玩家。'),
   chapter('下游', '说明下游主要业务类型、应用场景及核心客户。'),
  ]),
  chapter('竞争态势', '综合竞争格局、玩家与集中度，说明竞争变化及判断依据。', children=[
   chapter('竞争格局', '判断实际行业的竞争格局并提供依据。参考：完全竞争（大量小企业、同质化、价格由供需决定、壁垒低、信息对称，利润薄且依赖规模）；垄断竞争（参与众多、产品差异化、通过品牌和广告竞争、有一定定价权，进出较容易，客户粘性受影响，鼓励创新也可能带来广告投入浪费）；寡头垄断（少数大企业主导、相互依存、可能出现卡特尔或价格战、进入壁垒高，科技和能源领域常见）；完全垄断（单一企业主导、高进入壁垒，如专利或自然垄断，公用事业或新兴高科技领域常见）。参考解释不能代替研究结论。'),
   chapter('主要玩家', '列出主要玩家及切入类型，说明各自定位和竞争优势。', [blank(['主要玩家', '切入类型', '定位 / 优势', '来源'])]),
   chapter('行业集中度', '说明集中度指标、统计期间、口径与头部厂家，不把样本份额直接视为全行业份额。', [blank(['指标 / 头部厂家', '期间', '份额 / 集中度', '单位 / 口径', '来源'])]),
  ]),
  chapter('行业全景', '以一张图呈现软件、硬件、系统和解决方案的行业全景及关联。'),
 ]),
 ('招投标分析', [
  chapter('小结', '总结甲方类型、采购形式、项目数量、项目金额和标书需求；注明样本范围、期间及去重口径。', [blank(['甲方类型', '采购形式', '项目数量', '项目金额 / 单位', '主要需求', '期间 / 来源'])]),
  chapter('项目案例', '尽量覆盖不同类型案例，目标不少于5个；复制下级案例章节扩展。资料不足或不适用时说明原因，由评审判断充分性，不按数量自动阻止提交。', children=[
   chapter('待填写项目名称', '修改为实际项目名称，按需复制本案例。填写采购单位、中标单位、中标金额及采购需求，注明公告日期和来源。', [metrics('项目信息', ['项目名称', '采购单位', '中标单位', '中标金额及单位', '采购需求', '公告日期'], ['内容'])]),
  ]),
 ]),
 ('龙头企业分析', [
  chapter('待填写企业名称', '修改为实际公司名称；复制本章可带上全部下级，分别填写各企业。', children=[
   chapter('公司特点标签', '说明企业入局方向、行业地位等特点，提供事实依据。'),
   chapter('基本信息', '填写全称、成立日期、注册资本、上市时间、总市值及日期、法人代表、规模、地址和主营业务；未上市或未披露时明确标注。', [metrics('基本信息', ['公司全称', '成立日期', '注册资本', '上市时间', '总市值及日期', '法人代表', '公司规模', '公司地址', '主营业务'], ['内容'])]),
   chapter('技术能力', '综合技术壁垒与专利的实际竞争价值。', children=[
    chapter('技术壁垒', '分析技术积累、难以复制的能力及其证据。'),
    chapter('相关专利', '列出相关专利、权利人、法律状态及与主营产品的关联。'),
   ]),
   chapter('市场范围', '概括企业覆盖地域、客户与渠道。', children=[
    chapter('客户群体', '分析主要客户群体、客户类型及集中情况。'),
    chapter('主要销售渠道', '说明直销、经销及其他主要渠道和覆盖范围。'),
   ]),
   chapter('产品布局', '综合产品线及核心产品类型的定位与协同。', children=[
    chapter('产品线布局', '说明各产品线、目标市场及相互关系。'),
    chapter('核心产品类型', '列出核心产品类型、用途及竞争地位。'),
   ]),
   chapter('经营情况', '综合近三年经营与分产品毛利，区分合并/分部口径并说明可比性。', children=[
    chapter('近三年营业情况', '填写近三年营业收入、营业成本、毛利率、研发成本、营销成本及净利润；对应财报中的费用科目时说明映射，注明年度、单位及合并/分部口径。', [metrics('近三年经营指标', ['营业收入', '营业成本', '毛利率', '研发费用', '营销费用', '净利润'], ['年度一', '年度二', '年度三'])]),
    chapter('产品毛利', '按产品/业务填写营收、成本、总营收占比、毛利率及同比；同比说明是增幅还是百分点变化。', [blank(['年度', '产品 / 业务', '营业收入', '收入同比', '营业成本', '成本同比', '总营收占比', '毛利率', '毛利率同比', '单位 / 来源'])]),
   ]),
  ]),
 ]),
 ('产品分析', [
  chapter('待填写产品名称', '修改为实际产品名称；复制本章可带上全部下级，分别填写各产品。', children=[
   chapter('产品概述', '说明产品定位、目标用户、应用场景及主要用途。'),
   chapter('产品特点', '综合价格、功能、技术、生态和服务五方面特点。', children=[
    chapter('价格层面', '分析价格定位及相较同类产品的特点，注明配置与报价条件。'),
    chapter('功能层面', '分析功能覆盖、易用性及差异化特点。'),
    chapter('技术层面', '分析技术路线、性能及技术优势或限制。'),
    chapter('生态层面', '分析兼容性、配套生态、集成能力及伙伴关系。'),
    chapter('服务层面', '分析交付、售后、维护及服务保障。'),
   ]),
   chapter('核心功能', '综合基础及亮点功能，说明对应需求。', children=[
    chapter('基础功能', '列出基础功能、适用场景及能力边界。'),
    chapter('亮点功能', '说明差异化亮点、客户价值及验证依据。'),
   ]),
   chapter('产品价格', '列出高、中、低端价格，说明规格、配置、单位、报价条件及日期。', [table(['价格档位', '价格', '单位 / 配置 / 报价条件', '来源 / 日期'], [[n, '', '', ''] for n in ['高端', '中端', '低端']])]),
   chapter('产品组成', '说明主要组成、部件或模块及各自作用。'),
   chapter('成本分析', '分析主要成本项、数量、单价及合计；估算时注明方法和假设。', [blank(['组成 / 成本项', '数量', '单价', '合计', '单位 / 假设 / 来源'])]),
   chapter('核心厂家', '列出核心厂家及其产品、定位和竞争优势。'),
  ]),
 ]),
 ('总结', [
  chapter('总结', '综合回答：是否可以入局？有什么发展机遇、风险和价值？结论须能追溯前文章节与证据。'),
  chapter('行业分析', '判断行业发展阶段，是朝阳还是夕阳产业；分析政策/新技术/新概念机遇、行业壁垒及不同客户需求特点。'),
  chapter('市场分析', '总结市场潜力、竞争情况，以及招投标反映的市场情况；说明样本局限，不能直接将样本金额等同总体市场规模。'),
  chapter('龙头分析', '总结龙头共同特点、生存情况及更具竞争优势的厂商类型。'),
  chapter('可行性分析', '综合建议及不建议入局的依据。判断须说明本公司的技术、产品生态、渠道及资源依据；缺少内部资料时明确假设及待核实条件。', children=[
   chapter('建议入局', '汇总可行方向及优先级；按需复制下级方向，不预设多个重复结构。', children=[
    chapter('待填写入局方向', '修改为具体入局方向，按需复制本方向及全部下级。', children=[
     chapter('方向建议', '明确方案类型与目标市场/客户，说明与公司产品生态及现有能力的关系。'),
     chapter('原因分析', '结合毛利率、市场规模、产品相关性、技术壁垒及公司技术基础、产品生态说明依据；区分事实与假设。'),
     chapter('成本分析', '分别估算生产建设、营销渠道搭建、人员招聘的成本及投入周期，注明假设。', [metrics('投入类型', ['生产建设', '营销渠道搭建', '人员招聘'], ['成本 / 单位', '投入周期 / 假设'])]),
     chapter('风险分析', '分析市场/技术/资质壁垒及运营/法律/技术风险，说明影响、发生条件和应对措施。'),
    ]),
   ]),
   chapter('不建议入局', '汇总不建议入局的条件、原因及待核实事项。', children=[
    chapter('核心壁垒', '说明难以突破的市场、技术、资质或资源壁垒及证据。'),
    chapter('入局风险', '说明入局的主要风险、影响和无法接受的约束。'),
   ]),
  ]),
 ]),
]


def instruction_callout(requirement):
    lines = [line for line in requirement.split('\n') if line.strip()]
    return {'type':'callout','attrs':{'type':'note','researchInstructions':True,'researchInstructionSource':'\n'.join(['填写要求',*lines])},'content':[
        {'type':'paragraph','content':[{'type':'text','text':'填写要求','marks':[{'type':'bold'}]}]},
        *[{'type':'paragraph','content':[{'type':'text','text':line}]} for line in lines]]}


def builtin_nodes():
    """The built-in industry template as stable, portable template nodes."""
    nodes = []

    def append(items, parent):
        for position, (title, requirement, blocks, children) in enumerate(items):
            nid = f'{parent}-{position}'
            nodes.append({'id': nid, 'parent': parent, 'position': position, 'title': title,
                          'content': {'type': 'doc', 'content': [instruction_callout(requirement + '\n' + COMMON), *(blocks or [{'type': 'paragraph'}])]}})
            append(children, nid)

    for i, (name, children) in enumerate(SECTIONS):
        rid = f'sec-{i}'
        nodes.append({'id': rid, 'parent': None, 'position': i, 'title': name,
                      'content': {'type':'doc','content':[instruction_callout('本章按下级章节整理调研材料。\n' + COMMON), {'type':'paragraph'}]}})
        append(children, rid)
    return nodes


def seed_nodes(db, pid, now, nodes, template_id=None, template_version=None, template_name=None):
    db.execute('UPDATE research_projects SET template_id=?,template_version=?,template_name=? WHERE id=?', (template_id, template_version, template_name, pid))
    mapping = {n['id']: secrets.token_hex(16) for n in nodes}
    for n in nodes:
        raw = json.dumps(n['content'], ensure_ascii=False, separators=(',', ':'))
        nid = mapping[n['id']]
        db.execute('INSERT INTO research_nodes(id,project,parent,position,title,content,requirements,created,updated) VALUES(?,?,?,?,?,?,?,?,?)', (nid, pid, mapping.get(n.get('parent')), n['position'], n['title'], raw, '', now, now))
        db.execute('INSERT INTO research_versions(id,node,title,content,revision,kind,created,requirements) VALUES(?,?,?,?,?,?,?,?)', (secrets.token_hex(16), nid, n['title'], raw, 0, 'create', now, ''))


def seed_blank(db, pid, now):
    seed_nodes(db, pid, now, [{'id': 'blank', 'parent': None, 'position': 0, 'title': '调研正文', 'content': {'type':'doc','content':[{'type':'paragraph'}]}}])


def seed(db, pid, now, data_dir=None, template_id=None):
    """Initialize a new research project. Existing projects are never reseeded."""
    if template_id == 'blank':
        return seed_blank(db, pid, now)
    if data_dir is not None:
        from research_templates import ResearchTemplates
        chosen = ResearchTemplates(data_dir).resolve_for_seed(template_id)
        if chosen is None:
            return seed_blank(db, pid, now)
        return seed_nodes(db, pid, now, chosen['nodes'], chosen['id'], chosen['version'], chosen['name'])
    seed_nodes(db, pid, now, builtin_nodes(), TEMPLATE_ID, TEMPLATE_VERSION, TEMPLATE_NAME)
