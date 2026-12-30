const fs=require('fs');
async function raw(url,headers,method,body){
  try{const c=new AbortController();const t=setTimeout(()=>c.abort(),30000);
  const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal,redirect:'follow'});
  const txt=await r.text();clearTimeout(t);
  return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false,error:String(e),cause:e&&e.cause?String(e.cause):''};}
}
(async()=>{
 const link='https://ww1.goojara.to/go.php?url=RzYxaDVCS3crRUpDR003UndsQzlreG54NHNWYkkrVHJ3UlVQMVBjNFlEcjdQbjZnS0NYZ2lKeWVna25VelcxQw';
 const headers={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0','Accept':'*/*','Referer':'https://ww1.goojara.to/'};
 const r=await raw(link,headers,'GET',null);
 console.log('status',r.status,'err',r.error,'cause',r.cause);
})();
