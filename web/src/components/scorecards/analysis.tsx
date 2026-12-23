import styles from "./matrix.module.css"
import {ArrowRight,Crosshair,Info,Star,X} from "lucide-react"
import {Button} from "@capability-ui/button"
import {display,raw,score,vendorLabel,type ranking,type Metric,type Sheet} from "@/lib/scorecard"

interface AnalysisProps {
  readonly scores:ReturnType<typeof ranking>
  readonly report:()=>void
  readonly weights:Sheet["weights"]
  readonly current?:Metric
  readonly next?:()=>void
  readonly close:()=>void
}
export function Analysis({report,scores,weights,current,next,close}:AnalysisProps){
  const ours=scores.find(t=>t.vendor.ours)
  const leader=Math.max(...scores.map(t=>t.total))
  const firstPlace=scores.filter(t=>t.rank===1).length>1?"并列第 1":"当前领先"
  const others=scores.filter(t=>!t.vendor.ours).sort((a,b)=>b.total-a.total)
  const cap=current&&ours&&score(current,ours.vendor,weights)===10
  return <aside aria-label="我方分析" className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 text-sm shadow-sm">
    <div className="flex items-center justify-between bg-card"><h2 className="text-base font-semibold">我方分析</h2>
      <Button variant="ghost" size="sm" aria-label="关闭我方分析" onClick={close}><X/></Button>
    </div>
    <div className="grid min-h-0 shrink gap-3 overflow-auto">
    {!ours?<p>添加竞品后可查看我方得分。</p>:<>
      <strong className="flex items-center gap-2 break-all text-primary"><Star className="size-4 shrink-0 fill-current"/>{vendorLabel(ours.vendor)}</strong>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3">
        <strong className="text-2xl tabular-nums text-primary">{ours.total}分</strong><span className="rounded-md bg-primary/10 px-2 py-1 text-xs font-semibold text-primary">第{ours.rank}名</span>
        <span className="ml-auto text-xs">{ours.rank===1?firstPlace:"距首名 "+Number((leader-ours.total).toFixed(2))+" 分"}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 xl:grid-cols-1">{Object.entries(ours.points).map(([key,value])=>{
        const best=Math.max(1,...scores.map(o=>o.points[key as keyof typeof ours.points]))
        return <div key={key} className="grid gap-1">
          <div className="flex justify-between"><span>{key}</span><strong>{Number(value.toFixed(2))}</strong></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={styles.meter} data-dimension={key} style={{width:value/best*100+"%"}}/></div>
        </div>
      })}</div>
      {current?<section className="grid gap-2 rounded-lg border bg-muted/30 p-3">
        <h3 className="break-all font-semibold">当前指标 · {current.name}</h3>
        <div className="grid grid-cols-2 gap-2">{[ours,...others].map(({vendor})=><div key={vendor.id} className="grid min-w-0 content-start gap-1 rounded-lg border bg-card p-2">
          <span className="break-all text-xs text-muted-foreground">{vendor.ours?"我方 · ":""}{vendorLabel(vendor)}</span>
          <div className="flex flex-wrap items-baseline justify-between gap-1"><strong className="break-all text-base">{display(current,vendor)}</strong>
            <span className="text-xs text-primary">{score(current,vendor,weights)} 分</span></div>
        </div>)}</div>
        {current.kind==="性能"&&cap&&others.some(({vendor})=>score(current,vendor,weights)===10&&raw(current,vendor)!==raw(current,ours.vendor))&&
          <p className="flex items-start gap-2 rounded-lg bg-accent p-2 text-xs text-accent-foreground"><Info className="size-4 shrink-0"/>参数不同，双方得分均已达到 10 分上限。</p>}
      </section>:<p>选择指标查看各家差距。</p>}
    </>}
    </div>
    <div className="grid shrink-0 gap-2 bg-card">
      {ours&&<Button variant="outline" className="bg-card" disabled={!next} onClick={next}><Crosshair/>{next?"定位下一处差异":"当前范围没有差异"}</Button>}
      <Button size="lg" className={styles.primary} onClick={report}>查看完整分析<ArrowRight/></Button>
    </div>
  </aside>
}
