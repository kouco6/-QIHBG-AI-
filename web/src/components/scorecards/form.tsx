import {useRef,type ReactNode} from "react"
import {Button} from "@capability-ui/button"
import {Dialog,DialogContent,DialogTitle,DialogHeader,DialogDescription,DialogFooter} from "@capability-ui/dialog"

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
          {confirm&&!readOnly&&<Button disabled={busy} type="button" onClick={submitValid}>{busy?"提交中…":submit}</Button>}
        </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>
}
