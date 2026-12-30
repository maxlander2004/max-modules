const UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function spsAt(b,off){
  let rbsp=[];let z=0;for(let j=off+4;j<b.length&&rbsp.length<64;j++){const c=b[j];if(z>=2&&c===3){z=0;continue;}rbsp.push(c);z=c===0?z+1:0;}
  let pos=0;const u=(n)=>{let v=0;for(let k=0;k<n;k++){const byte=rbsp[pos>>3];const bit=(byte>>(7-(pos&7)))&1;v=(v<<1)|bit;pos++;}return v;};
  const ue=()=>{let lz=0;while(u(1)===0&&lz<32)lz++;let v=0;for(let k=0;k<lz;k++)v=(v<<1)|u(1);return (1<<lz)-1+v;};
  const profile=u(8);u(8);u(8);ue();let chroma=1;
  if([100,110,122,244,44,83,86,118,128,138,139,134,135].includes(profile)){chroma=ue();if(chroma===3)u(1);ue();ue();u(1);if(u(1)){let n=chroma===3?8:12;for(let k=0;k<n;k++){if(u(1)){let last=8,next=8,size=64;for(let j2=0;j2<size;j2++){if(next!==0)next=(last+ue()+256)%256;last=next===0?last:next;}}}}}
  ue();const poc=ue();if(poc===0)ue();else if(poc===1){u(1);ue();ue();const n=ue();for(let k=0;k<n;k++)ue();}
  ue();u(1);const wmb=ue()+1;const hmap=ue()+1;const frame=u(1);
  return {profile,w:wmb*16,h:(2-frame)*hmap*16};
}
(async()=>{
  for(const [name,url] of [['halloween hi','https://d8mvsutu6vcns.cloudfront.net/files/a8wn4hw/vi/5e/a8/10617242/hls-hi/s10617242.m3u8'],['halloween xlo','https://d8mvsutu6vcns.cloudfront.net/files/a8wn4hw/vi/5e/a8/10617242/hls-xlo/s10617242.m3u8'],['boxer hi','https://d8mvsutu6vcns.cloudfront.net/files/a8wn4hw/vi/d4/34/10721821/hls-hi/s10721821.m3u8'],['boxer xlo','https://d8mvsutu6vcns.cloudfront.net/files/a8wn4hw/vi/d4/34/10721821/hls-xlo/s10721821.m3u8'],['findme hi','https://d8mvsutu6vcns.cloudfront.net/files/a8wn4hw/vi/c5/2f/10596030/hls-hi/s10596030.m3u8'],['findme xlo','https://d8mvsutu6vcns.cloudfront.net/files/a8wn4hw/vi/c5/2f/10596030/hls-xlo/s10596030.m3u8']]){
    try{
      const m=await (await fetch(url,{headers:{'User-Agent':UA,'Referer':'https://popcornflix.com/'}})).text();
      const seg=m.split('\n').find(l=>l&&!l.startsWith('#')); const su=new URL(seg,url).toString();
      const r=await fetch(su,{headers:{'User-Agent':UA,'Referer':'https://popcornflix.com/','Range':'bytes=0-262143'}}); const buf=Buffer.from(await r.arrayBuffer());
      let sp=null;for(let i=0;i+4<buf.length;i++){if(buf[i]===0&&buf[i+1]===0&&buf[i+2]===1&&(buf[i+3]&0x1f)===7){sp=spsAt(buf,i);break;}}
      console.log(name,r.status,buf.length,JSON.stringify(sp));
    }catch(e){console.log(name,'ERR',e.message)}
  }
})();
