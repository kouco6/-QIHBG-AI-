import { useMemo, useState } from 'react'
import { Check, Search } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Input } from '@capability-ui/input'
import {
  SlideChromeBackgroundLayer,
  SlideChromeHeaderLayer,
  type SlideThemeTokens,
} from '@capability-ui/ppt-slide-skeleton'
import type { PcChromeAsset, PcStylePack } from '@/lib/planning-center'

export interface PlanningCenterGlobalStylePopoverProps {
  readonly open: boolean
  readonly activeTheme: SlideThemeTokens
  readonly activePacks: readonly PcStylePack[]
  readonly activeHeaders: readonly PcChromeAsset[]
  readonly activeBackgrounds: readonly PcChromeAsset[]
  readonly selectedPackId: string
  readonly selectedHeaderId: string
  readonly selectedBackgroundId: string
  readonly disabled?: boolean
  readonly onSelectThemePack: (pack: PcStylePack) => void
  readonly onSelectHeader: (header: PcChromeAsset | null) => void
  readonly onSelectBackground: (background: PcChromeAsset | null) => void
  readonly onClose: () => void
}

function cleanHexColor(raw: string | undefined, fallback: string): string {
  const s = String(raw || '').replace(/^#/, '').trim()
  return /^[0-9A-Fa-f]{6}$/.test(s) ? `#${s}` : fallback
}

/**
 * 总体风格展开态（Scheme A · State B）：
 * 统一组织主题配色、全稿页眉、全稿背景三区可视化预览与选中状态；
 * 正文统一应用，封面 / 目录 / 过渡页 / 封底使用同体系配套设计，不提供单字颜色或单元素属性编辑。
 */
export function PlanningCenterGlobalStylePopover({
  open,
  activeTheme,
  activePacks,
  activeHeaders,
  activeBackgrounds,
  selectedPackId,
  selectedHeaderId,
  selectedBackgroundId,
  disabled = false,
  onSelectThemePack,
  onSelectHeader,
  onSelectBackground,
  onClose,
}: PlanningCenterGlobalStylePopoverProps) {
  const [themeSearch, setThemeSearch] = useState('')

  const filteredThemes = useMemo(() => {
    const q = themeSearch.trim().toLowerCase()
    if (!q) return activePacks
    return activePacks.filter(pk => pk.name.toLowerCase().includes(q))
  }, [activePacks, themeSearch])

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-label="总体风格设置"
      className="pc-global-style-popover"
    >
      {/* 头部标题 + 范围说明 + 完成 */}
      <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-foreground">总体风格设置</h2>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
            统一作用于全稿正文；封面、目录、过渡页与封底自动应用同体系配套设计
          </p>
        </div>
        <Button size="sm" className="h-7 shrink-0 px-3 text-xs" onClick={onClose}>
          完成
        </Button>
      </div>

      {/* 三区统一呈现：主题配色 / 全稿页眉 / 全稿背景 */}
      <div className="flex max-h-[68vh] flex-col gap-5 overflow-y-auto px-4 py-4">
        {/* 1. 主题配色 */}
        <section className="flex flex-col gap-2.5" aria-label="主题配色">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-foreground">主题配色</span>
            {activePacks.length > 6 ? (
              <div className="relative w-44">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="h-7 bg-background pl-7 text-xs"
                  placeholder="筛选主题…"
                  value={themeSearch}
                  onChange={e => setThemeSearch(e.target.value)}
                />
              </div>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {filteredThemes.map(pk => {
              const isSel = pk.id === selectedPackId
              const cleanName = pk.name.replace(/^内置\s*·\s*/, '')
              return (
                <button
                  key={pk.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={isSel}
                  onClick={() => onSelectThemePack(pk)}
                  className={`group relative flex flex-col gap-2 rounded-xl border p-2.5 text-left transition-all ${
                    isSel
                      ? 'border-primary bg-primary/6 ring-1 ring-primary/30'
                      : 'border-border bg-card hover:border-primary/45 hover:bg-muted/35'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="size-5 rounded-md border border-border/60 shadow-2xs"
                      style={{ backgroundColor: cleanHexColor(pk.theme.accentPrimary, '#2B60FF') }} // audit-token-ignore: PPT 文档主题色样例，独立于平台主题
                    />
                    <span
                      className="size-5 rounded-md border border-border/60 shadow-2xs"
                      style={{ backgroundColor: cleanHexColor(pk.theme.accentSecondary, '#0EA5E9') }} // audit-token-ignore: PPT 文档主题色样例，独立于平台主题
                    />
                    <span
                      className="size-5 rounded-md border border-border/60 shadow-2xs"
                      style={{ backgroundColor: cleanHexColor(pk.theme.tableHeaderBg, '#0F172A') }} // audit-token-ignore: PPT 文档主题色样例，独立于平台主题
                    />
                  </div>
                  <span className="truncate text-xs font-semibold text-foreground" title={cleanName}>
                    {cleanName}
                  </span>
                  {isSel ? (
                    <span
                      className="absolute top-2 right-2 inline-flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
                      aria-hidden="true"
                    >
                      <Check className="size-2.5" />
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </section>

        {/* 2. 全稿页眉 */}
        <section className="flex flex-col gap-2.5" aria-label="全稿页眉">
          <span className="text-xs font-bold text-foreground">全稿页眉</span>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <button
              type="button"
              disabled={disabled}
              aria-pressed={!selectedHeaderId}
              onClick={() => onSelectHeader(null)}
              className={`relative flex flex-col gap-2 rounded-xl border p-2 text-left transition-all ${
                !selectedHeaderId
                  ? 'border-primary bg-primary/6 ring-1 ring-primary/30'
                  : 'border-border bg-card hover:border-primary/45 hover:bg-muted/35'
              }`}
            >
              <div className="flex aspect-video w-full flex-col justify-start rounded-lg border border-dashed border-border bg-background p-2">
                <div className="h-1.5 w-1/2 rounded-full bg-foreground/70" />
                <div className="mt-1.5 h-px w-full bg-border" />
              </div>
              <span className="truncate text-center text-xs font-semibold text-foreground">默认极简页眉</span>
              {!selectedHeaderId ? (
                <span
                  className="absolute top-2 right-2 inline-flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
                  aria-hidden="true"
                >
                  <Check className="size-2.5" />
                </span>
              ) : null}
            </button>
            {activeHeaders.map(hdr => {
              const isSel = hdr.id === selectedHeaderId
              return (
                <button
                  key={hdr.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={isSel}
                  onClick={() => onSelectHeader(hdr)}
                  className={`relative flex flex-col gap-2 rounded-xl border p-2 text-left transition-all ${
                    isSel
                      ? 'border-primary bg-primary/6 ring-1 ring-primary/30'
                      : 'border-border bg-card hover:border-primary/45 hover:bg-muted/35'
                  }`}
                >
                  <div
                    className="relative aspect-video w-full overflow-hidden rounded-lg border border-border bg-card"
                    style={{ containerType: 'inline-size' }}
                  >
                    <SlideChromeHeaderLayer
                      theme={activeTheme}
                      header={{
                        presetKey: hdr.preset_key || undefined,
                        previewUrl: hdr.mediaUrl || undefined,
                        title: '页面标题',
                        sectionNumber: '01',
                      }}
                      compact
                    />
                  </div>
                  <span className="truncate text-center text-xs font-semibold text-foreground" title={hdr.name}>
                    {hdr.name}
                  </span>
                  {isSel ? (
                    <span
                      className="absolute top-2 right-2 inline-flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
                      aria-hidden="true"
                    >
                      <Check className="size-2.5" />
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </section>

        {/* 3. 全稿背景 */}
        <section className="flex flex-col gap-2.5" aria-label="全稿背景">
          <span className="text-xs font-bold text-foreground">全稿背景</span>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <button
              type="button"
              disabled={disabled}
              aria-pressed={!selectedBackgroundId}
              onClick={() => onSelectBackground(null)}
              className={`relative flex flex-col gap-2 rounded-xl border p-2 text-left transition-all ${
                !selectedBackgroundId
                  ? 'border-primary bg-primary/6 ring-1 ring-primary/30'
                  : 'border-border bg-card hover:border-primary/45 hover:bg-muted/35'
              }`}
            >
              <div className="flex aspect-video w-full items-center justify-center rounded-lg border border-dashed border-border bg-card text-[11px] text-muted-foreground">
                纯净白底
              </div>
              <span className="truncate text-center text-xs font-semibold text-foreground">纯净白底</span>
              {!selectedBackgroundId ? (
                <span
                  className="absolute top-2 right-2 inline-flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
                  aria-hidden="true"
                >
                  <Check className="size-2.5" />
                </span>
              ) : null}
            </button>
            {activeBackgrounds.map(bg => {
              const isSel = bg.id === selectedBackgroundId
              return (
                <button
                  key={bg.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={isSel}
                  onClick={() => onSelectBackground(bg)}
                  className={`relative flex flex-col gap-2 rounded-xl border p-2 text-left transition-all ${
                    isSel
                      ? 'border-primary bg-primary/6 ring-1 ring-primary/30'
                      : 'border-border bg-card hover:border-primary/45 hover:bg-muted/35'
                  }`}
                >
                  <div
                    className="relative aspect-video w-full overflow-hidden rounded-lg border border-border bg-card"
                    style={{ containerType: 'inline-size' }}
                  >
                    <SlideChromeBackgroundLayer
                      theme={activeTheme}
                      background={{
                        presetKey: bg.preset_key || undefined,
                        imageUrl: bg.mediaUrl || undefined,
                        opacity: bg.config?.opacity ?? 1,
                        veilOpacity: bg.config?.veilOpacity ?? 0,
                        tintWithAccent: Boolean(bg.config?.tintWithAccent),
                      }}
                    />
                  </div>
                  <span className="truncate text-center text-xs font-semibold text-foreground" title={bg.name}>
                    {bg.name}
                  </span>
                  {isSel ? (
                    <span
                      className="absolute top-2 right-2 inline-flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
                      aria-hidden="true"
                    >
                      <Check className="size-2.5" />
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}
