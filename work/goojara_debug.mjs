import fs from 'fs';
const code = fs.readFileSync('mods/goojara/index.js','utf8');
// extract functions by eval in vm not easy; instead replicate fetch manually
const SITE='https://ww1.goojara.to';
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
async function raw(url,headers,method,body){
  const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,redirect:'follow'});
  const txt=await r.text();
  return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};
}
// fetch page
const page='https://ww1.goojara.to/myPGm2';
let r=await raw(page,{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/'},'GET');
console.log('page status',r.status,'len',r.text.length);
// cookie logic
let cookie='';
const sc=r.headers['set-cookie']||'';
let m=sc.match(/aGooz=([^;]+)/);
if(m) cookie='aGooz='+m[1];
const ck=r.text.match(/_3chk\('([^']+)','([^']+)'\)/);
if(ck) cookie=(cookie?cookie+'; ':'')+ck[1]+'='+ck[2];
if(!cookie) cookie='aGooz=b2orla8fv69k6a7c31knrqkljg';
console.log('cookie',cookie);
r=await raw(page,{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/','Cookie':cookie},'GET');
console.log('page2 status',r.status,'len',r.text.length);
const html=r.text;
// print bcg links
const re=/<a class="bcg" href="([^"]+)">([^<]*(?:<span>[^<]*<\/span>)?)/g;
let mm; console.log('--- bcg links ---');
while((mm=re.exec(html))){ console.log(JSON.stringify(mm[1]), '=>', mm[2].replace(/<[^>]+>/g,' ').trim()); }
// also search for go.php
console.log('go.php count', (html.match(/go\.php/g)||[]).length);
console.log('wootly count', (html.match(/wootly/gi)||[]).length);
// save html
fs.writeFileSync('work/uprising_page.html', html);
console.log('saved');
