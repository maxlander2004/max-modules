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
  const B='https://tensor-cdn.production-public.tubi.io';
  const bl=await (await fetch(B+'/api/v1/browse_list?is_kids_mode=false',{headers:BH})).json();
  console.log('browse_list keys',Object.keys(bl).slice(0,6),'containers',(bl.containers||[]).length);
  for(const c of (bl.containers||[]).slice(0,14))console.log('  ',JSON.stringify(c).slice(0,150));
  const first=(bl.containers||[]).find(c=>c.id&&c.id!=='continue_watching'&&c.id!=='my_list');
  if(first){
    const c=await (await fetch(B+'/api/v7/containers/'+first.id+'?contents_limit=20&cursor=0&is_kids_mode=false&include_channels=true&include_sponsorships=true',{headers:BH})).json();
    console.log('container',first.id,'keys',Object.keys(c),'children',(c.container&&c.container.children||[]).length,'contents',Object.keys(c.contents||{}).length);
    const sample=Object.values(c.contents||{})[0];console.log('sample content keys',Object.keys(sample||{}).slice(0,25));console.log('sample',JSON.stringify(sample).slice(0,300));
  }
})().catch(e=>console.log('ERR',e.message));
