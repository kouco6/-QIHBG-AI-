/* Platform appearance bridge. Business messages retain their original protocol. */
(() => {
  const tokens = new Set(['background','foreground','card','card-foreground','popover','popover-foreground','primary','primary-foreground','secondary','secondary-foreground','muted','muted-foreground','accent','accent-foreground','border','input','ring','radius']);
  window.addEventListener('message', event => {
    if (event.source !== window.parent || event.origin !== location.origin || event.data?.type !== 'bg-v2-theme') return;
    document.documentElement.classList.toggle('dark', event.data.dark === true);
    for (const [key, value] of Object.entries(event.data.tokens || {})) {
      if (tokens.has(key) && typeof value === 'string' && value.length < 150 && CSS.supports(key === 'radius' ? 'border-radius' : 'color', value)) document.documentElement.style.setProperty('--' + key, value);
    }
  });
  document.addEventListener('input', event => { if (event.target.matches('input[type=search], .search')) return; window.parent.postMessage({type:'bg-v2-preview-edited'}, location.origin); });
  if (new URLSearchParams(location.search).get('project') === '1') {
    window.addEventListener('message', event => {
      if (event.source !== parent || event.origin !== location.origin || event.data?.type !== 'bg-project-flush') return;
      try {
        document.activeElement?.blur();
        const snapshot = window.bgWorkspaceFlush?.();
        if (snapshot) parent.postMessage({type:'bg-dim'+new URLSearchParams(location.search).get('dim')+'-save-full',snapshot},location.origin);
        parent.postMessage({type:'bg-project-flushed',id:event.data.id},location.origin);
      } catch (error) { parent.postMessage({type:'bg-project-flushed',id:event.data.id,error:String(error)},location.origin); }
    });
    const pendingInputs = new Set();
    let pending = false;
    const notifyPending = () => {
      for (const input of pendingInputs) if (!input.isConnected || !input.getClientRects().length) pendingInputs.delete(input);
      const next = pendingInputs.size > 0;
      if (next !== pending) { pending = next; parent.postMessage({type:'bg-project-editor-pending',pending},location.origin); }
    };
    document.addEventListener('input',event=>{if(event.target.matches('input[type=search],.search,[data-live-card]'))return;pendingInputs.add(event.target);notifyPending();});
    const clean = () => {
      notifyPending();
      document.querySelectorAll('.badge,.tag,.simple-note,.hint,.subtitle').forEach(node=>{if(!node.hidden && /示例数据|演示数据|虚构竞品|示意外观|均为示例|示例指标/.test(node.textContent))node.hidden=true;});
      document.querySelectorAll('button').forEach(b => { if (!b.hidden && /恢复示例|重置示例/.test(b.textContent)) b.hidden = true; });
    };
    new MutationObserver(clean).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','class','style']});
    document.addEventListener('DOMContentLoaded',clean);
  }
  window.parent.postMessage({type:'bg-v2-theme-ready'}, location.origin);
})();
