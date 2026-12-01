// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
import styles from './doc-tree-drag-preview.module.css';
type Props = {
    label: string;
};
export function DocTreeDragPreview({ label }: Props) {
    return <div className={styles.preview}>{label || 'Untitled'}</div>;
}
