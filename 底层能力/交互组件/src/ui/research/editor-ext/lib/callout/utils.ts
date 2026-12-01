// @ts-nocheck
// Docmost v0.97.0 AGPL-3.0; adapted 2026-11-20 for platform build.
export type CalloutType =
  | 'default'
  | 'info'
  | 'note'
  | 'success'
  | 'warning'
  | 'danger';
const validCalloutTypes = [
  'default',
  'info',
  'note',
  'success',
  'warning',
  'danger',
];

export function getValidCalloutType(value: string): string {
  if (value) {
    return validCalloutTypes.includes(value) ? value : 'info';
  }
}
