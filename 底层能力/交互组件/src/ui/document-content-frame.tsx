import type {ReactNode} from 'react'

/** A single surface around the native document editor and its own toolbar. */
export function DocumentContentFrame({children}:{children:ReactNode}){
 return <div role="group" aria-label="章节内容" className="document-content-frame min-w-0 rounded-lg border bg-card text-card-foreground"><div className="document-content-frame-body min-w-0 p-4 sm:p-5">{children}</div></div>
}
