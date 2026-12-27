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
