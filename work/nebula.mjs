const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
async function main(){
  const url='https://bali.nebula.to/9968347653705d771b8e849880b5abbc14f1d38c.mp4?md5=QNqATK0ixWV5VJcsxmcJEg&expires=1798375032&fn=9968347653705d771b8e849880b5abbc14f1d38c.mp4';
  try {
    const r=await fetch(url,{headers:{'User-Agent':UA,'Referer':'https://web.wootly.ch/','Range':'bytes=0-99'}});
    console.log('status',r.status);
    console.log('content-range',r.headers.get('content-range'));
    console.log('content-length',r.headers.get('content-length'));
    console.log('accept-ranges',r.headers.get('accept-ranges'));
    console.log('content-type',r.headers.get('content-type'));
    const buf=await r.arrayBuffer();
    console.log('body bytes',buf.byteLength);
  } catch(e){ console.log('ERR',e.message); }
}
main();
