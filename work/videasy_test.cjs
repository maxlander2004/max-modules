const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const H={'User-Agent':UA,'Accept':'*/*','Origin':'https://vidy.st','Referer':'https://vidy.st/'};
(async()=>{
  const tmdb='27205', title='Inception', year='2010', imdb='tt1375666';
  const seedR=await fetch(`https://api.wecollege.net/seed?mediaId=${tmdb}`,{headers:H});const seedJ=await seedR.json().catch(()=>({}));
  console.log('seed',seedR.status,JSON.stringify(seedJ).slice(0,120));
  const seed=seedJ.seed;if(!seed)return;
  for(const server of ['miami','boise','reno']){
    const url=`https://api.wecollege.net/${server}/sources?title=${encodeURIComponent(encodeURIComponent(title))}&mediaType=movie&year=${year}&tmdbId=${tmdb}&imdbId=${imdb}&enc=2&seed=${encodeURIComponent(seed)}`;
    const r=await fetch(url,{headers:H});const enc=await r.text();
    console.log(server,'sources',r.status,'len',enc.length,'head',enc.slice(0,80));
    if(!enc||r.status!==200)continue;
    const d=await fetch('https://enc-dec.app/api/dec-videasy',{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({text:enc,id:tmdb,seed})});
    const dj=await d.json().catch(()=>({}));
    console.log(server,'dec',d.status,'keys',dj.result?Object.keys(dj.result):JSON.stringify(dj).slice(0,200));
    if(dj.result){console.log(JSON.stringify(dj.result).slice(0,900));}
  }
})().catch(e=>console.log('ERR',e.message));
