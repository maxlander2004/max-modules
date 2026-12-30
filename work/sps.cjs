// fetch first TS segment of variant, parse first H.264 SPS -> width/height
const UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function parseSps(b){
  let i=0; while(i+3<b.length){ if(b[i]===0&&b[i+1]===0&&b[i+2]===1){ const t=b[i+3]&0x1f; if(t===7){ return sps(b, i+4); } if(t===9){ i+=4+((b[i+4]||0)&0x1f)+1; continue; } } i++; }
  return null;
}
function sps(b,off){
  let p=off; const bits=[]; const rbsp=[]; let z=0;
  for(let j=off;j<b.length&&rbsp.length<80;j++){ if(z>=2&&b[j]===3){z=0;continue;} rbsp.push(b[j]); z=b[j]===0?z+1:0; }
  let pos=0;
  const u=(n)=>{let v=0;for(let k=0;k<n;k++){const byte=rbsp[pos>>3];const bit=(byte>>(7-(pos&7)))&1;v=(v<<1)|bit;pos++;}return v;};
  const ue=()=>{let lz=0;while(u(1)===0&&lz<32)lz++;let v=0;for(let k=0;k<lz;k++)v=(v<<1)|u(1);return (1<<lz)-1+v;};
  u(8); // profile_idc
  u(8); u(8); u(8); // constraints, level, seq_id
  let chroma=1;
  const prof=spsProfile;
  // need profile_idc: re-read
  const profile=(rbsp[0]);
  if([100,110,122,244,44,83,86,118,128,138,139,134,135].includes(profile)){
    chroma=ue(); if(chroma===3)u(1); ue(); ue(); u(1);
    if(u(1)===1){ const n=chroma===3?8:12; for(let k=0;k<n;k++){ /* scaling list skip */ } }
  }
  ue(); // log2_max_frame_num
  const poc=ue(); if(poc===0)ue(); else if(poc===1){u(1);ue();ue();const n=ue();for(let k=0;k<n;k++)ue();}
  ue(); // max_num_ref_frames
  u(1);
  const wmb=ue()+1; const hmap=ue()+1; const frame=u(1);
  return {profile,chroma,width:wmb*16,height:(2-frame)*hmap*16, frame};
}
(async()=>{
  for(const [name,url] of [['halloween hi','https://d8mvsutu6vcns.cloudfront.net/files/a8wn4hw/vi/5e/a8/10617242/hls-hi/s10617242.m3u8'],['halloween xlo','https://d8mvsutu6vcns.cloudfront.net/files/a8wn4hw/vi/5e/a8/10617242/hls-xlo/s10617242.m3u8'],['boxer hi','https://d8mvsutu6vcns.cloudfront.net/files/a8wn4hw/vi/d4/34/10721821/hls-hi/s10721821.m3u8'],['boxer xlo','https://d8mvsutu6vcns.cloudfront.net/files/a8wn4hw/vi/d4/34/10721821/hls-xlo/s10721821.m3u8']]){
    const m=await (await fetch(url,{headers:{'User-Agent':UA,'Referer':'https://popcornflix.com/'}})).text();
    const seg=m.split('\n').find(l=>l&&!l.startsWith('#'));
    const su=new URL(seg,url).toString();
    const r=await fetch(su,{headers:{'User-Agent':UA,'Referer':'https://popcornflix.com/','Range':'bytes=0-131071'}});
    const buf=Buffer.from(await r.arrayBuffer());
    // TS: find SPS in first 64k
    const sp=parseSps(buf);
    console.log(name,r.status,'bytes',buf.length,'->',JSON.stringify(sp));
    if(sp){ // count further SPS to see if resolution changes mid-stream? skip
    }
  }
})().catch(e=>console.log('ERR',e.message));
