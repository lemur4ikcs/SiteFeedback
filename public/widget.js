// Iframe loader adapted from Telegram Support Bot web/chat.js (GPL-3.0).
;(()=>{
  const script=document.currentScript
  const origin=new URL(script.src).origin
  const shadows={
    none:'none',
    soft:'0 15px 50px #082a2833',
    strong:'0 18px 64px #0b112452,0 3px 12px #0b11241a'
  }
  function px(value,min,max,fallback){
    if(typeof value!=='number'&&typeof value!=='string')return fallback
    const match=/^(\d{1,4})(?:px)?$/.exec(value)
    return match&&+match[1]>=min&&+match[1]<=max?+match[1]+'px':fallback
  }
  function pageTheme(system){
    for(const node of [document.documentElement,document.body]){
      const {theme}=node.dataset
      if(theme==='dark'||theme==='light')return theme
      if(node.classList.contains('dark'))return 'dark'
      if(node.classList.contains('light'))return 'light'
    }
    return system.matches?'dark':'light'
  }
  // Forward only presentation fields. Never pass the site's whole configuration.
  const textOptions=[
    'accentColor','accentTextColor','headerColor','headerTextColor','backgroundColor',
    'textColor','mutedColor','messageColor','messageTextColor','visitorColor','visitorTextColor',
    'inputColor','inputTextColor','borderColor','telegramColor','telegramTextColor',
    'linkColor','errorColor','badgeColor','fontFamily','launcherIcon','avatarIcon','sendIcon','attachIcon'
  ]
  function appearance(config,theme){
    const result={
      theme,glass:config.glass===true,
      animation:['none','fade','slide'].includes(config.animation)?config.animation:'none',
      fontSize:px(config.fontSize,13,20,'14px'),
      messageRadius:px(config.messageRadius,0,32,'17px'),
      inputRadius:px(config.inputRadius,0,32,'18px'),
      buttonRadius:px(config.buttonRadius,0,32,'13px'),
      launcherRadius:px(config.launcherRadius,0,48,'50%')
    }
    for(const name of textOptions){
      if(typeof config[name]==='string')result[name]=config[name].trim().slice(0,100)
    }
    return result
  }

  function mount(site,expanded=false,options=window.SupportConfig){
    const external=origin!==location.origin
    const frame=document.createElement('iframe')
    frame.title='Поддержка · '+site
    frame.referrerPolicy='origin'
    if(external){
      frame.style.visibility='hidden'
      frame.src=origin+'/embed?'+new URLSearchParams({site,parent:location.origin})
    }else{
      frame.src=origin+'/chat#'+new URLSearchParams({site,open:String(expanded),path:location.pathname})
    }

    // Only the hosting page can make this CORS request with its browser Origin.
    // The opaque proof is not the visitor's key. Never send cookies or the query.
    let permission
    async function authorize(proof,port){
      const path=location.pathname
      try{
        if(!permission||permission.proof!==proof||permission.path!==path||permission.until<=Date.now()){
          const body=new URLSearchParams({site,path,proof})
          const response=await fetch(origin+'/api/widget/access',{
            method:'POST',body,credentials:'omit',referrerPolicy:'origin',redirect:'error',
            signal:AbortSignal.timeout(10000)
          })
          if(!response.ok)throw Error()
          const {grant,name}=await response.json()
          permission={proof,path,grant,name,until:Date.now()+12*60*1000}
          frame.title='Поддержка · '+name
        }
        port.postMessage({grant:permission.grant,name:permission.name})
      }catch{
        port.postMessage(null)
        console.warn('SiteFeedback: проверьте доступ к сервису, идентификатор и адрес сайта.')
      }finally{port.close()}
    }
    const system=matchMedia('(prefers-color-scheme: dark)')
    const events=new AbortController()
    const {signal}=events
    let config={...options},active=true,design
    function resize(){
      const viewport=window.visualViewport
      const full=expanded&&innerWidth<=760
      const left=config.position==='bottom-left'
      const size=px(config.launcherSize,44,96,'64px')
      const width=px(config.width,300,640,'min(390px, 44vw)')
      const height=px(config.height,380,900,'594px')
      const shadow=typeof config.shadow==='string'&&Object.hasOwn(shadows,config.shadow)
        ?shadows[config.shadow]:shadows.soft
      frame.hidden=!active||(!expanded&&config.launcher===false)
      Object.assign(frame.style,{
        position:'fixed',zIndex:'2147483640',border:'0',background:'transparent',
        boxShadow:full?'none':shadow,
        backdropFilter:expanded&&design.glass?'blur(18px)':'none',
        top:full?(viewport?.offsetTop||0)+'px':'auto',
        bottom:full?'auto':'4vh',left:full?'0':left?'3vw':'auto',right:full||left?'auto':'3vw',
        width:full?'100vw':expanded?'min('+width+', 94vw)':size,
        height:full?(viewport?.height||innerHeight)+'px':expanded?'min('+height+', max(80dvh, 100dvh - 120px))':size,
        borderRadius:full?'0':expanded?px(config.borderRadius,0,48,'24px'):design.launcherRadius
      })
    }
    function tell(withDesign=false){
      frame.contentWindow?.postMessage({expanded,active:!frame.hidden,design:withDesign?design:undefined},origin)
    }
    function setOpen(value){
      expanded=value
      resize()
      tell()
    }
    function syncTheme(){
      if(config.theme!=='auto')return
      const theme=pageTheme(system)
      if(design.theme!==theme){
        design.theme=theme
        tell(true)
      }
    }
    const observer=new MutationObserver(syncTheme)
    function update(settings){
      config={...config,...settings}
      observer.disconnect()
      if(config.theme==='auto'){
        const attributes={attributeFilter:['class','data-theme']}
        observer.observe(document.documentElement,attributes)
        observer.observe(document.body,attributes)
      }
      const theme=config.theme==='auto'?pageTheme(system):config.theme==='dark'?'dark':'light'
      design=appearance(config,theme)
      resize()
      tell(true)
    }
    addEventListener('message',e=>{
      if(e.origin!==origin||e.source!==frame.contentWindow)return
      if(external&&e.ports[0]&&typeof e.data?.authorize==='string'&&/^[a-f0-9]{64}$/.test(e.data.authorize))
        return authorize(e.data.authorize,e.ports[0])
      if(e.data==='ready'){
        frame.style.visibility='visible'
        tell(true)
      }
      if(typeof e.data?.expanded==='boolean')setOpen(e.data.expanded)
    },{signal})
    addEventListener('resize',resize,{signal})
    window.visualViewport?.addEventListener('resize',resize,{signal})
    system.addEventListener('change',syncTheme,{signal})
    update()
    document.body.append(frame)
    return {
      show(visible){active=visible;resize();tell()},
      open(){setOpen(true)},
      close(){setOpen(false)},
      toggle(){setOpen(!expanded)},
      update,
      destroy(){events.abort();observer.disconnect();frame.remove()}
    }
  }
  const api=window.SiteFeedback={mount}
  const site=script.dataset.site||window.SupportConfig?.site
  if(site){
    const init=()=>{api.widget=mount(site)}
    if(document.body)init()
    else document.addEventListener('DOMContentLoaded',init,{once:true})
  }
})()
