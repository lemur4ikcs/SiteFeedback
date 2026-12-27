import test from 'node:test'
import assert from 'node:assert/strict'
import {harness} from './fixture.js'
import {dbFor} from '../src/db.js'
import {connect,UserError} from '../src/telegram.js'

function message(text){
  const form=new FormData()
  form.set('body',text)
  form.set('id',crypto.randomUUID())
  return form
}
const operator=(id,text)=>({message:{chat:{id:-1001},from:{id,first_name:'PRIVATE'},message_thread_id:201,text}})
const visitor=(id,text)=>({message:{chat:{type:'private',id},from:{id},text}})
const status=(data,owner=42,thread=201)=>({callback_query:{data,id:'q',from:{id:owner},message:{chat:{id:-1001},message_thread_id:thread}}})
test('installation, access control, two sites, visitor isolation and replay',async()=>{
 const {request,setup,calls}=harness()
 await assert.rejects(request('/api/state'),UserError)
 await assert.rejects(request('/api/login',{password:'bad'}),UserError)
 await setup()
 await assert.rejects(request('/telegram',{}),UserError)
 const form=message('hello')
 form.set('file',new Blob(['test']),'test.txt')
 const response=await (await request('/api/message',form)).json()
 assert.equal(response.messages.length,1)
 await request('/api/message',form)
 assert.equal(calls.filter(c=>c.method==='createForumTopic').length,1)
 assert.equal(calls.filter(c=>c.name==='test.txt').length,1)
 assert.deepEqual(calls.find(c=>c.extra?.message_thread_id===201).extra.reply_markup.inline_keyboard[0].map(b=>b.callback_data),['done','spam'])
 assert.equal(await (await request('/api/file?id=1')).text(),'test')
 await assert.rejects(request('/api/file?id=1',undefined,{'X-Visitor':crypto.randomUUID()}))
 assert.equal((await (await request('/api/state',undefined,{'X-Site':'forma'})).json()).messages.length,0)
})
test('handoff once, only staff can reply, anonymous delivery and statuses',async()=>{
 const {request,setup,webhook,calls}=harness()
 await setup()
 await request('/api/message',message('hello'))
 const link=await (await request('/api/link',{})).json()
 const cmd='/start '+new URL(link.url).searchParams.get('start')
 await webhook(visitor(123,cmd))
 await webhook(visitor(124,cmd))
 await webhook(visitor(123,'more'))
 await webhook(operator(12,'forbidden'))
 await webhook(operator(42,'public reply'))
 const state=async()=> (await request('/api/state')).json()
 assert.deepEqual((await state()).messages.map(m=>m.body),['hello','more','public reply'])
 assert.ok(calls.some(c=>c.chat==='123'&&c.text.includes('public reply')))
 assert.ok(!calls.some(c=>c.chat==='124'&&c.text.includes('public reply')))
 assert.ok(!JSON.stringify(calls).includes('PRIVATE'))
 await webhook(status('done',16))
 await webhook(status('work'))
 assert.equal((await state()).status,'open')
 await webhook(status('done'))
 assert.equal((await state()).status,'done')
 await webhook(status('done'))
 const replies=(await state()).messages.filter(m=>m.body===resolved(1))
 assert.equal(replies.length,1)
 assert.equal(replies[0].delivered,1)
 assert.deepEqual(calls.filter(c=>c.text?.includes(resolved(1))).map(c=>c.chat),['123'])
 await request('/api/message',message('again'))
 assert.equal((await state()).ticket,2)
 await webhook(status('spam',42,202))
 await assert.rejects(request('/api/message',message('blocked')))
})
test('private group and owner required',async()=>{
 const {api,db}=harness(),d=dbFor(db)
 const c=await d.init()
 await assert.rejects(connect(d,{...api,call:async(method,data)=>{
   if(method==='getUpdates')return [{message:{text:'/setup_'+c.code,from:{id:2},chat:{type:'supergroup',id:-1}}}]
   if(method==='getChat')return {is_forum:true,username:'public'}
   return api.call(method,data)
 }},c,'https://support.example'),UserError)
 assert.equal((await d.config()).staff,null)
})

const resolved = id => '✅ Мы обработали ваше обращение №'+id+'.\n\nЕсли остались вопросы, напишите нам в этом чате. Мы поможем!'
test('web resolution is a single persistent support message, scoped to the original conversation',async()=>{
 const {request,setup,webhook,calls}=harness()
 await setup()
 const send=async body=>(await request('/api/message',message(body))).json()
 const first=await send('Помогите')
 await webhook(status('done',16))
 await webhook(status('work'))
 assert.equal((await (await request('/api/state')).json()).messages.length,1)
 await webhook(status('done'))
 await webhook(status('done'))
 const delta=await (await request('/api/state?after='+first.messages[0].id)).json()
 assert.equal(delta.messages.length,1)
 const reply=delta.messages[0]
 assert.equal(reply.ticket,first.ticket)
 assert.equal(reply.role,'operator')
 assert.equal(reply.body,resolved(first.ticket))
 assert.equal(reply.delivered,1)
 assert.equal(calls.filter(c=>c.text?.includes(reply.body)).length,0)
 const other=await (await request('/api/state',undefined,{'X-Site':'forma'})).json()
 assert.equal(other.messages.length,0)
 const next=await send('Ещё вопрос')
 assert.notEqual(next.ticket,first.ticket)
 assert.equal(next.messages[1].body,reply.body)
 await webhook(status('spam',42,202))
 assert.equal((await (await request('/api/state')).json()).messages.length,3)
})
test('direct Telegram resolution is sent once even when the group topic cannot be closed',async()=>{
 const {setup,webhook,calls,api}=harness()
 await setup()
 await webhook(visitor(123,'/start forma'))
 await webhook(visitor(123,'Проверка'))
 const call=api.call
 api.call=async(method,args)=>{
   if(method==='closeForumTopic')throw Error('topic already closed')
   return call(method,args)
 }
 await webhook(status('done'))
 await webhook(status('done'))
 assert.deepEqual(calls.filter(c=>c.chat==='123'&&c.text?.includes('обработали')).map(c=>c.text),['forma.test\n\n'+resolved(1)])
})
test('a Telegram delivery error is reported to the operator without losing the web notice',async()=>{
 const {request,setup,webhook,calls,api}=harness()
 await setup()
 await request('/api/message',message('Вопрос'))
 const link=await (await request('/api/link',{})).json()
 await webhook(visitor(123,'/start '+new URL(link.url).searchParams.get('start')))
 api.send=async()=>{throw Error('delivery failed')}
 await webhook(status('done'))
 const state=await (await request('/api/state')).json()
 assert.equal(state.messages.at(-1).body,resolved(1))
 assert.equal(state.messages.at(-1).delivered,0)
 assert.ok(calls.some(c=>c.method==='answerCallbackQuery'&&c.data.text.includes('Не удалось подтвердить')))
})
