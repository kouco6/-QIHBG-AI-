// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
type LibraryItems = any;
type LibraryPersistedData = {
    libraryItems: LibraryItems;
};
export interface LibraryPersistenceAdapter {
    load(metadata: {
        source: "load" | "save";
    }): Promise<{
        libraryItems: LibraryItems;
    } | null> | {
        libraryItems: LibraryItems;
    } | null;
    save(libraryData: LibraryPersistedData): Promise<void> | void;
}
export function localStorageLibraryAdapter(owner: string): LibraryPersistenceAdapter {
const LOCAL_STORAGE_KEY = 'qihbg:research:library:' + owner;
return {
    async load() {
        try {
            const data = localStorage.getItem(LOCAL_STORAGE_KEY);
            if (data) {
                return JSON.parse(data);
            }
        }
        catch (e) {
            console.error("Error downloading Excalidraw library from localStorage", e);
        }
        return null;
    },
    async save(libraryData) {
        try {
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(libraryData));
        }
        catch (e) {
            console.error("Error while saving library from Excalidraw to localStorage", e);
        }
    },
};
}
