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

QIHBG Platform V2.0 (企划设计BG平台) uses a cool Periwinkle Mist canvas, bright work surfaces and fine borders to separate dense planning, research, review and scheduling tools. Cobalt actions, violet accents and cyan selection markers echo the navigation gradient. Noto Sans SC and tabular numerals keep bilingual labels, versions and dates easy to scan.

The YAML above configures Stitch. [web/src/index.css](../web/src/index.css) is the sole authority for runtime tokens. For the platform frame, themes and React implementation, follow the [frontend skill](../.agents/skills/v2-stitch-ui/SKILL.md#前端开发约束).

## 2. Color Palette & Roles

### Primary Foundation
* **Periwinkle Mist** — Primary application background canvas (`--background`), giving cool depth beneath elevated white cards.
* **Pure Surface White** — Elevated card, data table container, popover, and modal surface (`--card`, `--popover`).
* **Soft Ice Wash** — Muted surface fills, subtle table header tint (`45%` mix), inactive segmented pills, and hover states (`--muted`).
* **Cool Cornflower Hairline** — Universal `1px` structural borders, dividers, and input strokes (`--border`, `--input`).

### Accent & Interactive
* **Electric Cobalt** — Primary CTA buttons, active links, focus rings (`--primary`, `--ring`), and chart series 1.
* **Royal Iris** — Secondary brand emphasis, AI/intelligence accents (`--secondary`), and chart series 2.
* **Luminous Cyan** — Active sidebar indicator, high-tech brand spark (`--brand-accent`, `--sidebar-primary`), and chart series 3.
* **Glacier Aqua Tint** paired with **Deep Teal Ink** — Soft highlight badges and accent surface containers (`--accent`, `--accent-foreground`).
* **Brand Primary Gradient** — Cobalt, iris and cyan for the login hero and prominent brand banners.
* **Brand Sidebar Gradient** — Midnight, cobalt and iris for the navigation rail.

### Typography & Text Hierarchy
* **Midnight Navy** — Primary headings, table record titles, strong metrics, and body copy (`--foreground`, `--card-foreground`).
* **Slate Periwinkle** — Subtitles, table headers, timestamps, helper descriptions, and placeholder text (`--muted-foreground`).
* **Frosted Navigation White** — Sidebar labels and icons over the deep navy-violet gradient (`--sidebar-foreground`).

### Functional States (Strict Business Semantics)
* **Neutral** — Draft, archived, inactive, or pending metadata (`--status-neutral-fg`).
* **Info Cobalt** — Research in progress, informational milestones (`--status-info-fg`).
* **Progress Teal** — Active execution, syncing, in-flight work (`--status-progress-fg`).
* **Success Emerald** — Approved, published, completed, verified (`--status-success-fg`).
* **Warning Amber** — Approaching deadline as reported by the business controller, unsaved draft, caution (`--status-warning-fg`).
* **Danger Crimson** — Rejected, overdue, paused-days alert, destructive actions (`--status-danger-fg`). Destructive controls use the separate `--destructive` token.
* **General Review** uses `--status-review-fg`. Keep generic review states separate from stage markers and outcomes.
* **Internal Review Violet** — Internal review stage markers (`--review-internal-*`).
* **Final Review Deep Purple** — Final review stage markers (`--review-final-*`).
  * *Constraint:* Stage colors are confined to status badges, dots, stage icons, and active step markers. Card body copy, section titles, filters, and standard buttons remain neutral. Complete outcome phrases (e.g., "内部评审通过") are never split into multi-color spans.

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
* **Primary:** Solid Electric Cobalt fill with Pure White text, darkening softly (`80%` opacity) on hover; Cobalt focus ring (`3px` at `50%` opacity).
* **Secondary:** Solid Royal Iris fill with Pure White text for secondary highlighted workflows.
* **Outline / Default Toolbar:** Pure White / Canvas fill with `1px` Cool Cornflower border, transitioning to Soft Ice Wash on hover.
* **Ghost:** Transparent resting state, Soft Ice Wash on hover.
* **Destructive:** Soft `10%` Crimson tint fill with Crimson text, deepening to `20%` on hover for safe visual restraint before confirmation modals.

### Cards & Data Containers
* **Shape & Surface (V2.1 Luminous Upgrade):** Rounded cards (`rounded-xl`) use a hairline border and a soft shadow (`--shadow-card`, `--shadow-card-hover`). Selected cards add a restrained halo (`--shadow-active-glow`). A subtle top edge (`--surface-highlight`) helps distinguish layers.
* **Luminous Brand Accents:** Page header icon tiles and hero actions may use the cobalt-to-violet accent (`--gradient-brand-btn`).
* **Data Visualization (V2.1):** Distribution summaries prefer a **modern centered-total Donut Chart** (showing total count in the hollow center paired with a clean 5-row semantic-dot legend) alongside crisp rounded-top grouped bar charts with subtle hairline gridlines.
* **Precision Motion:** Hover lifts, active-card glow, tab transitions, and detail panels use `160–200ms` precision easing (`--ease-precision`) and respect `prefers-reduced-motion`.
* **Internal Spacing:** Standardized `16px` (`p-4`) card padding (`12px` for compact `sm` cards); card footers use a subtle top border and `50%` Soft Ice Wash tint (`bg-muted/50`).
* **Integrated Data Library Panel:** Unified rounded `12px` white card stacking three seamless zones separated by `1px` hairline borders: top search/filter toolbar (`16px` padding), borderless full-width table body (tinted muted header row `13px`, comfortable `14px` vertical cell padding), and bottom pagination footer (`16px` padding).

### Inputs & Forms
* **Text Inputs & Selects:** `32px` (`h-8`) compact enterprise height, `8px` (`rounded-lg`) corners, `1px` Cool Cornflower stroke, transparent/white fill, Slate Periwinkle placeholder. Focus illuminates with an Electric Cobalt border and `3px` soft cobalt halo (`ring-ring/50`).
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

Use the bound project design system for new screens. Describe the Chinese business workflow, hierarchy, density and key states. See [page patterns](UPGRADE-PATTERNS.md) and the [Stitch workflow](../.agents/skills/v2-stitch-ui/SKILL.md).
