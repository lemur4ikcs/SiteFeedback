import test from 'node:test'
import assert from 'node:assert/strict'
import {harness} from './fixture.js'
import {handle} from '../src/worker.js'
import {createRegistry} from '../src/sites.js'
import {digest} from '../src/embed.js'

const base='https://support.example'
const origin='https://owner.github.io'
const catalog=createRegistry([
  {id:'quiz',name:'Фото',urls:[origin+'/quiz/','https://quiz.example/']},
  {id:'tasks',name:'Задачи',urls:[origin+'/tasks/']},
  {id:'archive',name:'Архив',urls:[origin+'/quiz/archive/']}
])
const denied=promise=>assert.rejects(promise,{status:403})
async function fixture(){
  const h=harness(catalog)
  await h.setup()
  const run=(url,headers={},body,list=catalog)=>handle(
    new Request(base+url,{headers,method:body?'POST':'GET',body}),h.env,h.api,list)
  async function access(site='quiz',path='/quiz/help',parent=origin){
    const secret=crypto.randomUUID(),nonce=crypto.randomUUID()
    const proof=await digest(nonce+':'+secret)
    const result=await run('/api/widget/access',{Origin:parent},new URLSearchParams({site,path,proof}))
    assert.equal(result.headers.get('access-control-allow-origin'),parent)
    assert.equal(result.headers.has('access-control-allow-credentials'),false)
    const data=await result.json()
    assert.deepEqual(Object.keys(data).sort(),['grant','name'])
    return {'X-Site':site,'X-Visitor':secret,'X-Widget-Origin':parent,'X-Widget-Grant':data.grant,'X-Widget-Nonce':nonce}
  }
  return {...h,run,access}
}

test('registry matches HTTPS origins and the longest complete project path only',()=>{
  const ok=(path,id='quiz')=>catalog.permits(id,origin,path)
  for(const path of ['/quiz','/quiz/','/quiz/file.html','/quiz/%D0%A2'])assert.ok(ok(path))
  for(const path of ['/','/Quiz/','/quiz-other','/quiz/archive','/quiz//x','/quiz/../tasks',
    '/quiz/%2e%2e/tasks','/quiz/%2fother','/quiz/%252fother','/quiz/?x','/quiz/#x','/quiz/\\','/quiz/%'])assert.ok(!ok(path))
  assert.ok(ok('/quiz/archive/page','archive'))
  assert.ok(catalog.permits('quiz','https://quiz.example','/news'))
  for(const host of [origin+':8080',origin+'.other.example','http://owner.github.io','null',null])
    assert.equal(catalog.permits('quiz',host,'/quiz/'),false)
  const entry={id:'a',name:'Example',urls:[origin+'/a/']}
  for(const urls of [[],['http://owner.example'],['https://*.example/'],[origin+'/?x'],[origin+'/../'],[origin+'/a',origin+'/a/']])
    assert.throws(()=>createRegistry([{...entry,urls}]))
  for(const id of ['sever','constructor','bad id','a'])assert.throws(()=>createRegistry([entry,{...entry,id,urls:[origin]}]))
})
test('public access is origin scoped, demos and administrative functions remain locked',async()=>{
  const {run,access}=await fixture()
  await denied(access('sever','/'))
  await denied(access('quiz','/tasks/'))
  await denied(access('quiz','/quiz/','https://other.example'))
  await denied(run('/embed?site=quiz&parent=https://other.example'))
  const headers=await access()
  for(const path of ['/api/session','/api/state','/api/widget/session','/api/widget/state/extra'])
    await denied(run(path,headers))
  for(const path of ['/api/widget/login','/api/widget/connect','/api/connect','/telegram'])
    await denied(run(path,{...headers,Origin:base},'{}'))
  await denied(run('/api/widget/link',{...headers,Origin:origin},'{}'))
  await denied(run('/api/widget/state',{'X-Site':'quiz','X-Visitor':crypto.randomUUID()}))
  await denied(run('/api/widget/state',headers,undefined,createRegistry([])))
  for(const change of [{'X-Visitor':crypto.randomUUID()},{'X-Site':'tasks'},{'X-Widget-Origin':'https://quiz.example'},
    {'X-Widget-Grant':'invalid'},{'X-Widget-Nonce':crypto.randomUUID()}])
    await denied(run('/api/widget/state',{...headers,...change}))
})
test('expired widget permission is rejected and a fresh permission works',async t=>{
  const {access,run}=await fixture()
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  const headers=await access()
  t.mock.timers.tick(16*60000)
  await assert.rejects(run('/api/widget/state',headers),{status:401})
  assert.equal((await run('/api/widget/state',await access())).status,200)
})
test('external chat keeps history, files, Telegram link and resolution private to its visitor and site',async()=>{
  const {run,access,calls,webhook}=await fixture()
  const first=await access(),second=await access(),other=await access('tasks','/tasks/')
  const form=new FormData()
  form.set('body','Тест')
  form.set('id',crypto.randomUUID())
  form.set('path','/fake?private')
  form.set('file',new Blob(['contents']),'file.txt')
  const result=await run('/api/widget/message',{...first,Origin:base},form)
  assert.equal(result.headers.has('access-control-allow-origin'),false)
  const {messages}=await result.json()
  assert.equal(messages.length,1)
  assert.ok(calls.some(c=>c.text?.includes('Страница '+origin+'/quiz/help')&&!c.text.includes('/fake')))
  const file='/api/widget/file?id='+messages[0].id
  assert.equal(await (await run(file,first)).text(),'contents')
  for(const headers of [second,other]){
    assert.deepEqual((await (await run('/api/widget/state',headers)).json()).messages,[])
    await denied(run(file,headers))
  }
  const link=await (await run('/api/widget/link',{...first,Origin:base},new FormData())).json()
  const visitor=text=>webhook({message:{chat:{type:'private',id:111},from:{id:111},text}})
  await visitor('/start')
  assert.deepEqual(calls.at(-1).extra.reply_markup.inline_keyboard.map(row=>row[0].text),['Фото','Задачи','Архив'])
  await visitor('/start '+new URL(link.url).searchParams.get('start'))
  assert.match(calls.at(-1).text,/Фото · Чат подключён/)
  await webhook({callback_query:{data:'done',id:'closed',from:{id:42},message:{chat:{id:-1001},message_thread_id:201}}})
  const state=await (await run('/api/widget/state',first)).json()
  assert.equal(state.linked,true)
  assert.equal(state.status,'done')
  assert.equal(state.messages.at(-1).body,'✅ Мы обработали ваше обращение.')
})
test('public write limits apply to both the individual and the shared address',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  const {access,run}=await fixture()
  const send=headers=>run('/api/widget/link',{...headers,Origin:base,'CF-Connecting-IP':'192.0.2.9'},new FormData())
  for(let i=0;i<3;i++){
    const headers=await access()
    for(let n=0;n<20;n++)assert.equal((await send(headers)).status,200)
    if(i===2)await assert.rejects(send(await access()),{status:429})
  }
  const h=await access()
  const individual=()=>run('/api/widget/link',{...h,Origin:base},new FormData())
  for(let i=0;i<20;i++)await individual()
  await assert.rejects(individual(),{status:429})
})
