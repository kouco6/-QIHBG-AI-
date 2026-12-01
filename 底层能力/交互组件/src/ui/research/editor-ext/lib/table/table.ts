// @ts-nocheck
// Docmost v0.97.0 AGPL-3.0; adapted 2026-11-20 for platform build.
import { Table } from "@tiptap/extension-table";
import { Editor } from "@tiptap/core";
import { DOMOutputSpec } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { cellAround } from "@tiptap/pm/tables";

const LIST_TYPES = ["bulletList", "orderedList", "taskList"];

function isInList(editor: Editor): boolean {
  const { $from } = editor.state.selection;

  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (LIST_TYPES.includes(node.type.name)) {
      return true;
    }
  }

  return false;
}

function handleListIndent(editor: Editor): boolean {
  return (
    editor.commands.sinkListItem("listItem") ||
    editor.commands.sinkListItem("taskItem")
  );
}

function handleListOutdent(editor: Editor): boolean {
  return (
    editor.commands.liftListItem("listItem") ||
    editor.commands.liftListItem("taskItem")
  );
}

export const CustomTable = Table.extend({

  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      "Mod-a": () => {
        const { state, view } = this.editor;
        const { selection, doc } = state;

        // Stage 3: if whole table is already selected as a NodeSelection, let Mod-a select the whole document.
        if (selection instanceof NodeSelection && selection.node.type.name === "table") {
          return false;
        }

        const $cellPos = cellAround(selection.$anchor);
        if (!$cellPos) return false;

        // Locate enclosing table start position for Stage 2 (whole-table selection).
        let tablePos: number | null = null;
        for (let d = $cellPos.depth; d > 0; d--) {
          if ($cellPos.node(d).type.name === "table") {
            tablePos = $cellPos.before(d);
            break;
          }
        }

        const selectWholeTable = () => {
          if (tablePos === null) return false;
          try {
            view.dispatch(state.tr.setSelection(NodeSelection.create(doc, tablePos)));
            return true;
          } catch {
            return false;
          }
        };

        const cellNode = doc.nodeAt($cellPos.pos);
        // Empty cell -> jump straight to selecting the entire table (Stage 2).
        if (!cellNode || !cellNode.textContent) {
          return selectWholeTable();
        }

        const from = $cellPos.pos + 1;
        const to = $cellPos.pos + cellNode.nodeSize - 1;
        if (from >= to) return selectWholeTable();

        const nextSel = TextSelection.between(
          doc.resolve(from),
          doc.resolve(to),
          1,
        );
        // Stage 2: cell content is already fully selected -> escalate to selecting the entire table!
        if (!nextSel || selection.eq(nextSel)) {
          return selectWholeTable();
        }

        // Stage 1: select all content inside the current cell first.
        view.dispatch(state.tr.setSelection(nextSel));
        return true;
      },
      Tab: () => {
        // If we're in a list within a table, handle list indentation
        if (isInList(this.editor) && this.editor.isActive("table")) {
          if (handleListIndent(this.editor)) {
            return true;
          }
        }

        // Otherwise, use default table navigation
        if (this.editor.commands.goToNextCell()) {
          return true;
        }

        if (!this.editor.can().addRowAfter()) {
          return false;
        }

        return this.editor.chain().addRowAfter().goToNextCell().run();
      },
      "Shift-Tab": () => {
        // If we're in a list within a table, handle list outdentation
        if (isInList(this.editor) && this.editor.isActive("table")) {
          if (handleListOutdent(this.editor)) {
            return true;
          }
        }

        // Otherwise, use default table navigation
        return this.editor.commands.goToPreviousCell();
      },
    };
  },

  renderHTML({ node, HTMLAttributes }) {
    // https://github.com/ueberdosis/tiptap/issues/4872#issuecomment-2717554498
    const originalRender = this.parent?.({ node, HTMLAttributes });
    const wrapper: DOMOutputSpec = [
      "div",
      { class: "tableWrapper" },
      originalRender,
    ];
    return wrapper;
  },
});
