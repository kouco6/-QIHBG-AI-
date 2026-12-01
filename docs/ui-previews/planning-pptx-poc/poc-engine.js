/**
 * 企划信息 → 原生可编辑 .pptx 生成引擎（PoC V2：含真实素材萃取主题 + 真实素材版式规则）
 * 同一份代码同时运行在浏览器（在线预览与一键下载）与 Node.js（预生成样张）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PlanningPptxPoc = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const FONT_ZH = 'Microsoft YaHei';

  const THEMES = {
    techBlue: {
      id: 'techBlue',
      name: '科技蓝白 · 素材萃取',
      desc: '萃取自《便携式语音转写企划》 · 极夜深蓝表头 + 柔科技蓝/电光蓝',
      isDark: false,
      bg: 'FFFFFF',
      surface: 'FFFFFF',
      surfaceAlt: 'F5F8FE',
      coverBg: '0F1423',
      coverText: 'FFFFFF',
      coverMuted: '94A3B8',
      primary: '2B60FF',
      primaryDark: '0034BA',
      accent: '6096E6',
      text: '1D1D1D',
      muted: '596275',
      border: 'DCE4F5',
      tableHeaderBg: '0F1423',
      tableHeaderText: 'FFFFFF',
      tableStripe: 'F4F5F7',
      semantic: {
        greenBg: 'E6F9EE', greenText: '018B33',
        amberBg: 'FFF7E6', amberText: 'B45309',
        redBg: 'FEECEC', redText: 'C00000',
        blueBg: 'EAEFFF', blueText: '2B60FF',
        purpleBg: 'F3E8FF', purpleText: '6B21A8'
      },
      chartColors: ['2B60FF', '6096E6', '56CA95', 'FFBA55']
    },
    govRed: {
      id: 'govRed',
      name: '党政红金 · 素材萃取',
      desc: '萃取自《人大版无纸化企划》 · 党政正红 + 暖金点缀 + 庄重黑灰',
      isDark: false,
      bg: 'FFFFFF',
      surface: 'FFFFFF',
      surfaceAlt: 'FFF5F5',
      coverBg: '9F0D18',
      coverText: 'FFFFFF',
      coverMuted: 'F8D7DA',
      primary: 'C00000',
      primaryDark: '9F0D18',
      accent: 'EBA64B',
      text: '1A1A1A',
      muted: '4F4F4F',
      border: 'E7C7C7',
      tableHeaderBg: 'C00000',
      tableHeaderText: 'FFFFFF',
      tableStripe: 'FDF8F8',
      semantic: {
        greenBg: 'DCFCE7', greenText: '166534',
        amberBg: 'FEF3C7', amberText: '92400E',
        redBg: 'FEE2E2', redText: '9F0D18',
        blueBg: 'DDF0FE', blueText: '0A5CBD',
        purpleBg: 'F3E8FF', purpleText: '6B21A8'
      },
      chartColors: ['C00000', 'EBA64B', 'B91B21', '0A5CBD']
    },
    indigo: {
      id: 'indigo',
      name: '极光深邃',
      desc: '现代科技感 · 深海藏青 + 靛蓝高亮',
      isDark: false,
      bg: 'F8FAFC',
      surface: 'FFFFFF',
      surfaceAlt: 'EEF2FF',
      coverBg: '0F172A',
      coverText: 'F8FAFC',
      coverMuted: '94A3B8',
      primary: '2563EB',
      primaryDark: '1E3A8A',
      accent: '0EA5E9',
      text: '0F172A',
      muted: '475569',
      border: 'CBD5E1',
      tableHeaderBg: '1E293B',
      tableHeaderText: 'FFFFFF',
      tableStripe: 'F1F5F9',
      semantic: {
        greenBg: 'DCFCE7', greenText: '166534',
        amberBg: 'FEF3C7', amberText: '92400E',
        redBg: 'FEE2E2', redText: '991B1B',
        blueBg: 'DBEAFE', blueText: '1E40AF',
        purpleBg: 'F3E8FF', purpleText: '6B21A8'
      },
      chartColors: ['2563EB', '0EA5E9', '6366F1', '14B8A6']
    },
    editorial: {
      id: 'editorial',
      name: '咨询暖灰',
      desc: '麦肯锡汇报风 · 炭黑 + 琥珀赤陶 + 暖纸底',
      isDark: false,
      bg: 'FAF8F5',
      surface: 'FFFFFF',
      surfaceAlt: 'F3EDE4',
      coverBg: '1C1917',
      coverText: 'FAFAF9',
      coverMuted: 'A8A29E',
      primary: 'B45309',
      primaryDark: '78350F',
      accent: '0F766E',
      text: '1C1917',
      muted: '57534E',
      border: 'D6D3D1',
      tableHeaderBg: '292524',
      tableHeaderText: 'FAFAF9',
      tableStripe: 'F5F1EB',
      semantic: {
        greenBg: 'CCFBF1', greenText: '115E59',
        amberBg: 'FEF3C7', amberText: '92400E',
        redBg: 'FFE4E6', redText: '9F1239',
        blueBg: 'E0F2FE', blueText: '075985',
        purpleBg: 'EDE9FE', purpleText: '5B21B6'
      },
      chartColors: ['B45309', '0F766E', '57534E', 'D97706']
    },
    emerald: {
      id: 'emerald',
      name: '翡翠新锐',
      desc: 'AI 硬件新锐风 · 深林青绿 + 活力薄荷',
      isDark: false,
      bg: 'F4FAF8',
      surface: 'FFFFFF',
      surfaceAlt: 'E6F6F0',
      coverBg: '064E3B',
      coverText: 'ECFDF5',
      coverMuted: 'A7F3D0',
      primary: '059669',
      primaryDark: '065F46',
      accent: '0284C7',
      text: '0F2922',
      muted: '3F6258',
      border: 'B7DDD0',
      tableHeaderBg: '065F46',
      tableHeaderText: 'FFFFFF',
      tableStripe: 'ECFDF5',
      semantic: {
        greenBg: 'D1FAE5', greenText: '065F46',
        amberBg: 'FEF3C7', amberText: '92400E',
        redBg: 'FEE2E2', redText: '991B1B',
        blueBg: 'E0F2FE', blueText: '0369A1',
        purpleBg: 'EDE9FE', purpleText: '5B21B6'
      },
      chartColors: ['059669', '0284C7', '10B981', '0F766E']
    },
    midnight: {
      id: 'midnight',
      name: '暗夜旗舰',
      desc: '高管评审大屏风 · 深邃暗夜 + 霓虹青金',
      isDark: true,
      bg: '0B1120',
      surface: '151F32',
      surfaceAlt: '1E293B',
      coverBg: '060A14',
      coverText: 'F8FAFC',
      coverMuted: '94A3B8',
      primary: '38BDF8',
      primaryDark: '0284C7',
      accent: 'F59E0B',
      text: 'F1F5F9',
      muted: '94A3B8',
      border: '334155',
      tableHeaderBg: '1E293B',
      tableHeaderText: '38BDF8',
      tableStripe: '111A2E',
      semantic: {
        greenBg: '064E3B', greenText: '6EE7B7',
        amberBg: '78350F', amberText: 'FDE68A',
        redBg: '7F1D1D', redText: 'FCA5A5',
        blueBg: '1E3A8A', blueText: '93C5FD',
        purpleBg: '4C1D95', purpleText: 'DDD6FE'
      },
      chartColors: ['38BDF8', 'F59E0B', 'A78BFA', '34D399']
    }
  };

  function createDefaultProject() {
    return {
      meta: {
        title: '新一代 AI 智慧无纸化会议系统',
        subtitle: '系统级产品企划评审报告 · V4.0（支持素材萃取配色 × 多版式自由组合）',
        department: '研发产品企划部',
        date: '2026年11月',
        tags: ['全栈国产化适配', '端云协同 AI 纪要', '12维产品竞争力']
      },
      slides: [
        {
          id: 'cover',
          chapter: '00',
          title: '封面页',
          kind: 'fixed',
          kindLabel: '封面 · 开放主题',
          enabled: true,
          layout: 'cover-modern'
        },
        {
          id: 'value',
          chapter: '01',
          title: '项目价值',
          subtitle: '阐述通过研发该系统为公司、客户与最终用户带来的核心增量价值',
          kind: 'open',
          kindLabel: '开放多版式 · 3套切换',
          enabled: true,
          layout: 'three-columns', // 'three-columns' | 'left-summary' | 'horizontal-bands'
          headline: '以「软硬一体 + 本地化 AI 会议智能体」切入中高端政企市场，拉动毛利与标杆复购。',
          items: [
            {
              key: '公司价值',
              tag: '商业与产品线',
              metric: '毛利率 +12%',
              points: [
                '补齐高端 AI 会议终端空白，形成入门/主力/旗舰三档梯度',
                '沉淀私有化 AI 纪要与声纹转写能力，形成跨项目控标壁垒',
                '带动扩声、中控与无纸化配套销售，单项目客单价提升 35%'
              ]
            },
            {
              key: '客户价值',
              tag: '政企采购方',
              metric: '运维成本 -40%',
              points: [
                '满足等保 2.0 与涉密本地离线运行要求，数据不出内网',
                '一套中控打通会前预约、会中无纸化与会后自动纪要归档',
                '支持信创麒麟/统信平台与国产芯片，直接适配招投标刚需'
              ]
            },
            {
              key: '用户价值',
              tag: '参会与会务人员',
              metric: '纪要整理 30min→2min',
              points: [
                '会前一键下发议题材料，免去纸质印刷与现场装订耗时',
                '多人发言实时声纹分离与中英互译，自动提炼待办事项',
                '15秒一键场景联动（灯光/投影/拾音/录播），上手零门槛'
              ]
            }
          ]
        },
        {
          id: 'swot',
          chapter: '03',
          title: 'SWOT 战略分析',
          subtitle: '结合内部研发沉淀与外部招投标环境，明确差异化破局路径',
          kind: 'fixed',
          kindLabel: '固定版式 · 自由配色',
          enabled: true,
          layout: 'swot-2x2',
          conclusion: '核心策略（SO）：依托自有音视频硬件生态 + 政企渠道优势，抢占「本地离线 AI + 信创安全」中高端政企会议增量窗口。',
          quadrants: [
            {
              code: 'S',
              name: '内部优势 Strengths',
              points: [
                '深耕专业音视频领域，扩声/麦克风/中控全链路自研联动能力强',
                '全国政企与教育集成商渠道覆盖广，大型项目交付经验丰富',
                '具备自有生产基地与规模化供应链，硬件综合成本具明显优势'
              ]
            },
            {
              code: 'W',
              name: '内部劣势 Weaknesses',
              points: [
                '端侧大模型推理优化与自然语言摘要工程沉淀仍处于起步阶段',
                '现有无纸化 UI 交互偏传统，轻量化移动协作体验落后互联网厂商',
                '高端旗舰款外观工业设计辨识度有待进一步升级'
              ]
            },
            {
              code: 'O',
              name: '外部机会 Opportunities',
              points: [
                '党政国央企信创替代与“人工智能+”专项采购预算持续释放',
                '涉密/内网单位对“数据不出本地”的离线 AI 纪要存在强烈刚需',
                '传统会议室改造进入智能化换代周期，集成化整包招标占比上升'
              ]
            },
            {
              code: 'T',
              name: '外部威胁 Threats',
              points: [
                '钉钉/飞书/腾讯会议等云端会议生态持续向会议室硬件端渗透',
                '头部竞品加速推出低价同质化升降终端，中低端市场价格战加剧',
                '关键国产算力模组交期与价格波动可能影响整机成本目标'
              ]
            }
          ]
        },
        {
          id: 'ecosystem',
          chapter: '04',
          title: '产品线齐全 — 行业生态全景图',
          subtitle: '按 4 大核心行业 × 高/中/入门 3 档梯度完成全行业形态、价格带与功能布局',
          kind: 'fixed',
          kindLabel: '固定矩阵 · 生态全景',
          enabled: true,
          layout: 'eco-matrix',
          industries: ['教育行业', '政务行业', '商业会议', '文旅展馆'],
          tiers: ['高端旗舰', '中端主力', '入门普及'],
          cells: {
            '0-0': { name: '学术报告厅', price: '¥15k–25k', form: '双屏升降+中控集成', feat: '双屏分离+AI实时转写' },
            '0-1': { name: '新闻发布厅', price: '¥20k–50k+', form: '庄重双大屏+防眩光', feat: '国密算法+专业拾音联动' },
            '0-2': { name: '总部决策室', price: '¥18k–32k', form: '极简金属+隐藏线缆', feat: 'AI声纹纪要+远程协作' },
            '0-3': { name: '广电演播室', price: '¥15k–30k', form: '专业定制+直播集成', feat: 'AI提词+广电级音频推流' },
            '1-0': { name: '智慧研讨教室', price: '¥6k–12k', form: '单屏电动升降', feat: '课件批注+无线投屏互动' },
            '1-1': { name: '应急指挥中心', price: '¥15k–20k', form: '金属加固+多屏扩展', feat: '多信号接入+画面叠加' },
            '1-2': { name: '标准讨论会议室', price: '¥8k–15k', form: '一体桌面终端', feat: '一键入会+材料异步批注' },
            '1-3': { name: '博物馆讲解台', price: '¥10k–22k', form: '场馆风格融合定制', feat: '展品联动+多语种导览' },
            '2-0': { name: '职业培训教室', price: '¥4k–8k', form: '轻量化便捷部署', feat: '白板书写+扫码带走纪要' },
            '2-1': { name: '基层政务接待', price: '¥5k–9k', form: '国产基础桌面款', feat: '表决签到+标准公文阅览' },
            '2-2': { name: '酒店/会展中心', price: '¥5k–10k', form: '通用百搭耐用款', feat: '即插即用+多协议投屏' },
            '2-3': { name: '临时沙龙展区', price: '¥4k–7k', form: '移动支架轻量终端', feat: '快速组网+信息发布引导' }
          }
        },
        {
          id: 'ai-plan',
          chapter: '04',
          title: 'AI 智慧力强 — AI 功能规划',
          subtitle: '支持在「标准原生表格版」与「人大素材 S29 编号卡片版」之间一键切换',
          kind: 'table-or-cards',
          kindLabel: '表/卡双版式 · 可切换',
          enabled: true,
          layout: 'numbered-cards', // 'native-table' | 'numbered-cards'
          principles: [
            { title: '业务导向', desc: '优先解决会前准备、会中记录与会后督办高频痛点' },
            { title: '本地安全', desc: '支持端侧 NPU / 内网服务器离线推理，满足涉密合规' },
            { title: '可量化验收', desc: '每项 AI 能力绑定准确率、时延与提效指标，支撑标书控标' }
          ],
          columns: ['业务场景', '智能体应用方式', '解决用户痛点', '预期效果（量化）'],
          colWeights: [1.8, 3.3, 2.5, 2.4],
          rows: [
            ['会中实时转写与声纹分离', '结合阵列表麦声源定位与本地 ASR，自动区分 16 路发言人并实时输出双语字幕', '人工速记成本高、多人插话难以分辨责任人、涉密会议禁用公网转写', '中文识别准确率 ≥96%，端到端字幕延迟 ≤600ms，支持完全断网运行'],
            ['一键结构化会议纪要', '按党政/研发/评审等场景模板自动提炼议题结论、分歧点与负责人待办清单', '会后整理纪要耗时 30~60 分钟，口径不统一且易遗漏行动项', '会后 90 秒内成稿，人工复核耗时降低 80%，待办提取覆盖率 ≥92%'],
            ['会前资料智能研读与问答', '会议资料上传后本地向量索引，参会人在终端侧边栏随时语音/文字检索关键数据', '百页招标书或企划材料现场翻找缓慢，影响决策节奏', '文档定位响应 ≤2 秒，支持跨文件条款对比并精准高亮页码来源'],
            ['智能会控与故障自诊断', '自然语言触发“进入汇报模式/调大主讲麦音量”，异常啸叫或断链自动告警定位', '多设备切换操作复杂，专职音视频运维人员现场保障压力大', '一键场景就绪 ≤15 秒，常见链路故障自定位率 ≥90%，现场运维减负 40%']
          ]
        },
        {
          id: 'certs',
          chapter: '04',
          title: '资质要求 — 相关证书资质清单',
          subtitle: '演示长表格超过单页舒适容量（5行/页）时，自动拆分续页并重复表头',
          kind: 'table-paged',
          kindLabel: '智能分页原生表格',
          enabled: true,
          layout: 'native-table-paged',
          maxRowsPerSlide: 5,
          columns: ['资质名称', '资质等级 / 属性', '有效期', '公司是否拥有', '获取难度', '行业门槛'],
          colWeights: [2.8, 1.8, 1.2, 1.3, 1.2, 1.7],
          rows: [
            ['CCC 国家强制性产品认证', '强制性 · 国家级', '2028年12月', '是', '中', '基础准入'],
            ['ISO9001 质量管理体系认证', '推荐性 · 国际通用', '2027年08月', '是', '低', '常规加分'],
            ['涉密信息系统产品检测证书', '甲级 · 涉密专用', '2029年05月', '是', '高', '极高控标壁垒'],
            ['国产信创生态互认证（麒麟/统信）', '行业级 · 生态认证', '2028年06月', '是', '中', '政企刚需'],
            ['电信设备进网许可证', '强制性 · 部委级', '2027年10月', '否（规划中）', '高', '高门槛'],
            ['信息安全等保 2.0 三级测评报告', '行业级 · 安全合规', '2028年03月', '否（规划中）', '高', '政企核心门槛'],
            ['中国节能产品认证（CQC）', '推荐性 · 政府采购', '2028年09月', '是', '中', '政府采购优先'],
            ['RoHS / CE 国际环保与出口认证', '出口准入 · 国际', '2029年01月', '否（二期）', '中', '海外市场必备']
          ]
        },
        {
          id: 'marketing',
          chapter: '05',
          title: '三年营销目标与动作拆解',
          subtitle: '萃取自人大 S36 & 语音转写 S10：超大核心目标看板 + 营销动作原生表',
          kind: 'open',
          kindLabel: '大数字看板 + 原生表',
          enabled: true,
          layout: 'hero-target-left', // 'hero-target-left' | 'kpi-top-table'
          heroAmount: '1,750 万元',
          heroVolume: '累计销售 147 套',
          heroNote: '面向党政人大、国央企与高校报告厅招投标渠道，3 年完成标杆树立到规模放量。',
          yearly: [
            { year: '第一年（试点破冰）', amount: '350 万', sets: '30 套', focus: '打造 5 个省级政企样板厅' },
            { year: '第二年（渠道复制）', amount: '600 万', sets: '50 套', focus: '20 场销售培训 + 省级集采入围' },
            { year: '第三年（规模放量）', amount: '800 万', sets: '67 套', focus: '全国核心大区标配打包推广' }
          ],
          columns: ['企划产品档位', '三年营销目标', '最低备货量', '核心渠道与推广动作'],
          colWeights: [2.2, 1.8, 1.5, 4.5],
          rows: [
            ['旗舰版（双屏+离线AI）', '980 万元（65套）', '20 套/批', '省市级政企/人大标杆项目直签 + 招投标控标方案输出'],
            ['标准主力版（单屏升降）', '560 万元（56套）', '30 套/批', '集成商渠道分层返利 + 每月 2 场全国产品推介直播'],
            ['轻量化便携扩展套件', '210 万元（26套）', '25 套/批', '老客户会议室智能化升级增购 + 展会现场体验转化']
          ]
        },
        {
          id: 'manpower',
          chapter: '06',
          title: '人力周期评估（多表组合）',
          subtitle: '萃取自语音转写 S12 & 人大 S39：阶段拆分多张原生表格同页呈现，按 2000 元/人天核算',
          kind: 'multi-table',
          kindLabel: '多表组合 · 2套切换',
          enabled: true,
          layout: 'split-two-tables', // 'split-two-tables' | 'stacked-stage-tables'
          summaryKpis: [
            { label: '投入总人数', value: '14 人' },
            { label: '总投入人天', value: '1,240 人天' },
            { label: '研发人力总成本', value: '248.0 万元' },
            { label: '整体交付周期', value: '180 天（6个月）' }
          ],
          leftTableTitle: '一、企划与核心研发阶段投入',
          leftColumns: ['项目阶段', '负责部门', '投入人天', '周期'],
          leftRows: [
            ['需求与企划评审', '产品企划部', '60 人天', '3 周'],
            ['硬件与结构设计', '硬件研发部', '280 人天', '10 周'],
            ['嵌入式与音视频', '底层软件部', '320 人天', '12 周'],
            ['端侧 AI 引擎集成', 'AI 算法组', '240 人天', '10 周'],
            ['客户端与中控 UI', '应用软件部', '190 人天', '8 周']
          ],
          rightTableTitle: '二、测试、认证与收尾阶段投入',
          rightColumns: ['收尾阶段', '负责部门', '投入人天', '周期'],
          rightRows: [
            ['整机联调与压力测试', '测试中心', '70 人天', '4 周'],
            ['信创/等保/3C 送检', '合规认证组', '40 人天', '6 周'],
            ['试产导入与产测工具', '工程制造部', '40 人天', '3 周']
          ],
          footnote: '主导部门：应用软件部牵头倒排里程碑；人力成本统一按 2,000 元/人天核算，不含外部第三方认证费。'
        },
        {
          id: 'cost',
          chapter: '06',
          title: '研发总成本与投入结构',
          subtitle: '固定在开发计划首页：左汇总 KPI 卡片 + 右原生可编辑 PowerPoint/WPS 柱状图',
          kind: 'chart',
          kindLabel: '固定看板 + 原生图表',
          enabled: true,
          layout: 'kpi-and-chart',
          totalCost: '386.5 万元',
          kpis: [
            { label: '人力成本（2000元/人天）', value: '248.0 万', sub: '14人 · 1,240人天 · 周期 180天' },
            { label: '研发损耗与模具成本', value: '86.5 万', sub: '样机 12台 · 试产 30台 · 含新开模' },
            { label: '持续维护与资源投入', value: '52.0 万/年', sub: '持续运维 2人 · 认证/云服务 3年均摊' }
          ],
          chartTitle: '分项研发投入分布（万元）',
          chartLabels: ['软件与AI研发', '硬件与结构', '测试与认证', '模具与样机损耗', '年度持续维护'],
          chartValues: [132, 86, 30, 86.5, 52]
        }
      ]
    };
  }

  function addChrome(pptx, slide, theme, slideData, pageNum, totalPages, meta) {
    slide.background = { color: theme.bg };
    slide.addShape(pptx.ShapeType.rect, {
      x: 0, y: 0, w: 13.333, h: 0.06,
      fill: { color: theme.primary }, line: { color: theme.primary, width: 0 }
    });
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: 0.30, w: 0.62, h: 0.36, rectRadius: 0.08,
      fill: { color: theme.primary }, line: { color: theme.primary, width: 0 }
    });
    slide.addText(slideData.chapter || '01', {
      x: 0.55, y: 0.30, w: 0.62, h: 0.36,
      fontFace: FONT_ZH, fontSize: 12, bold: true, color: theme.isDark ? '0B1120' : 'FFFFFF',
      align: 'center', valign: 'middle', margin: 0
    });
    slide.addText(slideData.title, {
      x: 1.30, y: 0.24, w: 9.1, h: 0.46,
      fontFace: FONT_ZH, fontSize: 22, bold: true, color: theme.text,
      valign: 'middle', margin: 0
    });
    if (slideData.subtitle) {
      slide.addText(slideData.subtitle, {
        x: 1.30, y: 0.72, w: 11.4, h: 0.34,
        fontFace: FONT_ZH, fontSize: 11, color: theme.muted,
        valign: 'middle', margin: 0
      });
    }
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 10.55, y: 0.30, w: 2.23, h: 0.34, rectRadius: 0.12,
      fill: { color: theme.surfaceAlt }, line: { color: theme.border, width: 0.75 }
    });
    slide.addText(slideData.kindLabel || '', {
      x: 10.55, y: 0.30, w: 2.23, h: 0.34,
      fontFace: FONT_ZH, fontSize: 9.5, bold: true, color: theme.primary,
      align: 'center', valign: 'middle', margin: 0
    });
    slide.addShape(pptx.ShapeType.line, {
      x: 0.55, y: 1.12, w: 12.23, h: 0,
      line: { color: theme.border, width: 0.75 }
    });
    slide.addText(`${meta.title}  ·  ${meta.department}`, {
      x: 0.55, y: 7.05, w: 8.0, h: 0.30,
      fontFace: FONT_ZH, fontSize: 9, color: theme.muted, margin: 0
    });
    slide.addText(`${pageNum} / ${totalPages}`, {
      x: 11.5, y: 7.05, w: 1.28, h: 0.30,
      fontFace: FONT_ZH, fontSize: 9.5, bold: true, color: theme.muted,
      align: 'right', margin: 0
    });
  }

  function renderCoverSlide(pptx, theme, meta) {
    const slide = pptx.addSlide();
    slide.background = { color: theme.coverBg };
    slide.addShape(pptx.ShapeType.rect, {
      x: 9.15, y: 0, w: 4.183, h: 7.5,
      fill: { color: theme.primary, transparency: 82 }, line: { width: 0 }
    });
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 9.65, y: 1.15, w: 3.1, h: 3.1, rectRadius: 0.25,
      fill: { color: theme.primary }, line: { width: 0 }
    });
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 10.35, y: 3.65, w: 2.4, h: 2.4, rectRadius: 0.22,
      fill: { color: theme.accent, transparency: 15 }, line: { width: 0 }
    });
    slide.addText('PLAN\nV4.0', {
      x: 9.85, y: 1.65, w: 2.7, h: 1.9,
      fontFace: FONT_ZH, fontSize: 34, bold: true, color: 'FFFFFF',
      align: 'center', valign: 'middle'
    });
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.85, y: 1.35, w: 2.45, h: 0.42, rectRadius: 0.16,
      fill: { color: theme.accent }, line: { width: 0 }
    });
    slide.addText('SYSTEM PLANNING DECK', {
      x: 0.85, y: 1.35, w: 2.45, h: 0.42,
      fontFace: FONT_ZH, fontSize: 10.5, bold: true, color: '0F172A',
      align: 'center', valign: 'middle'
    });
    slide.addText(meta.title, {
      x: 0.85, y: 2.05, w: 7.9, h: 1.55,
      fontFace: FONT_ZH, fontSize: 38, bold: true, color: theme.coverText,
      valign: 'top', lineSpacingMultiple: 1.18, margin: 0
    });
    slide.addText(meta.subtitle, {
      x: 0.85, y: 3.72, w: 7.8, h: 0.65,
      fontFace: FONT_ZH, fontSize: 14.5, color: theme.coverMuted,
      valign: 'top', margin: 0
    });
    (meta.tags || []).slice(0, 3).forEach((tag, idx) => {
      const tx = 0.85 + idx * 2.45;
      slide.addShape(pptx.ShapeType.roundRect, {
        x: tx, y: 4.65, w: 2.28, h: 0.44, rectRadius: 0.15,
        fill: { color: 'FFFFFF', transparency: 88 },
        line: { color: theme.accent, width: 1 }
      });
      slide.addText(tag, {
        x: tx, y: 4.65, w: 2.28, h: 0.44,
        fontFace: FONT_ZH, fontSize: 11, bold: true, color: theme.coverText,
        align: 'center', valign: 'middle'
      });
    });
    slide.addShape(pptx.ShapeType.line, {
      x: 0.85, y: 6.18, w: 7.6, h: 0,
      line: { color: theme.coverMuted, width: 0.6, transparency: 55 }
    });
    slide.addText(`${meta.department}   |   ${meta.date}   |   主题：${theme.name}`, {
      x: 0.85, y: 6.35, w: 7.8, h: 0.42,
      fontFace: FONT_ZH, fontSize: 12, color: theme.coverMuted, margin: 0
    });
  }

  function renderValueSlide(pptx, theme, s, pageNum, totalPages, meta) {
    const slide = pptx.addSlide();
    addChrome(pptx, slide, theme, s, pageNum, totalPages, meta);

    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: 1.28, w: 12.23, h: 0.64, rectRadius: 0.1,
      fill: { color: theme.surfaceAlt }, line: { color: theme.primary, width: 1 }
    });
    slide.addText(s.headline, {
      x: 0.80, y: 1.28, w: 11.73, h: 0.64,
      fontFace: FONT_ZH, fontSize: 13.5, bold: true, color: theme.isDark ? theme.primary : theme.primaryDark,
      valign: 'middle', margin: 0
    });

    if (s.layout === 'left-summary') {
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.55, y: 2.12, w: 3.65, h: 4.72, rectRadius: 0.14,
        fill: { color: theme.coverBg }, line: { width: 0 }
      });
      slide.addText('价值闭环总览', {
        x: 0.82, y: 2.45, w: 3.1, h: 0.45,
        fontFace: FONT_ZH, fontSize: 18, bold: true, color: theme.coverText
      });
      slide.addText('通过「公司商业回报 × 客户采购刚需 × 用户极简体验」三端共振，构建可持续高毛利系统方案。', {
        x: 0.82, y: 3.05, w: 3.1, h: 1.5,
        fontFace: FONT_ZH, fontSize: 12, color: theme.coverMuted, lineSpacingMultiple: 1.45
      });
      s.items.forEach((item, idx) => {
        const my = 4.75 + idx * 0.62;
        slide.addText(`${item.key}：${item.metric}`, {
          x: 0.82, y: my, w: 3.1, h: 0.48,
          fontFace: FONT_ZH, fontSize: 12.5, bold: true, color: theme.isDark ? theme.primary : 'FDE68A',
          valign: 'middle'
        });
      });
      s.items.forEach((item, idx) => {
        const ry = 2.12 + idx * 1.63;
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 4.42, y: ry, w: 8.36, h: 1.46, rectRadius: 0.12,
          fill: { color: theme.surface }, line: { color: theme.border, width: 1 }
        });
        slide.addShape(pptx.ShapeType.rect, {
          x: 4.42, y: ry, w: 0.12, h: 1.46,
          fill: { color: idx === 1 ? theme.accent : theme.primary }, line: { width: 0 }
        });
        slide.addText(`${item.key}  ·  ${item.tag}`, {
          x: 4.72, y: ry + 0.12, w: 5.2, h: 0.34,
          fontFace: FONT_ZH, fontSize: 14, bold: true, color: theme.text, margin: 0
        });
        slide.addText(item.metric, {
          x: 10.1, y: ry + 0.12, w: 2.45, h: 0.34,
          fontFace: FONT_ZH, fontSize: 12.5, bold: true, color: theme.primary, align: 'right', margin: 0
        });
        slide.addText(item.points.map(p => '• ' + p).join('\n'), {
          x: 4.72, y: ry + 0.48, w: 7.85, h: 0.90,
          fontFace: FONT_ZH, fontSize: 10.5, color: theme.muted, lineSpacingMultiple: 1.25, valign: 'top', margin: 0
        });
      });
      return;
    }

    if (s.layout === 'horizontal-bands') {
      s.items.forEach((item, idx) => {
        const ry = 2.14 + idx * 1.62;
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 0.55, y: ry, w: 12.23, h: 1.44, rectRadius: 0.12,
          fill: { color: theme.surface }, line: { color: theme.border, width: 1 }
        });
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 0.75, y: ry + 0.18, w: 2.55, h: 1.08, rectRadius: 0.10,
          fill: { color: idx === 1 ? theme.accent : theme.primary }, line: { width: 0 }
        });
        slide.addText(item.key, {
          x: 0.85, y: ry + 0.26, w: 2.35, h: 0.38,
          fontFace: FONT_ZH, fontSize: 15, bold: true, color: theme.isDark ? '0B1120' : 'FFFFFF', align: 'center', margin: 0
        });
        slide.addText(item.metric, {
          x: 0.85, y: ry + 0.70, w: 2.35, h: 0.42,
          fontFace: FONT_ZH, fontSize: 13.5, bold: true, color: theme.isDark ? '0F172A' : 'FEF3C7', align: 'center', margin: 0
        });
        slide.addText(item.points.map((p, i) => `${i + 1}. ${p}`).join('\n'), {
          x: 3.55, y: ry + 0.16, w: 8.95, h: 1.12,
          fontFace: FONT_ZH, fontSize: 11.5, color: theme.text, lineSpacingMultiple: 1.32, valign: 'middle', margin: 0
        });
      });
      return;
    }

    const cardW = 3.88;
    const gap = 0.295;
    s.items.forEach((item, idx) => {
      const cx = 0.55 + idx * (cardW + gap);
      const topColor = idx === 0 ? theme.primary : idx === 1 ? theme.accent : theme.primaryDark;
      slide.addShape(pptx.ShapeType.roundRect, {
        x: cx, y: 2.15, w: cardW, h: 4.68, rectRadius: 0.14,
        fill: { color: theme.surface }, line: { color: theme.border, width: 1 }
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: cx, y: 2.15, w: cardW, h: 0.12,
        fill: { color: topColor }, line: { width: 0 }
      });
      slide.addText(`0${idx + 1}  ${item.tag}`, {
        x: cx + 0.24, y: 2.42, w: cardW - 0.48, h: 0.30,
        fontFace: FONT_ZH, fontSize: 10.5, bold: true, color: theme.muted, margin: 0
      });
      slide.addText(item.key, {
        x: cx + 0.24, y: 2.74, w: cardW - 0.48, h: 0.46,
        fontFace: FONT_ZH, fontSize: 20, bold: true, color: theme.text, margin: 0
      });
      slide.addShape(pptx.ShapeType.roundRect, {
        x: cx + 0.24, y: 3.30, w: cardW - 0.48, h: 0.60, rectRadius: 0.10,
        fill: { color: theme.surfaceAlt }, line: { width: 0 }
      });
      slide.addText(item.metric, {
        x: cx + 0.36, y: 3.30, w: cardW - 0.72, h: 0.60,
        fontFace: FONT_ZH, fontSize: 15, bold: true, color: topColor, valign: 'middle', margin: 0
      });
      const runs = [];
      item.points.forEach((pt, pIdx) => {
        runs.push({ text: '▸ ', options: { bold: true, color: topColor, fontSize: 11.5 } });
        runs.push({ text: pt + (pIdx < item.points.length - 1 ? '\n\n' : ''), options: { color: theme.text, fontSize: 11.5 } });
      });
      slide.addText(runs, {
        x: cx + 0.24, y: 4.08, w: cardW - 0.48, h: 2.55,
        fontFace: FONT_ZH, valign: 'top', lineSpacingMultiple: 1.28, margin: 0
      });
    });
  }

  function renderSwotSlide(pptx, theme, s, pageNum, totalPages, meta) {
    const slide = pptx.addSlide();
    addChrome(pptx, slide, theme, s, pageNum, totalPages, meta);
    const badgeColors = [
      { bg: theme.semantic.blueBg, fg: theme.semantic.blueText, bar: theme.primary },
      { bg: theme.semantic.amberBg, fg: theme.semantic.amberText, bar: 'D97706' },
      { bg: theme.semantic.greenBg, fg: theme.semantic.greenText, bar: '059669' },
      { bg: theme.semantic.redBg, fg: theme.semantic.redText, bar: 'DC2626' }
    ];
    const boxW = 5.96, boxH = 2.34;
    s.quadrants.forEach((q, idx) => {
      const col = idx % 2, row = Math.floor(idx / 2);
      const x = 0.55 + col * (boxW + 0.31), y = 1.28 + row * (boxH + 0.22);
      const bc = badgeColors[idx];
      slide.addShape(pptx.ShapeType.roundRect, {
        x, y, w: boxW, h: boxH, rectRadius: 0.12,
        fill: { color: theme.surface }, line: { color: theme.border, width: 1 }
      });
      slide.addShape(pptx.ShapeType.roundRect, {
        x: x + 0.20, y: y + 0.18, w: 0.54, h: 0.54, rectRadius: 0.10,
        fill: { color: bc.bg }, line: { color: bc.bar, width: 1 }
      });
      slide.addText(q.code, {
        x: x + 0.20, y: y + 0.18, w: 0.54, h: 0.54,
        fontFace: FONT_ZH, fontSize: 20, bold: true, color: bc.fg, align: 'center', valign: 'middle', margin: 0
      });
      slide.addText(q.name, {
        x: x + 0.88, y: y + 0.22, w: boxW - 1.1, h: 0.44,
        fontFace: FONT_ZH, fontSize: 15, bold: true, color: theme.text, valign: 'middle', margin: 0
      });
      slide.addText(q.points.map(p => '• ' + p).join('\n'), {
        x: x + 0.24, y: y + 0.84, w: boxW - 0.48, h: boxH - 0.96,
        fontFace: FONT_ZH, fontSize: 11, color: theme.muted, lineSpacingMultiple: 1.35, valign: 'top', margin: 0
      });
    });
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: 6.32, w: 12.23, h: 0.58, rectRadius: 0.10,
      fill: { color: theme.coverBg }, line: { width: 0 }
    });
    slide.addText(s.conclusion, {
      x: 0.80, y: 6.32, w: 11.73, h: 0.58,
      fontFace: FONT_ZH, fontSize: 12, bold: true, color: theme.coverText, valign: 'middle', margin: 0
    });
  }

  function renderEcosystemSlide(pptx, theme, s, pageNum, totalPages, meta) {
    const slide = pptx.addSlide();
    addChrome(pptx, slide, theme, s, pageNum, totalPages, meta);
    const leftAxisW = 1.18, startX = 0.55 + leftAxisW + 0.14;
    const colW = (12.23 - leftAxisW - 0.14 - 0.16 * 3) / 4;
    const hdrY = 1.28, hdrH = 0.46;

    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: hdrY, w: leftAxisW, h: hdrH, rectRadius: 0.08,
      fill: { color: theme.surfaceAlt }, line: { color: theme.border, width: 0.75 }
    });
    slide.addText('定位 \\ 行业', {
      x: 0.55, y: hdrY, w: leftAxisW, h: hdrH,
      fontFace: FONT_ZH, fontSize: 10.5, bold: true, color: theme.muted, align: 'center', valign: 'middle', margin: 0
    });
    s.industries.forEach((ind, cIdx) => {
      const cx = startX + cIdx * (colW + 0.16);
      slide.addShape(pptx.ShapeType.roundRect, {
        x: cx, y: hdrY, w: colW, h: hdrH, rectRadius: 0.08,
        fill: { color: theme.tableHeaderBg }, line: { width: 0 }
      });
      slide.addText(ind, {
        x: cx, y: hdrY, w: colW, h: hdrH,
        fontFace: FONT_ZH, fontSize: 12.5, bold: true, color: theme.tableHeaderText, align: 'center', valign: 'middle', margin: 0
      });
    });

    const rowH = 1.58, rowGap = 0.16;
    const tierStyles = [
      { bg: theme.primary, text: theme.isDark ? '0B1120' : 'FFFFFF' },
      { bg: theme.accent, text: '0F172A' },
      { bg: theme.surfaceAlt, text: theme.text }
    ];
    s.tiers.forEach((tier, rIdx) => {
      const ry = hdrY + hdrH + 0.16 + rIdx * (rowH + rowGap);
      const ts = tierStyles[rIdx];
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.55, y: ry, w: leftAxisW, h: rowH, rectRadius: 0.10,
        fill: { color: ts.bg }, line: { color: theme.border, width: rIdx === 2 ? 1 : 0 }
      });
      slide.addText(tier, {
        x: 0.55, y: ry, w: leftAxisW, h: rowH,
        fontFace: FONT_ZH, fontSize: 12.5, bold: true, color: ts.text, align: 'center', valign: 'middle', margin: 0
      });
      s.industries.forEach((_, cIdx) => {
        const cx = startX + cIdx * (colW + 0.16);
        const cell = s.cells[`${rIdx}-${cIdx}`] || { name: '-', price: '-', form: '-', feat: '-' };
        slide.addShape(pptx.ShapeType.roundRect, {
          x: cx, y: ry, w: colW, h: rowH, rectRadius: 0.10,
          fill: { color: theme.surface }, line: { color: theme.border, width: 0.9 }
        });
        slide.addText(cell.name, {
          x: cx + 0.12, y: ry + 0.10, w: colW - 0.24, h: 0.32,
          fontFace: FONT_ZH, fontSize: 11.5, bold: true, color: theme.text, margin: 0
        });
        slide.addShape(pptx.ShapeType.roundRect, {
          x: cx + 0.12, y: ry + 0.44, w: 1.28, h: 0.26, rectRadius: 0.08,
          fill: { color: theme.surfaceAlt }, line: { width: 0 }
        });
        slide.addText(cell.price, {
          x: cx + 0.12, y: ry + 0.44, w: 1.28, h: 0.26,
          fontFace: FONT_ZH, fontSize: 9.5, bold: true, color: theme.primary, align: 'center', valign: 'middle', margin: 0
        });
        slide.addText(`形态：${cell.form}\n核心：${cell.feat}`, {
          x: cx + 0.12, y: ry + 0.76, w: colW - 0.24, h: 0.74,
          fontFace: FONT_ZH, fontSize: 9.2, color: theme.muted, lineSpacingMultiple: 1.25, valign: 'top', margin: 0
        });
      });
    });
  }

  function renderAiPlanSlide(pptx, theme, s, pageNum, totalPages, meta) {
    const slide = pptx.addSlide();
    addChrome(pptx, slide, theme, s, pageNum, totalPages, meta);

    if (s.layout === 'numbered-cards') {
      // 版式 B（萃取自人大无纸化 S29）：编号 2x2 现代卡片 + 底部原则栏
      const cardW = 5.96, cardH = 2.30;
      s.rows.slice(0, 4).forEach((row, idx) => {
        const col = idx % 2, r = Math.floor(idx / 2);
        const x = 0.55 + col * (cardW + 0.31), y = 1.28 + r * (cardH + 0.22);
        const accentColor = idx % 2 === 0 ? theme.primary : theme.accent;

        slide.addShape(pptx.ShapeType.roundRect, {
          x, y, w: cardW, h: cardH, rectRadius: 0.14,
          fill: { color: theme.surface }, line: { color: theme.border, width: 1 }
        });
        // 左上角大号数字徽标
        slide.addShape(pptx.ShapeType.roundRect, {
          x: x + 0.20, y: y + 0.18, w: 0.56, h: 0.50, rectRadius: 0.10,
          fill: { color: accentColor }, line: { width: 0 }
        });
        slide.addText(`0${idx + 1}`, {
          x: x + 0.20, y: y + 0.18, w: 0.56, h: 0.50,
          fontFace: FONT_ZH, fontSize: 16, bold: true, color: theme.isDark ? '0B1120' : 'FFFFFF',
          align: 'center', valign: 'middle', margin: 0
        });
        slide.addText(row[0], {
          x: x + 0.88, y: y + 0.20, w: cardW - 1.1, h: 0.44,
          fontFace: FONT_ZH, fontSize: 14.5, bold: true, color: theme.text, valign: 'middle', margin: 0
        });
        slide.addText(`智能体方式：${row[1]}\n解决痛点：${row[2]}`, {
          x: x + 0.22, y: y + 0.78, w: cardW - 0.44, h: 0.86,
          fontFace: FONT_ZH, fontSize: 10, color: theme.muted, lineSpacingMultiple: 1.28, valign: 'top', margin: 0
        });
        // 量化指标底条
        slide.addShape(pptx.ShapeType.roundRect, {
          x: x + 0.20, y: y + 1.72, w: cardW - 0.40, h: 0.44, rectRadius: 0.08,
          fill: { color: theme.surfaceAlt }, line: { width: 0 }
        });
        slide.addText(`量化效果：${row[3]}`, {
          x: x + 0.32, y: y + 1.72, w: cardW - 0.64, h: 0.44,
          fontFace: FONT_ZH, fontSize: 9.8, bold: true, color: theme.primary, valign: 'middle', margin: 0
        });
      });

      // 底部原则紧凑条
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.55, y: 6.28, w: 12.23, h: 0.58, rectRadius: 0.10,
        fill: { color: theme.coverBg }, line: { width: 0 }
      });
      slide.addText(
        'AI 落地原则：  ' + s.principles.map((p, i) => `①②③`[i] + ` ${p.title}（${p.desc}）`).join('   |   '),
        {
          x: 0.75, y: 6.28, w: 11.83, h: 0.58,
          fontFace: FONT_ZH, fontSize: 9.8, color: theme.coverText, valign: 'middle', margin: 0
        }
      );
      return;
    }

    // 版式 A：标准 4 列原生表格版
    const pW = (12.23 - 0.24 * 2) / 3;
    s.principles.forEach((pr, idx) => {
      const px = 0.55 + idx * (pW + 0.24);
      slide.addShape(pptx.ShapeType.roundRect, {
        x: px, y: 1.26, w: pW, h: 0.86, rectRadius: 0.10,
        fill: { color: theme.surfaceAlt }, line: { color: theme.border, width: 0.75 }
      });
      slide.addText(`${idx + 1}. ${pr.title}`, {
        x: px + 0.16, y: 1.32, w: pW - 0.32, h: 0.28,
        fontFace: FONT_ZH, fontSize: 11.5, bold: true, color: theme.primary, margin: 0
      });
      slide.addText(pr.desc, {
        x: px + 0.16, y: 1.62, w: pW - 0.32, h: 0.44,
        fontFace: FONT_ZH, fontSize: 9.5, color: theme.muted, valign: 'top', margin: 0
      });
    });

    const totalW = 12.23;
    const weightSum = s.colWeights.reduce((a, b) => a + b, 0);
    const colW = s.colWeights.map(w => +(totalW * w / weightSum).toFixed(2));
    const headerRow = s.columns.map(col => ({
      text: col,
      options: {
        bold: true, fontFace: FONT_ZH, fontSize: 11,
        color: theme.tableHeaderText, fill: { color: theme.tableHeaderBg },
        align: 'left', valign: 'middle', margin: [6, 8, 6, 8]
      }
    }));
    const bodyRows = s.rows.map((row, rIdx) => {
      const rowBg = rIdx % 2 === 1 ? theme.tableStripe : theme.surface;
      return row.map((cellText, cIdx) => ({
        text: cellText,
        options: {
          bold: cIdx === 0, fontFace: FONT_ZH, fontSize: 10,
          color: cIdx === 3 ? theme.primary : theme.text,
          fill: { color: rowBg }, align: 'left', valign: 'middle', margin: [6, 8, 6, 8]
        }
      }));
    });
    slide.addTable([headerRow, ...bodyRows], {
      x: 0.55, y: 2.30, w: totalW, colW,
      border: { type: 'solid', pt: 0.75, color: theme.border },
      rowH: [0.46, ...s.rows.map(() => 1.02)]
    });
  }

  function renderPagedTableSlides(pptx, theme, s, startPageNum, totalPages, meta) {
    const chunkSize = Math.max(1, s.maxRowsPerSlide || 5);
    const chunks = [];
    for (let i = 0; i < s.rows.length; i += chunkSize) chunks.push(s.rows.slice(i, i + chunkSize));
    if (!chunks.length) chunks.push([]);

    const totalW = 12.23;
    const weightSum = s.colWeights.reduce((a, b) => a + b, 0);
    const colW = s.colWeights.map(w => +(totalW * w / weightSum).toFixed(2));

    chunks.forEach((chunk, chunkIdx) => {
      const slide = pptx.addSlide();
      const pageTitle = chunks.length > 1 ? `${s.title}（${chunkIdx + 1}/${chunks.length}）` : s.title;
      addChrome(pptx, slide, theme, { ...s, title: pageTitle }, startPageNum + chunkIdx, totalPages, meta);

      const headerRow = s.columns.map(col => ({
        text: col,
        options: {
          bold: true, fontFace: FONT_ZH, fontSize: 11,
          color: theme.tableHeaderText, fill: { color: theme.tableHeaderBg },
          align: 'center', valign: 'middle', margin: [6, 8, 6, 8]
        }
      }));
      const bodyRows = chunk.map((row, rIdx) => {
        const rowBg = rIdx % 2 === 1 ? theme.tableStripe : theme.surface;
        return row.map((cellText, cIdx) => {
          let cellFill = rowBg, cellColor = theme.text, isBold = cIdx === 0;
          if (cIdx === 3) {
            isBold = true;
            if (cellText.startsWith('是')) { cellFill = theme.semantic.greenBg; cellColor = theme.semantic.greenText; }
            else { cellFill = theme.semantic.amberBg; cellColor = theme.semantic.amberText; }
          } else if (cIdx === 4 && cellText === '高') { isBold = true; cellColor = theme.semantic.redText; }
          return {
            text: cellText,
            options: {
              bold: isBold, fontFace: FONT_ZH, fontSize: 10.5,
              color: cellColor, fill: { color: cellFill },
              align: cIdx === 0 ? 'left' : 'center', valign: 'middle', margin: [6, 8, 6, 8]
            }
          };
        });
      });

      slide.addTable([headerRow, ...bodyRows], {
        x: 0.55, y: 1.38, w: totalW, colW,
        border: { type: 'solid', pt: 0.75, color: theme.border },
        rowH: [0.50, ...chunk.map(() => 0.86)]
      });
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.55, y: 6.32, w: 12.23, h: 0.52, rectRadius: 0.08,
        fill: { color: theme.surfaceAlt }, line: { color: theme.border, width: 0.75 }
      });
      slide.addText(
        `共 ${s.rows.length} 项资质记录 · 已按每页最多 ${chunkSize} 行自动分页并重复表头 · 在 WPS 中可直接增删行或调整列宽`,
        { x: 0.75, y: 6.32, w: 11.83, h: 0.52, fontFace: FONT_ZH, fontSize: 10, color: theme.muted, valign: 'middle', margin: 0 }
      );
    });
    return chunks.length;
  }

  function renderMarketingSlide(pptx, theme, s, pageNum, totalPages, meta) {
    const slide = pptx.addSlide();
    addChrome(pptx, slide, theme, s, pageNum, totalPages, meta);

    const totalW = 12.23;
    const weightSum = s.colWeights.reduce((a, b) => a + b, 0);
    const buildTable = (x, y, w, rowHBody) => {
      const colW = s.colWeights.map(wt => +(w * wt / weightSum).toFixed(2));
      const hdr = s.columns.map(c => ({
        text: c,
        options: { bold: true, fontFace: FONT_ZH, fontSize: 10.5, color: theme.tableHeaderText, fill: { color: theme.tableHeaderBg }, align: 'left', valign: 'middle', margin: [5, 8, 5, 8] }
      }));
      const body = s.rows.map((r, ri) => r.map((cell, ci) => ({
        text: cell,
        options: { bold: ci === 0 || ci === 1, fontFace: FONT_ZH, fontSize: 10, color: ci === 1 ? theme.primary : theme.text, fill: { color: ri % 2 ? theme.tableStripe : theme.surface }, align: 'left', valign: 'middle', margin: [5, 8, 5, 8] }
      })));
      slide.addTable([hdr, ...body], { x, y, w, colW, border: { type: 'solid', pt: 0.75, color: theme.border }, rowH: [0.42, ...s.rows.map(() => rowHBody)] });
    };

    if (s.layout === 'kpi-top-table') {
      // 版式 B：顶部 4 枚 KPI 卡 + 下方全宽大表
      const cards = [
        { k: '三年累计营销目标', v: s.heroAmount, sub: s.heroVolume, hi: true },
        ...s.yearly.map(y => ({ k: y.year, v: y.amount, sub: `${y.sets} · ${y.focus}`, hi: false }))
      ];
      const cw = (totalW - 0.20 * 3) / 4;
      cards.forEach((c, idx) => {
        const cx = 0.55 + idx * (cw + 0.20);
        slide.addShape(pptx.ShapeType.roundRect, {
          x: cx, y: 1.32, w: cw, h: 1.62, rectRadius: 0.12,
          fill: { color: c.hi ? theme.coverBg : theme.surface },
          line: { color: c.hi ? theme.coverBg : theme.border, width: 1 }
        });
        slide.addText(c.k, { x: cx + 0.16, y: 1.46, w: cw - 0.32, h: 0.30, fontFace: FONT_ZH, fontSize: 10, bold: true, color: c.hi ? theme.coverMuted : theme.muted, margin: 0 });
        slide.addText(c.v, { x: cx + 0.16, y: 1.80, w: cw - 0.32, h: 0.50, fontFace: FONT_ZH, fontSize: 21, bold: true, color: c.hi ? (theme.isDark ? theme.primary : 'FDE68A') : theme.primary, margin: 0 });
        slide.addText(c.sub, { x: cx + 0.16, y: 2.36, w: cw - 0.32, h: 0.44, fontFace: FONT_ZH, fontSize: 9.2, color: c.hi ? theme.coverText : theme.text, margin: 0 });
      });
      buildTable(0.55, 3.22, totalW, 0.96);
      return;
    }

    // 版式 A（默认，萃取自人大 S36）：左侧超大数字目标卡 + 右侧三年递增阶梯 + 下方拆解原生表
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: 1.30, w: 4.15, h: 2.48, rectRadius: 0.14,
      fill: { color: theme.coverBg }, line: { width: 0 }
    });
    slide.addText('三年累计营销目标', { x: 0.80, y: 1.48, w: 3.65, h: 0.30, fontFace: FONT_ZH, fontSize: 11, color: theme.coverMuted, margin: 0 });
    slide.addText(s.heroAmount, { x: 0.80, y: 1.82, w: 3.65, h: 0.68, fontFace: FONT_ZH, fontSize: 34, bold: true, color: theme.isDark ? theme.primary : 'FDE68A', margin: 0 });
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.80, y: 2.58, w: 2.35, h: 0.36, rectRadius: 0.10,
      fill: { color: theme.primary }, line: { width: 0 }
    });
    slide.addText(s.heroVolume, { x: 0.80, y: 2.58, w: 2.35, h: 0.36, fontFace: FONT_ZH, fontSize: 11, bold: true, color: theme.isDark ? '0B1120' : 'FFFFFF', align: 'center', valign: 'middle', margin: 0 });
    slide.addText(s.heroNote, { x: 0.80, y: 3.06, w: 3.65, h: 0.56, fontFace: FONT_ZH, fontSize: 9.5, color: theme.coverMuted, margin: 0 });

    // 右侧三年递增阶梯卡
    const yw = (7.80 - 0.20 * 2) / 3;
    s.yearly.forEach((y, idx) => {
      const yx = 4.98 + idx * (yw + 0.20);
      slide.addShape(pptx.ShapeType.roundRect, {
        x: yx, y: 1.30, w: yw, h: 2.48, rectRadius: 0.12,
        fill: { color: theme.surface }, line: { color: theme.border, width: 1 }
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: yx, y: 1.30, w: yw, h: 0.10,
        fill: { color: theme.chartColors[idx % theme.chartColors.length] }, line: { width: 0 }
      });
      slide.addText(y.year, { x: yx + 0.16, y: 1.52, w: yw - 0.32, h: 0.32, fontFace: FONT_ZH, fontSize: 10.5, bold: true, color: theme.muted, margin: 0 });
      slide.addText(y.amount, { x: yx + 0.16, y: 1.92, w: yw - 0.32, h: 0.52, fontFace: FONT_ZH, fontSize: 24, bold: true, color: theme.primary, margin: 0 });
      slide.addText(y.sets, { x: yx + 0.16, y: 2.48, w: yw - 0.32, h: 0.32, fontFace: FONT_ZH, fontSize: 12, bold: true, color: theme.text, margin: 0 });
      slide.addText(y.focus, { x: yx + 0.16, y: 2.88, w: yw - 0.32, h: 0.72, fontFace: FONT_ZH, fontSize: 9.8, color: theme.muted, margin: 0 });
    });

    buildTable(0.55, 4.02, totalW, 0.76);
  }

  function renderManpowerSlide(pptx, theme, s, pageNum, totalPages, meta) {
    const slide = pptx.addSlide();
    addChrome(pptx, slide, theme, s, pageNum, totalPages, meta);

    // 顶部 4 枚人力总计条
    const kw = (12.23 - 0.20 * 3) / 4;
    s.summaryKpis.forEach((k, idx) => {
      const kx = 0.55 + idx * (kw + 0.20);
      slide.addShape(pptx.ShapeType.roundRect, {
        x: kx, y: 1.26, w: kw, h: 0.86, rectRadius: 0.10,
        fill: { color: idx === 2 ? theme.coverBg : theme.surfaceAlt },
        line: { color: idx === 2 ? theme.coverBg : theme.border, width: 0.8 }
      });
      slide.addText(k.label, { x: kx + 0.16, y: 1.34, w: kw - 0.32, h: 0.26, fontFace: FONT_ZH, fontSize: 9.8, color: idx === 2 ? theme.coverMuted : theme.muted, margin: 0 });
      slide.addText(k.value, { x: kx + 0.16, y: 1.62, w: kw - 0.32, h: 0.42, fontFace: FONT_ZH, fontSize: 16.5, bold: true, color: idx === 2 ? (theme.isDark ? theme.primary : 'FDE68A') : theme.primary, margin: 0 });
    });

    const makeSubTable = (x, y, w, title, cols, rows, rowH) => {
      slide.addText(title, { x, y, w, h: 0.32, fontFace: FONT_ZH, fontSize: 12, bold: true, color: theme.text, margin: 0 });
      const colW = [w * 0.36, w * 0.28, w * 0.20, w * 0.16].map(v => +v.toFixed(2));
      const hdr = cols.map(c => ({
        text: c,
        options: { bold: true, fontFace: FONT_ZH, fontSize: 10, color: theme.tableHeaderText, fill: { color: theme.tableHeaderBg }, align: 'center', valign: 'middle', margin: [4, 6, 4, 6] }
      }));
      const body = rows.map((r, ri) => r.map((cell, ci) => ({
        text: cell,
        options: { bold: ci === 0 || ci === 2, fontFace: FONT_ZH, fontSize: 10, color: ci === 2 ? theme.primary : theme.text, fill: { color: ri % 2 ? theme.tableStripe : theme.surface }, align: ci === 0 ? 'left' : 'center', valign: 'middle', margin: [4, 6, 4, 6] }
      })));
      slide.addTable([hdr, ...body], { x, y: y + 0.36, w, colW, border: { type: 'solid', pt: 0.75, color: theme.border }, rowH: [0.40, ...rows.map(() => rowH)] });
    };

    if (s.layout === 'stacked-stage-tables') {
      makeSubTable(0.55, 2.26, 12.23, s.leftTableTitle, s.leftColumns, s.leftRows, 0.38);
      makeSubTable(0.55, 4.72, 12.23, s.rightTableTitle, s.rightColumns, s.rightRows, 0.38);
    } else {
      // 默认左右双表并排
      makeSubTable(0.55, 2.34, 6.20, s.leftTableTitle, s.leftColumns, s.leftRows, 0.62);
      makeSubTable(7.00, 2.34, 5.78, s.rightTableTitle, s.rightColumns, s.rightRows, 0.62);
      // 右下角补充口径说明卡
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 7.00, y: 5.06, w: 5.78, h: 1.24, rectRadius: 0.10,
        fill: { color: theme.surfaceAlt }, line: { color: theme.border, width: 0.8 }
      });
      slide.addText('核算口径与排期说明', { x: 7.20, y: 5.18, w: 5.38, h: 0.30, fontFace: FONT_ZH, fontSize: 11, bold: true, color: theme.primary, margin: 0 });
      slide.addText(s.footnote, { x: 7.20, y: 5.52, w: 5.38, h: 0.68, fontFace: FONT_ZH, fontSize: 10, color: theme.muted, lineSpacingMultiple: 1.3, margin: 0 });
    }
  }

  function renderCostSlide(pptx, theme, s, pageNum, totalPages, meta) {
    const slide = pptx.addSlide();
    addChrome(pptx, slide, theme, s, pageNum, totalPages, meta);

    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: 1.32, w: 4.55, h: 1.48, rectRadius: 0.14,
      fill: { color: theme.coverBg }, line: { width: 0 }
    });
    slide.addText('研发预估总成本（一期开发 + 首年持续）', {
      x: 0.80, y: 1.50, w: 4.05, h: 0.34,
      fontFace: FONT_ZH, fontSize: 11, color: theme.coverMuted, margin: 0
    });
    slide.addText(s.totalCost, {
      x: 0.80, y: 1.88, w: 4.05, h: 0.72,
      fontFace: FONT_ZH, fontSize: 32, bold: true, color: theme.isDark ? theme.primary : 'FDE68A', margin: 0
    });
    s.kpis.forEach((kpi, idx) => {
      const ky = 2.98 + idx * 1.32;
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.55, y: ky, w: 4.55, h: 1.14, rectRadius: 0.12,
        fill: { color: theme.surface }, line: { color: theme.border, width: 1 }
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: 0.55, y: ky, w: 0.10, h: 1.14,
        fill: { color: theme.chartColors[idx % theme.chartColors.length] }, line: { width: 0 }
      });
      slide.addText(kpi.label, { x: 0.80, y: ky + 0.14, w: 2.55, h: 0.32, fontFace: FONT_ZH, fontSize: 11, bold: true, color: theme.muted, margin: 0 });
      slide.addText(kpi.value, { x: 3.35, y: ky + 0.12, w: 1.55, h: 0.38, fontFace: FONT_ZH, fontSize: 16, bold: true, color: theme.primary, align: 'right', margin: 0 });
      slide.addText(kpi.sub, { x: 0.80, y: ky + 0.58, w: 4.10, h: 0.40, fontFace: FONT_ZH, fontSize: 10, color: theme.text, margin: 0 });
    });

    slide.addShape(pptx.ShapeType.roundRect, {
      x: 5.38, y: 1.32, w: 7.40, h: 5.44, rectRadius: 0.14,
      fill: { color: theme.surface }, line: { color: theme.border, width: 1 }
    });
    slide.addText(s.chartTitle, { x: 5.65, y: 1.50, w: 6.85, h: 0.40, fontFace: FONT_ZH, fontSize: 14.5, bold: true, color: theme.text, margin: 0 });
    slide.addText('原生 OOXML 图表：在 WPS 中双击此图表可直接编辑数据表与样式', { x: 5.65, y: 1.88, w: 6.85, h: 0.28, fontFace: FONT_ZH, fontSize: 9.5, color: theme.muted, margin: 0 });

    slide.addChart(
      pptx.ChartType.bar,
      [{ name: '投入金额（万元）', labels: s.chartLabels, values: s.chartValues }],
      {
        x: 5.60, y: 2.24, w: 6.96, h: 4.30,
        barDir: 'col', barGrouping: 'clustered',
        chartColors: [theme.primary],
        showLegend: false, showValue: true,
        dataLabelPosition: 'outEnd', dataLabelColor: theme.text, dataLabelFontSize: 10,
        catAxisLabelColor: theme.muted, catAxisLabelFontSize: 10,
        valAxisLabelColor: theme.muted, valAxisLabelFontSize: 9.5,
        valGridLine: { color: theme.border, style: 'dash', size: 0.5 },
        catGridLine: { style: 'none' },
        plotArea: { fill: { color: theme.surface } }
      }
    );
  }

  function countExportPages(project) {
    let total = 0;
    for (const s of project.slides) {
      if (!s.enabled) continue;
      if (s.kind === 'table-paged') {
        total += Math.max(1, Math.ceil((s.rows || []).length / Math.max(1, s.maxRowsPerSlide || 5)));
      } else {
        total += 1;
      }
    }
    return total;
  }

  function buildPresentation(PptxGenJS, project, themeOrId) {
    const theme = (typeof themeOrId === 'object' && themeOrId) ? themeOrId : (THEMES[themeOrId] || THEMES.techBlue);
    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE';
    pptx.author = project.meta.department || '研发产品企划部';
    pptx.company = '企划设计平台 V2.0';
    pptx.title = project.meta.title;

    const totalPages = countExportPages(project);
    let pageNum = 0;

    for (const s of project.slides) {
      if (!s.enabled) continue;
      if (s.id === 'cover') { pageNum += 1; renderCoverSlide(pptx, theme, project.meta); }
      else if (s.id === 'value') { pageNum += 1; renderValueSlide(pptx, theme, s, pageNum, totalPages, project.meta); }
      else if (s.id === 'swot') { pageNum += 1; renderSwotSlide(pptx, theme, s, pageNum, totalPages, project.meta); }
      else if (s.id === 'ecosystem') { pageNum += 1; renderEcosystemSlide(pptx, theme, s, pageNum, totalPages, project.meta); }
      else if (s.id === 'ai-plan') { pageNum += 1; renderAiPlanSlide(pptx, theme, s, pageNum, totalPages, project.meta); }
      else if (s.id === 'certs') { pageNum += renderPagedTableSlides(pptx, theme, s, pageNum + 1, totalPages, project.meta); }
      else if (s.id === 'marketing') { pageNum += 1; renderMarketingSlide(pptx, theme, s, pageNum, totalPages, project.meta); }
      else if (s.id === 'manpower') { pageNum += 1; renderManpowerSlide(pptx, theme, s, pageNum, totalPages, project.meta); }
      else if (s.id === 'cost') { pageNum += 1; renderCostSlide(pptx, theme, s, pageNum, totalPages, project.meta); }
    }
    return { pptx, theme, totalPages };
  }

  return { THEMES, createDefaultProject, countExportPages, buildPresentation };
});
