import type { ComponentProps } from 'react'
import { Search } from 'lucide-react'
import { Input } from './input'
import './page-layout.css'

export function PageSearch({ className = '', ...props }: ComponentProps<typeof Input>) {
  return <div className={`capability-page-search ${className}`}><Search aria-hidden="true"/><Input {...props}/></div>
}
