import fs from 'fs';
const SITE='https://ww1.goojara.to';
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
async function raw(url,headers,method,body){
  const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,redirect:'manual'});
  const txt=await r.text();
  return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};
}
const page='https://ww1.goojara.to/myPGm2';
let r=await raw(page,{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/'},'GET');
let cookie='';
const sc=r.headers['set-cookie']||'';
let m=sc.match(/aGooz=([^;]+)/);
if(m) cookie='aGooz='+m[1];
const ck=r.text.match(/_3chk\('([^']+)','([^']+)'\)/);
if(ck) cookie=(cookie?cookie+'; ':'')+ck[1]+'='+ck[2];
if(!cookie) cookie='aGooz=b2orla8fv69k6a7c31knrqkljg';
r=await raw(page,{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/','Cookie':cookie},'GET');
const re=/<a class="bcg" href="([^"]+)">([^<]*(?:<span>[^<]*<\/span>)?)/g;
let links=[]; let mm;
while((mm=re.exec(r.text))){ links.push({href:mm[1],label:mm[2].replace(/<[^>]+>/g,' ').trim()}); }
const wootlyLinks=links.filter(l=>/wootly/i.test(l.label));
console.log('wootly links',wootlyLinks.length);
for(const l of wootlyLinks.slice(0,2)){
  const lr=await raw(l.href,{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/','Cookie':cookie},'GET');
  console.log('go status',lr.status,'location',lr.headers.location,'finalUrl',lr.finalUrl);
  let iframe=lr.finalUrl;
  if(!iframe||iframe===l.href){ const loc=lr.headers.location||lr.headers.Location; if(loc) iframe=loc.startsWith('http')?loc:SITE+loc; }
  console.log('iframe',iframe);
  if(!iframe||!/wootly/i.test(iframe)){ console.log('not wootly, skip'); continue; }
  const r0=await raw(iframe,{'User-Agent':UA,'Accept':'text/html','Referer':'https://www.wootly.ch/'},'GET');
  console.log('iframe status',r0.status,'len',r0.text.length);
  const im=r0.text.match(/<iframe[^>]*src="([^"]+)"/);
  console.log('nested iframe', im?im[1]:null);
  if(im){
    const iu=im[1].startsWith('http')?im[1]:new URL(im[1],iframe).href;
    const r1=await raw(iu,{'User-Agent':UA,'Accept':'text/html','Content-Type':'application/x-www-form-urlencoded','Referer':'https://www.wootly.ch/'},'POST','qdfx=1');
    console.log('post status',r1.status,'len',r1.text.length);
    const vd=r1.text.match(/var vd="([^"]+)"/);
    const tk=r1.text.match(/tk="([^"]+)"/);
    console.log('vd',vd?vd[1]:null,'tk',tk?tk[1]:null);
  }
}
process.exit(0);
