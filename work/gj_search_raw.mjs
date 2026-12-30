const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
const SITE='https://ww1.goojara.to';
(async()=>{
  const body='z=Mwxxa3Vnaw&x=b3716e05ff&q='+encodeURIComponent('breaking bad');
  const r=await fetch(SITE+'/xmre.php',{method:'POST',headers:{'User-Agent':UA,'Accept':'*/*','Content-Type':'application/x-www-form-urlencoded','Referer':SITE+'/','Cookie':'aGooz=b2orla8fv69k6a7c31knrqkljg'},body});
  const t=await r.text();
  console.log(t.slice(0,500));
})();
