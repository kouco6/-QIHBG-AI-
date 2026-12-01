// @ts-nocheck
// Docmost v0.97.0 AGPL-3.0; adapted 2026-11-20 for platform build.
export function getColStyleDeclaration(minWidth: number, width: number | undefined): [string, string] {
  if (width) {
    return ['width', `${Math.max(width, minWidth)}px`]
  }

  return ['min-width', `${minWidth}px`]
}
