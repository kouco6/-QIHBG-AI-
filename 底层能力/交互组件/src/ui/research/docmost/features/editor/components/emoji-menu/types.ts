// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
import { Range } from "@tiptap/core";
import { useEditor } from "@tiptap/react";
export type EmojiMartFrequentlyType = Record<string, number>;
export type CommandProps = {
    editor: ReturnType<typeof useEditor>;
    range: Range;
};
export type EmojiMenuItemType = {
    id: string;
    emoji: string;
    count?: number;
    command: (props: CommandProps) => void;
};
