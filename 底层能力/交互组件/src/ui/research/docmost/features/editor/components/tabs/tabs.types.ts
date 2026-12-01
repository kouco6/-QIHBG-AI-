// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
export type TabActions = {
    rename: (index: number) => void;
    finishRename: (index: number, label: string | null) => void;
    duplicate: (index: number) => void;
    move: (from: number, to: number) => void;
    remove: (index: number) => void;
};
