import {publicSites} from './registry.js'

// Only these three sites use the password-protected demo and its old visitor IDs.
export const demos = {sever:'sever.test',forma:'forma.test',zerno:'zerno.test'}

function cleanPath(path){
  if(typeof path!=='string'||path.length>1024||!path.startsWith('/')||
     /[?#\\\x00-\x1f\x7f]|\/\/|%(?:2f|5c|25|0[0-9a-f]|1[0-9a-f]|7f)/i.test(path))return false
  try{
    decodeURIComponent(path)
    return new URL(path,'https://path.invalid').pathname===path
  }catch{return false}
}

export function createRegistry(entries){
  const names={...demos}
  const rules=[]
  for(const {id,name,urls} of entries){
    if(typeof id!=='string'||!/^[a-z][a-z0-9_-]{0,47}$/.test(id)||id in names)
      throw Error('Invalid or duplicate site ID: '+id)
    if(typeof name!=='string'||!name.trim()||name.length>80||/[\x00-\x1f]/.test(name)||
       !Array.isArray(urls)||!urls.length)throw Error('Missing site name or addresses: '+id)
    names[id]=name
    for(const address of urls){
      const url=new URL(address)
      const {origin,pathname}=url
      if(url.protocol!=='https:'||!/^[a-z0-9.-]+$/.test(url.hostname)||url.username||url.password||
         !cleanPath(pathname)||![origin,origin+pathname].includes(address)||
         (address===origin&&pathname!=='/'))throw Error('Use a canonical HTTPS address: '+address)
      const base=pathname.replace(/\/$/,'')
      if(rules.some(r=>r.origin===origin&&r.base===base))throw Error('Duplicate site address: '+address)
      rules.push({id,origin,base})
    }
  }
  // The deepest registered project wins, including over a site at the domain root.
  rules.sort((a,b)=>b.base.length-a.base.length)
  const menu=entries.length?entries:Object.entries(demos).map(([id,name])=>({id,name}))
  return {
    names,
    keyboard:{inline_keyboard:menu.map(({id,name})=>[{text:name,callback_data:'site:'+id}])},
    valid:id=>typeof id==='string'&&Object.hasOwn(names,id),
    hasOrigin:origin=>rules.some(rule=>rule.origin===origin),
    permitsOrigin:(id,origin)=>rules.some(rule=>rule.id===id&&rule.origin===origin),
    permits(id,origin,path){
      if(!cleanPath(path))return false
      const match=rules.find(rule=>rule.origin===origin&&(path===rule.base||path.startsWith(rule.base+'/')))
      return !!match&&match.id===id
    }
  }
}
export const registry=createRegistry(publicSites)
export const limit = 5 * 1024 * 1024
export const labels = { open: '🔴', done: '✅', spam: '🚫' }
export const resolvedNotice = '✅ Мы обработали ваше обращение.'
export const actions = { inline_keyboard: [[
  {text:'✅ Решено',callback_data:'done'}, {text:'🚫 Спам',callback_data:'spam'}
]] }
export const title = (ticket,catalog) => labels[ticket.status]+' №'+ticket.id+' · '+(catalog.names[ticket.site]||ticket.site)
export function normalizeName(value) {
  return String(value || 'file').replace(/[\x00-\x1F\x7f/\\<>:"|?*]/g,'_').slice(-110)
}
