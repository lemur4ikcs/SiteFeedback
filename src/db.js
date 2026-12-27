// Cloudflare D1, no local filesystem and no migration command at deploy time.
export const schema = [
  "CREATE TABLE IF NOT EXISTS config(id INTEGER PRIMARY KEY, code TEXT, hook TEXT, owner TEXT, staff TEXT, bot TEXT, ready INTEGER DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY AUTOINCREMENT, site TEXT, visitor TEXT, info TEXT, uid TEXT, status TEXT DEFAULT 'open', thread INTEGER UNIQUE, lease INTEGER DEFAULT 0)",
  "CREATE UNIQUE INDEX IF NOT EXISTS active ON tickets(visitor,site) WHERE status='open'",
  "CREATE INDEX IF NOT EXISTS history ON tickets(visitor,site,id)",
  "CREATE INDEX IF NOT EXISTS byTelegram ON tickets(uid,site,id)",
  "CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, ticket INTEGER, nonce TEXT UNIQUE, role TEXT, body TEXT, file TEXT, name TEXT, at INTEGER, delivered INTEGER DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS byTicket ON messages(ticket,id)",
  "CREATE TABLE IF NOT EXISTS sessions(uid TEXT PRIMARY KEY,site TEXT,visitor TEXT)",
  "CREATE TABLE IF NOT EXISTS links(code TEXT PRIMARY KEY,visitor TEXT,site TEXT,expires INTEGER, UNIQUE(visitor,site))",
  "CREATE TABLE IF NOT EXISTS blocked(identity TEXT PRIMARY KEY)",
  "CREATE TABLE IF NOT EXISTS rate(identity TEXT PRIMARY KEY, window_start INTEGER, count INTEGER)"
]
export function dbFor(db) {
  const sql=(q,...args)=>db.prepare(q).bind(...args)
  const one=(...args)=>sql(...args).first()
  const run=(...args)=>sql(...args).run()
  const list=async(...args)=>(await sql(...args).all()).results
  const config=()=>one('SELECT * FROM config WHERE id=1')
  const current=(v,s)=>one('SELECT * FROM tickets WHERE visitor=? AND site=? ORDER BY id DESC LIMIT 1',v,s)
  const byThread=id=>one('SELECT * FROM tickets WHERE thread=?',id)
  const byId=id=>one('SELECT * FROM tickets WHERE id=?',id)
  const blocked=key=>one('SELECT 1 FROM blocked WHERE identity=?',key)
  const choose=(uid,site,v)=>run('INSERT OR REPLACE INTO sessions VALUES(?,?,?)',uid,site,v)
  async function init() {
    await db.batch([...schema.map(q=>db.prepare(q)),sql(
      'INSERT OR IGNORE INTO config(id,code,hook) VALUES(1,?,?)',
      crypto.randomUUID().replaceAll('-','').slice(0,20),crypto.randomUUID())])
    return config()
  }
  async function allowed(identity) {
    const now=Math.floor(Date.now()/60000)
    const row=await one('INSERT INTO rate VALUES(?,?,1) ON CONFLICT(identity) DO UPDATE SET count=CASE WHEN window_start=excluded.window_start THEN count+1 ELSE 1 END,window_start=excluded.window_start RETURNING count',identity,now)
    return row.count<=20
  }
  async function open(visitor,site,info,uid=null) {
    let t=await current(visitor,site)
    if(t?.status==='open'||t?.status==='spam')return t
    await run('INSERT OR IGNORE INTO tickets(visitor,site,info,uid) VALUES(?,?,?,?)',visitor,site,info,uid||t?.uid||null)
    return current(visitor,site)
  }
  async function finish(t,status,notice) {
    if(!['done','spam'].includes(status)||t.status!=='open')return false
    // D1 executes the batch atomically. Check the live status in both statements
    // so two callbacks for the same topic cannot insert two notices.
    const statements=[]
    if(status==='done')statements.push(sql(
      `INSERT INTO messages(ticket,nonce,role,body,at,delivered)
       SELECT id,?, 'operator', ?, ?, CASE WHEN uid IS NULL THEN 1 ELSE 0 END
       FROM tickets WHERE id=? AND status='open'`,
      'done:'+t.id,notice,Date.now(),t.id))
    const statusIndex=statements.length
    statements.push(sql("UPDATE tickets SET status=? WHERE id=? AND status='open'",status,t.id))
    if(status==='spam')for(const key of [t.visitor,t.uid].filter(Boolean))
      statements.push(sql('INSERT OR IGNORE INTO blocked VALUES(?)',key))
    const result=await db.batch(statements)
    return !!result[statusIndex].meta.changes
  }
  async function state(visitor,site,cursor) {
    const t=await current(visitor,site)
    const messages=await list('SELECT m.id,m.ticket,m.role,m.body,m.name,m.at,m.delivered FROM messages m JOIN tickets t ON t.id=m.ticket WHERE t.visitor=? AND t.site=? AND m.id>? ORDER BY m.id LIMIT 100',visitor,site,Number(cursor)||0)
    return {ticket:t?.id,status:t?.status,linked:!!t?.uid,messages}
  }
  async function save(t,nonce,role,body,file=null,name=null) {
    await run("INSERT OR IGNORE INTO messages(ticket,nonce,role,body,file,name,at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM tickets WHERE id=? AND status='open')",t.id,nonce,role,body,file,name,Date.now(),t.id)
    return one('SELECT * FROM messages WHERE nonce=? AND ticket=?',nonce,t.id)
  }
  return {one,run,list,config,current,byThread,byId,blocked,choose,init,allowed,open,finish,state,save}
}
