import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@capability-ui/dialog'

export function PlatformOpenSource() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener('platform-open-source-request', show)
    return () => window.removeEventListener('platform-open-source-request', show)
  }, [])
  return <Dialog open={open} onOpenChange={setOpen}><DialogContent><DialogHeader><DialogTitle>开源许可与源码</DialogTitle><DialogDescription>本平台调研能力包含 Docmost v0.97.0 的 AGPL-3.0 代码及其他开源组件。</DialogDescription></DialogHeader><p className="text-sm text-muted-foreground">保留原始版权及许可声明。免费提供本部署适用范围内的对应源码，包括定制、依赖锁文件和构建说明。开源组件按原许可提供，不附带运行保证。</p><div className="flex flex-wrap gap-4 text-sm"><a className="text-primary underline underline-offset-4" href="/platform/v2/research/license" target="_blank" rel="noreferrer">查看 AGPL 许可全文</a><a className="text-primary underline underline-offset-4" href="/platform/v2/research/source" download>下载本部署对应源码</a></div></DialogContent></Dialog>
}
