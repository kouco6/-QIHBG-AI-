// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
export const CleanStyles = Extension.create({
    name: "cleanStyles",
    priority: 80,
    addProseMirrorPlugins() {
        return [
            new Plugin({
                key: new PluginKey("cleanStyles"),
                props: {
                    transformPastedHTML(html) {
                        return html.replace(/\s+style="[^"]*"/gi, "");
                    },
                },
            }),
        ];
    },
});
