// Iframe loader adapted from Telegram Support Bot web/chat.js (GPL-3.0).
;(()=>{
  const script=document.currentScript
  const origin=new URL(script.src).origin
  function mount(site,expanded=false){
    const key='support:'+origin+':'+site
    let token=crypto.randomUUID()
    try{token=localStorage.getItem(key)||token;localStorage.setItem(key,token)}catch{}
    const frame=document.createElement('iframe')
    frame.title='Поддержка · '+site
    frame.src=origin+'/chat#'+new URLSearchParams({site,token,open:String(expanded),path:location.pathname})
    const resize=()=>{
      const viewport=window.visualViewport
      frame.style.cssText='position:fixed;z-index:2147483640;border:0;background:transparent;box-shadow:0 15px 50px #082a2833;'+
        (expanded&&innerWidth<=760?'left:0;top:'+(viewport?.offsetTop||0)+'px;width:100vw;height:'+(viewport?.height||innerHeight)+'px;':
        'right:3vw;bottom:4vh;'+(expanded?'width:min(390px,44vw);height:min(594px,calc(100dvh - 120px));border-radius:24px;':'width:64px;height:64px;border-radius:50%;'))
    }
    const tell=()=>frame.contentWindow?.postMessage({expanded,active:!frame.hidden},origin)
    addEventListener('message',e=>{
      if(e.origin!==origin||e.source!==frame.contentWindow)return
      if(e.data==='ready')tell()
      if(typeof e.data?.expanded==='boolean'){expanded=e.data.expanded;resize()}
    })
    addEventListener('resize',resize)
    window.visualViewport?.addEventListener('resize',resize)
    resize()
    document.body.append(frame)
    return {show(active){frame.hidden=!active;tell()},open(){expanded=true;resize();tell()}}
  }
  window.SiteFeedback={mount}
  if(script.dataset.site)mount(script.dataset.site)
})()
