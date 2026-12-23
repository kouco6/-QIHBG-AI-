import styles from "./matrix.module.css"
import {useRef,type ReactNode} from "react"
import {Upload} from "lucide-react"
import {Input} from "@capability-ui/input"
import {Button} from "@capability-ui/button"
import {Dialog,DialogContent,DialogTitle,DialogHeader,DialogDescription,DialogFooter} from "@capability-ui/dialog"

interface FilePickerProps {
  readonly label:string
  readonly accept:string
  readonly disabled:boolean
  readonly selected?:string
  readonly pick:(file:File)=>Promise<void>
}
export function FilePicker({label,accept,disabled,selected,pick}:FilePickerProps){
  return <label className="relative flex min-w-0 items-center gap-2 rounded-lg border border-dashed border-primary/40 bg-primary/5 px-3 py-2 text-primary hover:bg-primary/10 focus-within:ring-2 focus-within:ring-ring">
    <Input aria-label={label} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:opacity-0" type="file" disabled={disabled} accept={accept} onChange={e=>{
      const file=e.target.files?.[0]
      e.target.value=""
      if(file)void pick(file)
    }}/>
    <Upload className="size-4 shrink-0"/><span className="shrink-0 font-medium">{label}</span>
    {selected&&<span className="truncate text-xs text-muted-foreground" title={selected}>{selected}</span>}
  </label>
}

interface FormProps {
  readonly title:string
  readonly description?:string
  readonly children?:ReactNode
  readonly error?:string
  readonly busy?:boolean
  readonly readOnly?:boolean
  readonly submit?:string
  readonly cancel:()=>void
  readonly confirm?:()=>void
}
export function Form({title,description,children,error,busy,readOnly,submit="确定",cancel,confirm}:FormProps){
  const fields=useRef<HTMLFieldSetElement>(null)
  const submitValid=()=>{
    if(busy||readOnly||fields.current?.querySelector('[aria-busy="true"]'))return
    const invalid=fields.current?.querySelector<HTMLInputElement|HTMLTextAreaElement>("input:invalid,textarea:invalid")
    if(invalid){invalid.reportValidity();return}
    confirm?.()
  }
  return <Dialog open onOpenChange={open=>{if(!open&&!busy)cancel()}}>
    <DialogContent className="max-h-11/12 overflow-auto">
      <DialogHeader><DialogTitle>{title}</DialogTitle>
        <DialogDescription className={description?"":"sr-only"}>{description||title}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 text-sm" onKeyDown={e=>{
        if(e.key!=="Enter"||e.nativeEvent.isComposing)return
        if(e.target instanceof HTMLInputElement || (e.target instanceof HTMLTextAreaElement && (e.ctrlKey||e.metaKey))){
          e.preventDefault()
          submitValid()
        }
      }}>
        <fieldset ref={fields} disabled={busy||readOnly} className="grid min-w-0 gap-3">{children}</fieldset>
        {error&&<p role="alert" className="text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" disabled={busy} variant="outline" onClick={cancel}>{confirm&&!readOnly?"取消":"关闭"}</Button>
          {confirm&&!readOnly&&<Button className={styles.primary} disabled={busy} type="button" onClick={submitValid}>{busy?"提交中…":submit}</Button>}
        </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>
}
