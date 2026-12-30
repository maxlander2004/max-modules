const UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SITE='https://popcornflix.com/';
const H={'User-Agent':UA,'Referer':SITE,'Origin':'https://popcornflix.com','Accept':'application/json, text/plain, */*'};
const qs=(o)=>new URLSearchParams(o).toString();
(async()=>{
  const base='https://popcornflix.com/home/new/v444/api/';
  const common={appId:'9',siteId:'1518','auth-token':'1217575',platform_id:'1217575',deviceId:require('crypto').randomUUID(),apiEnv:'production'};
  const tok=(await (await fetch(base+'getSecurityToken.php?'+qs(common),{headers:H})).json()).securityToken;
  const get=async(file,params)=>{const r=await fetch(base+file+'?'+qs({...common,...params}),{headers:{...H,token:tok}});return {status:r.status,j:await r.json().catch(e=>null)};};
  for(const q of ['john glenn','the boxer','zzzzqqqxx','love','comedy']){
    const s=await get('recipes.php',{searchType:'search',keys:q,'start-index':0});const items=(s.j&&s.j.results)?(Array.isArray(s.j.results)?s.j.results:Object.values(s.j.results)):[];
    console.log('q='+q,'count',s.j&&s.j.count,'items',items.length,'->',items.slice(0,5).map(i=>i.title+' ['+i.node_id+']').join(' | '));
  }
  const pop=await get('recipes.php',{searchType:'popular','start-index':0});const pi=(pop.j&&pop.j.results)?(Array.isArray(pop.j.results)?pop.j.results:Object.values(pop.j.results)):[];console.log('popular',pi.length,pi.slice(0,8).map(i=>i.title).join(' | '));
  const idx=await get('index.php',{parent:'home'});console.log('index channels',(idx.j&&idx.j.channels||[]).map(c=>c.name+(c.feed_type==='category'?'*':'')).join(' | ').slice(0,300));
  const sc=await get('sub-categories.php',{parent:'Movies'});console.log('movies rows',(sc.j&&sc.j.channels||[]).slice(0,10).map(c=>c.name).join(' | ').slice(0,300));
})().catch(e=>console.log('ERR',e.message));
