import * as React from 'react'
import {Tabs as Primitive} from 'radix-ui'
import {cn} from 'cn'

export function Tabs(props:React.ComponentProps<typeof Primitive.Root>){return <Primitive.Root data-slot="tabs" {...props}/>}
export function TabsList({className,...props}:React.ComponentProps<typeof Primitive.List>){return <Primitive.List data-slot="tabs-list" className={cn('flex gap-6 border-y px-6',className)} {...props}/>}
export function TabsTrigger({className,...props}:React.ComponentProps<typeof Primitive.Trigger>){return <Primitive.Trigger data-slot="tabs-trigger" className={cn('border-b-2 border-transparent py-3 text-sm font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:border-primary data-[state=active]:text-primary',className)} {...props}/>}
export function TabsContent({className,...props}:React.ComponentProps<typeof Primitive.Content>){return <Primitive.Content data-slot="tabs-content" className={cn('outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=inactive]:hidden',className)} {...props}/>}
