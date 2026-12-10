'use strict';
const {createServer}=require('node:http');
const {createHmac,timingSafeEqual}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {mkdirSync,statSync,createReadStream,realpathSync}=require('node:fs');
const path=require('node:path');
const ROOT=path.resolve(__dirname,'..');
const LIMIT=48*1024;
function fail(status,message){throw Object.assign(new Error(message),{status});}
function verifyInitData(raw,token,now=Math.floor(Date.now()/1000)){
  if(typeof raw!=='string'||!raw||raw.length>16000)fail(401,'Откройте игру через Telegram');
  const p=new URLSearchParams(raw);
  if(new Set(p.keys()).size!==[...p.keys()].length)fail(401,'Некорректная авторизация');
  const hash=p.get('hash');
  if(!/^[a-f0-9]{64}$/i.test(hash||''))fail(401,'Некорректная подпись');
  p.delete('hash');
  const check=[...p].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
  const secret=createHmac('sha256','WebAppData').update(token).digest();
  const expected=createHmac('sha256',secret).update(check).digest();
  if(!timingSafeEqual(expected,Buffer.from(hash,'hex')))fail(401,'Некорректная подпись');
  const date=Number(p.get('auth_date'));
  if(!Number.isSafeInteger(date)||date>now+60||now-date>12*3600)fail(401,'Сессия истекла. Откройте игру заново');
  let user;try{user=JSON.parse(p.get('user'));}catch{fail(401,'Нет пользователя Telegram');}
  if(!user||!Number.isSafeInteger(user.id)||user.id<=0||user.is_bot)fail(401,'Нет пользователя Telegram');
  return String(user.id);
}
function nickname(raw){
  if(typeof raw!=='string')fail(400,'Укажите имя бойца');
  const name=raw.normalize('NFKC').trim();
  // One alphabet per name avoids Latin/Cyrillic lookalike mixing.
  if(!/^(?:[A-Za-z][A-Za-z0-9_]{2,19}|[А-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі][А-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі0-9_]{2,19})$/u.test(name))
    fail(400,'3–20 символов: один алфавит, цифры и _. Начните с буквы.');
  const key=name.toLowerCase();
  if(['admin','administrator','moderator','support','fightclub','админ','администратор','модератор'].includes(key))fail(400,'Это имя зарезервировано');
  return {name,key};
}
function openDB(file){
  if(file!==':memory:')mkdirSync(path.dirname(path.resolve(file)),{recursive:true});
  const db=new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS players (telegram_id TEXT PRIMARY KEY, fighter_name TEXT, name_key TEXT UNIQUE, progress TEXT, revision INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)');
  return db;
}
async function body(req){
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))fail(415,'Требуется JSON');
  let size=0;const chunks=[];
  for await(const c of req){size+=c.length;if(size>LIMIT)fail(413,'Слишком большой запрос');chunks.push(c);}
  let result;try{result=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{fail(400,'Некорректный JSON');}
  if(!result||typeof result!=='object'||Array.isArray(result))fail(400,'Некорректный запрос');
  return result;
}
function json(res,status,value){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));}
function createApp({token,db}){
  if(!token)throw new Error('BOT_TOKEN is required');
  const get=db.prepare('SELECT fighter_name,progress,revision FROM players WHERE telegram_id=?');
  const create=db.prepare('INSERT OR IGNORE INTO players(telegram_id,updated_at) VALUES (?,?)');
  const nameSet=db.prepare('UPDATE players SET fighter_name=?,name_key=?,updated_at=? WHERE telegram_id=? AND fighter_name IS NULL');
  const save=db.prepare('UPDATE players SET progress=?,revision=revision+1,updated_at=? WHERE telegram_id=? AND revision=? AND fighter_name IS NOT NULL');
  const profile=id=>{const row=get.get(id);return {fighterName:row.fighter_name,progress:row.progress?JSON.parse(row.progress):null,revision:row.revision};};
  return createServer(async(req,res)=>{
    try{
      const pathname=new URL(req.url,'http://localhost').pathname;
      if(pathname.startsWith('/api/')){
        if(req.method==='GET'&&pathname==='/api/health')return json(res,200,{ok:true});
        const id=verifyInitData(req.headers['x-telegram-init-data'],token);
        create.run(id,Date.now());
        if(req.method==='GET'&&pathname==='/api/me')return json(res,200,profile(id));
        if(req.method==='POST'&&pathname==='/api/name'){
          const {name,key}=nickname((await body(req)).name);
          if(get.get(id).fighter_name)fail(409,'Имя уже зарегистрировано');
          try{if(!nameSet.run(name,key,Date.now(),id).changes)fail(409,'Имя уже зарегистрировано');}
          catch(e){if(String(e.message).includes('UNIQUE constraint failed'))fail(409,'Это имя уже занято');throw e;}
          return json(res,200,profile(id));
        }
        if(req.method==='PUT'&&pathname==='/api/progress'){
          const {revision,progress}=await body(req);
          if(!Number.isSafeInteger(revision)||revision<0||!progress||typeof progress!=='object'||Array.isArray(progress))fail(400,'Некорректное сохранение');
          // Private beta snapshot only: client game economy is NOT trusted.
          const encoded=JSON.stringify(progress);
          if(Buffer.byteLength(encoded)>LIMIT-1024)fail(413,'Сохранение слишком большое');
          if(!save.run(encoded,Date.now(),id,revision).changes)fail(409,'Прогресс изменён в другой сессии. Откройте игру заново.');
          return json(res,200,{revision:revision+1});
        }
        fail(404,'Не найдено');
      }
      if(req.method!=='GET'&&req.method!=='HEAD')fail(405,'Метод не поддерживается');
      const decoded=decodeURIComponent(pathname);
      const rel=decoded==='/'?'index.html':decoded.slice(1);
      if(rel!=='index.html'&&!/^assets\/[A-Za-z0-9_./ -]+$/.test(rel))fail(404,'Не найдено');
      const full=path.resolve(ROOT,rel);
      if(full!==path.join(ROOT,'index.html')&&!full.startsWith(path.join(ROOT,'assets')+path.sep))fail(404,'Не найдено');
      let stat,real;try{real=realpathSync(full);stat=statSync(real);}catch{fail(404,'Не найдено');}
      if(!stat.isFile()||(real!==path.join(ROOT,'index.html')&&!real.startsWith(path.join(ROOT,'assets')+path.sep)))fail(404,'Не найдено');
      const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.json':'application/json','.gif':'image/gif'};
      res.writeHead(200,{'Content-Type':types[path.extname(real).toLowerCase()]||'application/octet-stream','Content-Length':stat.size,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
      if(req.method==='HEAD')return res.end();
      createReadStream(real).on('error',()=>res.destroy()).pipe(res);
    }catch(e){if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'Ошибка сервера'});else res.destroy();}
  });
}
if(require.main===module){
  const db=openDB(process.env.DB_PATH||path.join(ROOT,'data','fightclub.sqlite'));
  createApp({token:process.env.BOT_TOKEN,db}).listen(Number(process.env.PORT||3000),'0.0.0.0');
}
module.exports={verifyInitData,nickname,openDB,createApp};
