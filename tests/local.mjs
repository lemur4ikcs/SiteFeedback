import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'

const base='http://127.0.0.1:8787'
for(let i=0;i<30;i++){
  try{if((await fetch(base)).ok)break}catch{}
  await delay(1000)
}
const html=await (await fetch(base+'/chat')).text()
assert.match(html,/id="messages"/)
const result=await fetch(base+'/api/login',{
  method:'POST',headers:{Origin:base,'Content-Type':'application/json'},
  body:JSON.stringify({password:process.env.TEST_KEY})
})
assert.equal(result.status,200)
assert.match((await result.json()).command,/^\/setup_[0-9a-f]{20}$/)
const cookie=result.headers.get('set-cookie').split(';')[0]
const session=await fetch(base+'/api/session',{headers:{cookie}})
assert.equal(session.status,200)
assert.equal((await session.json()).ready,false)
assert.equal((await fetch(base+'/telegram',{method:'POST'})).status,403)
console.log('PASS workerd: static assets, session, D1 bootstrap, webhook guard')

const pairing=await fetch(base+'/api/connect',{
  method:'POST',headers:{Origin:base,cookie,'Content-Type':'application/json'},body:'{}'
})
assert.equal(pairing.status,200)
const resultBody=await pairing.json()
assert.equal(resultBody.ready,true)
assert.equal(resultBody.registered,true)
assert.equal(resultBody.file,'attachment')
console.log('PASS workerd: pairing, mock webhook registration and attachment; legacy redirect rejected:',resultBody.legacyRejected)

const parent='https://owner.example'
const frame=await fetch(base+'/embed?site=quiz&parent='+encodeURIComponent(parent))
assert.equal(frame.status,200)
assert.ok(frame.headers.get('content-security-policy').startsWith('frame-ancestors '+parent+';'))
assert.match(await frame.text(),/id="messages"/)
const secret=crypto.randomUUID(),nonce=crypto.randomUUID()
const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(nonce+':'+secret))
const proof=Buffer.from(hash).toString('hex')
const access=await fetch(base+'/api/widget/access',{
  method:'POST',headers:{Origin:parent},body:new URLSearchParams({site:'quiz',path:'/quiz/',proof})
})
assert.equal(access.headers.get('access-control-allow-origin'),parent)
const {grant}=await access.json()
const state=await fetch(base+'/api/widget/state',{headers:{
  'X-Visitor':secret,'X-Site':'quiz','X-Widget-Origin':parent,'X-Widget-Grant':grant,'X-Widget-Nonce':nonce
}})
assert.equal(state.status,200)
assert.deepEqual((await state.json()).messages,[])
console.log('PASS workerd: frame assets, CSP, signed grant and isolated public state')
