import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {harness} from './fixture.js'
import {createRegistry} from '../src/sites.js'
import {handle} from '../src/worker.js'

// HTTPS origins are intercepted entirely in Playwright. No live sites or bots.
export async function checkEmbed(browser){
  const home='https://owner.example',support='https://support.example'
  const catalog=createRegistry([
    {id:'quiz',name:'Фото',urls:[home+'/quiz/']},
    {id:'tasks',name:'Задачи',urls:[home+'/tasks/']}
  ])
  const h=harness(catalog)
  await h.setup()
  h.env.ASSETS={fetch:async()=>new Response(await readFile('public/chat.html'))}
  const page=await browser.newPage({viewport:{width:1200,height:840}})
  page.setDefaultTimeout(7500)
  const errors=[],calls=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())})
  await page.route('**/*',async route=>{
    const req=route.request()
    const url=new URL(req.url())
    if(url.origin===home){
      const site=url.pathname.split('/')[1]
      return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html>
        <script>window.SupportConfig={theme:'dark',accentColor:'#5a52be'}</script>
        <script defer src="${support}/widget.js" data-site="${site}"></script>`})
    }
    if(url.origin!==support)return route.abort()
    if(['/widget.js','/chat.js','/chat.css','/style.css'].includes(url.pathname))
      return route.fulfill({path:'public'+url.pathname})
    const headers=await req.allHeaders()
    const request=new Request(req.url(),{method:req.method(),headers,body:req.postDataBuffer()})
    calls.push({path:url.pathname,headers,body:req.postData()})
    try{
      const response=await handle(request,h.env,h.api,catalog)
      return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),
        body:Buffer.from(await response.arrayBuffer())})
    }catch(error){
      return route.fulfill({status:error.status||500,json:{error:error.message}})
    }
  })
  const chat=page.frameLocator('iframe')
  const visit=async site=>{
    await page.goto(home+'/'+site+'/section?private=query#fragment')
    await chat.locator('#launch').click()
    await chat.locator('html[data-theme=dark]').waitFor()
    return chat.locator('#domain').innerText()
  }
  assert.equal(await visit('quiz'),'Фото')
  assert.equal(await page.evaluate(()=>localStorage.length),0)
  const frameURL=new URL(await page.locator('iframe').getAttribute('src'))
  assert.deepEqual([...frameURL.searchParams.keys()],['site','parent'])
  assert.equal(frameURL.hash,'')
  await chat.locator('textarea').fill('Нужна помощь')
  await chat.locator('#upload').setInputFiles({name:'one.txt',mimeType:'text/plain',buffer:Buffer.from('test')})
  await chat.locator('#send').click()
  await chat.locator('#messages').getByText(/Нужна помощь/).waitFor()
  const msg=h.calls.find(c=>c.text?.includes('Нужна помощь'))
  assert.ok(msg.text.includes('Фото')&&msg.text.includes(home+'/quiz/section'))
  assert.doesNotMatch(msg.text,/private|fragment/)
  assert.equal(h.calls.find(c=>c.blob).name,'one.txt')
  await h.webhook({message:{chat:{id:-1001},from:{id:42},message_thread_id:201,text:'Всё готово'}})
  assert.equal(await visit('tasks'),'Задачи')
  await chat.locator('textarea').fill('Другая тема')
  await chat.locator('#send').click()
  await chat.locator('#messages').getByText(/Другая тема/).waitFor()
  assert.equal(await chat.locator('#messages article').count(),1)
  await visit('quiz')
  await chat.locator('#messages').getByText(/Всё готово/).waitFor()
  assert.equal(await chat.locator('#messages article').count(),2)
  const accesses=calls.filter(c=>c.path==='/api/widget/access')
  assert.equal(accesses.length,3)
  assert.ok(accesses.every(c=>c.headers.origin===home&&!c.headers.cookie&&!c.body.includes('private')))
  assert.ok(calls.filter(c=>c.path.startsWith('/api/')).every(c=>!c.headers.cookie))
  // Simulate privacy mode without either storage mechanism in the frame.
  await page.addInitScript(service=>{
    if(location.origin!==service)return
    Object.defineProperty(window,'localStorage',{get(){throw new Error('Storage disabled')}})
    Object.defineProperty(document,'cookie',{get:()=>'',set:()=>{}})
  },support)
  await visit('tasks')
  await chat.locator('#storage').waitFor()
  await chat.locator('textarea').fill('Без сохранения')
  await chat.locator('#send').click()
  await chat.locator('#messages').getByText(/Без сохранения/).waitFor()
  assert.equal(await chat.locator('#messages article').count(),1)
  assert.deepEqual(errors,[])
  await page.close()
  console.log('PASS embed: two HTTPS projects, no login, theme, file, Telegram reply, history and isolation')
}
