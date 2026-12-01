import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { StatusDot } from '@capability-ui/status-badge'
import type { Workflow } from '@/lib/reviews'

export function ResearchDetailHeader({
  name,
  version,
  workflow,
  type,
  owner,
  statusSlot,
  actions,
  onBack,
  historical = false,
  created,
}: {
  name: string
  version?: string
  workflow?: Workflow | null
  type?: string
  owner?: string
  statusSlot?: ReactNode
  actions?: ReactNode
  onBack: () => void
  historical?: boolean
  created?: string
}) {
  return (
    <header className="research-detail-header">
      <div className="research-detail-header-left">
        <Button type="button" variant="ghost" size="sm" className="research-detail-back" onClick={onBack}>
          <ArrowLeft className="size-3.5" />
          调研中心
        </Button>
        <span className="research-detail-vsep" aria-hidden="true" />
        <div className="research-detail-identity">
          <div className="research-detail-title">
            <h1 title={name}>{name}</h1>
            {version && (
              <span className={`research-detail-version${historical ? ' is-historical' : ''}`}>
                {version.startsWith('V') ? version : 'V' + version}
              </span>
            )}
            <div className="research-detail-meta">
              {historical ? (
                <span className="research-detail-meta-pill">历史版本 · 只读</span>
              ) : workflow ? (
                <>
                  <StatusDot domain="workflow" value={workflow.state} />
                  {!!workflow.archived && (
                    <StatusDot
                      domain={workflow.unified ? 'task' : 'lifecycle'}
                      value={workflow.unified ? 'paused' : 'archived'}
                    />
                  )}
                </>
              ) : (
                <span>独立调研</span>
              )}
              {type && <span>{type === 'single' ? '单品' : type === 'system' ? '系统' : type}</span>}
              {owner && <span>负责人：{owner}</span>}
              {created && (
                <time>留存于 {new Date(created).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</time>
              )}
            </div>
            {statusSlot}
          </div>
        </div>
      </div>
      {actions && <div className="research-detail-header-actions">{actions}</div>}
    </header>
  )
}
