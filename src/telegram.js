import {limit,normalizeName,actions,title} from './sites.js'

export class UserError extends Error {
  constructor(message,status=400){super(message);this.status=status}
}

export function telegram(token, transport = request => fetch(request)) {
  const base='https://api.telegram.org/'
  async function sendRequest(path,method,options={}) {
    let response
    try {
      // Manual mode works with the pinned Workers date. Do not send bot credentials
      // to a redirect target or include request URLs in diagnostic messages.
      const request=new Request(base+path,{
        ...options,redirect:'manual',signal:AbortSignal.timeout(15000)
      })
      response=await transport(request)
    } catch (error) {
      const problem=error?.name==='TimeoutError'||error?.name==='AbortError'
        ? 'Время ожидания истекло. Повторите попытку.'
        : 'Не удалось связаться с Telegram. Повторите попытку.'
      throw new UserError('Telegram · '+method+'. '+problem,502)
    }
    const status=response.status
    if(status>=300&&status<400)
      throw new UserError('Telegram · '+method+'. Перенаправление отклонено.',502)
    if(!response.ok){
      const hint={
        401:'Проверьте BOT_TOKEN в секретах Cloudflare.',
        403:'Проверьте, что бот добавлен в группу и имеет право управлять темами.',
        404:'Проверьте BOT_TOKEN в секретах Cloudflare.',
        409:'Остановите другие запущенные копии бота и повторите попытку.',
        429:'Слишком много запросов. Подождите минуту и повторите.'
      }[status]||'Проверьте настройки бота и повторите попытку.'
      throw new UserError('Telegram · '+method+' ('+status+'). '+hint,502)
    }
    return response
  }
  async function call(method,data={}) {
    const form=data instanceof FormData
    const response=await sendRequest('bot'+token+'/'+method,method,{
      method:'POST',headers:form?{}:{'content-type':'application/json'},
      body:form?data:JSON.stringify(data)})
    const output=await response.json().catch(()=>null)
    if(!output?.ok || output.result==null)
      throw new UserError('Telegram · '+method+'. Получен неожиданный ответ.',502)
    return output.result
  }
  const send=(chat_id,text,extra={})=>call('sendMessage',{chat_id,text,link_preview_options:{is_disabled:true},...extra})
  async function file(chat,blob,name,extra={}) {
    const form=new FormData()
    form.set('chat_id',String(chat))
    form.set('document',blob,name)
    for(const [key,value] of Object.entries(extra))form.set(key,typeof value==='object'?JSON.stringify(value):String(value))
    return call('sendDocument',form)
  }
  async function download(attachment) {
    if(attachment.file_size>limit)throw new UserError('Можно отправить файл до 5 МБ.')
    const info=await call('getFile',{file_id:attachment.file_id})
    if(!info.file_path||info.file_size>limit)throw new UserError('Можно отправить файл до 5 МБ.')
    const r=await sendRequest('file/bot'+token+'/'+info.file_path,'download')
    const blob=await r.blob()
    if(!blob.size||blob.size>limit)throw new UserError('Не удалось прочитать файл до 5 МБ.')
    return {blob,name:normalizeName(attachment.file_name||info.file_path.split('/').pop())}
  }
  return {call,send,file,download}
}

export async function connect(d,api,c,origin) {
  const me=await api.call('getMe')
  const url=origin+'/telegram'
  const old=await api.call('getWebhookInfo')
  if(old.url&&old.url!==url)throw new UserError('У бота уже настроен другой webhook. Отключите прежнюю интеграцию или создайте тестового бота.')
  if(!c.staff){
    const updates=await api.call('getUpdates',{timeout:0,limit:100,allowed_updates:['message','callback_query']})
    const m=updates.map(u=>u.message).reverse().find(v=>v?.text?.trim()==='/setup_'+c.code && ['supergroup','group'].includes(v.chat.type))
    if(!m)throw new UserError('Команда не найдена. Отправьте её в «Общую» тему от своего профиля и повторите проверку.')
    if(m.sender_chat||!m.from||m.from.is_bot)throw new UserError('Отключите анонимность администратора.')
    const chat=await api.call('getChat',{chat_id:m.chat.id})
    if(!chat.is_forum||chat.username||chat.active_usernames?.length)throw new UserError('Нужна частная группа с включёнными темами.')
    const member=user_id=>api.call('getChatMember',{chat_id:chat.id,user_id})
    const bot=await member(me.id)
    if(bot.status!=='administrator'||!bot.can_manage_topics)throw new UserError('Разрешите боту Manage Topics.')
    if((await member(m.from.id)).status!=='creator')throw new UserError('Отправьте команду от владельца группы.')
    await d.run('UPDATE config SET staff=?,owner=?,bot=?,code=NULL WHERE id=1 AND staff IS NULL',String(chat.id),String(m.from.id),me.username)
    c=await d.config()
  }
  if(me.username!==c.bot)throw new UserError('Для другого бота нужна отдельная установка.')
  await api.call('setWebhook',{url,secret_token:c.hook,allowed_updates:['message','callback_query'],max_connections:1})
  return me.username
}

async function ensureTopic(d,api,c,t,catalog) {
  if(t.thread)return t.thread
  const lock=await d.one("UPDATE tickets SET lease=? WHERE id=? AND thread IS NULL AND lease<? AND status='open' RETURNING id",Date.now()+25000,t.id,Date.now())
  if(!lock){
    const fresh=await d.byId(t.id)
    if(fresh.thread)return fresh.thread
    throw new UserError('Тема создаётся, повторите отправку через несколько секунд.',503)
  }
  try{
    const topic=await api.call('createForumTopic',{chat_id:c.staff,name:title(t,catalog)})
    await d.run('UPDATE tickets SET thread=?,lease=0 WHERE id=?',topic.message_thread_id,t.id)
    return topic.message_thread_id
  }catch(e){await d.run('UPDATE tickets SET lease=0 WHERE id=?',t.id);throw e}
}

// Send fresh text and documents. Telegram usernames and forwarded headers stay private.
export async function deliver(d,api,c,t,m,blob,source,catalog) {
  if(!m||m.delivered)return
  const sent=[]
  if(m.role==='visitor'){
    const thread=await ensureTopic(d,api,c,t,catalog)
    const options={message_thread_id:thread,reply_markup:actions}
    const header=[title(t,catalog),source,t.info].filter(Boolean).join('\n')
    if(header.length+m.body.length<4088)await api.send(c.staff,header+'\n\n'+m.body,options)
    else {
      await api.send(c.staff,header,options)
      await api.send(c.staff,m.body,{message_thread_id:thread})
    }
    if(blob)await api.file(c.staff,blob,m.name,{message_thread_id:thread})
  }else if(t.uid){
    const prefix=catalog.names[t.site]||t.site
    const text=m.body?prefix+'\n\n'+m.body:prefix
    await d.run('DELETE FROM sessions WHERE uid=? AND (visitor<>? OR site<>?)',t.uid,t.visitor,t.site)
    if(blob&&text.length<=1024){
      sent.push(await api.file(t.uid,blob,m.name,{caption:text}))
    }else{
      if(text.length<=4096)sent.push(await api.send(t.uid,text))
      else {
        sent.push(await api.send(t.uid,prefix))
        sent.push(await api.send(t.uid,m.body))
      }
      if(blob)sent.push(await api.file(t.uid,blob,m.name,{caption:prefix}))
    }
  }
  await d.delivered(m.id,t,sent)
}
