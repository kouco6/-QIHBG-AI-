// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
import { Range } from "@tiptap/core";
import { useEditor } from "@tiptap/react";
export type CommandProps = {
    editor: ReturnType<typeof useEditor>;
    range: Range;
};
export type CommandListProps = {
    items: SlashMenuGroupedItemsType;
    command: (item: SlashMenuItemType) => void;
    editor: ReturnType<typeof useEditor>;
    range: Range;
};
export type SlashMenuItemType = {
    title: string;
    description: string;
    icon: any;
    separator?: true;
    searchTerms: string[];
    command: (props: CommandProps) => void;
    disable?: (editor: ReturnType<typeof useEditor>) => boolean;
    requiresBases?: true;
};
export type SlashMenuGroupedItemsType = {
    [category: string]: SlashMenuItemType[];
};
