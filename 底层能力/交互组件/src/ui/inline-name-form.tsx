import {useEffect,useRef} from 'react'
import {Check,X} from 'lucide-react'
import {Button} from './button'
import {Input} from './input'

/** A local name draft: Enter confirms, Escape cancels; blur never creates an item. */
export function InlineNameForm({value,onChange,onConfirm,onCancel,busy=false,label='名称'}:{value:string;onChange:(value:string)=>void;onConfirm:()=>void;onCancel:()=>void;busy?:boolean;label?:string}){
 const input=useRef<HTMLInputElement>(null)
 useEffect(()=>{const frame=requestAnimationFrame(()=>input.current?.focus());return()=>cancelAnimationFrame(frame)},[])
 return <form className="flex min-w-0 flex-1 items-center gap-1" aria-label={label+'输入'} onClick={e=>e.stopPropagation()} onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'&&!busy){e.preventDefault();onCancel()}if(e.key==='Enter'&&e.nativeEvent.isComposing)e.preventDefault()}} onSubmit={e=>{e.preventDefault();if(value.trim()&&!busy)onConfirm()}}><Input ref={input} aria-label={label} placeholder="输入章节名称" value={value} disabled={busy} onChange={e=>onChange(e.target.value)}/><Button size="icon-sm" variant="ghost" type="submit" aria-label="确认新增章节" disabled={busy||!value.trim()}><Check/></Button><Button size="icon-sm" variant="ghost" type="button" aria-label="取消新增章节" disabled={busy} onClick={onCancel}><X/></Button></form>
}
