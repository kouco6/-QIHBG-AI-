// @ts-nocheck
// Docmost v0.97.0 AGPL-3.0; adapted 2026-11-20 for platform build.
export function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}
