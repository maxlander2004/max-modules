const crypto=require('crypto');
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const ACCOUNT='https://account.production-public.tubi.io';
const H0={'Content-Type':'application/json','Accept':'application/json','Origin':'https://tubitv.com','Referer':'https://tubitv.com/login','User-Agent':UA};
const b64u=(b)=>Buffer.from(b).toString('base64').replace(/\+/g,'-').replace(/\//g,'_');
const sha=(s)=>crypto.createHash('sha256').update(s).digest('hex');
function sign(payload,path,keyB64){const body=JSON.stringify(payload);const canonical=['POST',path,'','content-type:application/json','','content-type',sha(body)].join('\n');const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');const sts=['TUBI-HMAC-SHA256',stamp,sha(canonical)].join('\n');let k=Buffer.concat([Buffer.from('TUBI'),Buffer.from(keyB64,'base64')]);k=crypto.createHmac('sha256',k).update(stamp.split('T')[0]).digest();k=crypto.createHmac('sha256',k).update('tubi_request').digest();const sig=crypto.createHmac('sha256',k).update(sts).digest('hex');return {body,params:{'X-Tubi-Algorithm':'TUBI-HMAC-SHA256','X-Tubi-Date':stamp,'X-Tubi-Expires':'30','X-Tubi-SignedHeaders':'content-type','X-Tubi-Signature':sig}};}
(async()=>{
  const deviceId=crypto.randomUUID();const verifier=crypto.randomBytes(16).toString('hex');const challenge=b64u(Buffer.from(sha(verifier),'hex'));
  const j1=await (await fetch(ACCOUNT+'/device/anonymous/signing_key',{method:'POST',headers:H0,body:JSON.stringify({challenge,version:'1.0.0',platform:'web',device_id:deviceId})})).json();
  const {body,params}=sign({verifier,id:j1.id,platform:'web',device_id:deviceId},'/device/anonymous/token',j1.key);
  const t=await (await fetch(ACCOUNT+'/device/anonymous/token?'+new URLSearchParams(params),{method:'POST',headers:H0,body})).json();
  const BH={'Authorization':'Bearer '+t.access_token,'Accept':'application/json','User-Agent':UA,'Origin':'https://tubitv.com','Referer':'https://tubitv.com/'};
  const C='https://content-cdn.production-public.tubi.io';
  for(const id of ['200274197','100004539']){
    const u=C+'/api/v3/content?app_id=tubitv&platform=web&content_id='+id+'&device_id='+deviceId+'&video_resources[]=hlsv6&video_resources[]=hlsv3&limit_resolutions[]=h264_1080p&limit_resolutions[]=h265_1080p';
    const j=await (await fetch(u,{headers:BH})).json();
    const seen={};
    for(const v of (j.video_resources||[])){
      const key=v.type+'|'+v.codec; if(seen[key])continue; seen[key]=1;
      const m=await (await fetch(v.manifest.url,{headers:{'User-Agent':UA,'Referer':'https://tubitv.com/'}}));const txt=await m.text();
      const vars=[...txt.matchAll(/#EXT-X-STREAM-INF:([^\n]+)\n([^\n#][^\n]*)/g)].map(x=>({res:(x[1].match(/RESOLUTION=(\d+x\d+)/)||[])[1],bw:(x[1].match(/BANDWIDTH=(\d+)/)||[])[1],codec:(x[1].match(/CODECS="([^"]+)"/)||[])[1]}));
      console.log(id,key,v.resolution,'master',m.status,'variants:',vars.map(x=>`${x.res}@${x.bw}`).join(' '));
    }
  }
})().catch(e=>console.log('ERR',e.stack));
