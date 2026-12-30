const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
const SITE='https://ww1.goojara.to';
function absUrl(p){var s=String(p||'').trim(); if(!s) return ''; if(/^https?:\/\//i.test(s)) return s; if(s.charAt(0)==='/') return SITE+s; return SITE+'/'+s; }
async function request(url,headers,method,body){ const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined}); const t=await r.text(); return {status:r.status,ok:r.status>=200&&r.status<300,text:t,headers:Object.fromEntries(r.headers),finalUrl:r.url}; }
async function fetchPage(url){
  const r=await request(url,{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/'},'GET',null);
  const sc=r.headers['set-cookie']||r.headers['Set-Cookie']||'';
  const m=String(sc).match(/aGooz=([^;]+)/);
  let cookie=m?'aGooz='+m[1]:'';
  const ck=r.text.match(/_3chk\('([^']+)','([^']+)'\)/);
  if(ck) cookie=(cookie?cookie+'; ':'')+ck[1]+'='+ck[2];
  if(!cookie) cookie='aGooz=b2orla8fv69k6a7c31knrqkljg';
  const r2=await request(url,{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/','Cookie':cookie},'GET',null);
  if(r2.text && r2.text.length>r.text.length) return {html:r2.text,cookie};
  return {html:r.text,cookie};
}
async function wootlyStream(outerUrl){
  const r0=await request(outerUrl,{'User-Agent':UA,'Accept':'text/html','Referer':'https://www.wootly.ch/'},'GET',null);
  console.log('wootly outer status',r0.status,'len',r0.text.length);
  const im=r0.text.match(/<iframe[^>]*src="([^"]+)"/);
  if(!im){ console.log('no iframe'); return null; }
  const iframeUrl=absUrl(im[1]);
  console.log('iframeUrl',iframeUrl);
  const r=await request(iframeUrl,{'User-Agent':UA,'Accept':'text/html','Content-Type':'application/x-www-form-urlencoded','Referer':'https://www.wootly.ch/'},'POST','qdfx=1');
  console.log('wootly POST status',r.status,'len',r.text.length);
  const vdM=r.text.match(/var vd="([^"]+)"/);
  const tkM=r.text.match(/tk="([^"]+)"/);
  console.log('vd',vdM&&vdM[1],'tk',tkM&&tkM[1]);
  if(!vdM||!tkM) return null;
  const host=iframeUrl.match(/^https?:\/\/[^/]+/)[0];
  const grabUrl=host+'/grabm?t='+encodeURIComponent(tkM[1])+'&id='+encodeURIComponent(vdM[1]);
  const r2=await request(grabUrl,{'User-Agent':UA,'Accept':'*/*','Referer':iframeUrl},'GET',null);
  console.log('grabm status',r2.status,'body',r2.text.slice(0,120));
  const videoUrl=r2.text.trim();
  if(!/^https?:\/\//.test(videoUrl)) return null;
  return videoUrl;
}
(async()=>{
  const pg=await fetchPage('https://ww1.goojara.to/mAKLVo');
  const html=pg.html; const cookie=pg.cookie;
  const links=[]; const re=/<a class="bcg" href="([^"]+)">([^<]*(?:<span>[^<]*<\/span>)?)/g; let m;
  while((m=re.exec(html))){ links.push({href:m[1],label:m[2].replace(/<[^>]+>/g,' ').trim()}); }
  console.log('num links',links.length);
  for(let i=0;i<links.length;i++){
    if(!/wootly/i.test(links[i].label)) continue;
    console.log('trying',links[i].label,links[i].href);
    const lr=await request(links[i].href,{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/','Cookie':cookie},'GET',null);
    console.log('  status',lr.status,'finalUrl',lr.finalUrl);
    let iframe=lr.finalUrl||'';
    const loc=lr.headers['location']||lr.headers['Location'];
    if((!iframe||iframe===links[i].href)&&loc) iframe=absUrl(loc);
    if(!iframe||!/wootly/i.test(iframe)){ console.log('  skip'); continue; }
    const vu=await wootlyStream(iframe);
    console.log('  vu',vu);
    if(vu){ console.log('RESULT',vu); return; }
  }
  console.log('NO RESULT');
})();
