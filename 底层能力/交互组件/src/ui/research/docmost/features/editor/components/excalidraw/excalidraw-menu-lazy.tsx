// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
import { Suspense } from "react";
import { lazyWithPrefetch } from "@research-docmost/lib/lazy-prefetch.ts";
import { EditorMenuProps } from "@research-docmost/features/editor/components/table/types/types.ts";
const ExcalidrawMenu = lazyWithPrefetch(() => import("@research-docmost/features/editor/components/excalidraw/excalidraw-menu.tsx"));
export default function ExcalidrawMenuLazy(props: EditorMenuProps) {
    return (<Suspense fallback={null}>
      <ExcalidrawMenu {...props}/>
    </Suspense>);
}
