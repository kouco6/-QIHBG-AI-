import { useRef, useState } from 'react'
import { Check, ImagePlus, Palette, Plus, Settings2, Trash2, Upload } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Badge } from '@capability-ui/badge'
import { Input } from '@capability-ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import { PptSlideSkeleton } from '@capability-ui/ppt-slide-skeleton'
import type { PlatformAccount } from '@/lib/platform-api'
import {
  formatBytes,
  pcPost,
  pcUploadBinary,
  type PcStylePack,
} from '@/lib/planning-center'

const hexIn = (c?: string) => `#${String(c || '2563EB').replace(/^#/, '').slice(0, 6)}`
const stripHash = (c: string) => c.replace(/^#/, '').toUpperCase()

/** Extract dominant chromatic primary, secondary & deep header colors from a screenshot image via browser Canvas. */
async function extractColorsFromScreenshot(file: File): Promise<{ primary: string; secondary: string; header: string; swatches: string[] }> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('无法读取该截图文件。'))
      el.src = url
    })
    const canvas = document.createElement('canvas')
    const w = 96
    const h = Math.max(54, Math.round((img.height / Math.max(1, img.width)) * 96))
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器画布不可用。')
    ctx.drawImage(img, 0, 0, w, h)
    const { data } = ctx.getImageData(0, 0, w, h)
    const buckets = new Map<string, number>()
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 200) continue
      const r = Math.min(255, Math.round(data[i] / 16) * 16)
      const g = Math.min(255, Math.round(data[i + 1] / 16) * 16)
      const b = Math.min(255, Math.round(data[i + 2] / 16) * 16)
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      const sat = max === 0 ? 0 : (max - min) / max
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
      if (sat < 0.22 || lum > 0.90 || lum < 0.08) continue
      const key = `${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toUpperCase()
      buckets.set(key, (buckets.get(key) || 0) + 1)
    }
    const ranked = [...buckets.entries()].sort((a, b) => b[1] - a[1]).map(([hex]) => hex)
    const distinct: string[] = []
    for (const c of ranked) {
      const r1 = parseInt(c.slice(0, 2), 16), g1 = parseInt(c.slice(2, 4), 16), b1 = parseInt(c.slice(4, 6), 16)
      const tooClose = distinct.some(o => {
        const r2 = parseInt(o.slice(0, 2), 16), g2 = parseInt(o.slice(2, 4), 16), b2 = parseInt(o.slice(4, 6), 16)
        return Math.hypot(r1 - r2, g1 - g2, b1 - b2) < 55
      })
      if (!tooClose) distinct.push(c)
      if (distinct.length >= 6) break
    }
    const primary = `#${distinct[0] || '2B60FF'}`
    const secondary = `#${distinct[1] || '6096E6'}`
    const darkCand = distinct.find(c => {
      const lum = (0.299 * parseInt(c.slice(0, 2), 16) + 0.587 * parseInt(c.slice(2, 4), 16) + 0.114 * parseInt(c.slice(4, 6), 16)) / 255
      return lum < 0.45
    })
    const header = `#${darkCand || '1E293B'}`
    return { primary, secondary, header, swatches: distinct }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Dedicated Color Theme Library (色彩主题库): decoupled from single-page layout management. */
export function PlanningCenterPacks({
  account,
  packs,
  canManageShared,
  onChanged,
}: {
  account: PlatformAccount
  packs: PcStylePack[]
  canManageShared: boolean
  onChanged: () => Promise<void>
}) {
  const [scope, setScope] = useState<'personal' | 'shared'>('personal')
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<PcStylePack | null>(null)
  const [editName, setEditName] = useState('')
  const [editPrimary, setEditPrimary] = useState('#2B60FF')
  const [editSecondary, setEditSecondary] = useState('#6096E6')
  const [editHeader, setEditHeader] = useState('#0F1423')
  const [editDark, setEditDark] = useState(false)

  // Manual color theme creation modal
  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPrimary, setNewPrimary] = useState('#2B60FF')
  const [newSecondary, setNewSecondary] = useState('#6096E6')
  const [newHeader, setNewHeader] = useState('#1E3A8A')
  const [newDark, setNewDark] = useState(false)
  const [shotSwatches, setShotSwatches] = useState<string[]>([])

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const shotInputRef = useRef<HTMLInputElement | null>(null)

  const handleScreenshotPick = async (file: File) => {
    setError('')
    try {
      const res = await extractColorsFromScreenshot(file)
      setNewPrimary(res.primary)
      setNewSecondary(res.secondary)
      setNewHeader(res.header)
      setShotSwatches(res.swatches)
      if (!newName.trim()) {
        setNewName(file.name.replace(/\.[^.]+$/, '').slice(0, 28) || '截图取色主题')
      }
      setNotice('已从整页截图提取主辅色（支持点击色点微调），可同时预览浅色正文与深色封面效果。')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const openEditor = (pk: PcStylePack) => {
    setEditing(pk)
    setEditName(pk.name)
    setEditPrimary(hexIn(pk.theme.accentPrimary))
    setEditSecondary(hexIn(pk.theme.accentSecondary))
    setEditHeader(hexIn(pk.theme.tableHeaderBg))
    setEditDark(Boolean(pk.theme.isDark))
  }

  const handleExtractFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pptx')) {
      setError('仅支持标准 .pptx 文件萃取配色主题。')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const unpacked = await pcUploadBinary<PcStylePack>(
        `/packs/unpack?scope=${scope}&stripFonts=1`,
        file,
      )
      await onChanged()
      openEditor(unpacked)
      setNotice(
        `已从「${file.name}」萃取色彩主题（草稿），体积已瘦身至 ${formatBytes(unpacked.cleanedBytes || unpacked.size_bytes)}，确认色值后启用即可在企划工作室使用。`,
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleCreateManual = async (alsoActivate: boolean) => {
    if (!newName.trim()) return
    setBusy(true)
    setError('')
    try {
      const created = await pcPost<PcStylePack>('/packs/create-color', {
        name: newName.trim(),
        scope,
        accentPrimary: stripHash(newPrimary),
        accentSecondary: stripHash(newSecondary),
        tableHeaderBg: stripHash(newHeader),
        isDark: newDark,
      })
      if (alsoActivate) {
        await pcPost(`/packs/${created.id}/activate`, { revision: created.revision })
      }
      setCreateOpen(false)
      setNewName('')
      await onChanged()
      setNotice(alsoActivate ? `色彩主题「${created.name}」已创建并启用。` : `色彩主题「${created.name}」已保存为草稿。`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const saveEdit = async (alsoActivate: boolean) => {
    if (!editing) return
    setBusy(true)
    setError('')
    try {
      const updated = await pcPost<PcStylePack>(`/packs/${editing.id}/configure`, {
        revision: editing.revision,
        name: editName.trim() || editing.name,
        theme: {
          accentPrimary: stripHash(editPrimary),
          accentSecondary: stripHash(editSecondary),
          tableHeaderBg: stripHash(editHeader),
          isDark: editDark,
        },
      })
      if (alsoActivate && updated.status !== 'active') {
        await pcPost(`/packs/${updated.id}/activate`, { revision: updated.revision })
      }
      setEditing(null)
      await onChanged()
      setNotice(alsoActivate ? `色彩主题「${updated.name}」已保存并启用。` : `色彩主题「${updated.name}」配置已更新。`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const runAction = async (pk: PcStylePack, action: 'activate' | 'draft' | 'delete') => {
    if (action === 'delete' && !window.confirm(`确认删除色彩主题「${pk.name}」？`)) return
    setBusy(true)
    setError('')
    try {
      await pcPost(`/packs/${pk.id}/${action}`, { revision: pk.revision })
      await onChanged()
      setNotice(action === 'activate' ? `已启用色彩主题「${pk.name}」。` : action === 'draft' ? `已将「${pk.name}」退回草稿。` : `已删除「${pk.name}」。`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const canManage = (pk: PcStylePack) =>
    !pk.builtin && (pk.scope === 'shared' ? canManageShared : pk.owner === account.id)

  const builtinPacks = packs.filter(p => p.builtin)
  const sharedPacks = packs.filter(p => !p.builtin && p.scope === 'shared')
  const personalPacks = packs.filter(p => !p.builtin && p.scope === 'personal')

  const renderGroup = (title: string, desc: string, list: PcStylePack[]) => (
    <section className="flex flex-col gap-3">
      <div>
        <h3 className="text-sm font-semibold">{title} ({list.length})</h3>
        <p className="text-xs text-muted-foreground">{desc}</p>
      </div>
      {list.length === 0 ? (
        <div className="rounded-xl border border-dashed p-5 text-center text-xs text-muted-foreground">暂无该分组的色彩主题。</div>
      ) : (
        <div className="pc-pack-grid">
          {list.map(pk => (
            <div key={pk.id} className="pc-pack-card">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-semibold">{pk.name}</span>
                    <Badge variant={pk.status === 'active' ? 'default' : 'secondary'}>
                      {pk.status === 'active' ? '已启用' : pk.status === 'draft' ? '草稿' : '已归档'}
                    </Badge>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    来源：{pk.source_filename || '内置标准'}
                  </p>
                </div>
                <Badge variant="outline">
                  {pk.builtin ? '内置' : pk.scope === 'shared' ? '团队共享' : '个人'}
                </Badge>
              </div>

              <div className="pc-theme-bars" style={{ height: 18 }}>
                <span style={{ flex: 5, backgroundColor: hexIn(pk.theme.canvasBg) }} title="画布底色" />
                <span style={{ flex: 3, backgroundColor: hexIn(pk.theme.accentPrimary) }} title="主强调色" />
                <span style={{ flex: 1.5, backgroundColor: hexIn(pk.theme.accentSecondary) }} title="辅助强调色" />
                <span style={{ flex: 1.5, backgroundColor: hexIn(pk.theme.tableHeaderBg) }} title="表头/封面深底" />
              </div>

              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>主色 {hexIn(pk.theme.accentPrimary)}</span>
                <span>辅色 {hexIn(pk.theme.accentSecondary)}</span>
                <span>{pk.theme.isDark ? '深底风' : '80/15/5 浅底'}</span>
              </div>

              {canManage(pk) ? (
                <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t pt-2.5">
                  <Button size="sm" variant="outline" onClick={() => openEditor(pk)}>
                    <Settings2 className="size-3.5" />
                    微调配色
                  </Button>
                  {pk.status !== 'active' ? (
                    <Button size="sm" disabled={busy} onClick={() => void runAction(pk, 'activate')}>
                      <Check className="size-3.5" />
                      启用
                    </Button>
                  ) : (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void runAction(pk, 'draft')}>
                      退回草稿
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void runAction(pk, 'delete')} aria-label={`删除 ${pk.name}`}>
                    <Trash2 className="size-3.5 text-destructive" />
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </section>
  )

  return (
    <div className="flex flex-col gap-5">
      <div
        className={`pc-upload-drop ${dragging ? 'is-over' : ''}`}
        onDragOver={e => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => {
          e.preventDefault()
          setDragging(false)
          const f = e.dataTransfer.files?.[0]
          if (f) void handleExtractFile(f)
        }}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Palette className="size-4 text-primary" />
            拖入任意历史 .pptx 自动萃取色彩主题，或手动创建克制配色
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            色彩主题与单页版式完全解耦：启用后即可在企划工作室顶栏「整体风格色」中一键套用至整份 PPT（自动同步全部母版主题色）。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canManageShared ? (
            <div className="pc-tabs" role="radiogroup" aria-label="色彩主题归属范围">
              <Button size="sm" variant={scope === 'personal' ? 'default' : 'ghost'} onClick={() => setScope('personal')}>个人</Button>
              <Button size="sm" variant={scope === 'shared' ? 'default' : 'ghost'} onClick={() => setScope('shared')}>团队共享</Button>
            </div>
          ) : null}
          <input
            ref={fileInputRef}
            type="file"
            accept=".pptx"
            className="hidden"
            onChange={e => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void handleExtractFile(f)
            }}
          />
          <Button variant="outline" disabled={busy} onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" />
            手动新建配色
          </Button>
          <Button disabled={busy} onClick={() => fileInputRef.current?.click()}>
            <Upload className="size-4" />
            {busy ? '萃取中…' : '选择 .pptx 萃取配色'}
          </Button>
        </div>
      </div>

      {error ? <p role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg border bg-muted p-3 text-sm">{notice}</p> : null}

      {renderGroup('内置克制配色主题', '遵循 80% 留白 / 15% 中性层级 / 5% 强调色比例，开箱即用。', builtinPacks)}
      {renderGroup('团队共享色彩主题', '管理员维护并启用的全员通用品牌色系。', sharedPacks)}
      {renderGroup('我的个人色彩主题', '仅当前账号可见，导入默认先为草稿，确认后显式启用。', personalPacks)}

      {/* 手动新建 / 整页截图一键取色弹窗 */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          className="w-[min(92vw,740px)] max-w-none!"
          onPaste={e => {
            const items = e.clipboardData?.items
            if (!items) return
            for (const item of items) {
              if (item.type.startsWith('image/')) {
                const f = item.getAsFile()
                if (f) { e.preventDefault(); void handleScreenshotPick(f); return }
              }
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>新建 PPT 色彩主题（支持整页截图取色）</DialogTitle>
            <DialogDescription>可手动调色，或上传/直接 Ctrl+V 粘贴任意参考 PPT 整页截图自动取色；单套主题成套联动「浅色正文 + 深色封面」。</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 md:grid-cols-[1fr_250px]">
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed bg-muted/40 px-3 py-2 text-xs">
                <span className="text-muted-foreground">可直接粘贴整页截图（Ctrl/Cmd+V）一键取色</span>
                <input
                  ref={shotInputRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={e => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void handleScreenshotPick(f)
                  }}
                />
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => shotInputRef.current?.click()}>
                  <ImagePlus className="size-3.5" />
                  选截图取色
                </Button>
              </div>
              {shotSwatches.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground">截图主色（点选设为主色）：</span>
                  {shotSwatches.map(c => (
                    <button key={c} type="button" className="h-5 w-5 rounded-full border" style={{ backgroundColor: `#${c}` }} onClick={() => setNewPrimary(`#${c}`)} />
                  ))}
                </div>
              ) : null}
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-muted-foreground">主题名称</span>
                <Input placeholder="例如：政企深蓝金" value={newName} onChange={e => setNewName(e.target.value)} />
              </label>
              <div className="grid grid-cols-3 gap-2">
                <label className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs">
                  <span>主色</span>
                  <input type="color" value={newPrimary} onChange={e => setNewPrimary(e.target.value)} className="h-6 w-8 cursor-pointer border-0 bg-transparent" />
                </label>
                <label className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs">
                  <span>辅色</span>
                  <input type="color" value={newSecondary} onChange={e => setNewSecondary(e.target.value)} className="h-6 w-8 cursor-pointer border-0 bg-transparent" />
                </label>
                <label className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs">
                  <span>深底/表头</span>
                  <input type="color" value={newHeader} onChange={e => setNewHeader(e.target.value)} className="h-6 w-8 cursor-pointer border-0 bg-transparent" />
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={newDark} onChange={e => setNewDark(e.target.checked)} />
                正文也默认使用深色底（否则为“浅色正文 + 深色封面”成套搭配）
              </label>
            </div>
            <div className="flex flex-col gap-2">
              <PptSlideSkeleton
                compact
                sectionCode="cover"
                theme={{
                  isDark: newDark,
                  canvasBg: newDark ? '0B1120' : 'FFFFFF',
                  cardBg: newDark ? '151F32' : 'F8FAFC',
                  divider: newDark ? '334155' : 'E2E8F0',
                  titleText: newDark ? 'F8FAFC' : '0F172A',
                  bodyText: newDark ? 'CBD5E1' : '334155',
                  mutedText: newDark ? '94A3B8' : '64748B',
                  accentPrimary: stripHash(newPrimary),
                  accentSecondary: stripHash(newSecondary),
                  accentSoft: newDark ? '1E293B' : 'F1F5F9',
                  tableHeaderBg: stripHash(newHeader),
                  tableHeaderText: 'FFFFFF',
                }}
                deckTitle={newName || '深色封面/章节页'}
              />
              <PptSlideSkeleton
                compact
                theme={{
                  isDark: newDark,
                  canvasBg: newDark ? '0B1120' : 'FFFFFF',
                  cardBg: newDark ? '151F32' : 'F8FAFC',
                  divider: newDark ? '334155' : 'E2E8F0',
                  titleText: newDark ? 'F8FAFC' : '0F172A',
                  bodyText: newDark ? 'CBD5E1' : '334155',
                  mutedText: newDark ? '94A3B8' : '64748B',
                  accentPrimary: stripHash(newPrimary),
                  accentSecondary: stripHash(newSecondary),
                  accentSoft: newDark ? '1E293B' : 'F1F5F9',
                  tableHeaderBg: stripHash(newHeader),
                  tableHeaderText: 'FFFFFF',
                }}
                chapter="01"
                title="浅色正文样张"
                tableHeaders={['维度', '目标', '指标']}
                tableRows={[['功能强', 'A 级', '核心闭环'], ['性能稳', 'A 级', '≤180ms']]}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>取消</Button>
            <Button variant="secondary" disabled={busy || !newName.trim()} onClick={() => void handleCreateManual(false)}>保存为草稿</Button>
            <Button disabled={busy || !newName.trim()} onClick={() => void handleCreateManual(true)}>创建并启用</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 萃取/微调色彩主题弹窗 */}
      <Dialog open={!!editing} onOpenChange={open => { if (!open) setEditing(null) }}>
        <DialogContent className="w-[min(92vw,680px)] max-w-none!">
          <DialogHeader>
            <DialogTitle>微调色彩主题：{editing?.name}</DialogTitle>
            <DialogDescription>
              调整主色、辅色与表头深色后，导出原生 .pptx 时会自动同步写入全部母版主题色。
            </DialogDescription>
          </DialogHeader>
          {editing ? (
            <div className="grid gap-4 md:grid-cols-[1fr_240px]">
              <div className="flex flex-col gap-3">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-muted-foreground">主题名称</span>
                  <Input value={editName} onChange={e => setEditName(e.target.value)} />
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <label className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs">
                    <span>主色</span>
                    <input type="color" value={editPrimary} onChange={e => setEditPrimary(e.target.value)} className="h-6 w-8 cursor-pointer border-0 bg-transparent" />
                  </label>
                  <label className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs">
                    <span>辅色</span>
                    <input type="color" value={editSecondary} onChange={e => setEditSecondary(e.target.value)} className="h-6 w-8 cursor-pointer border-0 bg-transparent" />
                  </label>
                  <label className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs">
                    <span>表头深底</span>
                    <input type="color" value={editHeader} onChange={e => setEditHeader(e.target.value)} className="h-6 w-8 cursor-pointer border-0 bg-transparent" />
                  </label>
                </div>
                {editing.theme.rawSwatches?.length ? (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-muted-foreground">原稿高频色（点选设为主色）：</span>
                    {editing.theme.rawSwatches.slice(0, 8).map(c => (
                      <button
                        key={c}
                        type="button"
                        className="h-5 w-5 rounded-full border"
                        style={{ backgroundColor: `#${c}` }}
                        title={`设为主要强调色 #${c}`}
                        onClick={() => setEditPrimary(`#${c}`)}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
              <PptSlideSkeleton
                compact
                theme={{
                  ...editing.theme,
                  isDark: editDark,
                  accentPrimary: stripHash(editPrimary),
                  accentSecondary: stripHash(editSecondary),
                  tableHeaderBg: stripHash(editHeader),
                }}
                chapter="04"
                title={editName || editing.name}
                tableHeaders={['维度', '目标', '指标']}
                tableRows={[['AI 智慧力', 'A 级', '96.5%'], ['性能稳', 'A 级', '≤180ms']]}
              />
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>取消</Button>
            <Button variant="secondary" disabled={busy} onClick={() => void saveEdit(false)}>保存为草稿</Button>
            <Button disabled={busy} onClick={() => void saveEdit(true)}>保存并启用主题</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
