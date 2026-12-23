import {useCallback, useEffect, useRef, useState} from 'react'
import {describe} from '@/data/personnel'
import {platformApi, PlatformApiError, type DirectoryJob} from '@/lib/platform-api'

const jobs = '/platform/accounts/directory/sync-jobs'
type SyncState = {
  phase: 'syncing'|'refreshing'|'complete'|'failed'|'refresh-failed'|'unknown'|'review'
  startedAt: number
  startedClock: number
  previousSynced: number|null
  finishedAt?: number
  durationMs?: number
  message?: string
  summary?: DirectoryJob['summary']
  job?: DirectoryJob
}
type Options = {
  owner: string
  busy: boolean
  previousSynced: number|null
  confirmLeave: () => Promise<boolean>
  refresh: () => Promise<void>
  refreshAccount: () => Promise<void>
  clear: () => void
}
const pending = (key:string, id?:string|null) => {
  try {
    if (id === null) sessionStorage.removeItem(key)
    else if (id) sessionStorage.setItem(key,id)
    return sessionStorage.getItem(key)
  } catch { return null }
}

export function usePersonnelSync(options: Options) {
  const [syncStatus,setStatus] = useState<SyncState|null>(null)
  const [syncing,setSyncing] = useState(true)
  const active = useRef<AbortController|null>(null)
  const storage = 'directory-job-' + options.owner
  const latest = useRef(options)
  useEffect(() => { latest.current = options }, [options])

  const monitor = useCallback(async (mode:'resume'|'start'|'retry'|'check', previous?:SyncState, confirm?:string) => {
    if (active.current) return
    const controller = new AbortController()
    const {signal} = controller
    active.current = controller
    const id = mode==='start' ? Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('') : previous?.job?.id || pending(storage)
    let run: SyncState = previous || {phase:'syncing',startedAt:Date.now(),startedClock:performance.now(),
      previousSynced:latest.current.previousSynced}
    const finish = (phase:SyncState['phase'],message?:string) => {
      if (signal.aborted) return
      if (phase!=='unknown' && phase!=='review' && phase!=='refresh-failed') pending(storage,null)
      setStatus({...run,phase,message,finishedAt:Date.now(),durationMs:Math.max(0,performance.now()-run.startedClock)})
    }
    const refresh = async () => {
      setStatus({...run,phase:'refreshing',durationMs:undefined,finishedAt:undefined,message:undefined})
      try { await latest.current.refresh(); finish('complete') }
      catch (e) { finish('refresh-failed',describe(e)) }
    }
    try {
      if (mode!=='resume' && (latest.current.busy || !await latest.current.confirmLeave() || signal.aborted)) return
      setSyncing(true)
      if (mode==='retry') return await refresh()
      let job: DirectoryJob|null
      if (mode==='start') {
        latest.current.clear()
        setStatus(run)
        pending(storage,id)
        job = await platformApi<DirectoryJob>(jobs,{method:'POST',signal,retryOnNetworkError:false,
          headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:id,confirm})})
      } else {
        job = await platformApi<DirectoryJob|null>(jobs+'/'+(id||'current'),{signal})
        if (!id && (!job || (job.state!=='running' && job.state!=='review'))) return
      }
      if (!job) throw new Error('未找到运行中的同步任务。')
      if (signal.aborted) return
      pending(storage,job.id)
      const startedClock = performance.now()-Math.max(0,Date.now()-job.startedAt)
      let delay = 450
      while (!signal.aborted) {
        run = {...run,startedAt:job.startedAt,startedClock,job,summary:job.summary,phase:'syncing',durationMs:undefined,finishedAt:undefined}
        if (job.state==='complete') return await refresh()
        if (job.state==='failed'||job.state==='review') return finish(job.state,job.message)
        setStatus(run)
        await new Promise<void>(resolve => {
          const cancel = () => { window.clearTimeout(timer); resolve() }
          const timer = window.setTimeout(() => { signal.removeEventListener('abort',cancel); resolve() },delay)
          signal.addEventListener('abort',cancel,{once:true})
        })
        if (signal.aborted) return
        delay = 2000
        job = await platformApi<DirectoryJob>(jobs+'/'+job.id,{signal})
      }
    } catch (e) {
      if (signal.aborted) return
      if (e instanceof PlatformApiError && [401,403].includes(e.status)) {
        finish('failed','会话或管理员权限已失效，请重新登录后核对。')
        await latest.current.refreshAccount()
        return
      }
      if (mode==='resume' && !id && !run.job) return
      const rejected = mode==='start' && !run.job && e instanceof PlatformApiError && e.status>0
      finish(rejected?'failed':'unknown',describe(e))
    } finally {
      if (active.current===controller) {
        active.current=null
        setSyncing(false)
      }
    }
  },[storage])

  useEffect(() => {
    let mounted = true
    queueMicrotask(() => { if (mounted) void monitor('resume') })
    return () => { mounted=false; active.current?.abort(); active.current=null }
  },[monitor])
  return {
    syncing, syncStatus,
    syncDirectory: (confirm?:string) => monitor('start',undefined,confirm),
    retrySyncRefresh: () => syncStatus && monitor('retry',syncStatus),
    checkSync: () => syncStatus && monitor('check',syncStatus),
    dismissSync: () => { if (!active.current) { pending(storage,null); setStatus(null) } },
  }
}
