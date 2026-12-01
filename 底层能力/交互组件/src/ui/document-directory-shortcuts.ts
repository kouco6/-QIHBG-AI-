import type { KeyboardEvent } from 'react'

/** Never intercept editor, input, menu or browser shortcuts outside directory rows. */
export function documentDirectoryShortcut(event: KeyboardEvent): 'copy' | 'paste' | 'duplicate' | 'undo' | null {
  if (event.defaultPrevented || event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
    return null
  }
  const target = event.target as HTMLElement
  if (!target.closest('[role="treeitem"]') || target.closest('input,textarea,[contenteditable="true"],[role="menu"]')) {
    return null
  }
  return ({ c: 'copy', v: 'paste', d: 'duplicate', z: 'undo' } as const)[event.key.toLowerCase() as 'c' | 'v' | 'd' | 'z'] || null
}
