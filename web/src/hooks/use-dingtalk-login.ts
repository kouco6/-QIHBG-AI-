import { useEffect, useState } from 'react'
import { dingTalkLoginText } from '@/data/dingtalk-login'
import { platformApi } from '@/lib/platform-api'

type DingTalkStatus = { enabled: boolean; loginUrl: string; defaultTag: string }

export function useDingTalkLogin(remember: boolean) {
  const [status, setStatus] = useState<DingTalkStatus | null>(null)
  const [error] = useState(() => {
    const code = new URLSearchParams(location.search).get('dingtalk_error')
    return code ? Object.hasOwn(dingTalkLoginText.errors, code)
      ? dingTalkLoginText.errors[code] : dingTalkLoginText.errors.provider : ''
  })

  useEffect(() => {
    const url = new URL(location.href)
    if (url.searchParams.has('dingtalk_error')) {
      url.searchParams.delete('dingtalk_error')
      history.replaceState(history.state, '', url.pathname + url.search + url.hash)
    }
    const controller = new AbortController()
    void platformApi<DingTalkStatus>('/api/auth/dingtalk/status', { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setStatus(value) })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  const start = () => {
    if (status?.enabled && status.loginUrl) {
      const url = new URL(status.loginUrl, location.origin)
      url.searchParams.set('remember', remember ? '1' : '0')
      location.assign(url.href)
    }
  }
  return { enabled: status?.enabled === true, tag: status?.defaultTag || '', error, start }
}
