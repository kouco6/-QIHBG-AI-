// @ts-nocheck
// Docmost v0.97.0 AGPL-3.0; adapted 2026-11-20 & 2026-11-25 for platform build.
// Per-table header-pin controller: native sticky when table fits horizontally inside wrapper,
// calibrated translateY fallback when horizontally scrollable, supporting both independent scroll panes and window scroll.

import { computePinTop, pinOffsetWatcher } from './offset';

const WRAPPER_NO_OVERFLOW = 'tableWrapperNoOverflow';
const HEADER_PINNED = 'tableHeaderPinned';
const HEADER_PANE_STICKY = 'tableHeaderPaneSticky';
const PIN_OFFSET_VAR = '--table-pin-offset';

type PinMode = 'off' | 'native' | 'fallback';

function firstRowIsAllHeaders(row: HTMLTableRowElement | null): boolean {
  if (!row) return false;
  const cells = Array.from(row.cells);
  return cells.length > 0 && cells.every((c) => c.tagName === 'TH');
}

function isNestedTable(wrapper: HTMLElement): boolean {
  return wrapper.closest('table .tableWrapper') !== null;
}

function findScrollPane(wrapper: HTMLElement): HTMLElement | null {
  const pane = wrapper.closest('[data-scroll-pane="true"]') as HTMLElement | null;
  if (!pane) return null;
  const style = window.getComputedStyle(pane);
  if (style.overflowY === 'auto' || style.overflowY === 'scroll') return pane;
  return null;
}

const fallbackControllers = new Set<TablePinController>();
let fallbackScrollListener: (() => void) | null = null;
let fallbackRafPending = false;

function ensureFallbackListener() {
  if (fallbackScrollListener) return;
  fallbackScrollListener = () => {
    if (fallbackRafPending) return;
    fallbackRafPending = true;
    requestAnimationFrame(() => {
      fallbackRafPending = false;
      for (const ctrl of fallbackControllers) ctrl.updateFallbackOffset();
    });
  };
  document.addEventListener('scroll', fallbackScrollListener, { passive: true, capture: true });
  window.addEventListener('resize', fallbackScrollListener, { passive: true });
}

function maybeTeardownFallbackListener() {
  if (!fallbackScrollListener || fallbackControllers.size > 0) return;
  document.removeEventListener('scroll', fallbackScrollListener, { capture: true });
  window.removeEventListener('resize', fallbackScrollListener);
  fallbackScrollListener = null;
  fallbackRafPending = false;
}

export class TablePinController {
  private wrapper: HTMLElement;
  private table: HTMLTableElement;
  private resizeObserver?: ResizeObserver;
  private mode: PinMode = 'off';
  private cachedHeaderRow: HTMLTableRowElement | null = null;

  constructor(wrapper: HTMLElement, table: HTMLTableElement) {
    this.wrapper = wrapper;
    this.table = table;
    pinOffsetWatcher.acquire();
    this.resizeObserver = new ResizeObserver(() => this.evaluate());
    this.resizeObserver.observe(this.wrapper);
    this.resizeObserver.observe(this.table);
    requestAnimationFrame(() => this.evaluate());
  }

  private getHeaderRow(): HTMLTableRowElement | null {
    if (this.cachedHeaderRow && this.table.contains(this.cachedHeaderRow)) {
      return this.cachedHeaderRow;
    }
    this.cachedHeaderRow = this.table.querySelector('tr');
    return this.cachedHeaderRow;
  }

  private isEligible(): boolean {
    return !isNestedTable(this.wrapper) && firstRowIsAllHeaders(this.getHeaderRow());
  }

  private evaluate() {
    if (!this.isEligible()) {
      this.apply('off');
      return;
    }
    const wrapperRect = this.wrapper.getBoundingClientRect();
    if (wrapperRect.width === 0 && wrapperRect.height === 0) return;

    const scrollPane = findScrollPane(this.wrapper);
    this.wrapper.classList.toggle(HEADER_PANE_STICKY, !!scrollPane);

    // Measure whether the table needs horizontal scrolling inside its wrapper.
    const fitsHorizontally = this.table.scrollWidth <= this.wrapper.clientWidth + 2;
    this.apply(fitsHorizontally ? 'native' : 'fallback');
    if (this.mode === 'fallback') {
      this.updateFallbackOffset();
    }
  }

  private apply(next: PinMode) {
    if (next === this.mode) return;

    if (this.mode === 'fallback' && next !== 'fallback') {
      fallbackControllers.delete(this);
      maybeTeardownFallbackListener();
    }

    this.mode = next;
    const cls = this.wrapper.classList;

    if (next === 'off') {
      cls.remove(HEADER_PINNED);
      cls.remove(WRAPPER_NO_OVERFLOW);
      cls.remove(HEADER_PANE_STICKY);
      this.wrapper.style.removeProperty(PIN_OFFSET_VAR);
    } else if (next === 'native') {
      cls.add(HEADER_PINNED);
      cls.add(WRAPPER_NO_OVERFLOW);
      this.wrapper.style.removeProperty(PIN_OFFSET_VAR);
    } else if (next === 'fallback') {
      cls.add(HEADER_PINNED);
      cls.remove(WRAPPER_NO_OVERFLOW);
      fallbackControllers.add(this);
      ensureFallbackListener();
      this.updateFallbackOffset();
    }
  }

  updateFallbackOffset() {
    const scrollPane = findScrollPane(this.wrapper);
    const pinTop = computePinTop(scrollPane);
    const tableRect = this.table.getBoundingClientRect();
    const headerRow = this.getHeaderRow();
    if (!headerRow) return;
    const rowHeight = headerRow.getBoundingClientRect().height;
    if (rowHeight <= 0) return;

    const active = tableRect.top < pinTop && tableRect.bottom > pinTop + rowHeight;
    if (active) {
      const offset = Math.max(0, Math.min(pinTop - tableRect.top, tableRect.height - rowHeight));
      this.wrapper.style.setProperty(PIN_OFFSET_VAR, `${offset}px`);
    } else {
      this.wrapper.style.removeProperty(PIN_OFFSET_VAR);
    }
  }

  refresh() {
    this.cachedHeaderRow = null;
    this.evaluate();
  }

  destroy() {
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    if (this.mode === 'fallback') {
      fallbackControllers.delete(this);
      maybeTeardownFallbackListener();
    }
    this.apply('off');
    pinOffsetWatcher.release();
  }
}

const controllers = new WeakMap<HTMLElement, TablePinController>();

export function attach(wrapper: HTMLElement) {
  if (controllers.has(wrapper)) return;
  const table = wrapper.querySelector(':scope > table') as HTMLTableElement | null;
  if (!table) return;
  controllers.set(wrapper, new TablePinController(wrapper, table));
}

export function detach(wrapper: HTMLElement) {
  const ctrl = controllers.get(wrapper);
  if (!ctrl) return;
  ctrl.destroy();
  controllers.delete(wrapper);
}

export function getController(wrapper: HTMLElement): TablePinController | undefined {
  return controllers.get(wrapper);
}
