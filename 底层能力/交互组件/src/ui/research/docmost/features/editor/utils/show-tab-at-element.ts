// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
// opens the hidden tab around an element the way find in page does, so it can be scrolled to
export function showTabAtElement(element: Element) {
    element
        .closest(".dm-tab-hidden")
        ?.dispatchEvent(new Event("beforematch", { bubbles: true }));
}
