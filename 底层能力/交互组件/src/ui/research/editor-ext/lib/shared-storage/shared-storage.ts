// @ts-nocheck
// Docmost v0.97.0 AGPL-3.0; adapted 2026-11-20 for platform build.
import { Extension } from "@tiptap/core";

declare module "@tiptap/core" {
  interface Storage {
    shared: Record<string, any>;
  }
}

const SharedStorage = Extension.create({
  name: "shared",

  addStorage() {
    return {};
  },
});

export { SharedStorage };
