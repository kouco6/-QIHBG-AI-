/**
 * Built-in 42 enterprise planning vector icons (24x24 clean stroke paths)
 * with instant Retina 256x256 PNG rendering in active theme accent colors
 * for both Visual Calibration Studio preview and native OOXML .pptx embedding.
 */

export type BusinessIconCategory = 'tech' | 'business' | 'scene' | 'delivery'

export type BusinessIconBadgeStyle = 'plain' | 'soft-circle' | 'solid-circle'

export type BusinessIconDef = {
  id: string
  label: string
  category: BusinessIconCategory
  keywords: string[]
  /** SVG inner elements on viewBox="0 0 24 24" using currentColor stroke */
  paths: string
}

export const BUSINESS_ICON_CATEGORIES: { id: 'all' | BusinessIconCategory; label: string }[] = [
  { id: 'all', label: '全部 (42)' },
  { id: 'tech', label: 'AI 与技术' },
  { id: 'business', label: '业务与目标' },
  { id: 'scene', label: '用户与场景' },
  { id: 'delivery', label: '运维与交付' },
]

export const BUSINESS_ICONS: BusinessIconDef[] = [
  // ---------- AI 与技术 (11) ----------
  {
    id: 'ai-sparkles',
    label: 'AI 智慧',
    category: 'tech',
    keywords: ['ai', '智能', '算法', '大模型', '亮点'],
    paths: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/>',
  },
  {
    id: 'cpu-chip',
    label: '核心芯片',
    category: 'tech',
    keywords: ['cpu', '算力', '芯片', '硬件', '技术'],
    paths: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  },
  {
    id: 'cloud-platform',
    label: '云端平台',
    category: 'tech',
    keywords: ['云', '平台', 'saas', '架构', '部署'],
    paths: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  },
  {
    id: 'database',
    label: '数据底座',
    category: 'tech',
    keywords: ['数据库', '数据', '存储', '中台'],
    paths: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/>',
  },
  {
    id: 'layers-arch',
    label: '架构分层',
    category: 'tech',
    keywords: ['架构', '体系', '分层', '系统', '模块'],
    paths: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 12 12 17 22 12"/><polyline points="2 17 12 22 22 17"/>',
  },
  {
    id: 'network-nodes',
    label: '万物互联',
    category: 'tech',
    keywords: ['网络', '连接', '生态', '协同', '物联网'],
    paths: '<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M10.7 7.2L6.3 15.8M13.3 7.2l4.4 8.6M7.5 18h9"/>',
  },
  {
    id: 'code-dev',
    label: '研发代码',
    category: 'tech',
    keywords: ['开发', '软件', '接口', 'api', '代码'],
    paths: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/><line x1="14" y1="4" x2="10" y2="20"/>',
  },
  {
    id: 'shield-sec',
    label: '安全可控',
    category: 'tech',
    keywords: ['安全', '保密', '国产化', '合规', '防护'],
    paths: '<path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-4z"/><polyline points="9 12 11 14 15 10"/>',
  },
  {
    id: 'zap-perf',
    label: '极速性能',
    category: 'tech',
    keywords: ['性能', '高速', '高效', '低延迟', '稳定'],
    paths: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  },
  {
    id: 'signal-wifi',
    label: '无线通信',
    category: 'tech',
    keywords: ['无线', '信号', '5g', '传输', '低延时'],
    paths: '<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="20" r="1"/>',
  },
  {
    id: 'lock-privacy',
    label: '权限加密',
    category: 'tech',
    keywords: ['加密', '隐私', '权限', '控标', '涉密'],
    paths: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/><circle cx="12" cy="16" r="1"/>',
  },

  // ---------- 业务与目标 (11) ----------
  {
    id: 'target-goal',
    label: '战略目标',
    category: 'business',
    keywords: ['目标', '定位', '聚焦', '战略', '规划'],
    paths: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  },
  {
    id: 'trend-up',
    label: '增长趋势',
    category: 'business',
    keywords: ['增长', '市场', '规模', '趋势', '营收'],
    paths: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
  },
  {
    id: 'bar-chart',
    label: '数据指标',
    category: 'business',
    keywords: ['指标', '统计', '分析', '对标', '数据'],
    paths: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/><line x1="3" y1="20" x2="21" y2="20"/>',
  },
  {
    id: 'pie-share',
    label: '市场份额',
    category: 'business',
    keywords: ['份额', '占比', '结构', '成本', '分布'],
    paths: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
  },
  {
    id: 'lightbulb-idea',
    label: '核心理念',
    category: 'business',
    keywords: ['理念', '创新', '方案', '亮点', '需求'],
    paths: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.74V17h8v-2.26A7 7 0 0 0 12 2z"/>',
  },
  {
    id: 'award-cert',
    label: '资质认证',
    category: 'business',
    keywords: ['资质', '证书', '荣誉', '标准', '权威'],
    paths: '<circle cx="12" cy="8" r="6"/><path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11"/>',
  },
  {
    id: 'diamond-value',
    label: '核心价值',
    category: 'business',
    keywords: ['价值', '高端', '优势', '精品', '旗舰'],
    paths: '<polygon points="6 3 18 3 22 9 12 22 2 9 6 3"/><line x1="2" y1="9" x2="22" y2="9"/><polyline points="12 22 8 9 12 3 16 9 12 22"/>',
  },
  {
    id: 'wallet-cost',
    label: '成本投入',
    category: 'business',
    keywords: ['成本', '预算', '价格', 'roi', '投入产出'],
    paths: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M16 12h4"/><circle cx="16" cy="12" r="1"/>',
  },
  {
    id: 'compass-dir',
    label: '行业洞察',
    category: 'business',
    keywords: ['方向', '政策', '洞察', '战略', '导航'],
    paths: '<circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
  },
  {
    id: 'scale-compare',
    label: '竞品对标',
    category: 'business',
    keywords: ['对标', '竞品', '评估', '对比', '平衡'],
    paths: '<line x1="12" y1="3" x2="12" y2="21"/><line x1="5" y1="7" x2="19" y2="7"/><path d="M5 7l-3 7h6l-3-7zM19 7l-3 7h6l-3-7z"/><line x1="8" y1="21" x2="16" y2="21"/>',
  },
  {
    id: 'flag-milestone',
    label: '关键里程碑',
    category: 'business',
    keywords: ['里程碑', '节点', '阶段', '营销', '胜利'],
    paths: '<path d="M4 22V4"/><path d="M4 4h14l-3 5 3 5H4"/>',
  },

  // ---------- 用户与场景 (10) ----------
  {
    id: 'users-team',
    label: '团队与客户',
    category: 'scene',
    keywords: ['用户', '团队', '人员', '客户', '人力'],
    paths: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  },
  {
    id: 'building-gov',
    label: '政企园区',
    category: 'scene',
    keywords: ['政府', '企业', '园区', '行业', '办公'],
    paths: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h2M14 6h2M8 10h2M14 10h2M8 14h2M14 14h2"/>',
  },
  {
    id: 'mic-audio',
    label: '音视频会议',
    category: 'scene',
    keywords: ['会议', '麦克风', '语音', '直播', '声学'],
    paths: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="8" y1="22" x2="16" y2="22"/>',
  },
  {
    id: 'monitor-ui',
    label: '大屏与 UI',
    category: 'scene',
    keywords: ['大屏', '界面', 'ui', '外观', '终端', '交互'],
    paths: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
  },
  {
    id: 'globe-eco',
    label: '全域生态',
    category: 'scene',
    keywords: ['生态', '全景', '全球', '联网', '行业'],
    paths: '<circle cx="12" cy="12" r="9"/><line x1="3" y1="12" x2="21" y2="12"/><path d="M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  },
  {
    id: 'school-campus',
    label: '智慧教育',
    category: 'scene',
    keywords: ['校园', '教育', '培训', '学习', '学校'],
    paths: '<polygon points="12 3 2 8 12 13 22 8 12 3"/><path d="M6 10.5V16c0 1.8 2.7 3 6 3s6-1.2 6-3v-5.5"/><path d="M22 8v6"/>',
  },
  {
    id: 'camera-vision',
    label: '视觉感知',
    category: 'scene',
    keywords: ['视频', '监控', '视觉', '相机', '识别'],
    paths: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  },
  {
    id: 'chat-comm',
    label: '沟通反馈',
    category: 'scene',
    keywords: ['需求', '反馈', '沟通', '客服', '体验'],
    paths: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  },
  {
    id: 'briefcase-biz',
    label: '商务场景',
    category: 'scene',
    keywords: ['商务', '办公', '项目', '客户', '招投标'],
    paths: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><line x1="2" y1="13" x2="22" y2="13"/>',
  },
  {
    id: 'star-highlight',
    label: '核心亮点',
    category: 'scene',
    keywords: ['亮点', '特色', '体验', '推荐', '星标'],
    paths: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  },

  // ---------- 运维与交付 (10) ----------
  {
    id: 'rocket-launch',
    label: '快速落地',
    category: 'delivery',
    keywords: ['落地', '上线', '迭代', '发布', '启动'],
    paths: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>',
  },
  {
    id: 'settings-ops',
    label: '运维管理',
    category: 'delivery',
    keywords: ['运维', '配置', '系统', '管理', '维护'],
    paths: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  },
  {
    id: 'check-circle',
    label: '验收达标',
    category: 'delivery',
    keywords: ['验收', '完成', '闭环', '达标', '合格'],
    paths: '<circle cx="12" cy="12" r="9"/><polyline points="8.5 12.5 11 15 16 9.5"/>',
  },
  {
    id: 'clock-cycle',
    label: '周期排期',
    category: 'delivery',
    keywords: ['周期', '时间', '排期', '进度', '效率'],
    paths: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>',
  },
  {
    id: 'calendar-plan',
    label: '迭代规划',
    category: 'delivery',
    keywords: ['规划', '计划', '日历', '版本', '路线图'],
    paths: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  },
  {
    id: 'package-product',
    label: '产品组成',
    category: 'delivery',
    keywords: ['产品', '套件', '组件', '硬件', '交付物'],
    paths: '<path d="M12 2L3 7v10l9 5 9-5V7l-9-5z"/><polyline points="3 7 12 12 21 7"/><line x1="12" y1="22" x2="12" y2="12"/>',
  },
  {
    id: 'file-spec',
    label: '规范文档',
    category: 'delivery',
    keywords: ['文档', '标准', '政策', '报告', '清单'],
    paths: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="14" y2="17"/>',
  },
  {
    id: 'refresh-loop',
    label: '闭环迭代',
    category: 'delivery',
    keywords: ['闭环', '循环', '迭代', '持续', '优化'],
    paths: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  },
  {
    id: 'wrench-support',
    label: '技术支撑',
    category: 'delivery',
    keywords: ['支撑', '维护', '工具', '服务', '定制'],
    paths: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  },
  {
    id: 'puzzle-eco',
    label: '生态扩展',
    category: 'delivery',
    keywords: ['扩展', '集成', '兼容', '插件', '模块'],
    paths: '<path d="M19.439 15.424c.36-.36.561-.848.561-1.357V11a2 2 0 0 0-2-2h-1.5a1.5 1.5 0 1 1 0-3H18V4a2 2 0 0 0-2-2h-3.067c-.51 0-.997.202-1.357.561a1.5 1.5 0 1 1-2.152 0A1.92 1.92 0 0 0 8.067 2H5a2 2 0 0 0-2 2v3.067c0 .51.202.997.561 1.357a1.5 1.5 0 1 1 0 2.152A1.92 1.92 0 0 0 3 11.933V16a2 2 0 0 0 2 2h3.067c.51 0 .997-.202 1.357-.561a1.5 1.5 0 1 1 2.152 0c.36.36.848.561 1.357.561H16a2 2 0 0 0 2-2v-1.5a1.5 1.5 0 1 1 1.439.924z"/>',
  },
]

function normalizeHex(hex: string): string {
  const clean = String(hex || '2563EB').replace(/^#/, '').trim()
  return /^[0-9A-Fa-f]{6}$/.test(clean) ? `#${clean}` : '#2563EB'
}

function hexToRgba(hex: string, alpha: number): string {
  const c = normalizeHex(hex).slice(1)
  const r = parseInt(c.slice(0, 2), 16)
  const g = parseInt(c.slice(2, 4), 16)
  const b = parseInt(c.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** Build a crisp SVG markup string for live UI preview or canvas rasterization. */
export function buildBusinessIconSvg(
  icon: BusinessIconDef,
  accentHex: string,
  badgeStyle: BusinessIconBadgeStyle = 'soft-circle',
  size = 256,
): string {
  const accent = normalizeHex(accentHex)
  const isSolid = badgeStyle === 'solid-circle'
  const isSoft = badgeStyle === 'soft-circle'
  const strokeColor = isSolid ? '#FFFFFF' : accent
  const bgCircle = isSolid
    ? `<circle cx="32" cy="32" r="30" fill="${accent}"/>`
    : isSoft
      ? `<circle cx="32" cy="32" r="29" fill="${hexToRgba(accent, 0.12)}" stroke="${hexToRgba(accent, 0.32)}" stroke-width="2"/>`
      : ''
  const pad = badgeStyle === 'plain' ? 8 : 16
  const innerSize = 64 - pad * 2
  const scale = innerSize / 24
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">` +
    bgCircle +
    `<g transform="translate(${pad},${pad}) scale(${scale.toFixed(4)})" fill="none" stroke="${strokeColor}" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round">` +
    icon.paths +
    `</g></svg>`
  )
}

/** Render any built-in business vector icon to a crisp 256x256 PNG data URL for lossless PPTX embedding. */
export function renderBusinessIconToPngDataUrl(
  icon: BusinessIconDef,
  accentHex: string,
  badgeStyle: BusinessIconBadgeStyle = 'soft-circle',
  size = 256,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const svg = buildBusinessIconSvg(icon, accentHex, badgeStyle, size)
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          URL.revokeObjectURL(url)
          reject(new Error('无法创建画布上下文'))
          return
        }
        ctx.clearRect(0, 0, size, size)
        ctx.drawImage(img, 0, 0, size, size)
        const dataUrl = canvas.toDataURL('image/png')
        URL.revokeObjectURL(url)
        resolve(dataUrl)
      } catch (err) {
        URL.revokeObjectURL(url)
        reject(err)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('内置图标渲染失败'))
    }
    img.src = url
  })
}
