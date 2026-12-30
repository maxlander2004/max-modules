const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
async function main(){
  const url='https://web.wootly.ch/source?id=9968347653705d771b8e849880b5abbc14f1d38c&sig=-g4oGR3MwHB7bjilBWOR5w&expire=1798367764&ofs=11&usr=176335';
  const ac=new AbortController(); setTimeout(()=>ac.abort(),8000);
  try {
    const r=await fetch(url,{headers:{'User-Agent':UA,'Referer':'https://web.wootly.ch/','Range':'bytes=0-99'},signal:ac.signal});
    console.log('Range GET',r.status,r.headers.get('content-range'),r.headers.get('content-length'),r.headers.get('accept-ranges'),r.headers.get('content-type'));
    await r.arrayBuffer();
  } catch(e){ console.log('ERR',e.message); }
  console.log('expire', new Date(1798367764*1000).toISOString());
}
main();