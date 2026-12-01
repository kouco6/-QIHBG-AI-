// Platform shared asynchronous IndexedDB local draft store with seamless legacy localStorage fallback.
// Keeps typing completely off the synchronous main thread while preserving beforeunload emergency durability.

const DB_NAME = 'qihbg-platform-drafts'
const DB_VERSION = 1
const STORE_NAME = 'drafts'
const DEFAULT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

export type StoredDraft<T> = {
  payload: T
  updatedAt: number
}

type DraftRow = {
  key: string
  payload: unknown
  updatedAt: number
}

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase | null>(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

function readLegacyLocalStorage<T>(key: string): StoredDraft<T> | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') return null
    const updatedMs =
      typeof parsed.updatedAt === 'number'
        ? parsed.updatedAt
        : typeof parsed.updated === 'string'
          ? Date.parse(parsed.updated) || 0
          : 0
    const payload = ('payload' in parsed ? parsed.payload : parsed) as T
    return { payload, updatedAt: updatedMs }
  } catch {
    return null
  }
}

export async function saveDraft<T>(key: string, payload: T): Promise<boolean> {
  const updatedAt = Date.now()
  const db = await openDb()
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        tx.objectStore(STORE_NAME).put({ key, payload, updatedAt } satisfies DraftRow)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'))
      })
      // Once safely persisted in IndexedDB, clean up legacy localStorage copy to free the 5MB quota.
      try {
        localStorage.removeItem(key)
      } catch {
        /* Ignore storage cleanup error. */
      }
      return true
    } catch {
      // Fall through to localStorage fallback.
    }
  }
  return saveDraftSyncFallback(key, payload, updatedAt)
}

export function saveDraftSyncFallback<T>(key: string, payload: T, updatedAt = Date.now()): boolean {
  try {
    localStorage.setItem(key, JSON.stringify({ payload, updatedAt, updated: new Date(updatedAt).toISOString() }))
    return true
  } catch {
    return false
  }
}

export async function loadDraft<T>(key: string): Promise<StoredDraft<T> | null> {
  const legacy = readLegacyLocalStorage<T>(key)
  let idbRow: StoredDraft<T> | null = null
  const db = await openDb()
  if (db) {
    try {
      const row = await new Promise<DraftRow | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly')
        const req = tx.objectStore(STORE_NAME).get(key)
        req.onsuccess = () => resolve(req.result as DraftRow | undefined)
        req.onerror = () => reject(req.error)
      })
      if (row && row.payload !== undefined) {
        idbRow = { payload: row.payload as T, updatedAt: row.updatedAt || 0 }
      }
    } catch {
      idbRow = null
    }
  }
  if (idbRow && legacy) {
    return legacy.updatedAt > idbRow.updatedAt ? legacy : idbRow
  }
  return idbRow || legacy
}

export async function removeDraft(key: string): Promise<void> {
  try {
    localStorage.removeItem(key)
  } catch {
    /* Ignore localStorage cleanup error. */
  }
  const db = await openDb()
  if (!db) return
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    /* Ignore IndexedDB cleanup error. */
  }
}

export async function pruneExpiredDrafts(maxAgeMs = DEFAULT_MAX_AGE_MS): Promise<void> {
  const db = await openDb()
  if (!db) return
  const cutoff = Date.now() - maxAgeMs
  try {
    await new Promise<void>(resolve => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const cursorReq = store.openCursor()
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result
        if (!cursor) return
        const row = cursor.value as DraftRow
        if (typeof row?.updatedAt === 'number' && row.updatedAt > 0 && row.updatedAt < cutoff) {
          cursor.delete()
        }
        cursor.continue()
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch {
    /* Ignore pruning failure. */
  }
}
