import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {harness} from './fixture.js'
import {handle,} from '../src/worker.js'
import assert from 'node:assert/strict'
const h=harness()
async function checkImagePaste(page,chat){
 const field=chat.locator('textarea')
 const attachment=chat.locator('#file')
 const preview=attachment.locator('img')
 const screenshot=await chat.locator('header').screenshot()
 const files=()=>h.calls.filter(c=>c.blob)
 const paste=async()=>{
   await page.evaluate(async bytes=>{
     const png=new Blob([new Uint8Array(bytes)],{type:'image/png'})
     await navigator.clipboard.write([new ClipboardItem({'image/png':png})])
   },Array.from(screenshot))
   await field.press('Control+v')
   await preview.waitFor()
   await preview.evaluate(img=>img.decode())
 }
 await field.fill('Вот')
 await paste()
 assert.equal(await field.inputValue(),'Вот')
 assert.equal(files().length,1)
 await attachment.locator('button').click()
 assert.equal(await attachment.isHidden(),true)
 await page.evaluate(()=>navigator.clipboard.writeText(' скриншот'))
 await field.press('Control+v')
 assert.equal(await field.inputValue(),'Вот скриншот')
 assert.equal(await attachment.isHidden(),true)
 await field.evaluate(el=>{
   const data=new DataTransfer()
   data.items.add(new File([new Uint8Array(5242881)],'big.png',{type:'image/png'}))
   el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
 })
 assert.equal(await attachment.isHidden(),true)
 await chat.getByText('Выберите непустой файл до 5 МБ.').waitFor()
 await paste()
 assert.equal(files().length,1)
 await field.press('Enter')
 await chat.locator('#messages article').filter({hasText:'Вот скриншот'}).waitFor()
 assert.equal(await attachment.isHidden(),true)
 assert.equal(files().length,2)
 assert.match(files()[1].name,/\.png$/i)
 assert.equal(Buffer.from(await files()[1].blob.arrayBuffer()).toString('ascii',1,4),'PNG')
 await paste()
 await chat.locator('#send').click()
 await chat.locator('#messages article.visitor').nth(2).waitFor()
 assert.equal(files().length,3)
 assert.equal(await attachment.isHidden(),true)
}
const server=createServer(async(req,res)=>{
  try{
    if(req.url.startsWith('/api/')){
      const body=[]
      for await(const part of req) body.push(part)
      const r=await handle(new Request('http://'+req.headers.host+req.url,{method:req.method,headers:req.headers,body:body.length?Buffer.concat(body):undefined}),h.env,h.api)
      res.writeHead(r.status,Object.fromEntries(r.headers))
      res.end(Buffer.from(await r.arrayBuffer()))
      return
    }
    const pathname=req.url.split('?')[0]
    const path=pathname==='/'?'/index.html':pathname==='/chat'?'/chat.html':pathname
    if(!/^\/[a-z]+\.(js|html|css)$/.test(path))return res.writeHead(404).end()
    res.setHeader('content-type',path.endsWith('.html')?'text/html':path.endsWith('.js')?'application/javascript':'text/css')
    res.end(await readFile('public'+path))
  }catch(e){res.writeHead(e.status||500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.message}))}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/google-chrome'})
 const p=await browser.newPage({viewport:{width:1366,height:800}})
 const errors=[]
 p.setDefaultTimeout(12000)
 p.on('pageerror',e=>errors.push(e.message))
 await p.route('https://images.unsplash.com/**',r=>r.abort())
 await p.goto('http://127.0.0.1:'+server.address().port)
 await p.fill('#key',h.env.SETUP_KEY)
 await p.click('#login button')
 await p.locator('#command').waitFor()
 const command=await p.innerText('#command')
 assert.match(command,/^\/setup_/)
 h.setCommand(command)
 await p.click('#connect')
 const chat=p.frameLocator('iframe:visible')
 assert.equal(await chat.locator('header strong').textContent(),'Поддержка')
 assert.equal(await chat.locator('#log > article').textContent(),'Опишите проблему или задайте вопрос. Можно приложить файл до 5 МБ')
 await chat.locator('#upload').setInputFiles({name:'screen.txt',mimeType:'text/plain',buffer:Buffer.from('test')})
 await chat.locator('textarea').fill('Нужна помощь')
 await chat.locator('#send').click()
 await chat.locator('#messages').getByText(/Нужна помощь/).waitFor()
 await checkImagePaste(p,chat)
 assert.equal(h.calls.filter(c=>c.method==='createForumTopic').length,1)
 await h.webhook({message:{chat:{id:-1001},from:{id:42},message_thread_id:201,text:'Ответ из Telegram'}})
 await chat.getByText('Ответ из Telegram',{exact:false}).waitFor()
 await h.webhook({callback_query:{data:'done',id:'closed',from:{id:42},message:{chat:{id:-1001},message_thread_id:201}}})
 const confirmation=chat.locator('#messages article.operator').filter({hasText:'✅ Мы обработали ваше обращение.'})
 await confirmation.waitFor()
 assert.equal(await confirmation.count(),1)
 assert.equal(await chat.locator('#info').textContent(),'')
 await p.getByText('forma.test',{exact:true}).click()
 await chat.locator('#domain').filter({hasText:'forma.test'}).waitFor()
 assert.equal(await chat.locator('#messages article').count(),0)
 await p.getByText('sever.test',{exact:true}).click()
 await chat.getByText(/Ответ из Telegram/).waitFor()
 await p.setViewportSize({width:375,height:812})
 await p.reload()
 await chat.locator('#launch').click()
 await chat.getByText(/Ответ из Telegram/).waitFor()
 await confirmation.waitFor()
 await chat.locator('textarea').fill('Новый вопрос')
 await chat.locator('#send').click()
 await chat.locator('#messages article').filter({hasText:'Новый вопрос'}).waitFor()
 assert.equal(await chat.locator('#domain').textContent(),'sever.test')
 assert.equal(await chat.locator('#messages > small').textContent(),'Новое обращение')
 assert.doesNotMatch(await chat.locator('main').textContent(),/№/)
 assert.equal(await confirmation.count(),1)
 assert.equal(h.calls.filter(c=>c.method==='createForumTopic').length,2)
 await chat.locator('#close').click()
 await chat.locator('#launch').waitFor()
 assert.deepEqual(errors,[])
 console.log('PASS browser: setup, file, Ctrl+V images and text, reply, isolation, mobile history, persistent resolution notice, follow-up')
}finally{
 await browser?.close()
 server.close()
}
