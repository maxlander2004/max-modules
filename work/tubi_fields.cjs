const crypto=require('crypto');
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const ACCOUNT='https://account.production-public.tubi.io';
const H0={'Content-Type':'application/json','Accept':'application/json','Origin':'https://tubitv.com','Referer':'https://tubitv.com/login','User-Agent':UA};
const b64u=(b)=>Buffer.from(b).toString('base64').replace(/\+/g,'-').replace(/\//g,'_');
const sha=(s)=>crypto.createHash('sha256').update(s).digest('hex');
function sign(payload,path,keyB64){const body=JSON.stringify(payload);const canonical=['POST',path,'','content-type:application/json','','content-type',sha(body)].join('\n');const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');const sts=['TUBI-HMAC-SHA256',stamp,sha(canonical)].join('\n');let k=Buffer.concat([Buffer.from('TUBI'),Buffer.from(keyB64,'base64')]);k=crypto.createHmac('sha256',k).update(stamp.split('T')[0]).digest();k=crypto.createHmac('sha256',k).update('tubi_request').digest();const sig=crypto.createHmac('sha256',k).update(sts).digest('hex');return {body,params:{'X-Tubi-Algorithm':'TUBI-HMAC-SHA256','X-Tubi-Date':stamp,'X-Tubi-Expires':'30','X-Tubi-SignedHeaders':'content-type','X-Tubi-Signature':sig}};}
(async()=>{
  const deviceId=crypto.randomUUID();const verifier=crypto.randomBytes(16).toString('hex');const challenge=b64u(crypto.createHash('sha256').update(verifier).digest());
  const j1=await (await fetch(ACCOUNT+'/device/anonymous/signing_key',{method:'POST',headers:H0,body:JSON.stringify({challenge,version:'1.0.0',platform:'web',device_id:deviceId})})).json();
  const {body,params}=sign({verifier,id:j1.id,platform:'web',device_id:deviceId},'/device/anonymous/token',j1.key);
  const j2=await (await fetch(ACCOUNT+'/device/anonymous/token?'+new URLSearchParams(params),{method:'POST',headers:H0,body})).json();
  const BH={'Authorization':'Bearer '+j2.access_token,'Accept':'application/json','User-Agent':UA,'Origin':'https://tubitv.com','Referer':'https://tubitv.com/'};
  const B='https://tensor-cdn.production-public.tubi.io', C='https://content-cdn.production-public.tubi.io';
  const bl=await (await fetch(B+'/api/v1/browse_list?is_kids_mode=false',{headers:BH})).json();
  const c0=bl.containers[0];console.log('browse container fields',Object.keys(c0),'name',c0.name,'| title',c0.title,'| id',c0.id);
  console.log('containers names',bl.containers.slice(0,12).map(c=>c.id+':'+(c.name||'')).join(' | '));
  const ct=await (await fetch(B+'/api/v7/containers/featured?contents_limit=20&cursor=0&is_kids_mode=false&include_channels=true&include_sponsorships=true&images[posterarts]=w408h583_poster&images[backgrounds]=w1614h906_background',{headers:BH})).json();
  const items=(ct.container.children||[]).map(x=>ct.contents[x.id||x]).filter(Boolean);
  console.log('items',items.length);for(const it of items.slice(0,4))console.log(' ',it.id,'|',it.detailed_type,'|',it.title,'|',it.year,'|',(it.posterarts||[])[0]?'poster':'noposter','|',Object.keys(it).filter(k=>/genre|rating|duration|run/i.test(k)).join(','));
  const detail=await (await fetch(C+'/api/v3/content?app_id=tubitv&platform=web&content_id=300018081&device_id='+deviceId,{headers:BH})).json();
  console.log('series content status keys',Object.keys(detail).slice(0,12),'| title',detail.title,'| type',detail.type,'| detailed_type',detail.detailed_type);
  const ed=await (await fetch(C+'/api/v3/content?app_id=tubitv&platform=web&content_id=200274197&device_id='+deviceId,{headers:BH})).json();
  console.log('episode content: title',ed.title,'| series_title',ed.series_title,'| season',ed.season,'| episode_number',ed.episode_number,'| duration',ed.duration,'| year',ed.year,'| desc',(ed.description||'').slice(0,40));
})().catch(e=>console.log('ERR',e.message));
