import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {handle} from '../src/worker.js'
import {dbFor} from '../src/db.js'
import {connect,UserError} from '../src/telegram.js'

// Execute the production D1 SQL against a fresh in-memory SQLite database.
function database(){
  const local=new DatabaseSync(':memory:')
  return {
    prepare(query){
      return {
        bind(...args){this.args=args;return this},
        first(){return local.prepare(query).get(...this.args||[])||null},
        all(){return {results:local.prepare(query).all(...this.args||[])}},
        run(){return {meta:local.prepare(query).run(...this.args||[])}}
      }
    },
    batch(items){return items.map(s=>s.run())}
  }
}
function harness(){
  const db=database(), files=new Map()
  const env={DB:db,FILES:{get:key=>files.get(key),put:(k,v)=>files.set(k,v)},BOT_TOKEN:crypto.randomUUID(),SETUP_KEY:crypto.randomUUID()}
  const calls=[]
  let command,thread=200,session
  const api={
    async call(method,data){
      calls.push({method,data})
      if(method==='getMe')return {id:99,username:'TestBot'}
      if(method==='getWebhookInfo')return {url:''}
      if(method==='getUpdates')return [{message:{text:command,from:{id:42},chat:{id:-1001,type:'supergroup'}}}]
      if(method==='getChat')return {id:-1001,is_forum:true}
      if(method==='getChatMember')return data.user_id===99?{status:'administrator',can_manage_topics:true}:{status:'creator'}
      if(method==='createForumTopic')return {message_thread_id:++thread}
      return true
    },
    async send(chat,text,extra){calls.push({chat,text,extra})},
    async file(chat,blob,name){calls.push({chat,name,blob})}
  }
  const visitor=crypto.randomUUID()
  const request=(path,body,headers={})=>handle(new Request('https://support.example'+path,{
    method:body?'POST':'GET',headers:{Origin:'https://support.example',Cookie:session||'', 'X-Visitor':visitor,'X-Site':'sever',...headers},
    body:body instanceof FormData?body:JSON.stringify(body)
  }),env,api)
  async function setup(){
    const login=await request('/api/login',{password:env.SETUP_KEY})
    session=login.headers.get('Set-Cookie').split(';')[0]
    command=(await login.json()).command
    const response=await request('/api/connect',{})
    assert.equal((await response.json()).ready,true)
    assert.equal(calls.find(c=>c.method==='setWebhook').data.url,'https://support.example/telegram')
  }
  let update=0
  async function webhook(data){
    const secret=calls.find(c=>c.method==='setWebhook').data.secret_token
    return request('/telegram',{update_id:++update,...data},{'X-Telegram-Bot-Api-Secret-Token':secret})
  }
  return {request,setup,webhook,calls,db,api}
}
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
