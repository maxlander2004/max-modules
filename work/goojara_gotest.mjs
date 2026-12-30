const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
const SITE='https://ww1.goojara.to';
async function fetchPage(url){
  const r=await fetch(url,{headers:{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/'}});
  const html=await r.text();
  const sc=r.headers.get('set-cookie');const m=String(sc).match(/aGooz=([^;]+)/);let cookie=m?'aGooz='+m[1]:'';
  const ck=html.match(/_3chk\('([^']+)','([^']+)'\)/);if(ck) cookie=(cookie?cookie+'; ':'')+ck[1]+'='+ck[2];
  const r2=await fetch(url,{headers:{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/','Cookie':cookie}});
  const html2=await r2.text();
  return {html:html2.length>html.length?html2:html, cookie};
}
(async()=>{
  const pg=await fetchPage('https://ww1.goojara.to/mAKLVo');
  const m=pg.html.match(/href="(https:\/\/ww1\.goojara\.to\/go\.php\?url=[^"]+)"/);
  const goUrl=m[1];
  console.log('goUrl',goUrl);
  const r=await fetch(goUrl,{headers:{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/','Cookie':pg.cookie},redirect:'manual'});
  console.log('status',r.status,'location',r.headers.get('location'));
  const body=await r.text();
  console.log('body len',body.length,'snippet',body.slice(0,200));
})();