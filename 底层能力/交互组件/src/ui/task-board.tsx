// Adapted from Chronicle features/tasks/task-board.tsx (MIT). See source-lock.
// Keep the upstream dnd-kit sensors, sortable transforms and raised drag overlay.
import {Children,isValidElement,useState,type ReactNode} from 'react'
import {DndContext,DragOverlay,KeyboardSensor,MouseSensor,TouchSensor,closestCorners,useSensor,useSensors,type CollisionDetection,type DragEndEvent} from '@dnd-kit/core'
import {SortableContext,sortableKeyboardCoordinates,useSortable,verticalListSortingStrategy} from '@dnd-kit/sortable'
import {CSS} from '@dnd-kit/utilities'
import {ScrollArea,ScrollBar} from './scroll-area'
import {Skeleton} from './skeleton'
import {cn} from 'cn'

type TaskProps={id:string;column:string;label?:string;children:ReactNode;disabled?:boolean;onMove:(id:string,target:string)=>void;previous?:string;next?:string}
export function SortableTask({id,column,label,children,disabled,onMove}:TaskProps){
 const {attributes,listeners,setNodeRef,transform,transition,isDragging}=useSortable({id,disabled,data:{column,label:label||id,content:children,onMove}})
 return <li ref={setNodeRef} style={{transform:CSS.Translate.toString(transform),transition}} className={cn('list-none',isDragging&&'opacity-40')} data-task-id={id} data-dragging={isDragging||undefined}>
  <div {...attributes} {...listeners} role="group" aria-label={'排序任务：'+(label||id)} aria-roledescription="可排序任务" className={cn('relative touch-manipulation rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50',!disabled&&'cursor-grab active:cursor-grabbing [&_[data-slot=task-card]]:cursor-grab [&_[data-slot=task-card]]:active:cursor-grabbing')}>{children}</div>
 </li>
}
// Pointer collisions outside the original column never change order or business stage.
const sameColumn:CollisionDetection=args=>{
 const column=args.active.data.current?.column
 const candidates=args.droppableContainers.filter(c=>c.data.current?.column===column)
 if(args.pointerCoordinates){
  const first=candidates[0]?.node.current?.closest('section[data-task-column]')
  const bounds=first?.getBoundingClientRect(),p=args.pointerCoordinates
  if(!bounds||p.x<bounds.left||p.x>bounds.right||p.y<bounds.top||p.y>bounds.bottom)return []
 }
 return closestCorners({...args,droppableContainers:candidates})
}
export function TaskBoard({children,loading=false}:{children?:ReactNode;loading?:boolean}){
 const sensors=useSensors(useSensor(MouseSensor,{activationConstraint:{distance:4}}),useSensor(TouchSensor,{activationConstraint:{delay:200,tolerance:6}}),useSensor(KeyboardSensor,{coordinateGetter:sortableKeyboardCoordinates}))
 const [active,setActive]=useState<{content:ReactNode;label:string}|null>(null)
 const end=({active:source,over}:DragEndEvent)=>{setActive(null);if(over&&source.id!==over.id&&source.data.current?.column===over.data.current?.column)source.data.current?.onMove(String(source.id),String(over.id))}
 if(loading)return <div role="status" aria-label="正在读取任务进度" className="flex gap-3 overflow-hidden 2xl:grid 2xl:grid-cols-5">{Array.from({length:5},(_,i)=><Skeleton key={i} className="h-96 w-72 shrink-0 rounded-2xl 2xl:w-auto"/>)}</div>
 return <DndContext sensors={sensors} collisionDetection={sameColumn} onDragStart={({active:a})=>setActive({content:a.data.current?.content,label:a.data.current?.label||''})} onDragEnd={end} onDragCancel={()=>setActive(null)} accessibility={{screenReaderInstructions:{draggable:'按空格或回车拾起卡片，上下方向键调整同列顺序，再按空格或回车放下，Escape取消。'},announcements:{onDragStart:({active:a})=>'已拾起'+a.data.current?.label,onDragOver:({over})=>over?'移动到'+over.data.current?.label+'的位置':'只能在原列内排序',onDragEnd:({over})=>over?'已放下任务':'排序已取消',onDragCancel:()=> '排序已取消'}}}>
  <ScrollArea className="min-w-0" type="auto" aria-label="任务看板，可横向滚动"><div className="flex min-w-max snap-x items-stretch gap-3 pb-3 2xl:grid 2xl:min-w-0 2xl:grid-cols-5">{children}</div><ScrollBar orientation="horizontal"/></ScrollArea>
  <DragOverlay dropAnimation={{duration:180,easing:'cubic-bezier(0.22, 1, 0.36, 1)'}}>{active?<div inert aria-hidden="true" data-task-overlay className="pointer-events-none rotate-[1.5deg] cursor-grabbing rounded-xl shadow-[0_12px_32px_-8px_rgb(0_0_0/0.3)] ring-1 ring-primary/30 [&_[data-slot=task-card]]:shadow-none">{active.content}</div>:null}</DragOverlay>
 </DndContext>
}
export function TaskColumn({title,count,icon,action,children}:{title:string;count:number;icon?:ReactNode;action?:ReactNode;children:ReactNode}){
 const ids=Children.toArray(children).flatMap(child=>isValidElement<{id:string}>(child)?[child.props.id]:[])
 return <section aria-label={title} data-task-column className="flex w-72 shrink-0 snap-start flex-col gap-2 rounded-2xl bg-muted/50 p-2 transition-colors duration-150 2xl:w-auto 2xl:min-w-0 dark:bg-muted/30"><header className="flex min-h-7 items-center gap-2 px-1.5 pt-1">{icon}<h2 className="text-sm font-medium">{title}</h2><span className="font-mono text-xs text-muted-foreground tabular-nums">{count}</span><div className="ml-auto text-muted-foreground">{action}</div></header><SortableContext items={ids} strategy={verticalListSortingStrategy}><ul className="flex min-h-40 flex-1 flex-col gap-2">{children}{count===0&&<li className="flex h-24 items-center justify-center rounded-xl border border-dashed text-xs text-muted-foreground">暂无任务</li>}</ul></SortableContext></section>
}
