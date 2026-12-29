import { dbFor } from './db.js'
import {embedPage,grantAccess,widgetIdentity,digest} from './embed.js'
import { demos as sites,registry,normalizeName,limit } from './sites.js'
import { telegram,connect,deliver,UserError } from './telegram.js'
import { receive } from './updates.js'

function json(value,status=200,headers={}) {
  return Response.json(value,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...headers}})
}
const forbidden=()=>{throw new UserError('Нет доступа. Откройте главную страницу стенда и войдите.',403)}
async function cookie(env) {
  const bytes=new TextEncoder().encode('SiteFeedback/session/v1:'+env.SETUP_KEY+':'+env.BOT_TOKEN)
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return '__Host-sf='+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
function summary(c){
  return {ready:!!c.ready,bot:c.bot,command:c.code?'/setup_'+c.code:null,sites}
}

export async function handle(request,env,api,catalog=registry){
  const url=new URL(request.url)
  let path=url.pathname
  const post=request.method==='POST'
  const d=dbFor(env.DB)
  if(!env.SETUP_KEY||env.SETUP_KEY.length<16||!env.BOT_TOKEN)
    throw new UserError('Добавьте в Cloudflare секреты BOT_TOKEN и SETUP_KEY (от 16 символов) и разверните заново.',503)
  if(path==='/embed'&&request.method==='GET')return embedPage(url,env,catalog)
  if(path==='/api/widget/access'&&post)return grantAccess(request,env,catalog)
  if(path==='/telegram'&&post){
    const secret=request.headers.get('X-Telegram-Bot-Api-Secret-Token')
    if(!secret)forbidden()
    const c=await d.config()
    if(!c?.staff||secret!==c.hook)forbidden()
    await receive(d,api,c,env.FILES,await request.json(),catalog)
    return json({ok:true})
  }
  if(post&&request.headers.get('Origin')!==url.origin)forbidden()
  const site=request.headers.get('X-Site')
  const secret=request.headers.get('X-Visitor')||''
  const external=path.startsWith('/api/widget/')
  let visitor=secret,page
  if(external){
    // Use a separate, closed set of routes. Neither type of authorization
    // can substitute for the other, even with both kinds of headers present.
    const origin=request.headers.get('Origin')
    if((origin&&origin!==url.origin)||!['GET','POST'].includes(request.method)||!/^\/api\/widget\/(state|file|link|message)$/.test(path)||
       !/^[a-zA-Z0-9_-]{32,64}$/.test(secret))forbidden()
    const identity=await widgetIdentity(request,env,catalog,site,secret)
    visitor=identity.visitor
    page=identity.page
    path=path.replace('/widget/','/')
  }else{
    const auth=await cookie(env)
    if(path==='/api/login'&&post){
      if((await request.json()).password!==env.SETUP_KEY)throw new UserError('Неверный пароль стенда.',403)
      const c=await d.init()
      return json(summary(c),200,{'Set-Cookie':auth+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800'})
    }
    if(!request.headers.get('Cookie')?.split(/;\s*/).includes(auth))forbidden()
    if(path==='/api/session')return json(summary(await d.config()))
    if(path==='/api/connect'&&post){
      const bot=await connect(d,api,await d.config(),url.origin)
      await d.run('UPDATE config SET ready=1 WHERE id=1')
      return json({ready:true,bot,sites})
    }
    if(!Object.hasOwn(sites,site)||!/^[a-zA-Z0-9_-]{32,64}$/.test(visitor))forbidden()
  }
  const c=await d.config()
  if(!c?.ready)throw new UserError('Поддержка пока не подключена.',409)
  const cursor=url.searchParams.get('after')
  const state=()=>d.state(visitor,site,cursor)
  if(path==='/api/state'&&!post)return json(await state())
  if(path==='/api/file'&&!post){
    const file=await d.one("SELECT file,name FROM messages m JOIN tickets t ON t.id=m.ticket WHERE m.id=? AND t.visitor=? AND t.site=? AND m.file IS NOT NULL",url.searchParams.get('id')||'',visitor,site)
    if(!file)forbidden()
    const data=await env.FILES.get(file.file,'arrayBuffer')
    if(!data)throw new UserError('Файл недоступен. Повторите через минуту. Срок хранения — 7 дней.',404)
    return new Response(data,{headers:{'Cache-Control':'no-store','Content-Type':'application/octet-stream','Content-Disposition':'attachment','X-Content-Type-Options':'nosniff'}})
  }
  if(!post||!['/api/link','/api/message'].includes(path))throw new UserError('Страница не найдена.',404)
  if(await d.blocked(visitor))forbidden()
  const ip=request.headers.get('CF-Connecting-IP')
  if(external&&ip&&!await d.allowed('ip:'+await digest(env.SETUP_KEY+':ip:'+ip),60))
    throw new UserError('Подождите минуту и повторите отправку.',429)
  if(!await d.allowed(visitor))throw new UserError('Подождите минуту и повторите отправку.',429)
  if(path==='/api/link'){
    const code=crypto.randomUUID().replaceAll('-','')
    await d.run('INSERT OR REPLACE INTO links VALUES(?,?,?,?)',code,visitor,site,Date.now()+600000)
    return json({url:'https://t.me/'+c.bot+'?start=link_'+code})
  }
  if(Number(request.headers.get('content-length'))>limit+65536)throw new UserError('Файл слишком большой.',413)
  const form=await request.formData()
  const body=String(form.get('body')||'').trim()
  const file=form.get('file')
  const id=String(form.get('id')||'')
  if(!/^[a-zA-Z0-9_-]{20,64}$/.test(id)||(!body&&!file)||body.length>3800)throw new UserError('Введите сообщение до 3800 символов.')
  if(file&&(!(file instanceof Blob)||!file.size||file.size>limit))throw new UserError('Файл должен быть от 1 байта до 5 МБ.')
  const nonce='web:'+visitor+':'+site+':'+id
  let m=await d.one('SELECT * FROM messages WHERE nonce=?',nonce)
  if(m?.delivered)return json(await state())
  const address=page||sites[site]+String(form.get('path')||'/').split(/[?#]/)[0].slice(0,120)
  const info=['Страница '+address,String(form.get('device')||'').slice(0,80)].map(s=>s.replace(/[\x00-\x1f]/g,' ')).join('\n')
  const t=m?await d.byId(m.ticket):await d.open(visitor,site,info)
  if(t.status!=='open')throw new UserError('Обращение уже закрыто.',409)
  if(!m){
    let key=null
    if(file){
      key=crypto.randomUUID()
      await env.FILES.put(key,await file.arrayBuffer(),{expirationTtl:604800})
    }
    m=await d.save(t,nonce,'visitor',body,key,file?normalizeName(file.name):null)
  }
  if(!m)throw new UserError('Обращение закрыто.',409)
  await deliver(d,api,c,t,m,file,'Чат на сайте',catalog)
  return json(await state())
}

export default {
  async fetch(request,env) {
    try{return await handle(request,env,telegram(env.BOT_TOKEN))}
    catch(error){
      if(error instanceof UserError)return json({error:error.message},error.status)
      if(new URL(request.url).pathname==='/api/connect'){
        const storage=String(error?.message||'').includes('D1_')
        return json({error:storage?'Не удалось сохранить настройки группы в D1. Проверьте привязку DB.':'Не удалось завершить настройку группы. Повторите проверку подключения.'},503)
      }
      return json({error:'Не удалось завершить запрос. Проверьте подключения D1, KV и Telegram и повторите.'},503)
    }
  }
}
