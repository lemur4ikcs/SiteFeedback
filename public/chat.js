const $=s=>document.querySelector(s)
const {site,token,open,path}=Object.fromEntries(new URLSearchParams(location.hash.slice(1)))
const field=$('textarea'), log=$('#log'),upload=$('#upload')
const drafts='draft:'+site+':'+token
let after=0,expanded=open==='true',active=true,unread=0,ticket,latest={},loading=false,rev=0,queue=Promise.resolve(),sending=0
let interval=4000,nextCheck,linkTimer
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
  if(e.source!==parent||e.origin!==location.origin||typeof e.data?.active!=='boolean')return
  const resume=!active&&e.data.active
  active=e.data.active
  display(e.data.expanded)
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
  if(ticket&&ticket!==m.ticket){
    const sep=document.createElement('small')
    sep.textContent='Обращение №'+m.ticket
    $('#messages').append(sep)
  }
  ticket=m.ticket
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
  $('#domain').textContent=site+'.test'+(data.ticket?' · №'+data.ticket:'')
  if(data.linked&&!latest.linked)resetLink()
  latest=data
  const spam=data.status==='spam'
  $('form').hidden=spam
  $('#link').hidden=spam||!$('#go').hidden
  if(spam)$('#go').hidden=true
  notice(spam?'Диалог заблокирован.':data.status==='done'?'Обращение решено. Новое сообщение откроет следующее.':data.linked?'Telegram подключён. Ответы придут в оба чата.':'')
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
function reset(){upload.value='';$('#file').hidden=true}
$('#file button').onclick=reset
upload.onchange=()=>{
 const f=upload.files[0]
 if(!f)return reset()
 if(!f.size||f.size>5242880){reset();return notice('Выберите непустой файл до 5 МБ.')}
 $('#file span').textContent=f.name
 $('#file').hidden=false
}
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
  const file=upload.files[0],text=field.value.trim()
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
display(expanded)
parent.postMessage('ready',location.origin)
document.addEventListener('visibilitychange',refresh)
window.addEventListener('online',refresh)
refresh()
