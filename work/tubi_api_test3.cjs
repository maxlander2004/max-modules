const crypto=require('crypto');
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const ACCOUNT='https://account.production-public.tubi.io';
const H0={'Content-Type':'application/json','Accept':'application/json','Origin':'https://tubitv.com','Referer':'https://tubitv.com/login','User-Agent':UA};
const b64u=(b)=>Buffer.from(b).toString('base64').replace(/\+/g,'-').replace(/\//g,'_');
function sign(payload,path,keyB64){const body=JSON.stringify(payload);const canonical=['POST',path,'','content-type:application/json','','content-type',crypto.createHash('sha256').update(body).digest('hex')].join('\n');const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');const sts=['TUBI-HMAC-SHA256',stamp,crypto.createHash('sha256').update(canonical).digest('hex')].join('\n');let k=Buffer.concat([Buffer.from('TUBI'),Buffer.from(keyB64,'base64')]);k=crypto.createHmac('sha256',k).update(stamp.split('T')[0]).digest();k=crypto.createHmac('sha256',k).update('tubi_request').digest();const sig=crypto.createHmac('sha256',k).update(sts).digest('hex');return {body,params:{'X-Tubi-Algorithm':'TUBI-HMAC-SHA256','X-Tubi-Date':stamp,'X-Tubi-Expires':'30','X-Tubi-SignedHeaders':'content-type','X-Tubi-Signature':sig}};}
(async()=>{
  const deviceId=crypto.randomUUID();const verifier=crypto.randomBytes(16).toString('hex');const challenge=b64u(crypto.createHash('sha256').update(verifier).digest());
  const j1=await (await fetch(ACCOUNT+'/device/anonymous/signing_key',{method:'POST',headers:H0,body:JSON.stringify({challenge,version:'1.0.0',platform:'web',device_id:deviceId})})).json();
  const {body,params}=sign({verifier,id:j1.id,platform:'web',device_id:deviceId},'/device/anonymous/token',j1.key);
  const j2=await (await fetch(ACCOUNT+'/device/anonymous/token?'+new URLSearchParams(params),{method:'POST',headers:H0,body})).json();
  const BH={'Authorization':'Bearer '+j2.access_token,'Accept':'application/json','User-Agent':UA,'Origin':'https://tubitv.com','Referer':'https://tubitv.com/'};
  const content=async(id)=>{const q='app_id=tubitv&platform=web&content_id='+id+'&device_id='+deviceId+'&video_resources[]=hlsv6&video_resources[]=hlsv3&limit_resolutions[]=h264_1080p&limit_resolutions[]=h265_1080p&images[posterarts]=w408h583_poster&images[backgrounds]=w1614h906_background';const r=await fetch('https://content-cdn.production-public.tubi.io/api/v3/content?'+q,{headers:BH});return {status:r.status,j:await r.json().catch(e=>null)}};
  for(const [label,id] of [['movie','100055395'],['episode','200274197']]){
    const {status,j}=await content(id);console.log('===',label,id,status,j?Object.keys(j).slice(0,16):null);
    if(!j)continue;
    console.log('title',j.title,'year',j.year,'type',j.type,'desc',(j.description||'').slice(0,80));
    const vr=(j.video_resources||[]).map(v=>({type:v.type,res:v.resolution,codec:v.codec,url:((v.manifest||{}).url||'').slice(0,70)}));console.log('vr',vr);
    const full=((j.video_resources||[]).find(v=>v.type==='hlsv6')||{}).manifest;
    if(full&&full.url){const m=await fetch(full.url,{headers:{'User-Agent':UA,'Referer':'https://tubitv.com/'}});const t=await m.text();console.log('master',m.status,[...t.matchAll(/#EXT-X-STREAM-INF:([^\n]+)/g)].map(x=>(x[1].match(/RESOLUTION=(\d+x\d+)/)||[])[1]+' '+(x[1].match(/BANDWIDTH=(\d+)/)||[])[1]));const exp=(full.url.match(/exp[^,]*/)||['']);try{const p=JSON.parse(Buffer.from(full.url.split('token=')[1].split('.')[1],'base64').toString());console.log('token payload',p,'exp in days',((p.exp*1000-Date.now())/86400000).toFixed(2));}catch(e){}}
  }
})().catch(e=>console.log('ERR',e.message));
