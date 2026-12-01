import type { ReactNode } from 'react'
import './page-layout.css'

/** Shared home heading. Workspaces keep their own content layout below it. */
export function PageHeader({ icon, title, description, actions, titleId }: {
  icon?: ReactNode; title: string; description?: ReactNode; actions?: ReactNode; titleId?: string
}) {
  return <header className="capability-page-header">
    {icon && <span className="capability-page-icon" aria-hidden="true">{icon}</span>}
    <div className="capability-page-heading"><h1 id={titleId}>{title}</h1>{description && <p>{description}</p>}</div>
    {actions && <div className="capability-page-actions">{actions}</div>}
  </header>
}

export function PageToolbar({ children, label, className = '' }: { children: ReactNode; label: string; className?: string }) {
  return <div className={`capability-page-toolbar ${className}`} role="group" aria-label={label}>{children}</div>
}
