import {Copy,Download,LocateFixed} from "lucide-react"
import styles from "./matrix.module.css"
import {useMemo,useState} from "react"
import {Button} from "@capability-ui/button"
import {Select} from "@capability-ui/select"
import {Table,TableHeader,TableHead,TableRow,TableCell,TableBody} from "@capability-ui/table"
import {Card} from "@capability-ui/card"
import {vendorLabel,type Sheet} from "@/lib/scorecard"
import {analyze,summaryText} from "@/lib/scorecard-report"

interface ReportProps {
  doc:Sheet
  locate:(section:string,row:string)=>void
  download:(id:string)=>void
  locked:boolean
}
const colors={控标:"var(--status-info-fg)",应标:"var(--status-review-fg)",常规:"var(--status-progress-fg)",性能:"var(--primary)"}
export function Report({doc,locate,download,locked}:ReportProps){
  const [id,select]=useState("")
  const [feedback,set]=useState("")
  const data=useMemo(()=>analyze(doc,id),[doc,id])
  if(!data?.total)return <Card className="p-5 text-sm">请在对比工作台添加厂家和指标，再查看分析结果。</Card>
  const {target,ranks,findings,tips}=data
  const copy=async()=>{
    try{await navigator.clipboard.writeText(summaryText(data));set("已复制完整总结")}
    catch{set("复制失败，请检查剪贴板权限。")}
  }
  const jump=(f:typeof findings[number])=><Button variant="link" size="sm" onClick={()=>locate(f.section,f.row)}><LocateFixed/>定位到矩阵</Button>
  return <div className="grid min-w-0 gap-3 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      分析对象<Select className="max-w-64" label="分析对象" value={target.vendor.id} onValueChange={v=>{select(v);set("")}}
        options={doc[doc.mode].vendors.map((v,i)=>({value:v.id,label:(v.ours?"我方 · ":"")+vendorLabel(v)+" · 第"+(i+1)+"列"}))}/>
      <span className="ml-auto text-xs" role="status">{feedback}</span>
      <Button variant="outline" className="bg-card" onClick={copy}><Copy/>复制总结</Button>
      <Button className={styles.primary} disabled={locked} onClick={()=>download(target.vendor.id)}><Download/>导出报告</Button>
    </div>
    <Card className="grid grid-cols-2 gap-3 p-4 md:grid-cols-4">
      {Object.entries({"总得分":target.total+" 分","当前排名":target.rank+" / "+ranks.length,"距首名":data.gap+" 分","待补资料":data.missing+" 项"}).map(([k,v])=>
        <div key={k} className="grid gap-1 border-r pr-3 last:border-0"><span className="text-muted-foreground">{k}</span><strong className="text-2xl tabular-nums text-primary">{v}</strong></div>)}
    </Card>
    <div className="grid gap-3 xl:grid-cols-2">
      <Card className="grid min-w-0 content-start gap-3 p-4">
        <h3 className="font-semibold">总分排名与构成</h3>
        <div className="flex flex-wrap gap-3 text-xs">{Object.entries(colors).map(([k,color])=><span key={k} style={{color}}>■ {k}</span>)}</div>
        {ranks.map(({rank,vendor,total,points})=><div key={vendor.id} className={"flex flex-wrap items-center gap-2 rounded-lg border p-2 "+(vendor.id===target.vendor.id?"border-primary bg-primary/5":"")}>
          <span className="w-32 break-all text-xs">{rank}. {vendorLabel(vendor)}</span>
          <div className="flex min-w-24 flex-1 overflow-hidden rounded bg-muted">{Object.entries(points).map(([k,v])=>
            <span key={k} title={k+" "+Number(v.toFixed(2))+" 分"} className="h-5" style={{background:colors[k as keyof typeof colors],width:v/Math.max(1,ranks[0].total)*100+"%"}}/>)}</div>
          <strong>{total} 分</strong>
          <span className="w-full text-xs text-muted-foreground">{Object.entries(points).map(([k,v])=>k+" "+Number(v.toFixed(2))).join(" · ")}</span>
        </div>)}
      </Card>
      <Card className="grid min-w-0 content-start gap-3 p-4">
        <h3 className="font-semibold">改进建议 · {tips.length}</h3>
        <p className="break-all">{data.summary}</p>
        <p className="text-xs text-muted-foreground">{Object.entries(data.coverage).map(([k,n])=>k+" "+n+"%").join(" · ")}<br/>生态完善度取以上四项平均值。可信度为已确认指标占比，结论来自本表规则。</p>
        <div className="grid max-h-72 gap-2 overflow-auto">
          {tips.map(f=><div key={f.row} className="flex items-center gap-2 border-t pt-2">
            <strong className="text-primary">P{f.priority}</strong><span className="min-w-0 flex-1 break-all">{f.tip} · {f.name}</span>{jump(f)}
          </div>)}
          {!tips.length&&<p>当前没有待处理建议。</p>}
        </div>
        {doc.mode==="system"&&data.parts.map(p=><div key={p.id} className="break-all text-xs">{p.name} · {p.points} 分 · 已确认 {p.data}/{p.total} 项</div>)}
      </Card>
    </div>
    <Card className="min-w-0 gap-2 overflow-hidden p-4">
      <h3 className="font-semibold">关键差距与待核实项 · {findings.length}</h3>
      {!findings.length?<p>暂无已知差距。</p>:<Table>
        <TableHeader><TableRow>{["指标","当前对象","最佳可比竞品","说明","操作"].map(k=><TableHead key={k}>{k}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{findings.map(f=><TableRow key={f.row}>{[f.name,f.ours,f.best,f.reason].map((v,i)=><TableCell key={i} className="min-w-32 max-w-64 whitespace-normal break-all">{v}</TableCell>)}<TableCell>{jump(f)}</TableCell></TableRow>)}</TableBody>
      </Table>}
    </Card>
  </div>
}
