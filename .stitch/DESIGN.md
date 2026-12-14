---
name: QIHBG Platform V2.0
colors:
  background: '#edf2ff'
  on-background: '#111d49'
  surface: '#edf2ff'
  surface-dim: '#e4ebff'
  surface-bright: '#ffffff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f5f8ff'
  surface-container: '#edf2ff'
  surface-container-high: '#e4ebff'
  surface-container-highest: '#d5def5'
  surface-variant: '#e4ebff'
  surface-tint: '#2c76f5'
  on-surface: '#111d49'
  on-surface-variant: '#5c6b8a'
  inverse-surface: '#111d49'
  inverse-on-surface: '#f4f7ff'
  outline: '#5c6b8a'
  outline-variant: '#d5def5'
  primary: '#2c76f5'
  on-primary: '#ffffff'
  primary-container: '#e4ebff'
  on-primary-container: '#111d49'
  inverse-primary: '#7aa2ff'
  secondary: '#8156f5'
  on-secondary: '#ffffff'
  secondary-container: '#f3edff'
  on-secondary-container: '#4c1d95'
  tertiary: '#29c6d6'
  on-tertiary: '#111d49'
  tertiary-container: '#e5f8fb'
  on-tertiary-container: '#0e7490'
  error: '#b91c1c'
  on-error: '#ffffff'
  error-container: '#fee2e2'
  on-error-container: '#b91c1c'
  primary-fixed: '#e4ebff'
  primary-fixed-dim: '#7aa2ff'
  on-primary-fixed: '#111d49'
  on-primary-fixed-variant: '#1d4ed8'
  secondary-fixed: '#f3edff'
  secondary-fixed-dim: '#d5c3fc'
  on-secondary-fixed: '#4c1d95'
  on-secondary-fixed-variant: '#7c3aed'
  tertiary-fixed: '#e5f8fb'
  tertiary-fixed-dim: '#29c6d6'
  on-tertiary-fixed: '#0e7490'
  on-tertiary-fixed-variant: '#0e7490'
typography:
  display-lg:
    fontFamily: Noto Sans SC
    fontSize: 32px
    fontWeight: '700'
    lineHeight: 40px
    letterSpacing: -0.025em
  headline-md:
    fontFamily: Noto Sans SC
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.025em
  title-md:
    fontFamily: Noto Sans SC
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: -0.01em
  body-base:
    fontFamily: Noto Sans SC
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 22px
    letterSpacing: '0'
  body-bold:
    fontFamily: Noto Sans SC
    fontSize: 14px
    fontWeight: '500'
    lineHeight: 22px
    letterSpacing: '0'
  label-sm:
    fontFamily: Noto Sans SC
    fontSize: 12px
    fontWeight: '600'
    lineHeight: 16px
    letterSpacing: 0.01em
  stat-lg:
    fontFamily: Noto Sans SC
    fontSize: 28px
    fontWeight: '700'
    lineHeight: 36px
    letterSpacing: -0.02em
rounded:
  sm: 0.375rem
  DEFAULT: 0.5rem
  md: 0.625rem
  lg: 0.75rem
  xl: 1rem
  full: 9999px
spacing:
  unit: 4px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  gutter: 16px
  margin-mobile: 12px
  margin-desktop: 16px
---

# Design System: QIHBG Platform V2.0
**Project ID:** `17408671404498208033`

## 1. Visual Theme & Atmosphere

QIHBG Platform V2.0 (企划设计BG平台) embodies a **crisp, luminous enterprise-intelligence aesthetic** tailored for high-density product planning, industry research, multi-stage review governance, and AI task orchestration. Rather than stark sterile gray, the workspace floats on a cool **Periwinkle Mist (`#edf2ff`)** canvas where crisp **Pure White (`#ffffff`)** cards and work surfaces lift forward with subtle `1px` **Cool Cornflower (`#d5def5`)** hairline borders—delivering executive clarity without visual fatigue across long editing sessions.

The brand's signature authority comes from its **Deep Midnight-to-Cobalt-to-Violet Vertical Gradient Sidebar** (`160deg, #111d49 → #2c76f5 → #8156f5`), anchored by **Electric Cobalt (`#2c76f5`)** primary actions, **Royal Iris (`#8156f5`)** secondary highlights, and **Luminous Cyan (`#29c6d6`)** active-rail accents. Typography relies exclusively on **Noto Sans SC** with tabular numerals for metrics, versions, and dates, balancing structured Chinese/English enterprise legibility with calm, disciplined spacing. Full **Dark Mode (`.dark`)** parity is preserved through strict semantic CSS variable tokenization.

## 2. Color Palette & Roles

### Primary Foundation
* **Periwinkle Mist (`#edf2ff`)** — Primary application background canvas (`--background`), giving cool depth beneath elevated white cards.
* **Pure Surface White (`#ffffff`)** — Elevated card, data table container, popover, and modal surface (`--card`, `--popover`).
* **Soft Ice Wash (`#e4ebff`)** — Muted surface fills, subtle table header tint (`45%` mix), inactive segmented pills, and hover states (`--muted`).
* **Cool Cornflower Hairline (`#d5def5`)** — Universal `1px` structural borders, dividers, and input strokes (`--border`, `--input`).

### Accent & Interactive
* **Electric Cobalt (`#2c76f5`)** — Primary CTA buttons, active links, focus rings (`--primary`, `--ring`), and chart series 1.
* **Royal Iris (`#8156f5`)** — Secondary brand emphasis, AI/intelligence accents (`--secondary`), and chart series 2.
* **Luminous Cyan (`#29c6d6`)** — Active sidebar indicator, high-tech brand spark (`--brand-accent`, `--sidebar-primary`), and chart series 3.
* **Glacier Aqua Tint (`#e5f8fb`)** paired with **Deep Teal Ink (`#0e7490`)** — Soft highlight badges and accent surface containers (`--accent`, `--accent-foreground`).
* **Brand Primary Gradient** (`linear-gradient(112deg, #2c76f5, #8156f5 65%, #29c6d6)`) — Reserved strictly for the Login hero brand panel and high-impact brand banners.
* **Brand Sidebar Gradient** (`linear-gradient(160deg, #111d49, #2c76f5, #8156f5)`) — Exclusive background of the left platform navigation rail in light mode.

### Typography & Text Hierarchy
* **Midnight Navy (`#111d49`)** — Primary headings, table record titles, strong metrics, and body copy (`--foreground`, `--card-foreground`).
* **Slate Periwinkle (`#5c6b8a`)** — Subtitles, table headers, timestamps, helper descriptions, and placeholder text (`--muted-foreground`).
* **Frosted Navigation White (`#f4f7ff`)** — Sidebar labels and icons over the deep navy-violet gradient (`--sidebar-foreground`).

### Functional States (Strict Business Semantics)
* **Neutral (`#5c6b8a`)** — Draft, archived, inactive, or pending metadata (`--status-neutral-fg`).
* **Info Cobalt (`#1d4ed8`)** — Research in progress, informational milestones (`--status-info-fg`).
* **Progress Teal (`#0e7490`)** — Active execution, syncing, in-flight work (`--status-progress-fg`).
* **Success Emerald (`#15803d`)** — Approved, published, completed, verified (`--status-success-fg`).
* **Warning Amber (`#9a5800`)** — Approaching deadline (within 2 days), unsaved draft, caution (`--status-warning-fg`).
* **Danger Crimson (`#b91c1c`)** — Rejected, overdue, paused-days alert, destructive actions (`--status-danger-fg`, `--destructive`).
* **Internal Review Violet (`#7c3aed` text / `#f3edff` fill / `#d5c3fc` border)** — Locked exclusively to Internal Review stage badges, stage dots, stage icons, and current workflow step markers (`--review-internal-*`).
* **Final Review Deep Purple (`#4c1d95` text / `#e9dff8` fill / `#b39bd7` border)** — Locked exclusively to Final Review stage badges, stage dots, stage icons, and current workflow step markers (`--review-final-*`).
  * *Constraint:* Stage colors are confined to status badges, dots, stage icons, and active step markers. Card body copy, section titles, filters, and standard buttons remain neutral. Complete outcome phrases (e.g., "内部评审通过") are never split into multi-color spans.

### Dark Mode Parity (`.dark`)
* Canvas deepens to **Deep Space Navy** (`oklch(12.9% 0.042 264.695)`), cards lift to **Midnight Slate** (`oklch(14% 0.04 259.21)`), borders soften to `10%` translucent white, sidebar switches off gradients to flat deep navy, and all status foregrounds brighten to high-contrast pastel hues (`#93c5fd`, `#67e8f9`, `#a78bfa`, `#ddd6fe`, `#86efac`, `#fcd34d`, `#fca5a5`). Every converted page must reference semantic tokens rather than hardcoded hex values.

## 3. Typography Rules

### Font Family
* **Primary Typeface:** `Noto Sans SC` (locally bundled offline), falling back to `"MiSans", "PingFang SC", "Microsoft YaHei", sans-serif` (`--font-sans`). Used consistently for both headings and body text to maintain unified CJK + Latin proportion and crisp hinting across macOS and Windows.

### Hierarchy & Weights
* **Page Title (`H1`):** `24px` (`1.5rem`), Semi-Bold (`600`), `32px` line-height, tight `-0.025em` tracking. Accompanied by a `40×40px` rounded icon tile (`12px` radius, white fill, `1px` hairline border, cobalt icon) and a `13px` muted subtitle below.
* **Section / Card Title (`H2`/`CardTitle`):** `16px` (`1rem`), Medium-to-Semi-Bold (`500–600`), `24px` line-height.
* **Metric / KPI Stat:** `28px–32px`, Bold (`700`), `font-variant-numeric: tabular-nums` so numbers align vertically across dashboards and tables.
* **Body & Table Cell:** `14px` (`0.875rem`), Regular (`400`) for copy / Medium (`500`) for record titles, `22px` line-height.
* **Table Header / Toolbar Caption / Date:** `13px`, Medium (`500`) for headers, Regular (`400`) with `tabular-nums` for dates and counts.
* **Status Badge & Micro-Label:** `12px` (`0.75rem`), Semi-Bold (`600`), `16px` line-height (`11px` for compact badges).

### Spacing Principles
* Generous `1.5` baseline body line-height ensures multi-line Chinese paragraphs stay breathable.
* Vertical gap between page header, toolbar, and main content container follows a strict `16px` (`gap-4`) to `24px` (`gap-6`) rhythm.

## 4. Component Stylings

### Buttons
* **Shape:** Moderately rounded corners (`8px` / `rounded-lg`), compact `32px` (`h-8`) default height for dense enterprise toolbars (`28px` `sm`, `36px` `lg`), with subtle `1px` downward press tactile feedback (`active:translate-y-px`).
* **Primary:** Solid Electric Cobalt (`#2c76f5`) fill with Pure White (`#ffffff`) text, darkening softly (`80%` opacity) on hover; Cobalt focus ring (`3px` at `50%` opacity).
* **Secondary:** Solid Royal Iris (`#8156f5`) fill with Pure White text for secondary highlighted workflows.
* **Outline / Default Toolbar:** Pure White / Canvas fill with `1px` Cool Cornflower (`#d5def5`) border, transitioning to Soft Ice Wash (`#e4ebff`) on hover.
* **Ghost:** Transparent resting state, Soft Ice Wash (`#e4ebff`) on hover.
* **Destructive:** Soft `10%` Crimson tint fill with Crimson (`#b91c1c`) text, deepening to `20%` on hover for safe visual restraint before confirmation modals.

### Cards & Data Containers
* **Shape & Surface (V2.1 Luminous Upgrade):** Crisp Pure White (`#ffffff`) surface with `12px` (`rounded-xl`) corners, framed by a delicate `1px` Cool Cornflower border (`#d5def5`) and lifted with a **whisper-soft cobalt-tinted floating shadow (`--shadow-card`)** that deepens subtly on hover (`--shadow-card-hover`). Active/selected KPI or interactive cards illuminate with a calm cobalt border halo (`--shadow-active-glow`) without neon glare. In `.dark` mode, cards gain a subtle `7%` top-edge glass highlight (`--surface-highlight`) for clear layer separation.
* **Luminous Brand Accents:** Page header `40×40` icon tiles and primary hero CTA buttons may use the restrained cobalt-to-violet brand gradient (`--gradient-brand-btn`) in light mode while reverting cleanly to solid semantic `--primary` in `.dark` mode.
* **Data Visualization (V2.1):** Distribution summaries prefer a **modern centered-total Donut Chart** (showing total count in the hollow center paired with a clean 5-row semantic-dot legend) alongside crisp rounded-top grouped bar charts with subtle hairline gridlines.
* **Precision Motion:** Hover lifts, active-card glow, tab transitions, and detail panels use `160–200ms` precision easing (`--ease-precision`) and respect `prefers-reduced-motion`.
* **Internal Spacing:** Standardized `16px` (`p-4`) card padding (`12px` for compact `sm` cards); card footers use a subtle top border and `50%` Soft Ice Wash tint (`bg-muted/50`).
* **Integrated Data Library Panel:** Unified rounded `12px` white card stacking three seamless zones separated by `1px` hairline borders: top search/filter toolbar (`16px` padding), borderless full-width table body (tinted muted header row `13px`, comfortable `14px` vertical cell padding), and bottom pagination footer (`16px` padding).

### Navigation Shell (Locked Platform Frame)
* **Left Collapsible Sidebar:** Fixed gradient rail (`160deg, #111d49 → #2c76f5 → #8156f5`), brand header tile (`32×32px` cobalt emblem + "企划设计BG平台" + active module subtitle), grouped menu items (`36px` height, `8px` gap) with `16%` translucent white hover/active pills (`--sidebar-accent`) and Luminous Cyan (`#29c6d6`) focus/active highlights. Collapses cleanly to an icon rail.
* **Sticky Top Header Bar:** `64px` (`min-h-16`) sticky bar matching the `#edf2ff` canvas with a `1px` bottom hairline border. Left holds sidebar toggle + segmented pill module switcher (`JellyRadio`: 产品企划中心 / AI 调度中心 / 底层能力); right holds global command search (`⌘K`), light/dark theme toggle, and user avatar menu.

### Inputs & Forms
* **Text Inputs & Selects:** `32px` (`h-8`) compact enterprise height, `8px` (`rounded-lg`) corners, `1px` Cool Cornflower (`#d5def5`) stroke, transparent/white fill, Slate Periwinkle (`#5c6b8a`) placeholder. Focus illuminates with an Electric Cobalt border and `3px` soft cobalt halo (`ring-ring/50`).
* **Search Inputs:** `280px` default width with leading `14px` muted search icon (`32px` left text padding).

### Status Badges & Stage Indicators
* **Status Pill:** Softly rounded rectangle (`6px` / `0.375rem` radius, `3px 8px` padding), subtle `10%` tinted fill over card white, `28%` tinted `1px` border, `12px` Semi-Bold semantic text, optional `14px` leading icon. Danger badges intensify to `13%` fill, `42%` border, and `700` Bold weight.
* **Status Dot:** `7px` circular solid indicator paired with `12px` Semi-Bold text.

### Domain-Specific Layouts
* **3-Pane Review Workspace:** Left unified category filter rail + middle summary record card list + right scrollable review detail & minutes panel.
* **5-Column Task Kanban:** Equal-rhythm rounded columns (调研任务 / 企划任务 / 内部评审 / 最终评审 / 已完成) with compact draggable task cards, inline stage icons, version badges, and right slide-over detail drawer.
* **Split Brand Login:** Desktop 50/50 split—left animated dot-grid over the 112° cobalt-violet-cyan gradient with brand emblem and tagline; right centered `384px` elevated white login card (`rounded-xl`, `p-8`, `shadow-xl`).

## 5. Layout Principles

### Grid & Structure
* **Desktop-First Enterprise Canvas:** Main content area sits inside the shell's `<main>` container (`p-4 gap-4`), with standard business pages centered up to `max-width: 1680px`.
* **Multi-Column Flexibility:** KPI summary bands use 4-column responsive CSS grids (`grid-cols-1 sm:grid-cols-2 lg:grid-cols-4`); filter bars wrap gracefully on narrow viewports with counts right-aligned (`margin-left: auto`).

### Whitespace Strategy
* **4px / 8px Base Unit:** Micro-gaps `4px–8px` (icon-to-label, badge clusters), component padding `12px–16px`, major section rhythm `16px–24px`.
* **Controlled Density:** Balanced "executive-dense" layout—compact `32px` controls keep toolbars single-row while generous `14px` table row padding and `16px` card gutters prevent visual crowding.

### Alignment & Visual Balance
* Left-aligned headers, labels, and table text; right-aligned numeric metrics, version counts, and toolbar primary actions.
* Sticky toolbars preserve search, filters, and contextual bulk-selection actions at the top of long tables without duplicating controls at the bottom.

### Responsive Behavior
* Breakpoint `< 640px` (`sm`): Page gaps tighten from `24px` to `20px`, toolbars tighten to `12px` padding, search inputs expand to `100%` full width, header actions wrap cleanly, and multi-pane views collapse to list/detail toggle navigation.

## 6. Design System Notes for Stitch Generation

### Language to Use
Describe interfaces as: *"a crisp, luminous Chinese enterprise SaaS workspace floating on a cool Periwinkle Mist (`#edf2ff`) canvas with Pure White (`#ffffff`) hairline-bordered cards (`#d5def5`), Deep Midnight Navy (`#111d49`) typography in Noto Sans SC, and Electric Cobalt (`#2c76f5`) primary accents. Clean, executive, calm, high-clarity information hierarchy—never cluttered, never heavy dark drop shadows."*

### Color References
* Canvas: Periwinkle Mist (`#edf2ff`)
* Card Surface: Pure White (`#ffffff`) with `1px` Cool Cornflower border (`#d5def5`)
* Muted Surface / Table Header: Soft Ice Wash (`#e4ebff`)
* Primary Text: Midnight Navy (`#111d49`)
* Secondary Text: Slate Periwinkle (`#5c6b8a`)
* Primary CTA: Electric Cobalt (`#2c76f5`)
* Secondary Accent: Royal Iris (`#8156f5`)
* Highlight Accent: Luminous Cyan (`#29c6d6`) / Glacier Aqua (`#e5f8fb`)
* Sidebar Rail (when shown): Deep Navy-to-Cobalt-to-Violet vertical gradient (`#111d49` → `#2c76f5` → `#8156f5`)
* Review Stages: Internal Review Violet (`#7c3aed` on `#f3edff`), Final Review Deep Purple (`#4c1d95` on `#e9dff8`)

### Component Prompts
* **Standard Management Page:** *"Design the main content workspace on a `#edf2ff` Periwinkle Mist canvas using Noto Sans SC. Top header features a `40×40px` white rounded icon tile with an Electric Cobalt (`#2c76f5`) icon, a `24px` Semi-Bold Midnight Navy (`#111d49`) page title, muted `#5c6b8a` subtitle, and right-aligned Cobalt primary action button. Below sits a single unified `#ffffff` rounded (`12px`) card with `1px` `#d5def5` border containing an integrated filter toolbar (`32px` search input, filter dropdowns, right-aligned tabular count), a clean data table with soft `#e4ebff` tinted header and `6px`-rounded pastel semantic status badges, and a compact pagination footer."*
* **Analytics / Overview Dashboard:** *"Create a calm executive overview on `#edf2ff` with a top date-range & comparison toolbar in a white `12px`-rounded hairline card, followed by a 4-column KPI summary row with bold tabular numbers in `#111d49` and subtle cobalt/violet/cyan trend accents, and below it two balanced `#ffffff` chart and drill-down cards using Electric Cobalt (`#2c76f5`), Royal Iris (`#8156f5`), and Luminous Cyan (`#29c6d6`) data series."*

### Incremental Iteration & V2.0 Conversion Constraints
* **Shell Separation:** When generating or restyling inner business screens for V2.0, focus visual richness inside the main content canvas—the platform's gradient sidebar and sticky topbar are locked shell chrome.
* **Strict Tokenization on React Handoff:** Every hex color emitted in Stitch HTML must be rewritten to V2.0 semantic Tailwind/CSS variables (`bg-background`, `bg-card`, `bg-muted`, `text-foreground`, `text-muted-foreground`, `border-border`, `bg-primary`, `var(--status-*)`, `var(--review-internal-*)`, `var(--review-final-*)`) so Light and Dark modes stay 100% synchronized.
* **Protected Interactive Cores:** When restyling `/planning/center`, `/planning/research`, or `/ai/*`, redesign only surrounding shells, lists, toolbars, sidebars, forms, and modals—preserve inner 16:9 PPT canvas, Docmost/Draw.io editor, and AI Scheduler controller mount points intact.
