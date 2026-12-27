import test from 'node:test'
import assert from 'node:assert/strict'
import {telegram,UserError} from '../src/telegram.js'

test('Worker-compatible Telegram requests reject redirects and never follow them',async()=>{
  for(const kind of ['API','file']){
    const calls=[]
    const api=telegram('private-token',async request=>{
      calls.push(request)
      if(request.url.endsWith('/getFile'))return Response.json({ok:true,result:{file_path:'documents/file.txt'}})
      return Response.redirect('https://elsewhere.invalid/',302)
    })
    await assert.rejects(kind==='API'?api.call('getMe'):api.download({file_id:'id'}),err=>
      err instanceof UserError && err.message.includes('Перенаправление') && !err.message.includes('private-token'))
    assert.equal(calls.length,kind==='API'?1:2)
    assert.ok(calls.every(r=>r.redirect==='manual'&&new URL(r.url).hostname==='api.telegram.org'))
  }
})
test('network failure, bad credentials and malformed responses identify the operation without leaking secrets',async()=>{
  for(const transport of [async r=>{throw Error(r.url)},async()=>new Response('private-token',{status:401}),async()=>new Response('private-token')]){
    await assert.rejects(telegram('private-token',transport).call('getMe'),err=>
      err instanceof UserError && err.message.includes('getMe') && !err.message.includes('private-token'))
  }
})
