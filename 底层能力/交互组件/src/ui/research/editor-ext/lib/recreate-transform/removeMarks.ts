// @ts-nocheck
// Docmost v0.97.0 AGPL-3.0; adapted 2026-11-20 for platform build.
import { Transform } from "@tiptap/pm/transform";
import { Node } from "@tiptap/pm/model";

export function removeMarks(doc: Node) {
  const tr = new Transform(doc);
  tr.removeMark(0, doc.nodeSize - 2);
  return tr.doc;
}
