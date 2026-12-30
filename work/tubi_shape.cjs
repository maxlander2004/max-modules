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
  console.log('token fields',Object.keys(t).filter(k=>!/token/i.test(k)||k==='access_token').join(','),'expires_in',t.expires_in,'token_type',t.token_type);
  const BH={'Authorization':'Bearer '+t.access_token,'Accept':'application/json','User-Agent':UA,'Origin':'https://tubitv.com','Referer':'https://tubitv.com/'};
  const S='https://search.production-public.tubi.io', C='https://content-cdn.production-public.tubi.io', B='https://tensor-cdn.production-public.tubi.io';
  const sr=await (await fetch(S+'/api/v3/search?search=bloodsuckers&include_channels=true&include_linear=true&is_kids_mode=false&images[posterarts]=w408h583_poster&images[backgrounds]=w1614h906_background',{headers:BH})).json();
  console.log('search keys',Object.keys(sr));console.log('containers',JSON.stringify((sr.containers||[]).slice(0,3)).slice(0,400));
  const vals=Object.values(sr.contents||{});console.log('contents',vals.length,vals.slice(0,3).map(c=>`${c.id}:${c.type}:${c.detailed_type||''}:${c.title}:${c.year}`).join(' | '));
  const s0=vals[0];console.log('content item keys',Object.keys(s0).join(','));
  console.log('item sample',JSON.stringify({id:s0.id,title:s0.title,year:s0.year,type:s0.type,detailed_type:s0.detailed_type,posterarts:s0.posterarts,backgrounds:s0.backgrounds,genres:s0.genres,duration:s0.duration,description:(s0.description||'').slice(0,50)}).slice(0,500));
  const ep=await (await fetch(C+'/api/v3/series/300018081/episodes?app_id=tubitv&platform=web&device_id='+deviceId,{headers:BH})).json();
  console.log('episodes keys',Object.keys(ep).slice(0,10));const ebs=ep.episodes_by_season||ep.episodesBySeason||[];console.log('seasons',ebs.length,Object.keys(ebs[0]||{}));
  const e0=(ebs[0]||{});console.log('season sample',JSON.stringify({season:e0.season,season_number:e0.season_number,keys:Object.keys(e0),ep:(e0.episodes||[])[0]&&Object.keys(e0.episodes[0]).join(',')}).slice(0,600));
  const ee=(e0.episodes||[])[0];if(ee)console.log('ep sample',JSON.stringify({id:ee.id,num:ee.num,number:ee.number,title:ee.title,season:ee.season,description:(ee.description||'').slice(0,40),duration:ee.duration,posterart:(ee.posterarts||ee.posterart||'')}).slice(0,400));
  const ct=await (await fetch(C+'/api/v3/content?app_id=tubitv&platform=web&content_id=200274197&device_id='+deviceId+'&video_resources[]=hlsv6&video_resources[]=hlsv3&limit_resolutions[]=h264_1080p&limit_resolutions[]=h265_1080p&images[posterarts]=w408h583_poster&images[backgrounds]=w1614h906_background',{headers:BH})).json();
  console.log('content keys',Object.keys(ct).join(','));console.log('vr',JSON.stringify((ct.video_resources||[]).map(v=>({keys:Object.keys(v),type:v.type,resolution:v.resolution,codec:v.codec,manifest:{keys:Object.keys(v.manifest||{}),url:(v.manifest||{}).url,expires_at:(v.manifest||{}).expires_at}}))).slice(0,900));
  const mu=((ct.video_resources||[])[0]||{}).manifest;if(mu&&mu.url){const m=await (await fetch(mu.url,{headers:{'User-Agent':UA,'Referer':'https://tubitv.com/'}}));const txt=await m.text();console.log('master',m.status,txt.split('\n').filter(l=>l.startsWith('#EXT-X-STREAM-INF')||(l&&!l.startsWith('#'))).join('\n  ').slice(0,800));}
  const bl=await (await fetch(B+'/api/v1/browse_list?is_kids_mode=false',{headers:BH})).json();console.log('browse containers',JSON.stringify((bl.containers||[]).slice(0,8).map(c=>({id:c.id,name:c.name,title:c.title}))).slice(0,500));
})().catch(e=>console.log('ERR',e.stack));
