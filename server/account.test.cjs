'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {createApp,openDB,verifyInitData,nickname}=require('./app.cjs');
const token='test-token-not-real';
function signed(id,date=Math.floor(Date.now()/1000)){
  const p=new URLSearchParams({auth_date:String(date),user:JSON.stringify({id,first_name:'Test'})});
  const check=[...p].sort(([a],[b])=>a<b?-1:1).map(([k,v])=>k+'='+v).join('\n');
  p.set('hash',createHmac('sha256',createHmac('sha256','WebAppData').update(token).digest()).update(check).digest('hex'));
  return p.toString();
}
test('signed identity, tampering, expiration, name rules',()=>{
  assert.equal(verifyInitData(signed(42),token),'42');
  assert.throws(()=>verifyInitData(signed(42).replace('42','43'),token));
  assert.throws(()=>verifyInitData(signed(42,1),token));
  assert.throws(()=>verifyInitData(signed(42)+'&auth_date=1',token));
  assert.equal(nickname('IRONwolf').key,'ironwolf');
  assert.equal(nickname('Қыран').key,'қыран');
  assert.throws(()=>nickname('IрonWolf'));
  assert.throws(()=>nickname('Admin'));
});
test('unique names, isolated saves, concurrent revision, persistent database',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'fightclub-'));const file=join(dir,'game.sqlite');
  let db=openDB(file);const app=createApp({token,db});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+app.address().port;
  async function req(id,url,method='GET',body){
    const res=await fetch(base+url,{method,headers:{'X-Telegram-Init-Data':id?signed(id):'',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
    return {status:res.status,data:await res.json()};
  }
  try{
    assert.equal((await req(null,'/api/me')).status,401);
    assert.equal((await req(1,'/api/me')).data.fighterName,null);
    assert.equal((await req(1,'/api/name','POST',{name:'IronWolf'})).status,200);
    assert.equal((await req(2,'/api/name','POST',{name:'ironwolf'})).status,409);
    assert.equal((await req(2,'/api/name','POST',{name:'Tiger'})).status,200);
    assert.equal((await req(1,'/api/name','POST',{name:'NewName'})).status,409);
    assert.equal((await req(1,'/api/progress','PUT',{revision:0,progress:{coins:500}})).status,200);
    assert.equal((await req(2,'/api/me')).data.progress,null);
    assert.equal((await req(2,'/api/progress','PUT',{revision:0,progress:{coins:7}})).status,200);
    assert.equal((await req(1,'/api/progress','PUT',{revision:0,progress:{coins:999}})).status,409);
    assert.equal((await req(1,'/api/me')).data.progress.coins,500);
    assert.equal((await req(2,'/api/me')).data.progress.coins,7);
    const res=await fetch(base+'/server/app.cjs');assert.equal(res.status,404);
  }finally{await new Promise(resolve=>app.close(resolve));db.close();}
  try{db=openDB(file);assert.equal(db.prepare('SELECT fighter_name FROM players WHERE telegram_id=?').get('1').fighter_name,'IronWolf');db.close();}
  finally{rmSync(dir,{recursive:true,force:true});}
});
