import { formatHistoryTime } from '@/lib/format-time'
import type { PlatformAccount, PersonnelAction } from '@/lib/platform-api'
export const TAGS = ['体验', '企划', '产品', 'UI', '展会']
export const MODULES: Record<string, string> = { bg: '产品企划中心', capabilities: '底层能力中心' }
export const roleName = (role: string) => role === 'admin' ? '管理员' : '普通人员'
export const describe = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。'
export type PersonForm = { id?: string; name: string; login: string; role: 'admin' | 'user'; tags: string[]; password: string }
export type StatusChange = { people: PlatformAccount[]; active: boolean; clear?: () => void }
export const personnelText = { all: '全部人员', local: '本地账号', unassigned: '暂未归属部门', directorySearch: '搜索部门或人员', noAccount: '未开通', pendingLogin: '首次钉钉登录后生成', profile: '人员资料', source: '资料来自钉钉，头像、姓名、职位和部门请在钉钉中维护。' }
export const missingIdentity = '未查到钉钉身份'
export const missingExplanation = '本次未取得该人员的钉钉资料，可能与授权范围或部门调整有关；不代表账号未绑定或人员已离职，账号保持原状态。'
export const personnelViews = {current:'当前人员', left:'已离职', deleted:'已删除', banned:'禁止开通'}
export type PersonnelView = keyof typeof personnelViews
export const actionNames: Record<PersonnelAction,string> = {enable:'启用账号',disable:'停用账号',leave:'办理离职',return:'办理返岗',delete:'删除账号',restore:'恢复账号',ban:'禁止开通',unban:'解除禁止开通'}
export const actionConfirm: Record<PersonnelAction,string> = {enable:'核对并启用账号',disable:'确认停用账号',leave:'确认离职并停用',return:'确认返岗并保持停用',delete:'确认删除账号',restore:'恢复账号并保持停用',ban:'确认禁止开通',unban:'解除禁止并保持未开通'}
export const actionAdvice: Record<PersonnelAction,string> = {enable:'核对登录方式及权限后启用，不恢复已撤销的旧会话。',disable:'立即撤销现有登录，原资料、权限配置和业务保留。',leave:'确认后立即停用并撤销登录；原业务保留，未转交。',return:'返岗后仍保持停用，核对权限后再单独启用。',delete:'移入已删除并撤销登录；原账号、资料和业务保留，同一钉钉身份不能扫码重建。',restore:'恢复原账号、登录名和业务归属，保持停用；离职标记不会自动解除。',ban:'禁止首次注册，不提前创建平台账号；同步不会自动解除。',unban:'解除后恢复为未开通；首次成功钉钉登录时才创建普通企划账号。'}
export const inPersonnelView = (p: PlatformAccount, view: PersonnelView) => view === 'deleted' ? !!p.deleted_at : view === 'left' ? !!p.departed_at && !p.deleted_at : view === 'banned' ? !!p.unregistered && !!p.banned : !p.deleted_at && !p.departed_at && !p.banned
export const loginMethod = (p: PlatformAccount) => p.login_method === 'dingtalk' || p.profile?.source === 'dingtalk' ? '钉钉扫码' : '账号密码'
export const personnelTime = (n?: number | null) => n ? formatHistoryTime(n * 1000) : '历史未记录'
export const statusText = (p: PlatformAccount) => p.deleted_at ? `已删除${p.departed_at?' · 已离职':''} · 停用` : p.departed_at ? '已离职 · 停用' : p.unregistered ? p.banned ? '禁止开通' : '未开通' : p.active ? '启用' : '停用'
export function availableActions(p:PlatformAccount): PersonnelAction[] {return p.deleted_at?['restore']:p.unregistered?p.banned?['unban']:['ban']:p.departed_at?['return','delete']:[p.active?'disable':'enable','leave','delete']}
export function protectedAction(p:PlatformAccount,actor:PlatformAccount,people:PlatformAccount[],action:PersonnelAction){if(['disable','leave','delete'].includes(action)){if(p.id===actor.id)return '本人账号不可停用、离职或删除';if(p.active&&p.role==='admin'&&people.filter(x=>x.active&&x.role==='admin'&&!x.deleted_at&&!x.departed_at).length<=1)return '不能处理最后一名启用管理员'}if(p.unregistered&&!p.id.startsWith('member-'))return '请先同步钉钉资料';return ''}
export function accessFor(role: string, tags: string[]) {
  return Object.keys(MODULES).filter(module => role === 'admin' || (tags.length > 0 && module === 'capabilities') || (module === 'bg' && (tags.includes('企划') || tags.includes('展会'))))
}
export function canManageExhibitions(role: string, tags: string[]) {
  return role === 'admin' || tags.includes('展会')
}
export function accessLabels(role: string, tags: string[], modules?: string[]) {
  const list = (modules ?? accessFor(role, tags)).filter(m => m !== 'ai').map(m => MODULES[m] || m)
  if (canManageExhibitions(role, tags)) list.push('展会管理')
  if (role === 'admin') list.push('人员管理')
  return list
}

export const businessState = (state:string) => ({draft:"草稿",in_progress:"进行中",pending:"待处理",review:"评审中",internal_review:"内部评审",final_review:"最终评审",approved:"已通过",published:"已发布",completed:"已完成",done:"已完成",archived:"已归档",rejected:"已退回",cancelled:"已取消",active:"进行中",research:"调研中",planning:"企划中",editing:"编辑中",submitted:"已提交",returned:"已退回",paused:"已暂停"} as Record<string,string>)[state] || "其他状态"

export const syncSteps = [
  ['scope','核对授权'], ['departments','读取部门'], ['members','读取成员'],
  ['details','补全资料'], ['saving','保存结果'],
] as const
