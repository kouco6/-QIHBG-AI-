// @ts-nocheck
// Docmost v0.97.0 AGPL-3.0; adapted 2026-11-20 for platform build.
import type {
  Node,
  ResolvedPos,
} from '@tiptap/pm/model'

export type CellPos = {
  pos: number
  start: number
  depth: number
  node: Node
}

export type CellSelectionRange = {
  $anchor: ResolvedPos
  $head: ResolvedPos
  // an array of column/row indexes
  indexes: number[]
}
