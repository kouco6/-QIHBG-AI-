import type { ComponentProps, ReactNode } from 'react'
import './project-library.css'
import { PageHeader } from './page-header'

/** Shared project index shell; business filters, columns and actions remain with the caller. */
export function ProjectLibraryHeader({ icon, title, description, actions }: { icon: ReactNode; title: string; description: string; actions: ReactNode }) {
  return <div className="capability-library-header"><PageHeader icon={icon} title={title} description={description} actions={actions}/></div>
}

export function ProjectLibraryPanel({ toolbar, children, className = '', ...props }: ComponentProps<'div'> & { toolbar: ReactNode }) {
  return <div {...props} className={`capability-library-panel ${className}`}><div className="capability-library-toolbar">{toolbar}</div>{children}</div>
}
