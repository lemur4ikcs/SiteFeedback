// Only used by wrangler dev in the smoke test. Never part of the production entry.
import worker, {handle} from '../src/worker.js'
import {telegram} from '../src/telegram.js'
import {dbFor} from '../src/db.js'
import {createRegistry} from '../src/sites.js'
const testSites=createRegistry([{id:'quiz',name:'Quiz',urls:['https://owner.example/quiz/']}])

export default {
  async fetch(request,env){
    const path=new URL(request.url).pathname
    if(path==='/embed'||path.startsWith('/api/widget/'))return handle(request,env,null,testSites)
    if(path!=='/api/connect')return worker.fetch(request,env)
    const config=await dbFor(env.DB).config()
    let legacyRejected=false, registered=false
    try {new Request('https://example.invalid/',{redirect:'error'})}
    catch {legacyRejected=true}
    const api=telegram(env.BOT_TOKEN,async r=>{
      if(r.redirect!=='manual'||new URL(r.url).hostname!=='api.telegram.org')throw Error('invalid request')
      if(r.method==='GET')return new Response('attachment')
      const method=new URL(r.url).pathname.split('/').pop()
      const args=await r.json()
      const result={
        getMe:{id:99,username:'TestBot'},
        getWebhookInfo:{url:''},
        getUpdates:[{message:{text:'/setup_'+config.code,from:{id:42},chat:{id:-1001,type:'supergroup'}}}],
        getChat:{id:-1001,is_forum:true},
        getChatMember:args.user_id===99?{status:'administrator',can_manage_topics:true}:{status:'creator'},
        getFile:{file_path:'documents/file.txt'},
        setWebhook:true
      }[method]
      if(method==='setWebhook')registered=args.secret_token===config.hook&&args.url===new URL('/telegram',request.url).href
      return Response.json({ok:true,result})
    })
    const response=await handle(request,env,api)
    const file=await api.download({file_id:'fixture'})
    return Response.json({...(await response.json()),registered,legacyRejected,file:await file.blob.text()})
  }
}
