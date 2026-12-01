// @ts-nocheck
// Docmost v0.97.0 AGPL-3.0; adapted 2026-11-20 for platform build.
import { generateNodeId } from "../utils";
import { UniqueID as TiptapUniqueID } from "@tiptap/extension-unique-id";

export const UniqueID = TiptapUniqueID.extend({
  addOptions() {
    return {
      ...this.parent?.(),
      generateID: () => generateNodeId(),
    };
  },
});
