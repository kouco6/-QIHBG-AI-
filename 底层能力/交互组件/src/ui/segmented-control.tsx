// Adapted from Chronicle kit/ui-patterns/segmented.tsx (MIT). See source-lock.
// Native measured pill animation, with the platform's Radix primitives.
import {useLayoutEffect,useRef,useState,type ComponentType,type RefObject} from 'react'
import {ToggleGroup} from 'radix-ui'
import {cn} from 'cn'
function usePressedRect(track: RefObject<HTMLDivElement | null>, value: string) {
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const [ready, setReady] = useState(false)

  useLayoutEffect(() => {
    const node = track.current
    if (!node) {
      return
    }
    const measure = () => {
      const pressed = node.querySelector<HTMLElement>('[data-state="on"]')
      setRect(pressed ? { left: pressed.offsetLeft, top: pressed.offsetTop, width: pressed.offsetWidth, height: pressed.offsetHeight } : null)
    }
    measure()
    const frame = requestAnimationFrame(() => setReady(true))
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [track, value])

  return { rect, ready }
}

type Rect = { left: number; top: number; width: number; height: number }

/**
 * Slides the pill from where it was with the Web Animations API, not a CSS
 * transition: a colour-mode switch runs under next-themes'
 * `transition: none !important`, which would make the pill jump.
 */
function useSlide(pill: RefObject<HTMLSpanElement | null>, rect: Rect | null, ready: boolean) {
  const previous = useRef<Rect | null>(null)

  useLayoutEffect(() => {
    const from = previous.current
    previous.current = rect
    const node = pill.current
    if (!node || !rect || !from || !ready || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return
    }
    if (from.left === rect.left && from.top === rect.top && from.width === rect.width && from.height === rect.height) {
      return
    }
    node.animate(
      [
        { translate: `${from.left}px ${from.top}px`, width: `${from.width}px`, height: `${from.height}px` },
        { translate: `${rect.left}px ${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` },
      ],
      { duration: 250, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
    )
  }, [pill, rect, ready])
}


export function SegmentedControl({label,value,options,onChange,semantics="group"}:{semantics?:"group"|"radiogroup";label:string;value:string;options:{value:string;label:string;icon?:ComponentType<{className?:string}>}[];onChange:(value:string)=>void}){
 const track=useRef<HTMLDivElement>(null),pill=useRef<HTMLSpanElement>(null)
 const {rect,ready}=usePressedRect(track,value)
 useSlide(pill,rect,ready)
 return <ToggleGroup.Root ref={track} type="single" role={semantics} aria-label={label} value={value} onValueChange={next=>{if(next)onChange(next)}} className="relative inline-flex h-8 w-fit items-center rounded-lg bg-muted/60 p-0.5">
  {rect&&<span ref={pill} aria-hidden className="pointer-events-none absolute left-0 top-0 rounded-md bg-card shadow-sm ring-1 ring-foreground/5" style={{translate:`${rect.left}px ${rect.top}px`,width:rect.width,height:rect.height}}/>}
  {options.map(({value:id,label:text,icon:Icon})=><ToggleGroup.Item key={id} value={id} role={semantics==='radiogroup'?'radio':'button'} aria-checked={semantics==='radiogroup'?id===value:undefined} aria-pressed={semantics==='group'?id===value:undefined} className={cn('relative z-10 inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground outline-none transition-colors duration-250 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50',id===value&&'text-foreground')}>{Icon&&<Icon className="size-3.5"/>}{text}</ToggleGroup.Item>)}
 </ToggleGroup.Root>
}
