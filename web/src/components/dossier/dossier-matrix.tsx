import {Input} from "@capability-ui/input"
import {Checkbox} from "@capability-ui/checkbox"
import {Textarea} from "@capability-ui/textarea"
import {Photo} from "./dossier-lightbox"
import {useAction} from "./use-action"
import {Editor} from "./dossier-editor"
import {searchReport} from "./outline"
import {memo,useState,useRef,type KeyboardEvent,type ClipboardEvent} from "react"
import {ArrowUp,ArrowDown,X,ImagePlus,Settings2,MoreHorizontal} from "lucide-react"
import {Popover,PopoverContent,PopoverTrigger} from "@capability-ui/popover"
import {Switch} from "@capability-ui/switch"
import {Button} from "@capability-ui/button"
import {Badge} from "@capability-ui/badge"
import {Table,TableHeader,TableBody,TableHead,TableRow,TableCell} from "@capability-ui/table"
import type {Asset,Of} from "@/lib/dossier-schema"
import {assetUrl} from "@/lib/dossier-api"
import s from "./dossier.module.css"

type MatrixProps=Readonly<{compact:boolean;heading:boolean;block:Of<"table">;open:(index:number)=>void;editable:boolean;active:boolean;start:()=>void
  upload:(file:File)=>Promise<Asset>;update:(b:Of<"table">)=>void}>
type Cell=Of<"table">["rows"][number][number]
const value=(cell:Cell)=>typeof cell==="string"?cell:cell.text
const write=(cell:Cell,text:string)=>typeof cell==="string"?text:{...cell,text}
const frozen="sticky left-0 border-r shadow-sm"
const reveal="opacity-0 transition-opacity group-hover/cell:opacity-100 group-focus-within/cell:opacity-100"
const field="h-auto min-h-0 w-full min-w-0 resize-none rounded-sm border-0 bg-transparent p-0 focus-visible:ring-1 dark:bg-transparent"

// Excel wraps cells containing line breaks in quotes and doubles literal quotes.
function parseGrid(raw:string){
  const rows:string[][]=[[]]
  const data=raw.replace(/\r\n?/g,"\n").replace(/\n$/,"")
  let quoted=false,text=""
  for(let k=0;k<data.length;k++){
    const char=data[k]
    if(char==='"'&&quoted&&data[k+1]==='"'){text+='"';k++}
    else if(char==='"'&&(quoted||!text))quoted=!quoted
    else if(!quoted&&(char==="\t"||char==="\n")){
      rows.at(-1)!.push(text);text=""
      if(char==="\n")rows.push([])
    }else text+=char
  }
  rows.at(-1)!.push(text)
  return quoted?data.split("\n").map(row=>row.split("\t")):rows
}

// The table scrolls horizontally inside a separate vertical reading pane.
// A header input only needs horizontal compensation for the frozen first column.
function revealCell(input:HTMLTextAreaElement){
  requestAnimationFrame(()=>{
    if(!input.isConnected||document.activeElement!==input)return
    const table=input.closest("table")!,rail=table.parentElement!,pane=input.closest("[data-reader]")!
    const rect=input.getBoundingClientRect(),bounds=pane.getBoundingClientRect()
    const first=table.tHead!.rows[0].cells[0].getBoundingClientRect()
    const top=bounds.top+(input.closest("thead")?0:first.height)
    const right=rail.getBoundingClientRect().right
    if(rect.top<top)pane.scrollTop+=Math.floor(rect.top-top)
    else if(rect.bottom>bounds.bottom)pane.scrollTop+=Math.ceil(rect.bottom-bounds.bottom)
    if(input.closest<HTMLTableCellElement>("th,td")?.cellIndex===0)return
    if(rect.left<first.right)rail.scrollLeft+=Math.floor(rect.left-first.right)
    else if(rect.right>right)rail.scrollLeft+=Math.ceil(rect.right-right)
  })
}

export function Matrix(props:MatrixProps){
  const open=useAction(props.open),start=useAction(props.start),update=useAction(props.update)
  return <MatrixView {...props} open={open} start={start} update={update}/>
}
const MatrixView=memo(function MatrixView({compact,heading,block:b,open,editable,active,start,upload,update}:MatrixProps){
  const [pasteError,notify]=useState('')
  const [diff,set]=useState(false)
  const [hidden,hide]=useState<number[]>([])
  const [sort,order]=useState({column:-1,dir:1})
  const [key,edit]=useState("")
  const touch=useRef(false)
  const [selected,select]=useState("")
  const reset=()=>{select("");order({column:-1,dir:1});set(false);edit("");hide([])}
  const cols=b.columns.map((_,j)=>j).filter(j=>!hidden.includes(j))
  const pinned=b.rows[0]?.some(c=>typeof c==="object"&&c.assetId)
  const {column,dir}=sort
  const rows=b.rows.map((row,i)=>({i,row})).filter(({row,i})=>!(diff&&b.diffToggle)||active&&key.startsWith(i+":")||
    new Set(cols.slice(1).map(j=>{
      const c=row[j]
      return JSON.stringify(typeof c==="string"?[searchReport.plain(c),null,null,null]:[searchReport.plain(c.text),c.badge,c.badgeTone,c.assetId])
    })).size>1)
  if(b.sortable&&cols.includes(column))rows.sort((a,b)=>{
    if(pinned&&(!a.i||!b.i))return a.i-b.i
    return dir*searchReport.plain(value(a.row[column])).localeCompare(searchReport.plain(value(b.row[column])),"zh",{numeric:true})
  })
  function patch(v:Partial<typeof b>){update({...b,...v})}
  function move(i:number,d:number){
    const next=b.rows.slice(),[row]=next.splice(i,1)
    if(d)next.splice(i+d,0,row)
    reset();patch({rows:next})
  }
  function paste(e:ClipboardEvent,i:number,j:number){
    const raw=e.clipboardData.getData("text/plain")
    if(!/[\t\r\n]/.test(raw))return
    e.preventDefault()
    notify("")
    if(column>=0||diff||hidden.length){notify("请先取消排序、差异筛选并显示全部列，再粘贴多格数据");return}
    const data=parseGrid(raw)
    const width=data.reduce((w,r)=>Math.max(w,j+r.length),b.columns.length)
    const height=Math.max(b.rows.length,i+data.length)
    if(width*height>Math.max(200000,b.columns.length*b.rows.length)){
      notify("粘贴区域过大，请拆分后重试")
      return
    }
    const columns=Array.from({length:width},(_,k)=>b.columns[k]??"列 "+k)
    const next=Array.from({length:height},(_,r)=>columns.map((_,c)=>{
      const cell=b.rows[r]?.[c]??"",text=data[r-i]?.[c-j]
      return text===undefined?cell:write(cell,text)
    }))
    reset();patch({columns,rows:next})
  }
  function navigate(e:KeyboardEvent<HTMLTextAreaElement>,i:number,j:number){
    if(e.nativeEvent.isComposing||e.keyCode===229)return
    const index=rows.findIndex(r=>r.i===i)
    let r=index,c=cols.indexOf(j)
    if(e.key==="Tab"){
      c+=e.shiftKey?-1:1
      if(c<0){r--;c=cols.length-1}
      if(c>=cols.length){r++;c=0}
    }else if(e.key==="Enter"&&!e.shiftKey)r++
    else return
    if(!rows[r]&&e.key==="Tab")return
    e.preventDefault()
    if(rows[r])edit(rows[r].i+":"+cols[c])
    else e.currentTarget.blur()
  }
  function begin(k:string){
    start();select(compact||touch.current?k:"");edit(k)
  }
  function input(k:string,label:string,v:string,save:(v:string)=>void,i?:number,j=0){
    if(!editable)return v?<span className="block"><Editor.Text value={v}/></span>:null
    if(active&&key===k){
      const props={autoFocus:true,"aria-label":label,className:field,value:v,style:{font:"inherit"},
        onBlur:()=>edit(old=>old===k?"":old)}
      if(k==="caption")return <Input {...props} onChange={e=>save(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing)e.currentTarget.blur()}}/>
      return i===undefined?<Textarea rows={1} {...props} onFocus={e=>revealCell(e.currentTarget)} onChange={e=>save(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing)e.currentTarget.blur()}}/>:
        <Editor.Field {...props} raw={v} save={save} onFocus={e=>revealCell(e.currentTarget)}
          onPaste={e=>paste(e,i,j)} onKeyDown={e=>navigate(e,i,j)}/>
    }
    return <Button variant="ghost" size="content" style={{font:"inherit",textAlign:"inherit"}} className="block w-full cursor-text rounded-sm border-0 whitespace-pre-wrap"
      aria-label={label} onClick={()=>begin(k)}>{v?<Editor.Text value={v} edit/>:k==="caption"&&<span className={s.placeholder}>表格标题…</span>}</Button>
  }
  const details=cols.length>=2&&cols.length<=3&&b.columns.length<=3&&b.rows.some(row=>
    value(row[cols.at(-1)!]).length>36&&cols.slice(0,-1).every(j=>value(row[j]).length<16))
  const count=Math.max(1,cols.length-1)+" 列 × "+rows.length+" 行"
  function actions(k:string,tools:React.ReactNode,photo=false){
    if(!(compact&&photo)&&(!active||selected!==k))return tools
    return <Popover>
      <PopoverTrigger asChild><Button aria-label="单元格操作" variant="outline" size="icon-sm" className="absolute top-0 right-0 z-1"><MoreHorizontal/></Button></PopoverTrigger>
      <PopoverContent className={s.cellActions+" flex w-auto gap-1 p-1"} collisionPadding={12} onCloseAutoFocus={e=>e.preventDefault()}>{tools}</PopoverContent>
    </Popover>
  }
  const diffSwitch=b.diffToggle&&<label className="flex items-center gap-2">仅看差异行<Switch checked={diff} onCheckedChange={set}/>
    {diff&&<span>显示 {rows.length} / {b.rows.length} 行</span>}</label>
  const ordered=(b.diffToggle&&diff)||(b.sortable&&column>=0)
  return <div data-matrix="" data-compact={compact} className={s.matrix+" relative"}>
    <div className="mb-2 flex flex-wrap items-center gap-3 text-xs">
      {heading?<h2 className="mr-auto">{b.caption}</h2>:
        <strong className="mr-auto text-sm">{input("caption","表格标题",b.caption??"",caption=>patch({caption}))}</strong>}
      {diffSwitch}
    </div>
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
      <div className="order-last flex h-8 w-26 items-center justify-between text-muted-foreground">
      {editable?<><span className="sr-only">{count}</span><Popover>
        <PopoverTrigger asChild><Button title={"表格设置 · "+count} className="size-8" size="icon-sm" variant="ghost" aria-label="表格设置"><Settings2/></Button></PopoverTrigger>
        <PopoverContent className="grid w-auto gap-3 text-sm">
        <label>允许排序 <Switch checked={!!b.sortable} onCheckedChange={sortable=>{reset();patch({sortable})}}/></label>
        <label>差异开关 <Switch checked={!!b.diffToggle} onCheckedChange={diffToggle=>{reset();patch({diffToggle})}}/></label>
        </PopoverContent>
      </Popover>
      <Button variant="ghost" size="sm" className="w-9 px-1 text-xs" aria-label="添加列"
        onClick={()=>{reset();patch({columns:[...b.columns,"列 "+b.columns.length],rows:b.rows.map(r=>[...r,""])})}}>＋列</Button>
      <Button variant="ghost" size="sm" className="w-9 px-1 text-xs" aria-label="添加一行"
        onClick={()=>{reset();patch({rows:[...b.rows,b.columns.map(()=>"")]})}}>＋行</Button></>:<strong>{count}</strong>}
      </div>
      {b.columns.length>2&&<div className="mr-auto flex flex-wrap gap-2">{b.columns.map((c,j)=>j>0&&
        <label key={j} className="flex items-center gap-1"><Checkbox className="size-4" aria-label={c||"列 "+j} checked={cols.includes(j)}
          disabled={cols.length===2&&cols.includes(j)} onCheckedChange={checked=>{
            hide(checked?hidden.filter(x=>x!==j):[...hidden,j])
            if(column===j)order({column:-1,dir:1})
          }}/>{c||"列 "+j}</label>)}</div>}
    </div>
    <div className="relative flex min-w-0" data-wide-text={details||undefined}>
      <Table onPointerDownCapture={e=>{touch.current=e.pointerType!=="mouse"}} className="table-fixed border-separate border-spacing-0" style={{minWidth:"calc(var(--spacing) * "+(cols.length*29)+")"}}>
        <TableHeader className="sticky top-0 z-3 bg-muted"><TableRow>{cols.map(j=>{
          const c=b.columns[j]
          const Icon=column===j&&dir===-1?ArrowDown:ArrowUp
          const sortButton=b.sortable&&<Button size="content" variant="ghost" aria-label={"排序 "+c}
            style={{font:"inherit"}} className={"min-w-0 border-0 whitespace-normal transition-none "+(editable?"absolute bottom-0 right-0 size-5 bg-muted":"w-full "+(j?"justify-center":"justify-start"))}
            onClick={()=>order(column!==j?{column:j,dir:1}:dir===1?{column:j,dir:-1}:{column:-1,dir:1})}>
            {!editable&&c}<Icon className={(editable?"":"absolute right-0 bg-muted ")+(column===j?"":reveal)}/></Button>
          return <TableHead data-cell={"head:"+j} key={j} className={"group/cell bg-muted "+(!j?frozen+" z-3":"relative")} aria-sort={column===j?dir===1?"ascending":"descending":"none"}>
            <div className="flex min-w-0 items-center gap-1">
              {(editable||!b.sortable)&&<div className="min-w-0 flex-1 whitespace-normal">{input("head:"+j,"列名",c,v=>patch({columns:b.columns.map((x,k)=>k===j?v:x)}))}</div>}
              {editable&&(j>0||b.sortable)?actions("head:"+j,<>{sortButton}{j>0&&<Button size="icon-xs" variant="ghost" aria-label="删除列" title="删除列" disabled={b.columns.length<=2}
                className={reveal+" absolute top-0 right-0 size-5 bg-card text-destructive"} onClick={()=>{
                  reset();patch({columns:b.columns.filter((_,k)=>j!==k),rows:b.rows.map(r=>r.filter((_,k)=>k!==j))})
                }}><X/></Button>}</>):sortButton}
            </div>
          </TableHead>
        })}</TableRow></TableHeader>
        <TableBody>{rows.map(({row,i})=><TableRow key={i}>{cols.map(j=>{
          const cell=row[j],val=typeof cell==="string"?{text:cell}:cell
          function change(next:Cell){patch({rows:b.rows.map((r,k)=>k===i?r.map((x,l)=>l===j?next:x):r)})}
          return <TableCell key={j} data-cell={i+":"+j} onClick={e=>{
            if(editable&&e.target===e.currentTarget)begin(i+":"+j)
          }} data-tone={/^[√✓]$/.test(val.text)?"success":undefined}
            className={"group/cell border-b "+(!j?frozen+" z-2 bg-card font-medium":"relative "+(val.text.length>54?"text-left":"text-center"))+
              (/^[×—]$/.test(val.text)?" text-muted-foreground":/^[√✓]$/.test(val.text)?" font-bold":"")}>
            {val.assetId&&<Photo preview={()=>open(
              b.rows.slice(0,i+1).flatMap((r,k)=>k===i?r.slice(0,j):r).filter(c=>typeof c==="object"&&c.assetId).length)}
              alt={val.text||b.columns[j]} className="h-22 w-full object-contain" src={assetUrl(val.assetId)}/>}
            {input(i+":"+j,"单元格",val.text,text=>change(write(cell,text)),i,j)}
            {val.badge&&<Badge data-tone={val.badgeTone} variant="secondary">{val.badge}</Badge>}
            {editable&&actions(i+":"+j,<>{!j&&<div className={s.rowTools+" flex rounded bg-card "+reveal}>
              {[ArrowUp,ArrowDown,X].map((Icon,k)=><Button key={k} size="icon-xs" variant="ghost" aria-label={["上移行","下移行","删除行"][k]}
                title={ordered&&k!==2?"请先取消排序与差异筛选":undefined} disabled={k!==2&&(ordered||(k===0?!i:i===b.rows.length-1))} onClick={()=>move(i,[-1,1,0][k])}><Icon/></Button>)}
            </div>}
            <span data-photo-tools="" className={reveal+" absolute right-0 rounded bg-card "+(val.assetId?"bottom-0":"top-0")}>
              {val.assetId?<Button aria-label="移除配图" variant="ghost" size="icon-xs" onClick={()=>change({...val,assetId:undefined})}><X/></Button>:
                <label className="block cursor-pointer p-1" title="上传配图"><ImagePlus className="size-3"/>
                  <input type="file" className="sr-only" aria-label="配图" accept="image/*" onChange={e=>{
                    const file=e.target.files?.[0];e.target.value=""
                    if(file)void upload(file).then(a=>change({...val,assetId:a.id}),()=>{})
                  }}/>
                </label>}
            </span></>,!!val.assetId)}
          </TableCell>
        })}</TableRow>)}</TableBody>
      </Table>
    </div>
    {pasteError&&<p role="alert" className="text-sm text-destructive">{pasteError}</p>}
    {!rows.length&&<p className="py-4 text-sm text-muted-foreground">{diff?"暂无差异，关闭筛选可查看全部行":"暂无数据"}</p>}
  </div>
})
