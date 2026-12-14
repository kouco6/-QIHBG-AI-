import { businessDraftIdentifiers, eraseBusinessDrafts } from '@capability-ui/draft-store'

let pending: Promise<void> | null = null

export function syncBusinessDraftCleanup(): Promise<void> {
  if (pending) return pending
  pending = (async () => {
    const key = 'qihbg:cleanup-client-id'
    const clientId = localStorage.getItem(key) || crypto.randomUUID()
    localStorage.setItem(key, clientId)
    const objectIds = await businessDraftIdentifiers()
    const exchange = async (cleanedProjects: string[] = []) => {
      const response = await fetch('/platform/v2/data-control/clients/sync', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, objectIds, cleanedProjects }),
      })
      if (!response.ok) throw new Error('尚未确认本机清理状态')
      return response.json() as Promise<{ unavailableProjects: string[]; unavailableObjectIds?: string[]; purgedProjects: string[]; purgedObjectIds: string[] }>
    }
    const result = await exchange()
    if (result.unavailableProjects?.length) window.dispatchEvent(new CustomEvent('platform-business-invalidated', { detail: result.unavailableProjects }))
    if (result.unavailableObjectIds?.some(id => location.hash.includes(id))) {
      if (result.purgedObjectIds?.length) { await eraseBusinessDrafts(result.purgedObjectIds); await exchange(result.purgedProjects) }
      location.replace('/#planning/tasks')
      return
    }
    if (!result.purgedObjectIds?.length) return
    await eraseBusinessDrafts(result.purgedObjectIds)
    await exchange(result.purgedProjects)
    if (result.purgedObjectIds.some(id => location.hash.includes(id))) location.replace('/#planning/tasks')
  })().finally(() => { pending = null })
  return pending
}
