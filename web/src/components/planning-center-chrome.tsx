import { useMemo, useRef, useState } from 'react'
import { Check, Image as ImageIcon, LayoutTemplate, Settings2, Trash2, Upload } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Badge } from '@capability-ui/badge'
import { Checkbox } from '@capability-ui/checkbox'
import { Input } from '@capability-ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import {
  SlideChromeBackgroundLayer,
  SlideChromeHeaderLayer,
  type SlideThemeTokens,
} from '@capability-ui/ppt-slide-skeleton'
import type { PlatformAccount } from '@/lib/platform-api'
import {
  formatBytes,
  pcPost,
  pcUploadBinary,
  type PcChromeAsset,
  type PcStylePack,
} from '@/lib/planning-center'

const DEFAULT_PREVIEW_THEME: SlideThemeTokens = {
  isDark: false,
  canvasBg: 'FFFFFF',
  cardBg: 'F8FAFC',
  divider: 'E2E8F0',
  titleText: '0F172A',
  bodyText: '334155',
  mutedText: '64748B',
  accentPrimary: '2B60FF',
  accentSecondary: '6096E6',
  accentSoft: 'F0F5FF',
  tableHeaderBg: '0F1423',
  tableHeaderText: 'FFFFFF',
}

export function PlanningCenterChrome({
  account,
  items,
  activePacks,
  canManageShared,
  onChanged,
}: {
  account: PlatformAccount
  items: PcChromeAsset[]
  activePacks: PcStylePack[]
  canManageShared: boolean
  onChanged: () => Promise<void>
}) {
  const [subKind, setSubKind] = useState<'header' | 'background'>('header')
  const [scope, setScope] = useState<'personal' | 'shared'>('personal')
  const [previewPackId, setPreviewPackId] = useState(activePacks[0]?.id || '')
  const [extractSlideNo, setExtractSlideNo] = useState(2)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [editing, setEditing] = useState<PcChromeAsset | null>(null)
  const [editName, setEditName] = useState('')
  const [editOpacity, setEditOpacity] = useState(1)
  const [editVeil, setEditVeil] = useState(0.12)
  const [editTint, setEditTint] = useState(false)

  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const previewTheme: SlideThemeTokens = useMemo(() => {
    const pk = activePacks.find(p => p.id === previewPackId) || activePacks[0]
    return pk?.theme || DEFAULT_PREVIEW_THEME
  }, [activePacks, previewPackId])

  const headers = useMemo(() => items.filter(i => i.kind === 'header'), [items])
  const backgrounds = useMemo(() => items.filter(i => i.kind === 'background'), [items])
  const shown = subKind === 'header' ? headers : backgrounds

  const canManage = (item: PcChromeAsset) => {
    if (item.builtin) return false
    return item.scope === 'shared' ? canManageShared : item.owner === account.id
  }

  const openConfig = (item: PcChromeAsset) => {
    setEditing(item)
    setEditName(item.name)
    setEditOpacity(typeof item.config?.opacity === 'number' ? item.config.opacity : 1)
    setEditVeil(typeof item.config?.veilOpacity === 'number' ? item.config.veilOpacity : 0.12)
    setEditTint(Boolean(item.config?.tintWithAccent))
  }

  const handleUpload = async (file: File) => {
    const lower = file.name.toLowerCase()
    setError('')
    setNotice('')
    setBusy(true)
    try {
      if (subKind === 'background') {
        if (!lower.endsWith('.png') && !lower.endsWith('.jpg') && !lower.endsWith('.jpeg')) {
          throw new Error('页面背景图请上传 16:9 PNG 或 JPG 格式图片。')
        }
        const created = await pcUploadBinary<PcChromeAsset>(`/chrome/upload-background?scope=${scope}`, file)
        await onChanged()
        openConfig(created)
        setNotice(`已上传背景图「${created.name}」（草稿），可调节护眼遮罩与着色后启用。`)
      } else {
        if (!lower.endsWith('.pptx')) {
          throw new Error('提取自定义顶部标题区请拖入包含目标页眉的 .pptx 文件。')
        }
        const qs = new URLSearchParams({ scope, slideNo: String(Math.max(1, extractSlideNo || 1)) })
        const created = await pcUploadBinary<PcChromeAsset>(`/chrome/extract-header?${qs.toString()}`, file)
        await onChanged()
        openConfig(created)
        setNotice(`已从第 ${extractSlideNo} 页提取原生顶部标题区「${created.name}」（草稿，${created.config?.shapeCount || 0} 个矢量形状），核对后可启用。`)
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleSaveConfig = async (alsoActivate: boolean) => {
    if (!editing) return
    setBusy(true)
    setError('')
    try {
      const updated = await pcPost<PcChromeAsset>(`/chrome/${editing.id}/configure`, {
        revision: editing.revision,
        name: editName.trim() || editing.name,
        config: editing.kind === 'background'
          ? { opacity: editOpacity, veilOpacity: editVeil, tintWithAccent: editTint }
          : {},
      })
      if (alsoActivate && updated.status !== 'active') {
        await pcPost(`/chrome/${updated.id}/activate`, { revision: updated.revision })
      }
      setEditing(null)
      await onChanged()
      setNotice(alsoActivate ? `「${updated.name}」已保存并启用，可在工作室顶部「外观风格」中选用。` : `「${updated.name}」配置已保存。`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const runAction = async (item: PcChromeAsset, action: 'activate' | 'draft' | 'delete') => {
    if (action === 'delete' && !window.confirm(`确认删除「${item.name}」？`)) return
    setBusy(true)
    setError('')
    try {
      await pcPost(`/chrome/${item.id}/${action}`, { revision: item.revision })
      await onChanged()
      setNotice(action === 'activate' ? `已启用「${item.name}」。` : action === 'draft' ? `已将「${item.name}」退回草稿。` : `已删除「${item.name}」。`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 顶部子切换 + 实时主题试色 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="pc-tabs" role="tablist" aria-label="背景与页眉分区">
          <Button
            size="sm"
            role="tab"
            aria-selected={subKind === 'header'}
            variant={subKind === 'header' ? 'default' : 'ghost'}
            onClick={() => setSubKind('header')}
          >
            <LayoutTemplate className="size-3.5" />
            顶部标题区 ({headers.length})
          </Button>
          <Button
            size="sm"
            role="tab"
            aria-selected={subKind === 'background'}
            variant={subKind === 'background' ? 'default' : 'ghost'}
            onClick={() => setSubKind('background')}
          >
            <ImageIcon className="size-3.5" />
            页面背景 ({backgrounds.length})
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span>预览配色：</span>
          {activePacks.slice(0, 5).map(pk => {
            const active = (previewPackId || activePacks[0]?.id) === pk.id
            return (
              <button
                key={pk.id}
                type="button"
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${active ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card hover:bg-muted'}`}
                onClick={() => setPreviewPackId(pk.id)}
              >
                <span className="inline-block size-2.5 rounded-full" style={{ backgroundColor: `#${pk.theme.accentPrimary}` }} />
                <span className="max-w-[96px] truncate">{pk.name.replace(/^内置 · /, '')}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* 拖拽上传区 */}
      <div
        className={`pc-upload-drop ${dragging ? 'is-over' : ''}`}
        onDragOver={e => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => {
          e.preventDefault()
          setDragging(false)
          const f = e.dataTransfer.files?.[0]
          if (f) void handleUpload(f)
        }}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Upload className="size-4 text-primary" />
            {subKind === 'header'
              ? '拖入参考 .pptx，自动提取顶部 0%~16% 不规则形状与标题栏'
              : '拖入 16:9 背景图（PNG / JPG），作为全稿内容页统一背景'}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {subKind === 'header'
              ? '平台内置 6 套原生矢量顶部标题区（自动随主题色变色）；也支持从设计师 .pptx 提取不规则形状页眉，导出时 1:1 拼入每页顶部。'
              : '支持上传企业标准底纹/插画作为全稿背景，自动支持浅白护眼遮罩与主题色轻度着色，保证正文清晰易读。'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subKind === 'header' ? (
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>提取第</span>
              <Input
                type="number"
                min={1}
                max={80}
                className="h-8 w-14 text-center text-xs"
                value={extractSlideNo}
                onChange={e => setExtractSlideNo(Math.max(1, Number(e.target.value) || 1))}
              />
              <span>页</span>
            </label>
          ) : null}
          {canManageShared ? (
            <div className="pc-tabs" role="radiogroup" aria-label="素材归属范围">
              <Button size="sm" variant={scope === 'personal' ? 'default' : 'ghost'} onClick={() => setScope('personal')}>个人</Button>
              <Button size="sm" variant={scope === 'shared' ? 'default' : 'ghost'} onClick={() => setScope('shared')}>团队共享</Button>
            </div>
          ) : null}
          <input
            ref={fileInputRef}
            type="file"
            accept={subKind === 'header' ? '.pptx' : 'image/png,image/jpeg'}
            className="hidden"
            onChange={e => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void handleUpload(f)
            }}
          />
          <Button disabled={busy} onClick={() => fileInputRef.current?.click()}>
            <Upload className="size-4" />
            {busy ? '处理中…' : subKind === 'header' ? '提取 .pptx 页眉' : '上传背景图'}
          </Button>
        </div>
      </div>

      {error ? <p role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg border bg-muted p-3 text-sm">{notice}</p> : null}

      {/* 卡片网格 */}
      <div className="pc-pack-grid">
        {shown.map(item => (
          <div key={item.id} className="pc-pack-card">
            <div
              className="relative aspect-video w-full overflow-hidden rounded-lg border bg-white"
              style={{ containerType: 'inline-size' }}
            >
              {item.kind === 'background' ? (
                <>
                  <SlideChromeBackgroundLayer
                    theme={previewTheme}
                    background={{
                      presetKey: item.preset_key,
                      imageUrl: item.mediaUrl || undefined,
                      opacity: item.config?.opacity ?? 1,
                      veilOpacity: item.config?.veilOpacity ?? 0,
                      tintWithAccent: Boolean(item.config?.tintWithAccent),
                    }}
                  />
                  {/* 轻示意内容框，方便肉眼判断背景对正文的清晰度 */}
                  <div style={{ position: 'relative', zIndex: 2, padding: '8% 6%', display: 'flex', flexDirection: 'column', gap: '5%' }}>
                    <div style={{ width: '36%', height: '3.2cqw', borderRadius: 4, backgroundColor: `#${previewTheme.accentPrimary}`, opacity: 0.82 }} />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4%', marginTop: '4%' }}>
                      <div style={{ height: '24cqw', borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.72)', border: '1px solid rgba(148,163,184,0.35)' }} />
                      <div style={{ height: '24cqw', borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.72)', border: '1px solid rgba(148,163,184,0.35)' }} />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <SlideChromeHeaderLayer
                    theme={previewTheme}
                    header={{
                      presetKey: item.preset_key || undefined,
                      previewUrl: item.mediaUrl || undefined,
                      colorMap: item.config?.colorMap,
                      title: '项目核心价值与亮点',
                      chapter: '01 项目概述',
                      sectionNumber: '01',
                    }}
                    compact
                  />
                  {/* 下方留白安全区示意（15%~93%） */}
                  <div
                    style={{
                      position: 'absolute',
                      inset: '19% 5% 8% 5%',
                      borderRadius: 6,
                      border: '1px dashed rgba(148,163,184,0.5)',
                      backgroundColor: 'rgba(248,250,252,0.55)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '2.6cqw',
                      color: '#94A3B8',
                    }}
                  >
                    下方内容安全区 (15%~93%)
                  </div>
                </>
              )}
            </div>

            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{item.name}</div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {item.config?.desc || item.source_filename || '三分区母版素材'}
                  {item.size_bytes ? ` · ${formatBytes(item.size_bytes)}` : ''}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {item.builtin ? (
                  <Badge variant="outline">内置矢量</Badge>
                ) : (
                  <Badge variant={item.scope === 'shared' ? 'secondary' : 'outline'}>
                    {item.scope === 'shared' ? '团队共享' : '个人'}
                  </Badge>
                )}
                <Badge variant={item.status === 'active' ? 'default' : 'secondary'}>
                  {item.status === 'active' ? '已启用' : '草稿'}
                </Badge>
              </div>
            </div>

            {canManage(item) ? (
              <div className="flex flex-wrap items-center justify-end gap-1.5 border-t pt-2">
                <Button size="sm" variant="outline" onClick={() => openConfig(item)}>
                  <Settings2 className="size-3.5" />
                  调整
                </Button>
                {item.status === 'active' ? (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void runAction(item, 'draft')}>
                    退回草稿
                  </Button>
                ) : (
                  <Button size="sm" disabled={busy} onClick={() => void runAction(item, 'activate')}>
                    <Check className="size-3.5" />
                    启用
                  </Button>
                )}
                <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => void runAction(item, 'delete')}>
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ) : null}
          </div>
        ))}
      </div>

      {/* 配置弹窗（自定义背景不透明度/护眼遮罩/主色轻着色，或页眉改名） */}
      <Dialog open={!!editing} onOpenChange={open => { if (!open) setEditing(null) }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing?.kind === 'background' ? '调整页面背景效果' : '配置自定义顶部标题区'}</DialogTitle>
            <DialogDescription>调整背景清晰度遮罩或命名后，可立即启用供全部企划选用。</DialogDescription>
          </DialogHeader>
          {editing ? (
            <div className="flex flex-col gap-3">
              <div className="relative aspect-video w-full overflow-hidden rounded-lg border bg-white" style={{ containerType: 'inline-size' }}>
                {editing.kind === 'background' ? (
                  <>
                    <SlideChromeBackgroundLayer
                      theme={previewTheme}
                      background={{
                        imageUrl: editing.mediaUrl || undefined,
                        opacity: editOpacity,
                        veilOpacity: editVeil,
                        tintWithAccent: editTint,
                      }}
                    />
                    <SlideChromeHeaderLayer
                      theme={previewTheme}
                      header={{ presetKey: 'slant-ribbon', title: '01 背景清晰度实时预览', sectionNumber: '01' }}
                    />
                  </>
                ) : (
                  <SlideChromeHeaderLayer
                    theme={previewTheme}
                    header={{ previewUrl: editing.mediaUrl || undefined, title: editName || editing.name, sectionNumber: '01' }}
                  />
                )}
              </div>

              <label className="flex flex-col gap-1 text-xs font-medium">
                <span>名称</span>
                <Input value={editName} onChange={e => setEditName(e.target.value)} />
              </label>

              {editing.kind === 'background' ? (
                <div className="flex flex-col gap-2.5 rounded-lg border bg-muted/40 p-3 text-xs">
                  <label className="flex items-center justify-between gap-3">
                    <span>图片不透明度 ({Math.round(editOpacity * 100)}%)</span>
                    <input
                      type="range"
                      min={0.15}
                      max={1}
                      step={0.05}
                      value={editOpacity}
                      onChange={e => setEditOpacity(Number(e.target.value))}
                    />
                  </label>
                  <label className="flex items-center justify-between gap-3">
                    <span>浅白护眼遮罩 ({Math.round(editVeil * 100)}%，越高正文越清晰)</span>
                    <input
                      type="range"
                      min={0}
                      max={0.85}
                      step={0.05}
                      value={editVeil}
                      onChange={e => setEditVeil(Number(e.target.value))}
                    />
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <Checkbox checked={editTint} onCheckedChange={v => setEditTint(Boolean(v))} />
                    <span>随主题主色轻度着色（适合浅色几何/线条底纹，实拍风景图建议关闭）</span>
                  </label>
                </div>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>取消</Button>
            <Button variant="outline" disabled={busy} onClick={() => void handleSaveConfig(false)}>仅保存草稿</Button>
            <Button disabled={busy} onClick={() => void handleSaveConfig(true)}>保存并启用</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
