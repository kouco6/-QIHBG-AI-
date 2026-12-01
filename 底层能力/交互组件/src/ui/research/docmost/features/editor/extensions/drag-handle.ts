// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
// Enhanced with reliable top-level block move/drop indicator, single-click block quick-reorder menu,
// double-click full-block selection, and Alt+ArrowUp/Down block swapping.
import { Extension } from "@tiptap/core";
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from "@tiptap/pm/state";
import { Fragment, Slice } from "@tiptap/pm/model";
import type { Node, ResolvedPos } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { hasTabsBlock } from "@docmost/editor-ext";

export interface GlobalDragHandleOptions {
    dragHandleWidth: number;
    scrollThreshold: number;
    dragHandleSelector?: string;
    excludedTags: string[];
    customNodes: string[];
    atomNodes: string[];
}

function absoluteRect(node: Element) {
    const data = node.getBoundingClientRect();
    const modal = node.closest('[role="dialog"]');
    if (modal && window.getComputedStyle(modal).transform !== "none") {
        const modalRect = modal.getBoundingClientRect();
        return {
            top: data.top - modalRect.top,
            left: data.left - modalRect.left,
            width: data.width,
            height: data.height,
        };
    }
    return {
        top: data.top,
        left: data.left,
        width: data.width,
        height: data.height,
    };
}

function nodeDOMAtCoords(
    coords: { x: number; y: number },
    options: GlobalDragHandleOptions,
    view: EditorView,
) {
    const customSelectors = options.customNodes.flatMap((node) => [
        `[data-type=${node}]`,
        `.node-${node}`,
    ]);
    const customParagraphSelectors = options.customNodes.flatMap((node) => [
        `[data-type=${node}] p`,
        `.node-${node} p`,
    ]);
    const atomSelectors = options.atomNodes.flatMap((node) => [
        `[data-type=${node}]`,
        `.node-${node}`,
    ]);
    const selectors = [
        "li",
        "p:not(:first-child)",
        "pre",
        "blockquote",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        ".tableWrapper",
        ...customParagraphSelectors,
        ...customSelectors,
        ...atomSelectors,
    ].join(", ");
    const found = document
        .elementsFromPoint(coords.x, coords.y)
        .find((elem: Element) => {
            if (elem.closest(".ProseMirror") !== view.dom) return false;
            return elem.parentElement?.matches?.(".ProseMirror") || elem.matches(selectors);
        });
    if (found && atomSelectors.length > 0) {
        const atomWrapper = found.closest(atomSelectors.join(", "));
        if (atomWrapper) return atomWrapper;
    }
    return found;
}

function isCustomNodeDOM(elem: Element | null | undefined, options: GlobalDragHandleOptions): boolean {
    if (!elem) return false;
    for (const name of [...options.customNodes, ...options.atomNodes]) {
        if (elem.getAttribute("data-type") === name || elem.classList.contains(`node-${name}`)) {
            return true;
        }
    }
    return false;
}

/** Resolve any DOM element inside the editor to its top-level (depth=1) ProseMirror block start pos. */
function resolveTopBlockPos(dom: Element | null, view: EditorView): number | null {
    if (!dom || !view.dom.contains(dom)) return null;
    try {
        // Walk up to direct child of .ProseMirror for unambiguous top-level block position.
        let topDom: Element | null = dom;
        while (topDom && topDom.parentElement && topDom.parentElement !== view.dom) {
            topDom = topDom.parentElement;
        }
        if (topDom && topDom.parentElement === view.dom) {
            const rawPos = view.posAtDOM(topDom, 0);
            const clamped = Math.max(0, Math.min(rawPos, view.state.doc.content.size));
            const $pos = view.state.doc.resolve(clamped);
            if ($pos.depth >= 1) return $pos.before(1);
            // If rawPos landed right between top-level nodes, check nodeAfter
            if (view.state.doc.nodeAt(clamped)) return clamped;
        }
    } catch {
        /* Fallback to coordinate resolution */
    }
    const rect = dom.getBoundingClientRect();
    const hit = view.posAtCoords({ left: rect.left + Math.min(24, rect.width / 2), top: rect.top + Math.min(12, rect.height / 2) });
    if (!hit) return null;
    const $pos = view.state.doc.resolve(Math.max(0, Math.min(hit.pos, view.state.doc.content.size)));
    if ($pos.depth >= 1) return $pos.before(1);
    return view.state.doc.nodeAt(hit.pos) ? hit.pos : null;
}

function getTopBlockInfo(doc: Node, from: number): { index: number; from: number; to: number; node: Node } | null {
    let offset = 0;
    for (let i = 0; i < doc.childCount; i++) {
        const child = doc.child(i);
        if (offset === from) {
            return { index: i, from: offset, to: offset + child.nodeSize, node: child };
        }
        offset += child.nodeSize;
    }
    return null;
}

function selectFullBlock(view: EditorView, blockFrom: number, mode: "node" | "content"): boolean {
    const info = getTopBlockInfo(view.state.doc, blockFrom);
    if (!info) return false;
    view.focus();
    const { doc } = view.state;
    let sel: Selection;
    if (mode === "content" && info.node.isTextblock && info.node.content.size > 0) {
        sel = TextSelection.create(doc, info.from + 1, info.to - 1);
    } else if (NodeSelection.isSelectable(info.node)) {
        sel = NodeSelection.create(doc, info.from);
    } else {
        sel = TextSelection.create(doc, Math.min(info.from + 1, doc.content.size), Math.max(info.from + 1, info.to - 1));
    }
    view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
    return true;
}

function swapTopBlock(view: EditorView, blockFrom: number, direction: "up" | "down"): number | null {
    const { state } = view;
    const info = getTopBlockInfo(state.doc, blockFrom);
    if (!info) return null;
    const neighborIndex = direction === "up" ? info.index - 1 : info.index + 1;
    if (neighborIndex < 0 || neighborIndex >= state.doc.childCount) return null;
    const neighbor = state.doc.child(neighborIndex);
    const destination = direction === "up" ? info.from - neighbor.nodeSize : info.from + neighbor.nodeSize;
    const tr = state.tr.delete(info.from, info.to).insert(destination, info.node);
    tr.doc.check();
    if (NodeSelection.isSelectable(info.node)) {
        tr.setSelection(NodeSelection.create(tr.doc, destination));
    } else {
        tr.setSelection(Selection.near(tr.doc.resolve(Math.min(destination + 1, tr.doc.content.size))));
    }
    tr.scrollIntoView();
    view.dispatch(tr);
    view.focus();
    return destination;
}

function duplicateTopBlock(view: EditorView, blockFrom: number): boolean {
    const { state } = view;
    const info = getTopBlockInfo(state.doc, blockFrom);
    if (!info) return false;
    const copyNode = state.schema.nodeFromJSON(info.node.toJSON());
    const tr = state.tr.insert(info.to, copyNode);
    tr.doc.check();
    if (NodeSelection.isSelectable(copyNode)) {
        tr.setSelection(NodeSelection.create(tr.doc, info.to));
    }
    tr.scrollIntoView();
    view.dispatch(tr);
    view.focus();
    return true;
}

function deleteTopBlock(view: EditorView, blockFrom: number): boolean {
    const { state } = view;
    const info = getTopBlockInfo(state.doc, blockFrom);
    if (!info) return false;
    const tr = state.tr.delete(info.from, info.to);
    tr.doc.check();
    view.dispatch(tr);
    view.focus();
    return true;
}

function moveTopBlockToIndex(view: EditorView, sourceFrom: number, targetIndex: number): boolean {
    const { state } = view;
    const source = getTopBlockInfo(state.doc, sourceFrom);
    if (!source) return false;
    // targetIndex is an insertion slot in [0..childCount] in the original document
    if (targetIndex === source.index || targetIndex === source.index + 1) return false;
    let insertPos = 0;
    for (let i = 0; i < targetIndex && i < state.doc.childCount; i++) {
        insertPos += state.doc.child(i).nodeSize;
    }
    const tr = state.tr;
    tr.delete(source.from, source.to);
    const mappedInsert = tr.mapping.map(insertPos, -1);
    tr.insert(mappedInsert, source.node);
    tr.doc.check();
    if (NodeSelection.isSelectable(source.node)) {
        tr.setSelection(NodeSelection.create(tr.doc, mappedInsert));
    } else {
        tr.setSelection(Selection.near(tr.doc.resolve(Math.min(mappedInsert + 1, tr.doc.content.size))));
    }
    tr.scrollIntoView();
    view.dispatch(tr);
    view.focus();
    return true;
}

function computeDropSlot(view: EditorView, clientY: number): { slot: number; indicatorY: number; left: number; width: number } | null {
    const children = Array.from(view.dom.children).filter((el) => el instanceof HTMLElement) as HTMLElement[];
    if (!children.length) return null;
    const editorRect = view.dom.getBoundingClientRect();
    for (let i = 0; i < children.length; i++) {
        const rect = children[i].getBoundingClientRect();
        const mid = rect.top + rect.height / 2;
        if (clientY < mid) {
            return { slot: i, indicatorY: rect.top - 2, left: editorRect.left, width: editorRect.width };
        }
    }
    const last = children[children.length - 1].getBoundingClientRect();
    return { slot: children.length, indicatorY: last.bottom + 2, left: editorRect.left, width: editorRect.width };
}

function getDirectTarget($pos: ResolvedPos, ancestorDepth: number) {
    const ancestor = $pos.node(ancestorDepth);
    if (ancestor.childCount === 0) return null;
    if ($pos.depth > ancestorDepth) {
        const childDepth = ancestorDepth + 1;
        return { pos: $pos.before(childDepth), node: $pos.node(childDepth) };
    }
    const index = $pos.index(ancestorDepth);
    const childIndex = Math.min(index, ancestor.childCount - 1);
    if (childIndex < 0) return null;
    return { pos: $pos.posAtIndex(childIndex, ancestorDepth), node: ancestor.child(childIndex) };
}

type DragSource = { from: number; to: number; node: Node };

function moveNodeWithinTabPanel(view: EditorView, dropPos: number, source: DragSource): boolean {
    const { state } = view;
    const { from: sourceFrom, to: sourceTo, node: sourceNode } = source;
    const $drop = state.doc.resolve(dropPos);
    const panelDepth = $drop.depth;
    if (dropPos > sourceFrom && dropPos < sourceTo) return false;
    let insertPos: number;
    const target = getDirectTarget($drop, panelDepth);
    if (!target) {
        insertPos = $drop.start(panelDepth);
    } else {
        const targetStart = target.pos;
        const targetEnd = targetStart + target.node.nodeSize;
        insertPos = dropPos >= (targetStart + targetEnd) / 2 ? targetEnd : targetStart;
    }
    if (insertPos === sourceFrom || insertPos === sourceTo) return false;
    const tr = state.tr;
    tr.delete(sourceFrom, sourceTo);
    const insertAt = tr.mapping.map(insertPos, -1);
    const $insert = tr.doc.resolve(insertAt);
    const index = $insert.index();
    if (!$insert.parent.canReplace(index, index, Fragment.from(sourceNode))) return false;
    tr.insert(insertAt, sourceNode);
    const $placed = tr.doc.resolve(Math.min(insertAt, tr.doc.content.size));
    tr.setSelection(Selection.near($placed));
    tr.scrollIntoView();
    view.dispatch(tr);
    return true;
}

export function DragHandlePlugin(options: GlobalDragHandleOptions & { pluginKey: string }) {
    let dragSource: DragSource | null = null;
    let activeBlockPos: number | null = null;
    let activeBlockDom: Element | null = null;
    let menuOpen = false;

    let dragHandleElement: HTMLElement | null = null;
    let menuElement: HTMLElement | null = null;
    let indicatorElement: HTMLElement | null = null;

    function hideIndicator() {
        indicatorElement?.classList.add("hide");
    }
    function hideMenu() {
        menuOpen = false;
        menuElement?.classList.add("hide");
    }
    function hideDragHandle() {
        if (menuOpen) return;
        dragHandleElement?.classList.add("hide");
    }
    function showDragHandle() {
        dragHandleElement?.classList.remove("hide");
    }

    function positionMenuNearHandle(view: EditorView) {
        if (!dragHandleElement || !menuElement || activeBlockPos === null) return;
        const info = getTopBlockInfo(view.state.doc, activeBlockPos);
        if (!info) {
            hideMenu();
            return;
        }
        const rect = dragHandleElement.getBoundingClientRect();
        const upBtn = menuElement.querySelector<HTMLButtonElement>('[data-block-action="up"]');
        const downBtn = menuElement.querySelector<HTMLButtonElement>('[data-block-action="down"]');
        if (upBtn) upBtn.disabled = info.index === 0;
        if (downBtn) downBtn.disabled = info.index >= view.state.doc.childCount - 1;
        menuElement.classList.remove("hide");
        const menuW = menuElement.offsetWidth || 220;
        const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, rect.left));
        const top = Math.max(8, rect.top - 36);
        menuElement.style.left = `${left}px`;
        menuElement.style.top = `${top}px`;
        menuOpen = true;
    }

    function handleDragStart(event: DragEvent, view: EditorView) {
        hideMenu();
        view.focus();
        if (!event.dataTransfer) return;

        let blockPos = activeBlockPos;
        let dom = activeBlockDom;
        if (blockPos === null || !dom || !view.dom.contains(dom)) {
            dom = nodeDOMAtCoords({ x: event.clientX + 40 + options.dragHandleWidth, y: event.clientY }, options, view) || null;
            blockPos = resolveTopBlockPos(dom, view);
        }
        if (blockPos === null) return;
        const info = getTopBlockInfo(view.state.doc, blockPos);
        if (!info) return;

        document.addEventListener(
            "dragend",
            () => {
                dragSource = null;
                view.dragging = null;
                view.dom.classList.remove("dragging");
                hideIndicator();
            },
            { once: true },
        );

        selectFullBlock(view, info.from, "node");
        dragSource = { from: info.from, to: info.to, node: info.node };

        const slice = new Slice(Fragment.from(info.node), 0, 0);
        const { dom: clipDom, text } = view.serializeForClipboard(slice);
        event.dataTransfer.clearData();
        event.dataTransfer.setData("text/html", clipDom.innerHTML);
        event.dataTransfer.setData("text/plain", text);
        event.dataTransfer.setData("application/x-qihbg-block-move", String(info.from));
        event.dataTransfer.effectAllowed = "move";

        const previewDom = dom instanceof HTMLElement ? dom : (view.nodeDOM(info.from) as HTMLElement | null);
        if (previewDom instanceof HTMLElement) {
            event.dataTransfer.setDragImage(previewDom, 0, 0);
        }
        view.dom.classList.add("dragging");
        view.dragging = { slice, move: !event.altKey };
    }

    function hideHandleOnEditorOut(event: MouseEvent) {
        if (menuOpen) return;
        const related = event.relatedTarget as HTMLElement | null;
        if (
            related &&
            (related.closest?.(".tiptap") ||
                related.closest?.(".drag-handle") ||
                related.closest?.(".drag-handle-menu"))
        ) {
            return;
        }
        hideDragHandle();
    }

    return new Plugin({
        key: new PluginKey(options.pluginKey),
        view: (view) => {
            const handleBySelector = options.dragHandleSelector
                ? document.querySelector<HTMLElement>(options.dragHandleSelector)
                : null;
            dragHandleElement = handleBySelector ?? document.createElement("div");
            dragHandleElement.draggable = true;
            dragHandleElement.dataset.dragHandle = "";
            dragHandleElement.classList.add("drag-handle");
            dragHandleElement.title = "拖动上下移动 · 单击展开块操作";
            dragHandleElement.setAttribute("role", "button");
            dragHandleElement.setAttribute("aria-label", "内容块操作手柄");

            menuElement = document.createElement("div");
            menuElement.className = "drag-handle-menu hide";
            menuElement.setAttribute("role", "toolbar");
            menuElement.setAttribute("aria-label", "内容块快捷操作");
            menuElement.innerHTML =
                '<button type="button" data-block-action="up" title="向上移动内容块（Alt+↑）">↑ 上移</button>' +
                '<button type="button" data-block-action="down" title="向下移动内容块（Alt+↓）">↓ 下移</button>' +
                '<button type="button" data-block-action="duplicate" title="复制内容块">复制</button>' +
                '<button type="button" data-block-action="delete" data-danger="true" title="删除内容块">删除</button>';

            indicatorElement = document.createElement("div");
            indicatorElement.className = "drag-drop-indicator hide";

            const onDragHandleDragStart = (e: DragEvent) => handleDragStart(e, view);
            const onDragHandleDrag = (e: DragEvent) => {
                hideDragHandle();
                const scrollY = window.scrollY;
                if (e.clientY > 0 && e.clientY < options.scrollThreshold) {
                    window.scrollTo({ top: scrollY - 30, behavior: "smooth" });
                } else if (e.clientY > 0 && window.innerHeight - e.clientY < options.scrollThreshold) {
                    window.scrollTo({ top: scrollY + 30, behavior: "smooth" });
                }
            };
            const onHandleClick = (e: MouseEvent) => {
                if (!view.editable || activeBlockPos === null) return;
                e.preventDefault();
                e.stopPropagation();
                selectFullBlock(view, activeBlockPos, "node");
                if (menuOpen) hideMenu();
                else positionMenuNearHandle(view);
            };
            const onMenuMouseDown = (e: MouseEvent) => {
                // Keep editor focus intact while clicking action buttons
                e.preventDefault();
                e.stopPropagation();
            };
            const onMenuClick = (e: MouseEvent) => {
                const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-block-action]");
                if (!btn || !view.editable || activeBlockPos === null) return;
                e.preventDefault();
                e.stopPropagation();
                const action = btn.dataset.blockAction;
                if (action === "up" || action === "down") {
                    const nextPos = swapTopBlock(view, activeBlockPos, action);
                    if (nextPos !== null) {
                        activeBlockPos = nextPos;
                        const movedDom = view.nodeDOM(nextPos);
                        if (movedDom instanceof Element) {
                            activeBlockDom = movedDom;
                            const rect = absoluteRect(movedDom);
                            if (dragHandleElement) {
                                dragHandleElement.style.top = `${rect.top + 4}px`;
                            }
                        }
                        positionMenuNearHandle(view);
                    }
                } else if (action === "duplicate") {
                    duplicateTopBlock(view, activeBlockPos);
                    hideMenu();
                } else if (action === "delete") {
                    deleteTopBlock(view, activeBlockPos);
                    activeBlockPos = null;
                    hideMenu();
                    hideDragHandle();
                }
            };
            const onOutsideDown = (e: MouseEvent) => {
                if (!menuOpen) return;
                const t = e.target as HTMLElement | null;
                if (t?.closest?.(".drag-handle-menu") || t?.closest?.(".drag-handle")) return;
                hideMenu();
            };

            dragHandleElement.addEventListener("dragstart", onDragHandleDragStart);
            dragHandleElement.addEventListener("drag", onDragHandleDrag);
            dragHandleElement.addEventListener("click", onHandleClick);
            menuElement.addEventListener("mousedown", onMenuMouseDown);
            menuElement.addEventListener("click", onMenuClick);
            document.addEventListener("mousedown", onOutsideDown, true);

            hideDragHandle();
            if (!handleBySelector) {
                view?.dom?.parentElement?.appendChild(dragHandleElement);
            }
            view?.dom?.parentElement?.appendChild(menuElement);
            view?.dom?.parentElement?.appendChild(indicatorElement);
            view?.dom?.parentElement?.addEventListener("mouseout", hideHandleOnEditorOut);

            return {
                destroy: () => {
                    if (!handleBySelector) dragHandleElement?.remove?.();
                    menuElement?.remove?.();
                    indicatorElement?.remove?.();
                    dragHandleElement?.removeEventListener("drag", onDragHandleDrag);
                    dragHandleElement?.removeEventListener("dragstart", onDragHandleDragStart);
                    dragHandleElement?.removeEventListener("click", onHandleClick);
                    menuElement?.removeEventListener("mousedown", onMenuMouseDown);
                    menuElement?.removeEventListener("click", onMenuClick);
                    document.removeEventListener("mousedown", onOutsideDown, true);
                    view?.dom?.parentElement?.removeEventListener("mouseout", hideHandleOnEditorOut);
                    dragHandleElement = null;
                    menuElement = null;
                    indicatorElement = null;
                },
            };
        },
        props: {
            handleKeyDown: (view, event) => {
                if (!view.editable || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
                const { selection } = view.state;
                const $from = selection.$from;
                const blockFrom = $from.depth >= 1 ? $from.before(1) : selection.from;
                const nextPos = swapTopBlock(view, blockFrom, event.key === "ArrowUp" ? "up" : "down");
                if (nextPos !== null) {
                    event.preventDefault();
                    activeBlockPos = nextPos;
                    return true;
                }
                return false;
            },
            handleDOMEvents: {
                mousemove: (view, event) => {
                    if (!view.editable || menuOpen) return;
                    const node = nodeDOMAtCoords(
                        { x: event.clientX + 50 + options.dragHandleWidth, y: event.clientY },
                        options,
                        view,
                    );
                    const notDragging = node?.closest(".not-draggable");
                    const notDraggingMatch = node?.matches(".not-draggable-match");
                    const excludedTagList = options.excludedTags.concat(["ol", "ul"]).join(", ");
                    if (!(node instanceof Element) || node.matches(excludedTagList) || notDragging || notDraggingMatch) {
                        hideDragHandle();
                        return;
                    }
                    const topPos = resolveTopBlockPos(node, view);
                    if (topPos === null) {
                        hideDragHandle();
                        return;
                    }
                    activeBlockPos = topPos;
                    activeBlockDom = node;

                    const isCustomNode = isCustomNodeDOM(node, options);
                    if (isCustomNode) {
                        const rendererOuter = (node.closest(".react-renderer") as HTMLElement | null) ?? node;
                        const inner = (rendererOuter.firstElementChild as HTMLElement | null) ?? rendererOuter;
                        const innerRect = absoluteRect(inner);
                        if (!dragHandleElement) return;
                        dragHandleElement.style.left = `${innerRect.left + 4}px`;
                        dragHandleElement.style.top = `${innerRect.top + 4}px`;
                        showDragHandle();
                        return;
                    }
                    const tableWrap = node.closest(".tableWrapper");
                    if (tableWrap) {
                        const tRect = absoluteRect(tableWrap);
                        if (!dragHandleElement) return;
                        dragHandleElement.style.left = `${Math.max(4, tRect.left - options.dragHandleWidth - 6)}px`;
                        dragHandleElement.style.top = `${tRect.top + 4}px`;
                        showDragHandle();
                        return;
                    }
                    const compStyle = window.getComputedStyle(node);
                    const parsedLineHeight = parseInt(compStyle.lineHeight, 10);
                    const lineHeight = isNaN(parsedLineHeight) ? parseInt(compStyle.fontSize) * 1.2 : parsedLineHeight;
                    const paddingTop = parseInt(compStyle.paddingTop, 10);
                    const rect = absoluteRect(node);
                    rect.top += (lineHeight - 24) / 2 + paddingTop;
                    if (node.matches("ul:not([data-type=taskList]) li, ol li")) {
                        rect.left -= options.dragHandleWidth;
                    }
                    rect.width = options.dragHandleWidth;
                    if (!dragHandleElement) return;
                    dragHandleElement.style.left = `${Math.max(4, rect.left - rect.width - 2)}px`;
                    dragHandleElement.style.top = `${rect.top}px`;
                    showDragHandle();
                },
                keydown: () => {
                    hideMenu();
                    hideDragHandle();
                },
                mousewheel: () => {
                    hideMenu();
                    hideDragHandle();
                },
                dragstart: (view) => {
                    view.dom.classList.add("dragging");
                },
                dragover: (view, event) => {
                    if (!dragSource || !view.editable) return;
                    event.preventDefault();
                    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
                    const slotInfo = computeDropSlot(view, event.clientY);
                    if (slotInfo && indicatorElement) {
                        indicatorElement.style.left = `${slotInfo.left}px`;
                        indicatorElement.style.top = `${slotInfo.indicatorY}px`;
                        indicatorElement.style.width = `${slotInfo.width}px`;
                        indicatorElement.classList.remove("hide");
                    }
                },
                dragleave: (_view, event) => {
                    const related = event.relatedTarget as HTMLElement | null;
                    if (!related || !related.closest?.(".ProseMirror")) hideIndicator();
                },
                drop: (view, event) => {
                    view.dom.classList.remove("dragging");
                    hideIndicator();
                    hideDragHandle();
                    if (!dragSource || !view.editable) return;
                    const source = dragSource;
                    dragSource = null;
                    view.dragging = null;

                    const dropPos = view.posAtCoords({ left: event.clientX, top: event.clientY });
                    if (dropPos) {
                        const resolvedPos = view.state.doc.resolve(dropPos.pos);
                        if (resolvedPos.parent.type.name === "tabPanel") {
                            if (!hasTabsBlock(Fragment.from(source.node))) {
                                moveNodeWithinTabPanel(view, dropPos.pos, source);
                            }
                            event.preventDefault();
                            return true;
                        }
                    }

                    const slotInfo = computeDropSlot(view, event.clientY);
                    if (slotInfo) {
                        moveTopBlockToIndex(view, source.from, slotInfo.slot);
                        event.preventDefault();
                        return true;
                    }
                },
                dragend: (view) => {
                    view.dom.classList.remove("dragging");
                    hideIndicator();
                    dragSource = null;
                },
            },
        },
    });
}

const GlobalDragHandle = Extension.create({
    name: "globalDragHandle",
    addOptions() {
        return {
            dragHandleWidth: 20,
            scrollThreshold: 100,
            dragHandleSelector: undefined,
            excludedTags: [],
            customNodes: [],
            atomNodes: [],
        };
    },
    addProseMirrorPlugins() {
        return [
            DragHandlePlugin({
                pluginKey: "globalDragHandle",
                dragHandleWidth: this.options.dragHandleWidth,
                scrollThreshold: this.options.scrollThreshold,
                dragHandleSelector: this.options.dragHandleSelector,
                excludedTags: this.options.excludedTags,
                customNodes: this.options.customNodes,
                atomNodes: this.options.atomNodes,
            }),
        ];
    },
});
export default GlobalDragHandle;
