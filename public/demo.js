const $=s=>document.querySelector(s)
const pages={
  sever:['△ СЕВЕР','Италия, Южный Тироль','Озёра\nДоломитов','Авторские путешествия по итальянским Альпам.','1501785888041-af3ef285b470'],
  forma:['◫ ФОРМА','Москва, Хамовники','Пространство\nдля идей','Светлые студии для работы, встреч и творческих проектов.','1497366754035-f200968a6e72'],
  zerno:['◉ ЗЕРНО','Колумбия, Уила','Кофе свежей\nобжарки','Отбираем зерно на небольших фермах и обжариваем каждую неделю.','1447933601403-0c6688de566e']
}
// These options belong to the example sites. The widget has no site-specific styles.
const designs={
  sever:{
    accentColor:'#15597d',backgroundColor:'#f2f7fb',textColor:'#183245',mutedColor:'#4a6478',
    visitorColor:'#d9edfb',telegramColor:'#dfeff9',telegramTextColor:'#15597d',
    borderColor:'#ccdee9',avatarIcon:'△',animation:'slide'
  },
  forma:{
    theme:'dark',accentColor:'#c9b9ff',headerColor:'#322b46',backgroundColor:'#191820',
    textColor:'#f5f3fc',mutedColor:'#beb9cf',inputColor:'#24232e',borderColor:'#454152',
    visitorColor:'#49396c',messageColor:'#2b2937',telegramColor:'#332e47',telegramTextColor:'#d9ceff',
    linkColor:'#daecff',borderRadius:12,buttonRadius:8,inputRadius:10,messageRadius:10,
    avatarIcon:'◫',launcherRadius:16,launcherIcon:'◫',animation:'fade',shadow:'strong'
  },
  zerno:{
    accentColor:'#743e29',backgroundColor:'#fcf5e9',textColor:'#39241d',mutedColor:'#725649',
    visitorColor:'#f5dfc2',messageColor:'#fffcf8',inputColor:'#fffcf8',borderColor:'#e4ceba',
    telegramColor:'#f0dfcb',telegramTextColor:'#683622',linkColor:'#76391d',
    fontFamily:'Georgia, serif',fontSize:16,borderRadius:28,inputRadius:28,buttonRadius:24,
    avatarIcon:'◉',launcherIcon:'◉',animation:'slide',glass:true
  }
}
async function call(action,data){
  const res=await fetch('/api/'+action,{method:data?'POST':'GET',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'})
  const result=await res.json()
  if(res.status===403)$('#login').hidden=false
  if(!res.ok)throw Error(result.error||'Ошибка сервера')
  return result
}
function show(info){
  $('#notice').textContent=''
  $('#login').hidden=true
  if(!info.ready){
    $('#pair').hidden=false
    $('#command').hidden=$('#copy').hidden=!info.command
    $('#command').textContent=info.command||''
    $('#step').textContent=info.command?'Отправьте команду ниже в «Общую» тему закрытой группы от имени владельца. Затем вернитесь сюда и нажмите «Проверить и подключить».':'Права проверены. Повторите подключение Telegram.'
    return
  }
  $('#setup').hidden=true
  $('#demo').hidden=false
  $('.badge').textContent='@'+info.bot
  const views=new Map()
  function select(id){
    const [name,place,title,offer,image]=pages[id]||pages.sever
    $('#name').textContent=name
    $('#place').textContent=place
    $('#title').textContent=title
    $('#offer').textContent=offer
    $('#host').textContent=info.sites[id]
    $('#demo').style.backgroundImage='linear-gradient(90deg, #041d25b8, #162e3938),url(https://images.unsplash.com/photo-'+image+'?w=1600&q=80)'
    history.replaceState(null,'','/?site='+encodeURIComponent(id))
    for(const button of document.querySelectorAll('nav button'))button.setAttribute('aria-pressed',String(button.value===id))
    for(const [key,view] of views)view.show(key===id)
    if(!views.has(id))views.set(id,window.SiteFeedback.mount(id,innerWidth>760,designs[id]))
    $('#ask').onclick=()=>views.get(id).open()
  }
  for(const [id,label] of Object.entries(info.sites)){
    const b=document.createElement('button')
    b.value=id;b.textContent=label;b.onclick=()=>select(id)
    $('nav').append(b)
  }
  const id=new URLSearchParams(location.search).get('site')
  select(Object.hasOwn(info.sites,id)?id:Object.keys(info.sites)[0])
}
async function submit(action,data,button){
  button.disabled=true
  $('#notice').textContent='Проверяем…'
  try{show(await call(action,data))}
  catch(e){$('#notice').textContent=e.message}
  finally{button.disabled=false}
}
$('#login').onsubmit=e=>{
  e.preventDefault()
  const password=$('#key').value
  $('#key').value=''
  submit('login',{password},$('#login button'))
}
$('#connect').onclick=()=>submit('connect',{},$('#connect'))
$('#copy').onclick=async()=>{
  try{await navigator.clipboard.writeText($('#command').textContent);$('#copy').textContent='Скопировано'}
  catch{$('#notice').textContent='Выделите команду и скопируйте вручную.'}
}
call('session').then(show).catch(e=>{
  $('#step').textContent='Введите пароль, который вы задали при установке в Cloudflare.'
  if($('#login').hidden)$('#notice').textContent=e.message
})
