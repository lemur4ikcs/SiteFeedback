import {sites,siteKeys,validSite,title} from './sites.js'
import {deliver,UserError} from './telegram.js'

export async function receive(d,api,c,files,update){
  const q=update.callback_query
  if(q){
    const who=String(q.from.id)
    const chat=q.message?.chat
    const action=q.data||''
    const ack=text=>api.call('answerCallbackQuery',{callback_query_id:q.id,text}).catch(()=>{})
    if(chat?.type==='private' && !await d.blocked(who)){
      if(action.startsWith('site:')&&validSite(action.slice(5))){
        await ack('Сайт выбран')
        return start(d,api,who,action.slice(5))
      }
      if(action.startsWith('answer:')){
        const t=await d.byId(action.slice(7))
        if(!t||t.uid!==who||t.status!=='open')return ack('Обращение закрыто')
        await d.choose(who,t.site,t.visitor)
        await ack('Выбрано №'+t.id)
        return api.send(who,sites[t.site]+' · №'+t.id+' — напишите ответ.')
      }
    }
    if(String(chat?.id)!==c.staff||who!==c.owner)return ack('Нет доступа')
    const t=await d.byThread(q.message.message_thread_id||0)
    if(!t)return ack('Действие недоступно')
    const notice='✅ Мы обработали ваше обращение №'+t.id+'.\n\nЕсли остались вопросы, напишите нам в этом чате. Мы поможем!'
    if(!await d.finish(t,action,notice))return ack('Действие недоступно')
    let feedback=action==='done'?'Решено':'Спам'
    if(action==='done'&&t.uid){
      // A regular operator reply has a button pointing to an open ticket.
      // The final message has no such button and must precede topic cleanup.
      try{
        await api.send(t.uid,sites[t.site]+'\n\n'+notice)
        await d.run('UPDATE messages SET delivered=1 WHERE nonce=?','done:'+t.id)
      }catch{
        feedback='Решено. Не удалось подтвердить доставку в Telegram.'
      }
    }
    await ack(feedback)
    const topic={chat_id:c.staff,message_thread_id:t.thread}
    await api.call('editForumTopic',{...topic,name:title({...t,status:action})}).catch(()=>{})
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
        if(!link||await d.blocked(link.visitor))return api.send(uid,'Запросите новую ссылку на сайте.')
        t=await d.open(link.visitor,link.site,'Переход с сайта',uid)
        if(t.status!=='open'||(t.uid&&t.uid!==uid))return api.send(uid,'Этот диалог недоступен.')
        await d.run('UPDATE tickets SET uid=? WHERE id=?',uid,t.id)
        await d.choose(uid,t.site,t.visitor)
        return api.send(uid,sites[t.site]+' · Чат подключён. Продолжайте писать здесь. Ответы придут в оба чата.')
      }
      return start(d,api,uid,arg)
    }
    const session=await d.one('SELECT * FROM sessions WHERE uid=?',uid)
    if(!session)return api.send(uid,'Выберите сайт',siteKeysMarkup())
    if(await d.blocked(session.visitor))return
    if(m.reply_to_message?.from?.is_bot){
      const original=m.reply_to_message.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data
      if(original?.startsWith('answer:')){
        const target=await d.byId(original.slice(7))
        if(!target||target.uid!==uid||target.status!=='open'||target.visitor!==session.visitor||target.site!==session.site)
          return api.send(uid,'Выберите нужное обращение кнопкой под ответом.')
      }
    }
    t=await d.open(session.visitor,session.site,'',uid)
    if(t.status!=='open')return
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
  await deliver(d,api,c,t,saved,blob,'Telegram')
  if(!staff)await api.send(uid,'Принято · '+sites[t.site]+' · №'+t.id).catch(()=>{})
}

function siteKeysMarkup(){return {reply_markup:siteKeys}}
async function start(d,api,uid,site){
  if(!validSite(site)){
    await d.run('DELETE FROM sessions WHERE uid=?',uid)
    return api.send(uid,'Выберите сайт',siteKeysMarkup())
  }
  const old=await d.one('SELECT visitor FROM tickets WHERE uid=? AND site=? ORDER BY id DESC LIMIT 1',uid,site)
  await d.choose(uid,site,old?.visitor||'tg:'+uid)
  return api.send(uid,sites[site]+' · Опишите проблему или прикрепите файл до 5 МБ. Сменить сайт — /start.')
}
