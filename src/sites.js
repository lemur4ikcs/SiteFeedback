export const sites = { sever: 'sever.test', forma: 'forma.test', zerno: 'zerno.test' }
export const validSite = site => typeof site === 'string' && Object.hasOwn(sites, site)
export const limit = 5 * 1024 * 1024
export const labels = { open: '🔴', done: '✅', spam: '🚫' }
export const resolvedNotice = '✅ Мы обработали ваше обращение.'
export const actions = { inline_keyboard: [[
  {text:'✅ Решено',callback_data:'done'}, {text:'🚫 Спам',callback_data:'spam'}
]] }
export const title = ticket => labels[ticket.status]+' №'+ticket.id+' · '+sites[ticket.site]
export const siteKeys = {inline_keyboard: Object.entries(sites).map(([id,text])=>[{text,callback_data:'site:'+id}])}
export function normalizeName(value) {
  return String(value || 'file').replace(/[\x00-\x1F\x7f/\\<>:"|?*]/g,'_').slice(-110)
}
