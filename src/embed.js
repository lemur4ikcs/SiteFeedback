import {UserError} from './telegram.js'

const encoder=new TextEncoder()
const deny=()=>{throw new UserError('Нет доступа к виджету поддержки.',403)}
const base64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)))
const unbase64=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0))
const lifetime=15*60*1000

async function signingKey(env){
  return crypto.subtle.importKey('raw',encoder.encode('SiteFeedback/widget/v1:'+env.SETUP_KEY+':'+env.BOT_TOKEN),
    {name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
}

// This endpoint alone accepts a cross-origin request. The embedding page never
// receives a visitor secret, a message or the cookie for the control panel.
export async function grantAccess(request,env,catalog){
  const origin=request.headers.get('Origin')
  if(!catalog.hasOrigin(origin)||origin===new URL(request.url).origin||
     request.headers.get('Content-Type')?.split(';')[0]!=='application/x-www-form-urlencoded'||
     Number(request.headers.get('Content-Length'))>4096)deny()
  const reader=request.body?.getReader()
  if(!reader)deny()
  // Bound streamed bodies too, even if the request has no Content-Length.
  const bytes=new Uint8Array(4096)
  let length=0
  while(true){
    const {value,done}=await reader.read()
    if(done)break
    if(length+value.length>bytes.length){await reader.cancel();deny()}
    bytes.set(value,length)
    length+=value.length
  }
  const form=new URLSearchParams(new TextDecoder().decode(bytes.subarray(0,length)))
  const site=form.get('site'),path=form.get('path'),proof=form.get('proof')
  if(!catalog.permits(site,origin,path)||!proof||!/^[a-f0-9]{64}$/.test(proof))deny()
  const scope={site,origin,path,proof,expires:Date.now()+lifetime}
  const payload=encoder.encode(JSON.stringify(scope))
  const signature=await crypto.subtle.sign('HMAC',await signingKey(env),payload)
  return Response.json({grant:base64(payload)+'.'+base64(signature),name:catalog.names[site]},{
    headers:{'Access-Control-Allow-Origin':origin,'Vary':'Origin','Cache-Control':'private, no-store',
      'X-Content-Type-Options':'nosniff'}
  })
}

export async function digest(value){
  const data=await crypto.subtle.digest('SHA-256',encoder.encode(value))
  return Array.from(new Uint8Array(data),x=>x.toString(16).padStart(2,'0')).join('')
}

// Recheck the current registry on every use, so removing a URL takes effect
// immediately. The parent sees only a fresh challenge derived inside the frame.
export async function widgetIdentity(request,env,catalog,site,secret){
  const grant=request.headers.get('X-Widget-Grant')
  const nonce=request.headers.get('X-Widget-Nonce')
  if(!grant||grant.length>4096||!nonce||!/^[a-f0-9-]{36}$/.test(nonce))deny()
  const parts=grant.split('.')
  if(parts.length!==2)deny()
  let payload,signature
  try{payload=unbase64(parts[0]);signature=unbase64(parts[1])}catch{deny()}
  if(!await crypto.subtle.verify('HMAC',await signingKey(env),signature,payload))deny()
  const scope=JSON.parse(new TextDecoder().decode(payload))
  if(scope.site!==site||scope.origin!==request.headers.get('X-Widget-Origin')||
     !catalog.permits(site,scope.origin,scope.path)||scope.proof!==await digest(nonce+':'+secret))deny()
  if(scope.expires<=Date.now())throw new UserError('Обновите сеанс чата.',401)
  const visitor='widget:'+await digest(JSON.stringify([site,scope.origin,secret]))
  return {visitor,page:scope.origin+scope.path}
}

export async function embedPage(url,env,catalog){
  const site=url.searchParams.get('site'),origin=url.searchParams.get('parent')
  if(!catalog.permitsOrigin(site,origin)||origin===url.origin)deny()
  const chat=await env.ASSETS.fetch(new URL('/chat',url))
  if(!chat.ok)throw new UserError('Чат временно недоступен.',503)
  return new Response(chat.body,{headers:{
    'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"frame-ancestors "+origin+"; default-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'"
  }})
}
