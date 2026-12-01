// @ts-nocheck
// Docmost v0.97.0 AGPL-3.0; adapted 2026-11-20 & 2026-11-25 for platform build.
// Pin-offset measurement and watcher used by the table header-pin controller.

const APP_BAR_FALLBACK_HEIGHT = 64;

export const EDITOR_PIN_OFFSET_VAR = '--editor-pin-offset';

// Selectors for fixed/sticky surfaces above window-scrolled editors (e.g. templates page).
const PIN_ANCHOR_SELECTORS = [
  'header.sticky',
  '[data-page-header]',
  '.research-shared-toolbar',
  '[data-fixed-toolbar]',
] as const;

export function computePinTop(scrollPane?: HTMLElement | null): number {
  if (scrollPane) {
    return scrollPane.getBoundingClientRect().top;
  }
  let bottom = APP_BAR_FALLBACK_HEIGHT;
  for (const sel of PIN_ANCHOR_SELECTORS) {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (!el) continue;
    const style = window.getComputedStyle(el);
    if (style.position !== 'fixed' && style.position !== 'sticky') continue;
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 && rect.top <= bottom + 4 && rect.bottom > bottom) {
      bottom = rect.bottom;
    }
  }
  return bottom;
}

export const pinOffsetWatcher = {
  refs: 0,
  resizeObserver: null as ResizeObserver | null,
  scrollHandler: null as (() => void) | null,
  rafPending: false,
  lastValue: -1,

  acquire() {
    if (this.refs++ > 0) return;
    this.publish();
    const schedule = () => {
      if (this.rafPending) return;
      this.rafPending = true;
      requestAnimationFrame(() => {
        this.rafPending = false;
        this.publish();
      });
    };
    this.resizeObserver = new ResizeObserver(schedule);
    this.resizeObserver.observe(document.body);
    this.scrollHandler = schedule;
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
  },

  release() {
    if (--this.refs > 0) return;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.scrollHandler) {
      window.removeEventListener('scroll', this.scrollHandler);
      window.removeEventListener('resize', this.scrollHandler);
      this.scrollHandler = null;
    }
    document.documentElement.style.removeProperty(EDITOR_PIN_OFFSET_VAR);
    this.lastValue = -1;
  },

  publish() {
    const top = computePinTop(null);
    if (Math.abs(top - this.lastValue) < 0.5) return;
    this.lastValue = top;
    document.documentElement.style.setProperty(EDITOR_PIN_OFFSET_VAR, `${Math.round(top)}px`);
  },
};
