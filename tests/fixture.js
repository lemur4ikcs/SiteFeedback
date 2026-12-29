import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {handle} from '../src/worker.js'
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
export function harness(catalog){
  const db=database(), files=new Map()
  const env={DB:db,FILES:{get:key=>files.get(key),put:(k,v)=>files.set(k,v)},BOT_TOKEN:crypto.randomUUID(),SETUP_KEY:crypto.randomUUID()}
  const calls=[]
  let command,thread=200,session
  function sent(message){
    const message_id=calls.length+1
    calls.push({...message,message_id})
    return {message_id}
  }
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
    async send(chat,text,extra){return sent({chat,text,extra})},
    async file(chat,blob,name,extra){return sent({chat,name,blob,extra})}
  }
  const visitor=crypto.randomUUID()
  const request=(path,body,headers={})=>handle(new Request('https://support.example'+path,{
    method:body?'POST':'GET',headers:{Origin:'https://support.example',Cookie:session||'', 'X-Visitor':visitor,'X-Site':'sever',...headers},
    body:body instanceof FormData?body:JSON.stringify(body)
  }),env,api,catalog)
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
  return {request,setup,webhook,calls,db,api,env,setCommand:cmd=>{command=cmd}}
}
