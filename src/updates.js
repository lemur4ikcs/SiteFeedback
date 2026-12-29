import {title,resolvedNotice} from './sites.js'
import {deliver,UserError} from './telegram.js'

export async function receive(d,api,c,files,update,catalog){
  const q=update.callback_query
  if(q){
    const who=String(q.from.id)
    const chat=q.message?.chat
    const action=q.data||''
    const ack=text=>api.call('answerCallbackQuery',{callback_query_id:q.id,text}).catch(()=>{})
    if(chat?.type==='private' && !await d.blocked(who)){
      if(action.startsWith('site:')&&catalog.valid(action.slice(5))){
        await ack('Сайт выбран')
        return start(catalog,d,api,who,action.slice(5))
      }
      if(action.startsWith('answer:')){
        // Retire buttons on older messages without changing the active conversation.
        await ack()
        if(String(chat.id)===who&&q.message.message_id)
          await api.call('editMessageReplyMarkup',{chat_id:chat.id,message_id:q.message.message_id}).catch(()=>{})
        return
      }
    }
    if(String(chat?.id)!==c.staff||who!==c.owner)return ack('Нет доступа')
    const t=await d.byThread(q.message.message_thread_id||0)
    if(!t)return ack('Действие недоступно')
    if(!await d.finish(t,action))return ack('Действие недоступно')
    let feedback=action==='done'?'Решено':'Спам'
    if(action==='done'&&t.uid){
      // Deliver the final message before cleaning up the topic.
      try{
        await api.send(t.uid,resolvedNotice)
        await d.run('UPDATE messages SET delivered=1 WHERE nonce=?','done:'+t.id)
      }catch{
        feedback='Решено. Не удалось подтвердить доставку в Telegram.'
      }
    }
    await ack(feedback)
    const topic={chat_id:c.staff,message_thread_id:t.thread}
    await api.call('editForumTopic',{...topic,name:title({...t,status:action},catalog)}).catch(()=>{})
    await api.call('closeForumTopic',topic).catch(()=>{})
    return
  }
  const m=update.message
  if(!m?.from||m.from.is_bot||m.sender_chat)return
  const staff=String(m.chat.id)===c.staff
  const uid=String(m.from.id)
  const nonce='tg:'+update.update_id
  const previous=await d.one('SELECT * FROM messages WHERE nonce=?',nonce)
  if(previous?.delivered)return
  let t
  if(staff){
    if(uid!==c.owner||!m.message_thread_id||/^(\/|!note)/i.test(m.text||m.caption||''))return
    t=await d.byThread(m.message_thread_id)
    if(!t||t.status!=='open')return
  }else{
    if(m.chat.type!=='private'||await d.blocked(uid))return
    if(!await d.allowed(uid))return
    if(/^\/start(?:@\w+)?(?:\s|$)/.test(m.text||'')){
      const arg=m.text.split(/\s+/)[1]||''
      if(arg.startsWith('link_')){
        const link=await d.one('DELETE FROM links WHERE code=? AND expires>? RETURNING *',arg.slice(5),Date.now())
        if(!link||!catalog.valid(link.site)||await d.blocked(link.visitor))return api.send(uid,'Запросите новую ссылку на сайте.')
        t=await d.open(link.visitor,link.site,'Переход с сайта',uid)
        if(t.status!=='open'||(t.uid&&t.uid!==uid))return api.send(uid,'Этот диалог недоступен.')
        await d.run('UPDATE tickets SET uid=? WHERE id=?',uid,t.id)
        await d.choose(uid,t.site,t.visitor)
        return api.send(uid,catalog.names[t.site]+' · Чат подключён. Продолжайте писать здесь. Ответы придут в оба чата.')
      }
      return start(catalog,d,api,uid,arg)
    }
    // Telegram message IDs are unique within a chat. Old buttons predate the mapping.
    const reply=m.reply_to_message
    if(reply?.from?.is_bot&&reply.from.username===c.bot){
      const ref=reply.message_id&&await d.byReply(uid,reply.message_id)
      const legacy=reply.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data
      const id=ref?.ticket||/^answer:(\d+)$/.exec(legacy)?.[1]
      if(id){
        t=await d.byId(id)
        if(!t||!catalog.valid(t.site)||t.uid!==uid||t.status!=='open'||await d.blocked(t.visitor))
          return api.send(uid,'Этот диалог недоступен.')
        await d.choose(uid,t.site,t.visitor)
      }
    }
    if(!t){
      const session=await d.one('SELECT * FROM sessions WHERE uid=?',uid)
      if(!session||!catalog.valid(session.site))return api.send(uid,'Выберите сайт',siteKeysMarkup(catalog))
      if(await d.blocked(session.visitor))return
      t=await d.open(session.visitor,session.site,'',uid)
      if(t.status!=='open')return
    }
  }
  const attachment=m.document||m.video||m.photo?.at(-1)
  if(!attachment&&!m.text){
    if(!staff)return api.send(uid,'Отправьте текст, фото, видео или документ до 5 МБ.')
    return
  }
  let blob=null,name=null,key=null
  if(attachment){
    try{
      const data=await api.download(attachment)
      blob=data.blob
      name=staff?'support.'+(/\.([a-z0-9]{1,9})$/i.exec(data.name)?.[1]||'bin'):data.name
    }catch(error){
      if(!(error instanceof UserError))throw error
      return api.send(m.chat.id,'Не удалось принять файл. Пришлите файл до 5 МБ.',staff?{message_thread_id:t.thread}:{})
    }
    key=previous?.file||crypto.randomUUID()
    if(!previous)await files.put(key,await blob.arrayBuffer(),{expirationTtl:604800})
  }
  const saved=previous||await d.save(t,nonce,staff?'operator':'visitor',m.text||m.caption||'',key,name)
  if(!saved||saved.ticket!==t.id)return
  await deliver(d,api,c,t,saved,blob,'Telegram',catalog)
}

function siteKeysMarkup(catalog){return {reply_markup:catalog.keyboard}}
async function start(catalog,d,api,uid,site){
  if(!catalog.valid(site)){
    await d.run('DELETE FROM sessions WHERE uid=?',uid)
    return api.send(uid,'Выберите сайт',siteKeysMarkup(catalog))
  }
  const old=await d.one('SELECT visitor FROM tickets WHERE uid=? AND site=? ORDER BY id DESC LIMIT 1',uid,site)
  await d.choose(uid,site,old?.visitor||'tg:'+uid)
  return api.send(uid,catalog.names[site]+' · Опишите проблему или прикрепите файл до 5 МБ. Сменить сайт — /start.')
}
