const $=s=>document.querySelector(s)
const {site,token,open,path}=Object.fromEntries(new URLSearchParams(location.hash.slice(1)))
const field=$('textarea'), log=$('#log'),upload=$('#upload')
const drafts='draft:'+site+':'+token
let after=0,expanded=open==='true',active=true,unread=0,afterResolution=false,latest={},loading=false,rev=0,queue=Promise.resolve(),sending=0
let interval=4000,nextCheck,linkTimer
// Configuration is data only: fixed properties, hex colors and plain-text icons.
const colorKeys=[
  'accentColor','accentTextColor','headerColor','headerTextColor','backgroundColor',
  'textColor','mutedColor','messageColor','messageTextColor','visitorColor','visitorTextColor',
  'inputColor','inputTextColor','borderColor','telegramColor','telegramTextColor',
  'linkColor','errorColor','badgeColor'
]
function contrast(hex){
  const rgb=hex.length===4?hex.slice(1).replace(/./g,'$&$&'):hex.slice(1)
  const [r,g,b]=rgb.match(/../g).map(pair=>{
    const v=parseInt(pair,16)/255
    return v<=.04045?v/12.92:((v+.055)/1.055)**2.4
  })
  return .2126*r+.7152*g+.0722*b>.179?'#000':'#fff'
}
function applyDesign(design){
  const root=document.documentElement
  const bottom=log.scrollHeight-log.scrollTop-log.clientHeight<60
  root.dataset.theme=design.theme==='dark'?'dark':'light'
  root.classList.toggle('glass',design.glass===true)
  root.dataset.animation=['fade','slide'].includes(design.animation)?design.animation:'none'
  const palette={}
  for(const key of colorKeys){
    if(typeof design[key]==='string'&&/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(design[key]))palette[key]=design[key]
  }
  if(palette.accentColor){
    palette.accentTextColor??=contrast(palette.accentColor)
    palette.headerColor??=palette.accentColor
  }
  if(palette.headerColor)palette.headerTextColor??=contrast(palette.headerColor)
  for(const key of colorKeys)root.style.setProperty('--'+key,palette[key]||'')
  for(const key of ['fontSize','messageRadius','inputRadius','buttonRadius','launcherRadius']){
    root.style.setProperty('--'+key,/^\d{1,2}px$/.test(design[key])?design[key]:'')
  }
  const font=design.fontFamily
  root.style.setProperty('--fontFamily',font&&/^[\p{L}\d _,-]+$/u.test(font)?font+', system-ui, sans-serif':'')
  const icon=value=>typeof value==='string'&&Array.from(value).length<=4?value:''
  $('.avatar').textContent=icon(design.avatarIcon)||'✳'
  for(const [selector,value] of [['#launch',design.launcherIcon],['#attach',design.attachIcon],['#send',design.sendIcon]]){
    const text=icon(value)
    $(selector+' svg').toggleAttribute('hidden',!!text)
    const span=$(selector+' span')
    span.textContent=text
    span.hidden=!text
  }
  root.style.setProperty('--avatarColor',palette.headerColor||'')
  if(bottom)log.scrollTop=log.scrollHeight
}

function display(value){
  expanded=value
  $('#launch').hidden=value
  $('main').hidden=!value
  if(value){unread=0;$('#launch b').hidden=true;log.scrollTop=log.scrollHeight}
}
function toggle(value){
  display(value)
  parent.postMessage({expanded:value},location.origin)
  if(value){field.focus();refresh()}
}
$('#launch').onclick=()=>toggle(true)
$('#close').onclick=()=>toggle(false)
addEventListener('message',e=>{
  if(e.source!==parent||e.origin!==location.origin||typeof e.data?.active!=='boolean'||typeof e.data.expanded!=='boolean')return
  const resume=!active&&e.data.active
  active=e.data.active
  if(e.data.design)applyDesign(e.data.design)
  const firstRender=$('#launch').hidden&&$('main').hidden
  if(firstRender||expanded!==e.data.expanded){
    display(e.data.expanded)
    if(expanded&&!firstRender)field.focus()
  }
  if(resume)refresh()
})
async function request(action,data){
  const res=await fetch('/api/'+action,{headers:{'X-Visitor':token,'X-Site':site},method:data?'POST':'GET',body:data,cache:'no-store',signal:AbortSignal.timeout(data?90000:15000)})
  if(!res.ok){
    const err=await res.json().catch(()=>({}))
    throw Error(err.error||'Ошибка соединения. Повторите попытку.')
  }
  return res
}
function notice(text){$('#info').textContent=text}
function append(m){
  if(afterResolution){
    const sep=document.createElement('small')
    sep.textContent='Новое обращение'
    $('#messages').append(sep)
  }
  afterResolution=m.resolved
  const el=document.createElement('article')
  el.className=m.role
  el.textContent=m.body
  if(m.name){
    const file=document.createElement('button')
    file.textContent='↓ '+m.name
    file.onclick=async()=>{
      try{
        const blob=await (await request('file?id='+m.id)).blob()
        const a=document.createElement('a')
        a.href=URL.createObjectURL(blob);a.download=m.name;a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),30000)
      }catch(e){notice(e.message)}
    }
    el.append(file)
  }
  const time=document.createElement('small')
  time.textContent=new Date(m.at).toLocaleString('ru',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
  el.append(time)
  $('#messages').append(el)
  if(after&&!expanded&&m.role==='operator'){
    $('#launch b').hidden=false
    $('#launch b').textContent=++unread
  }
  after=m.id
}
function apply(data){
  const follow=!after||sending||log.scrollHeight-log.scrollTop-log.clientHeight<60
  for(const m of data.messages)if(m.id>after)append(m)
  $('#domain').textContent=site+'.test'
  if(data.linked&&!latest.linked)resetLink()
  latest=data
  const spam=data.status==='spam'
  $('form').hidden=spam
  $('#link').hidden=spam||!$('#go').hidden
  if(spam)$('#go').hidden=true
  notice(spam?'Диалог заблокирован.':data.linked?'Telegram подключён. Ответы придут в оба чата.':'')
  if(data.messages.length&&follow)log.scrollTop=log.scrollHeight
  interval=data.messages.length===100?50:data.messages.length?3000:Math.min(interval*1.4,after&&data.status==='open'?9500:30000)
}
function schedule(){
  clearTimeout(nextCheck)
  if(active&&!document.hidden)nextCheck=setTimeout(refresh,expanded?interval:Math.max(interval,30000))
}
async function refresh(){
  if(!active||document.hidden||loading||sending)return
  const version=rev
  loading=true
  try{
    const data=await (await request('state?after='+after)).json()
    if(version===rev)apply(data)
  }catch(e){if(version===rev)notice(e.message)}
  finally{loading=false;schedule()}
}
function resetLink(){
  $('#go').hidden=true
  $('#link').hidden=latest.status==='spam'
  clearTimeout(linkTimer)
}
$('#link').onclick=async()=>{
  $('#link').disabled=true
  try{
    const result=await (await request('link',new FormData())).json()
    $('#go').href=result.url
    $('#go').hidden=false
    $('#link').hidden=true
    linkTimer=setTimeout(resetLink,600000)
    $('#go').click()
  }catch(e){notice(e.message)}
  finally{$('#link').disabled=false}
}
$('#go').onclick=e=>{if(e.isTrusted)setTimeout(resetLink,100)}
$('#attach').onclick=()=>upload.click()
const preview=$('#file img')
const isImage=file=>file.type.startsWith('image/')
let attachment=null
function reset(){
  attachment=null
  if(preview.src)URL.revokeObjectURL(preview.src)
  preview.removeAttribute('src')
  preview.hidden=true
  $('#file span').textContent=''
  $('#file').hidden=true
  $('#file-error').hidden=true
}
function attach(file){
  if(!file.size||file.size>5242880){
    $('#file-error').hidden=false
    return
  }
  reset()
  attachment=file
  $('#file span').textContent=file.name
  if(isImage(file)){
    preview.src=URL.createObjectURL(file)
    preview.hidden=false
  }
  $('#file').hidden=false
  field.focus()
}
preview.onerror=()=>{preview.hidden=true}
$('#file button').onclick=()=>{reset();field.focus()}
upload.onchange=()=>{
  const file=upload.files[0]
  upload.value=''
  if(file)attach(file)
}
// Only handle explicit pastes inside the open chat. Leave text to the browser.
document.addEventListener('paste',e=>{
  if(!active||!expanded||$('form').hidden||!e.clipboardData)return
  const {files,items}=e.clipboardData
  const image=Array.from(files).find(isImage)||
    Array.from(items||[]).find(item=>item.kind==='file'&&isImage(item))?.getAsFile()
  if(!image)return
  e.preventDefault()
  attach(image)
})
field.onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('form').requestSubmit()}
}
field.oninput=()=>{
  field.style.height='auto'
  field.style.height=field.scrollHeight+'px'
  try{sessionStorage.setItem(drafts,field.value)}catch{}
}
function enqueue(data,el){
  rev++;sending++
  const note=el.querySelector('small')
  note.textContent='Отправляется…'
  queue=queue.then(async()=>{
    try{
      const response=await request('message?after='+after,data)
      apply(await response.json())
      el.remove()
      interval=3000
    }catch(e){
      note.textContent=e.message
      const retry=document.createElement('button')
      retry.textContent='Повторить отправку'
      retry.onclick=()=>{retry.remove();enqueue(data,el)}
      el.append(retry)
    }finally{sending--;schedule()}
  })
}
$('form').onsubmit=e=>{
  e.preventDefault()
  const file=attachment,text=field.value.trim()
  if(!text&&!file)return
  const data=new FormData()
  data.set('body',text);data.set('id',crypto.randomUUID());data.set('path',path)
  const ua=navigator.userAgent
  data.set('device',[ua.match(/iPhone|iPad|Android|Windows|Macintosh|Linux/)?.[0],ua.match(/Edg|Firefox|FxiOS|CriOS|Chrome|Safari/)?.[0]].filter(Boolean).join(' · '))
  if(file)data.set('file',file)
  const el=document.createElement('article')
  el.className='visitor'
  el.textContent=[text,file?.name].filter(Boolean).join('\n')
  el.append(document.createElement('small'))
  $('#pending').append(el)
  field.value='';field.oninput();reset()
  enqueue(data,el)
  log.scrollTop=log.scrollHeight
  field.focus()
}
try{field.value=sessionStorage.getItem(drafts)||''}catch{}
// Wait for the host's initial settings before painting the launcher or chat.
if(parent===window)display(expanded)
else parent.postMessage('ready',location.origin)
document.addEventListener('visibilitychange',refresh)
window.addEventListener('online',refresh)
refresh()
