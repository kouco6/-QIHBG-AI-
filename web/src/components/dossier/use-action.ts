import {useCallback,useLayoutEffect,useRef} from "react"

// Stable props for memoized views, always calling the latest committed handler.
export function useAction<A extends unknown[],R>(action:(...args:A)=>R){
  const latest=useRef(action)
  useLayoutEffect(()=>{latest.current=action})
  return useCallback((...args:A)=>latest.current(...args),[])
}
