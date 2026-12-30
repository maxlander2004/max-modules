const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
async function main(){
  const r=await fetch('https://ww1.goojara.to/',{headers:{'User-Agent':UA}});
  const html=await r.text();
  const insM=html.match(/<div id="res" data-ins="([A-Za-z0-9]+)"/);
  const ins=insM?insM[1]:'';
  const ckM=html.match(/_3chk\('([A-Za-z0-9]+)','([A-Za-z0-9]+)'\)/);
  const ckName=ckM?ckM[1]:'';
  const ckVal=ckM?ckM[2]:'';
  console.log('INS',ins,'CK',ckName,ckVal);
  const body=`z=${ins}&x=531c77d229&q=${encodeURIComponent('avatar')}`;
  const r2=await fetch('https://ww1.goojara.to/xmre.php',{method:'POST',headers:{'User-Agent':UA,'Content-Type':'application/x-www-form-urlencoded','Cookie':`${ckName}=${ckVal}`},body});
  console.log('status',r2.status);
  const t=await r2.text();
  console.log('len',t.length);
  console.log(t.slice(0,2000));
}
main().catch(e=>console.log('ERR',e.message));
