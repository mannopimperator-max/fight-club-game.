(function(){
'use strict';
const demo=location.protocol==='file:'||location.hostname.endsWith('.github.io');
const tg=window.Telegram?.WebApp;
let revision=0,pending=null,busy=false,stopped=false,lastSent='',timer;
const key='fightclub_demo_v1'+(tg?.initDataUnsafe?.user?.id?':demo:'+tg.initDataUnsafe.user.id:'');
function panel(title,message,register){
  let root=document.getElementById('account-gate');
  if(!root){root=document.createElement('div');root.id='account-gate';root.style.cssText='position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:#0b0e17;padding:20px;overflow:auto';root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');document.body.append(root);}
  for(const el of document.querySelectorAll('.app,.nav'))el.inert=true;
  root.replaceChildren();
  const card=document.createElement('div');card.style.cssText='width:min(100%,420px);padding:22px;border:1px solid #555d76;border-radius:18px;background:#171c2b';
  const h=document.createElement('h2');h.textContent=title;card.append(h);
  const p=document.createElement('p');p.textContent=message;p.className='muted';p.setAttribute('role','status');card.append(p);
  if(register){
    const form=document.createElement('form');const label=document.createElement('label');label.textContent='Имя бойца / игровой логин';
    const input=document.createElement('input');input.required=true;input.minLength=3;input.maxLength=20;input.autocomplete='off';input.style.cssText='display:block;width:100%;margin-top:8px;padding:12px;border-radius:10px;background:#22283b;color:white;border:1px solid #555d76';label.append(input);
    const button=document.createElement('button');button.className='primary';button.textContent='Создать аккаунт';form.append(label,button);card.append(form);
    form.onsubmit=async e=>{e.preventDefault();button.disabled=true;try{await register(input.value);}catch(err){p.textContent=err.message;button.disabled=false;}};
  }else{const button=document.createElement('button');button.className='primary';button.textContent='Повторить вход';button.onclick=()=>location.reload();card.append(button);}
  root.append(card);
}
function unpanel(){document.getElementById('account-gate')?.remove();for(const el of document.querySelectorAll('.app,.nav'))el.inert=false;}
function status(message){let el=document.getElementById('account-sync');if(!el){el=document.createElement('p');el.id='account-sync';el.className='muted';el.setAttribute('role','status');document.getElementById('profile-name')?.closest('.panel')?.append(el);}el.textContent=message;}
async function request(url,method='GET',payload,keepalive=false){
  const res=await fetch(url,{method,cache:'no-store',credentials:'omit',headers:{'X-Telegram-Init-Data':tg?.initData||'',...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload),keepalive}:{})});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Object.assign(new Error(data.error||'Сервер недоступен'),{status:res.status});
  return data;
}
async function start(){
  if(demo){status('Демо: локальное сохранение, без регистрации на сервере.');let progress=null;try{progress=JSON.parse(localStorage.getItem(key)||'null');}catch{}return {fighterName:'Боец (демо)',progress};}
  if(!tg?.initData){panel('Вход через Telegram','Откройте игру через меню игрового бота.');return null;}
  try{
    let profile=await request('/api/me');
    if(!profile.fighterName)profile=await new Promise(resolve=>panel('Создай своего бойца','3–20 символов, латиница или кириллица, цифры и _. Имя уникально и пока не меняется.',async name=>{const result=await request('/api/name','POST',{name});resolve(result);}));
    revision=profile.revision;unpanel();status('Аккаунт подключён. Сохранение на сервере.');
    timer=setInterval(()=>flush(),5000);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flush(true);});window.addEventListener('pagehide',()=>flush(true));
    return profile;
  }catch(e){panel('Не удалось войти',e.message);return null;}
}
function save(state){
  if(demo){try{localStorage.setItem(key,JSON.stringify(state));}catch{}return;}
  if(!stopped)pending=JSON.stringify(state);
}
async function flush(keepalive=false){
  if(stopped||busy||!pending||pending===lastSent)return;
  busy=true;const snapshot=pending;
  try{
    const result=await request('/api/progress','PUT',{revision,progress:JSON.parse(snapshot)},keepalive);
    revision=result.revision;lastSent=snapshot;status('Прогресс сохранён на сервере.');
  }catch(e){
    if(e.status===401||e.status===409||e.status===400||e.status===413){stopped=true;clearInterval(timer);panel('Сохранение остановлено',e.message);}
    else status('Нет связи с сервером. Повторяем сохранение; не закрывайте игру.');
  }finally{busy=false;}
}
window.FightClubAccount={start,save};
})();
