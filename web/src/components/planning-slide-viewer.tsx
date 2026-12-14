import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileText, List, Lock, Presentation } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Badge } from '@capability-ui/badge'
import { PptSlideSkeleton, type SlideChromeSpec, type SlideThemeTokens } from '@capability-ui/ppt-slide-skeleton'
import type { PlanningCenterSnapshot } from '@/lib/reviews'
import { formatBytes, type PcChromeAsset, type PcSection } from '@/lib/planning-center'

const FALLBACK_PPT_THEME: SlideThemeTokens = {
  isDark: false,
  canvasBg: 'FFFFFF', // audit-token-ignore: PPT 文档默认画布底色，独立于平台主题
  cardBg: 'F8FAFC', // audit-token-ignore: PPT 文档默认卡片底色，独立于平台主题
  divider: 'E2E8F0', // audit-token-ignore: PPT 文档默认分割线，独立于平台主题
  titleText: '0F172A', // audit-token-ignore: PPT 文档默认标题字色，独立于平台主题
  bodyText: '334155', // audit-token-ignore: PPT 文档默认正文字色，独立于平台主题
  mutedText: '64748B', // audit-token-ignore: PPT 文档默认辅字色，独立于平台主题
  accentPrimary: '2B60FF', // audit-token-ignore: PPT 文档默认主强调色，独立于平台主题
  accentSecondary: '6096E6', // audit-token-ignore: PPT 文档默认辅强调色，独立于平台主题
  accentSoft: 'F0F5FF', // audit-token-ignore: PPT 文档默认浅强调底，独立于平台主题
  tableHeaderBg: '0F1423', // audit-token-ignore: PPT 文档默认表头底色，独立于平台主题
  tableHeaderText: 'FFFFFF', // audit-token-ignore: PPT 文档默认表头字色，独立于平台主题
}

function buildReadOnlyChrome(
  sec: PcSection,
  snapshot: PlanningCenterSnapshot,
  chromeMap: Record<string, PcChromeAsset>,
  slideIndex: number,
  totalSlides: number,
): SlideChromeSpec | undefined {
  const code = String(sec.code || '')
  const isFrame =
    code === 'cover' ||
    code === 'toc' ||
    code === 'ending' ||
    code.startsWith('divider-') ||
    ['cover', 'toc', 'divider', 'ending'].includes(sec.layout_type || '')
  const cmode = sec.chromeMode || 'auto'
  if (cmode === 'none') return undefined
  if (isFrame && cmode !== 'apply') return undefined

  const bgId = sec.backgroundOverrideId || snapshot.backgroundId || ''
  const hdrId = sec.headerOverrideId || snapshot.headerId || ''
  const bg = bgId ? chromeMap[bgId] : undefined
  const hdr = hdrId ? chromeMap[hdrId] : undefined
  if (!bg && !hdr) return undefined

  const chrome: SlideChromeSpec = { apply: true }
  if (bg) {
    chrome.background = {
      presetKey: bg.preset_key || undefined,
      imageUrl: bg.hasCustomAsset ? bg.mediaUrl : undefined,
      opacity: bg.config?.opacity ?? 1,
      veilOpacity: bg.config?.veilOpacity ?? 0,
      tintWithAccent: bg.config?.tintWithAccent ?? false,
    }
  }
  if (hdr) {
    chrome.header = {
      presetKey: hdr.preset_key || undefined,
      heightPct: hdr.config?.heightPct ?? 14,
      title: sec.title,
      chapter: sec.chapter,
      sectionNumber: `${String(slideIndex + 1).padStart(2, '0')} / ${String(totalSlides).padStart(2, '0')}`,
      previewUrl: hdr.hasCustomAsset ? hdr.mediaUrl : undefined,
    }
  }
  return chrome
}

export function PlanningSlideViewer({
  snapshot,
  live = false,
}: {
  snapshot: PlanningCenterSnapshot
  live?: boolean
}) {
  const sections = useMemo(() => snapshot.sections || [], [snapshot.sections])
  const [index, setIndex] = useState(0)
  const [outlineOpen, setOutlineOpen] = useState(false)

  const theme: SlideThemeTokens = snapshot.themePack?.theme || FALLBACK_PPT_THEME
  const layouts = snapshot.layouts || {}
  const chromeAssets = snapshot.chromeAssets || {}
  const safeIdx = Math.min(index, Math.max(0, sections.length - 1))
  const currentSec = sections[safeIdx]
  const linked = snapshot.linkedPublication

  if (snapshot.outputMode === 'external') {
    const ext = snapshot.externalFile
    const isPdf = ext?.mime === 'application/pdf' || ext?.filename?.toLowerCase().endsWith('.pdf')
    return (
      <div className="grid min-w-0 gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
            {snapshot.templateName ? (
              <span>
                目录模版：<strong className="font-medium text-foreground">{snapshot.templateName}{snapshot.templateVersion ? ` V${snapshot.templateVersion}` : ''}</strong>
              </span>
            ) : null}
            <span>
              输出方式：<strong className="font-medium text-foreground">外部终版文件</strong>
            </span>
            {linked ? (
              <span className="inline-flex items-center gap-1">
                关联调研成果：
                <button
                  type="button"
                  className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
                  onClick={() => {
                    location.hash = `planning/outputs/${linked.id}`
                  }}
                >
                  {linked.name} V{linked.major}.{linked.minor}
                  <ExternalLink className="size-3" />
                </button>
              </span>
            ) : null}
          </div>
          {ext?.url ? (
            <Button size="sm" asChild>
              <a href={ext.url} download={ext.filename}>
                <Download className="size-3.5" />
                下载终版文件
              </a>
            </Button>
          ) : null}
        </div>

        {ext ? (
          <div className="grid gap-4 rounded-xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/60 text-primary">
                  <FileText className="size-5" />
                </div>
                <div className="min-w-0">
                  <p className="break-all text-sm font-semibold text-foreground">{ext.filename}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {isPdf ? 'PDF 终版文档' : 'PowerPoint / WPS 精调终版'}
                    {ext.slideCount ? ` · ${ext.slideCount} 页` : ''}
                    {ext.sizeBytes ? ` · ${formatBytes(ext.sizeBytes)}` : ''}
                  </p>
                </div>
              </div>
              <Badge variant="secondary" className="gap-1">
                <Lock className="size-3" />
                {live ? '当前指定终版' : '固化只读'}
              </Badge>
            </div>
            {ext.note ? <p className="text-xs text-muted-foreground">备注：{ext.note}</p> : null}
            {isPdf && ext.url ? (
              <iframe
                title={ext.filename}
                src={ext.url}
                className="h-[520px] w-full rounded-lg border border-border bg-muted/30"
              />
            ) : (
              <p className="rounded-lg bg-muted/50 px-3.5 py-3 text-xs text-muted-foreground">
                外部 `.pptx` 终版文件已完整固化保留，请点击右上角「下载终版文件」使用 PowerPoint / WPS 打开审阅。
              </p>
            )}
          </div>
        ) : (
          <p className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
            尚未找到关联的外部终版文件。
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="grid min-w-0 gap-4">
      {/* 元信息与固化 .pptx 下载条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted-foreground">
          {snapshot.templateName ? (
            <span>
              目录模版：
              <strong className="font-medium text-foreground">
                {snapshot.templateName}
                {snapshot.templateVersion ? ` V${snapshot.templateVersion}` : ''}
              </strong>
            </span>
          ) : null}
          {snapshot.themeName ? (
            <span>
              配色主题：<strong className="font-medium text-foreground">{snapshot.themeName.replace(/^内置\s*·\s*/, '')}</strong>
            </span>
          ) : null}
          <span>
            共 <strong className="tabular-nums font-medium text-foreground">{sections.length}</strong> 页幻灯片
          </span>
          {linked ? (
            <span className="inline-flex items-center gap-1">
              关联调研成果：
              <button
                type="button"
                className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
                onClick={() => {
                  location.hash = `planning/outputs/${linked.id}`
                }}
              >
                {linked.name} V{linked.major}.{linked.minor}
                <ExternalLink className="size-3" />
              </button>
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {snapshot.pptxFile?.url ? (
            <Button size="sm" asChild>
              <a href={snapshot.pptxFile.url} download={snapshot.pptxFile.filename}>
                <Download className="size-3.5" />
                下载固化 .pptx
                {snapshot.pptxFile.sizeBytes ? ` (${formatBytes(snapshot.pptxFile.sizeBytes)})` : ''}
              </a>
            </Button>
          ) : live ? (
            <Badge variant="secondary" className="gap-1">
              <Presentation className="size-3" />
              实时稿只读预览
            </Badge>
          ) : null}
        </div>
      </div>

      {sections.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          该企划快照暂无启用幻灯片页面。
        </p>
      ) : (
        <div className="grid gap-3">
          {/* 16:9 主舞台 + 左右翻页 */}
          <div className="relative rounded-xl border border-border bg-muted/35 p-4">
            <div className="mb-2.5 flex items-center justify-between gap-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 rounded bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-primary tabular-nums">
                  {String(safeIdx + 1).padStart(2, '0')} / {String(sections.length).padStart(2, '0')}
                </span>
                <span className="truncate font-semibold text-foreground">
                  {currentSec.chapter ? `${currentSec.chapter} · ` : ''}
                  {currentSec.title}
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                variant={outlineOpen ? 'secondary' : 'outline'}
                className="h-7 gap-1 text-xs"
                onClick={() => setOutlineOpen(v => !v)}
              >
                <List className="size-3.5" />
                目录大纲
              </Button>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label="上一页幻灯片"
                disabled={safeIdx <= 0}
                onClick={() => setIndex(i => Math.max(0, i - 1))}
              >
                <ChevronLeft className="size-4" />
              </Button>

              <div className="min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-card shadow-sm">
                <div className="aspect-video w-full">
                  <PptSlideSkeleton
                    readOnly
                    theme={theme}
                    title={currentSec.title}
                    chapter={currentSec.chapter}
                    subtitle={currentSec.guidance}
                    layoutType={currentSec.layout_type}
                    sectionCode={currentSec.code}
                    layoutId={currentSec.layout_id || undefined}
                    smartSpec={currentSec.layout_id ? layouts[currentSec.layout_id]?.smartSpec : undefined}
                    smartContent={currentSec.contentModel}
                    skeleton={currentSec.layout_id ? layouts[currentSec.layout_id]?.skeleton : undefined}
                    slots={currentSec.layout_id ? layouts[currentSec.layout_id]?.slots : undefined}
                    slotValues={currentSec.slots}
                    tableHeaders={currentSec.table?.headers}
                    tableRows={currentSec.table?.rows}
                    chrome={buildReadOnlyChrome(currentSec, snapshot, chromeAssets, safeIdx, sections.length)}
                    pageIndicator={`${String(safeIdx + 1).padStart(2, '0')} / ${String(sections.length).padStart(2, '0')}`}
                    deckTitle={snapshot.name}
                    className="h-full w-full"
                  />
                </div>
              </div>

              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label="下一页幻灯片"
                disabled={safeIdx >= sections.length - 1}
                onClick={() => setIndex(i => Math.min(sections.length - 1, i + 1))}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>

            {outlineOpen ? (
              <div className="mt-3 max-h-48 overflow-y-auto rounded-lg border border-border bg-card p-2">
                <ol className="grid gap-1 sm:grid-cols-2">
                  {sections.map((sec, idx) => (
                    <li key={sec.id}>
                      <button
                        type="button"
                        className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
                          idx === safeIdx
                            ? 'bg-primary/10 font-semibold text-primary'
                            : 'text-foreground hover:bg-muted'
                        }`}
                        onClick={() => setIndex(idx)}
                      >
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="truncate">{sec.title}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </div>

          {/* 底部横向缩略胶片条 */}
          <div className="grid gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">幻灯片缩略图（共 {sections.length} 页）</span>
            <div className="flex gap-2.5 overflow-x-auto pb-2">
              {sections.map((sec, idx) => {
                const active = idx === safeIdx
                return (
                  <button
                    key={sec.id}
                    type="button"
                    aria-label={`第 ${idx + 1} 页：${sec.title}`}
                    aria-current={active ? 'true' : undefined}
                    className={`group flex w-36 shrink-0 flex-col gap-1 text-left transition-opacity ${
                      active ? 'opacity-100' : 'opacity-80 hover:opacity-100'
                    }`}
                    onClick={() => setIndex(idx)}
                  >
                    <div
                      className={`aspect-video w-full overflow-hidden rounded-md border bg-card transition-all ${
                        active ? 'border-primary ring-2 ring-primary/30' : 'border-border group-hover:border-primary/50'
                      }`}
                    >
                      <PptSlideSkeleton
                        readOnly
                        compact
                        theme={theme}
                        title={sec.title}
                        chapter={sec.chapter}
                        subtitle={sec.guidance}
                        layoutType={sec.layout_type}
                        sectionCode={sec.code}
                        layoutId={sec.layout_id || undefined}
                        smartSpec={sec.layout_id ? layouts[sec.layout_id]?.smartSpec : undefined}
                        smartContent={sec.contentModel}
                        skeleton={sec.layout_id ? layouts[sec.layout_id]?.skeleton : undefined}
                        slots={sec.layout_id ? layouts[sec.layout_id]?.slots : undefined}
                        slotValues={sec.slots}
                        tableHeaders={sec.table?.headers}
                        tableRows={sec.table?.rows}
                        chrome={buildReadOnlyChrome(sec, snapshot, chromeAssets, idx, sections.length)}
                        className="h-full w-full pointer-events-none"
                      />
                    </div>
                    <span className={`truncate text-[11px] ${active ? 'font-semibold text-primary' : 'text-muted-foreground'}`}>
                      {String(idx + 1).padStart(2, '0')} {sec.title}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
