// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
import { Suspense } from "react";
import { lazyWithPrefetch } from "@research-docmost/lib/lazy-prefetch.ts";
import { NodeViewProps } from "@tiptap/react";
const ExcalidrawView = lazyWithPrefetch(() => import("@research-docmost/features/editor/components/excalidraw/excalidraw-view.tsx"));
export default function ExcalidrawViewLazy(props: NodeViewProps) {
    return (<Suspense fallback={null}>
      <ExcalidrawView {...props}/>
    </Suspense>);
}
