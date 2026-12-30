import crypto from 'node:crypto';
const BASE='https://mapple.fun';
const TMDB_KEY='439c478a771f35c05022f9feabcca01c';
const UA='Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36';
const UA2='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const API_HEADERS={ 'User-Agent':UA,'Accept':'*/*','Origin':BASE,'Referer':BASE+'/' };
const cookies=new Map();
function upd(res){
  const h=res.headers;
  let raw=[]; if(typeof h.getSetCookie==='function') raw=h.getSetCookie(); else { const c=h.get('set-cookie'); if(c) raw=[c]; }
  for(const c of raw){ const p=c.split(';')[0]; const i=p.indexOf('='); if(i>0) cookies.set(p.slice(0,i).trim(), p.slice(i+1).trim()); }
}
const ck=()=>[...cookies].map(([k,v])=>k+'='+v).join('; ');
const tmdbId=Number(process.argv[2]||550), mediaType=process.argv[3]||'movie';
const t0=Date.now();
function log(...a){ console.log(((Date.now()-t0)/1000).toFixed(2)+'s', ...a); }
const init=await fetch(BASE+'/',{headers:{'User-Agent':UA,'Accept':'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'}}); upd(init); log('init',init.status,'cookies',cookies.size);
const referer=mediaType==='tv'?`${BASE}/tv/${tmdbId}/1/1`:`${BASE}/movie/${tmdbId}`;
const tr=await fetch(BASE+'/api/request-token',{method:'POST',headers:{...API_HEADERS,'Referer':referer,'Content-Type':'application/json','Cookie':ck()},body:''}); upd(tr);
const td=await tr.json(); log('token',tr.status,td.token?'ok':'no token', Object.keys(td));
const requestToken=td.token;
const initPayload={mediaId:tmdbId,mediaType,tv_slug:mediaType==='tv'?'1-1':'',requestToken};
let pr=await fetch(BASE+'/api/playback-init',{method:'POST',headers:{...API_HEADERS,'Referer':referer,'Content-Type':'application/json','Cookie':ck()},body:JSON.stringify(initPayload)}); upd(pr);
let pd=await pr.json(); log('playback-init',pr.status,JSON.stringify(pd).slice(0,300));
let playbackToken=pd.token||null;
if(!playbackToken && pd.requiresPow && pd.pow){
  const {challenge,difficulty,challengeId}=pd.pow;
  log('pow',challenge,difficulty,challengeId);
  let nonce=0, solved=null;
  while(nonce<5e7){
    const hash=crypto.createHash('sha256').update(challenge+nonce).digest();
    let bits=0; for(const b of hash){ if(b===0){bits+=8;continue;} bits+=Math.clz32(b)-24; break; }
    if(bits>=difficulty){solved=nonce.toString();break;}
    nonce++;
  }
  log('pow solved',solved,'tries',nonce);
  const pr2=await fetch(BASE+'/api/playback-init',{method:'POST',headers:{...API_HEADERS,'Referer':referer,'Content-Type':'application/json','Cookie':ck()},body:JSON.stringify({...initPayload,pow:{challengeId,nonce:solved}})}); upd(pr2);
  const pd2=await pr2.json(); log('playback-init2',pr2.status,JSON.stringify(pd2).slice(0,300));
  playbackToken=pd2.token||null;
}
if(!playbackToken){ log('NO PLAYBACK TOKEN'); process.exit(1); }
const hosters=[['mapple','Zeus'],['s25','Poseidon'],['s2','Athena'],['s4','Hera'],['s12','Persephone'],['s19','Apollo'],['s13','Artemis'],['s26','Hermes']];
for(const [key,name] of hosters){
  try{
    const er=await fetch(BASE+'/api/encrypt',{method:'POST',headers:{...API_HEADERS,'Referer':referer,'Content-Type':'application/json','Cookie':ck()},body:JSON.stringify({data:{mediaId:tmdbId,mediaType,tv_slug:mediaType==='tv'?'1-1':'',source:key},endpoint:'stream-encrypted',requestToken})}); upd(er);
    if(!er.ok){ log(name,'encrypt HTTP',er.status); continue; }
    const ed=await er.json(); if(!ed.url){ log(name,'no url',JSON.stringify(ed).slice(0,120)); continue; }
    const sr=await fetch(`${BASE}${ed.url}&requestToken=${encodeURIComponent(requestToken)}&token=${encodeURIComponent(playbackToken)}`,{headers:{...API_HEADERS,'Referer':referer,'Cookie':ck()}}); upd(sr);
    if(!sr.ok){ log(name,'stream HTTP',sr.status); continue; }
    const sd=await sr.json(); const su=sd?.data?.stream_url;
    log(name,'success',sd?.success,'url',String(su||'').slice(0,140));
    if(su){ const m=await fetch(su,{headers:{'Referer':BASE+'/','Origin':BASE,'User-Agent':UA2}}); const txt=await m.text(); log(name,'PLAYLIST',m.status,(txt.match(/#EXT-X-STREAM-INF[^\n]*/g)||[]).length,'variants', txt.slice(0,160).replace(/\n/g,' | ')); break; }
  }catch(e){ log(name,'ERR',String(e.message||e).slice(0,120)); }
}
process.exit(0);
