const crypto=require('crypto');
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const ACCOUNT='https://account.production-public.tubi.io';
const H0={'Content-Type':'application/json','Accept':'application/json','Origin':'https://tubitv.com','Referer':'https://tubitv.com/login','User-Agent':UA};
const b64u=(b)=>Buffer.from(b).toString('base64').replace(/\+/g,'-').replace(/\//g,'_');
function sign(payload,path,keyB64){
  const body=JSON.stringify(payload);
  const canonical=['POST',path,'','content-type:application/json','','content-type',crypto.createHash('sha256').update(body).digest('hex')].join('\n');
  const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
  const sts=['TUBI-HMAC-SHA256',stamp,crypto.createHash('sha256').update(canonical).digest('hex')].join('\n');
  let k=Buffer.concat([Buffer.from('TUBI'),Buffer.from(keyB64,'base64')]);
  k=crypto.createHmac('sha256',k).update(stamp.split('T')[0]).digest();
  k=crypto.createHmac('sha256',k).update('tubi_request').digest();
  const sig=crypto.createHmac('sha256',k).update(sts).digest('hex');
  return {body,params:{'X-Tubi-Algorithm':'TUBI-HMAC-SHA256','X-Tubi-Date':stamp,'X-Tubi-Expires':'30','X-Tubi-SignedHeaders':'content-type','X-Tubi-Signature':sig}};
}
(async()=>{
  const deviceId=crypto.randomUUID();
  const verifier=crypto.randomBytes(16).toString('hex');
  const challenge=b64u(crypto.createHash('sha256').update(verifier).digest());
  const r1=await fetch(ACCOUNT+'/device/anonymous/signing_key',{method:'POST',headers:H0,body:JSON.stringify({challenge,version:'1.0.0',platform:'web',device_id:deviceId})});
  const j1=await r1.json();console.log('signing_key',r1.status,Object.keys(j1));
  const {body,params}=sign({verifier,id:j1.id,platform:'web',device_id:deviceId},'/device/anonymous/token',j1.key);
  const r2=await fetch(ACCOUNT+'/device/anonymous/token?'+new URLSearchParams(params),{method:'POST',headers:H0,body});
  const j2=await r2.json().catch(()=>({}));console.log('token',r2.status,j2.access_token?('ok exp '+j2.expires_in):JSON.stringify(j2).slice(0,200));
  if(!j2.access_token)return;
  const BH={'Authorization':'Bearer '+j2.access_token,'Accept':'application/json','User-Agent':UA,'Origin':'https://tubitv.com','Referer':'https://tubitv.com/'};
  const sq='search=inception&include_channels=true&include_linear=true&is_kids_mode=false&images[posterarts]=w408h583_poster';
  const s=await fetch('https://search.production-public.tubi.io/api/v3/search?'+sq,{headers:BH});
  const sj=await s.json().catch(()=>({}));console.log('search',s.status,Object.keys(sj).slice(0,6));
  const cont=sj.contents||{};const vals=Object.values(cont);
  console.log('results',vals.length);
  for(const v of vals.slice(0,6))console.log(' ',v.id,v.type,'|',v.title,'|',v.year);
  const first=vals.find(v=>v.type==='movie');
  if(first){
    const cq='app_id=tubitv&platform=web&content_id='+first.id+'&device_id='+deviceId+'&video_resources[]=hlsv6&video_resources[]=hlsv3&limit_resolutions[]=h264_1080p&limit_resolutions[]=h265_1080p';
    const c=await fetch('https://content-cdn.production-public.tubi.io/api/v3/content?'+cq,{headers:BH});
    const cj=await c.json().catch(()=>({}));console.log('content',c.status,Object.keys(cj).slice(0,10));
    const vr=(cj.video_resources||[]).map(v=>({type:v.type,res:v.resolution,url:(v.manifest&&v.manifest.url||'').slice(0,90)}));console.log('vr',vr);
    const tok=vr[0]&&vr[0].url;if(tok){const m=await fetch(vr[0].url.replace(/\/$/,'')+'',{headers:{'User-Agent':UA,'Referer':'https://tubitv.com/'}});console.log('fullurl master',m.status);}
    const full=((cj.video_resources||[])[0]||{}).manifest&&cj.video_resources[0].manifest.url;
    if(full){const m=await fetch(full,{headers:{'User-Agent':UA,'Referer':'https://tubitv.com/'}});console.log('master',m.status,[...(await m.text()).matchAll(/RESOLUTION=(\d+x\d+)/g)].map(x=>x[1]).slice(0,8));}
  }
  // series episodes
  const ser=vals.find(v=>v.type==='series');
  if(ser){
    const e=await fetch(`https://content-cdn.production-public.tubi.io/api/v3/series/${ser.id}/episodes?app_id=tubitv&platform=web&device_id=${deviceId}`,{headers:BH});
    const ej=await e.json().catch(()=>({}));console.log('series',ser.id,'episodes',e.status,Object.keys(ej).slice(0,8),JSON.stringify(ej).slice(0,300));
  }
})().catch(e=>console.log('ERR',e.message));
