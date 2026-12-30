const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
const SITE='https://ww1.goojara.to';
(async()=>{
  const r=await fetch(SITE+'/tYB4QR',{headers:{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/'}});
  const html=await r.text();
  const sc=r.headers.get('set-cookie');const m=String(sc).match(/aGooz=([^;]+)/);let cookie=m?'aGooz='+m[1]:'';
  const ck=html.match(/_3chk\('([^']+)','([^']+)'\)/);if(ck) cookie=(cookie?cookie+'; ':'')+ck[1]+'='+ck[2];
  const r2=await fetch(SITE+'/tYB4QR',{headers:{'User-Agent':UA,'Accept':'*/*','Referer':SITE+'/','Cookie':cookie}});
  const html2=await r2.text();
  console.log('r has sesh:', /id="sesh"/.test(html), 'len', html.length);
  console.log('r2 has sesh:', /id="sesh"/.test(html2), 'len', html2.length);
  console.log('equal content:', html===html2);
})();
