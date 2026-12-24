// Adapted from Chronicle features/tasks/task-card.tsx (MIT). See third-party/chronicle.
import type { ReactNode } from 'react'
import { cn } from 'cn'
export function TaskCard({code,title,meta,footer,onOpen,className,actions,middle}:{code:string;title:string;meta:ReactNode;footer:ReactNode;onOpen:()=>void;className?:string;actions?:ReactNode;middle?:ReactNode}) {
 return <div data-slot="task-card" className={cn('relative flex min-w-0 flex-col gap-2.5 rounded-xl bg-card p-3 text-start text-card-foreground shadow-[0_1px_2px_rgb(0_0_0/0.05)] ring-1 ring-foreground/5 transition-shadow duration-150 hover:shadow-[0_2px_6px_rgb(0_0_0/0.08)]',className)}>
  <div data-slot="task-card-heading" className="flex min-h-4 items-center justify-between gap-2"><span data-slot="task-card-code" className="truncate font-mono text-xs text-muted-foreground">{code}</span>{actions&&<div data-slot="task-card-actions" className="relative z-10 -my-1 -mr-1 text-muted-foreground" onMouseDown={e=>e.stopPropagation()} onTouchStart={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}>{actions}</div>}</div>
  <button data-slot="task-card-title" style={{cursor:'inherit'}} className="line-clamp-2 text-left text-sm font-medium leading-snug outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring/50" onClick={onOpen}>{title}</button>
  {middle&&<div className="text-sm text-muted-foreground">{middle}</div>}
  <div data-slot="task-card-footer" className="flex min-h-6 items-center gap-2 text-xs text-muted-foreground"><div className="flex shrink-0 items-center gap-1.5">{meta}</div>{footer}</div>
 </div>
}
