import { ScanQrCode } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { dingTalkLoginText } from '@/data/dingtalk-login'
import { useDingTalkLogin } from '@/hooks/use-dingtalk-login'

interface DingTalkLoginProps {
  readonly remember: boolean
  readonly disabled: boolean
}

export function DingTalkLogin({ remember, disabled }: Readonly<DingTalkLoginProps>) {
  const { enabled, tag, error, start } = useDingTalkLogin(remember)
  return (
    <>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {enabled ? <div className="grid gap-4">
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          <span>{dingTalkLoginText.divider}</span>
          <span className="h-px flex-1 bg-border" />
        </div>
        <Button type="button" variant="outline" className="w-full" disabled={disabled} onClick={start}>
          <ScanQrCode aria-hidden="true" />
          {dingTalkLoginText.button}
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          {dingTalkLoginText.descriptionPrefix}{tag}{dingTalkLoginText.descriptionSuffix}
        </p>
      </div> : null}
    </>
  )
}
