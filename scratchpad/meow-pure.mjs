import fs from 'node:fs';
// pure JS SHA-256
function sha256(msg) {
  const m = typeof msg === 'string' ? new TextEncoder().encode(msg) : msg;
  const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  let H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const l = m.length; const withOne = new Uint8Array((((l + 9 + 63) >> 6) << 6)); withOne.set(m); withOne[l] = 0x80;
  const dv = new DataView(withOne.buffer); dv.setUint32(withOne.length - 4, (l * 8) >>> 0, false); dv.setUint32(withOne.length - 8, Math.floor(l / 0x20000000), false);
  const w = new Uint32Array(64);
  for (let off = 0; off < withOne.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) { const s0 = ((w[i-15]>>>7)|(w[i-15]<<25)) ^ ((w[i-15]>>>18)|(w[i-15]<<14)) ^ (w[i-15]>>>3); const s1 = ((w[i-2]>>>17)|(w[i-2]<<15)) ^ ((w[i-2]>>>19)|(w[i-2]<<13)) ^ (w[i-2]>>>10); w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0; }
    let [a,b,c,d,e,f,g,h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e>>>6)|(e<<26)) ^ ((e>>>11)|(e<<21)) ^ ((e>>>25)|(e<<7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ((a>>>2)|(a<<30)) ^ ((a>>>13)|(a<<19)) ^ ((a>>>22)|(a<<10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32); const odv = new DataView(out.buffer);
  H.forEach((x, i) => odv.setUint32(i * 4, x, false));
  return out;
}
// pure JS AES-256 encrypt block
const SBOX = new Uint8Array(256);
(function(){ let p=1,q=1; do { p = p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0); p &= 255; q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 0x80) q ^= 0x09; const x = q ^ ((q << 1) | (q >> 7)) ^ ((q << 2) | (q >> 6)) ^ ((q << 3) | (q >> 5)) ^ ((q << 4) | (q >> 4)); SBOX[p] = (x ^ 0x63) & 255; } while (p !== 1); SBOX[0] = 0x63; })();
function xtime(a){ return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 255; }
function mul(a,b){ let r=0; while(b){ if(b&1) r^=a; a=xtime(a); b>>=1; } return r; }
function expandKey(key){ const Nk=8, Nr=14, w = new Uint8Array(16*(Nr+1)*4); w.set(key); const rcon=[0,1,2,4,8,16,32,64,128,27,54,108,216,171];
  for(let i=Nk;i<4*(Nr+1);i++){ let t=[w[(i-1)*4],w[(i-1)*4+1],w[(i-1)*4+2],w[(i-1)*4+3]]; if(i%Nk===0){ t=[SBOX[t[1]]^rcon[i/Nk],SBOX[t[2]],SBOX[t[3]],SBOX[t[0]]]; } else if(i%Nk===4){ t=[SBOX[t[0]],SBOX[t[1]],SBOX[t[2]],SBOX[t[3]]]; } for(let j=0;j<4;j++) w[i*4+j]=w[(i-Nk)*4+j]^t[j]; }
  return w; }
function aesEncryptBlock(w, inp){ // w expanded key, inp 16 bytes
  const s = new Uint8Array(inp);
  for(let i=0;i<16;i++) s[i]^=w[i];
  for(let r=1;r<=14;r++){
    // sub bytes
    for(let i=0;i<16;i++) s[i]=SBOX[s[i]];
    // shift rows (state column-major: index = row + 4*col)
    const t=s.slice();
    for(let col=0;col<4;col++) for(let row=1;row<4;row++) s[row+4*col]=t[row+4*((col+row)%4)];
    // mix columns
    if(r<14){
      for(let col=0;col<4;col++){ const a=[s[4*col],s[4*col+1],s[4*col+2],s[4*col+3]];
        s[4*col]=mul(a[0],2)^mul(a[1],3)^a[2]^a[3];
        s[4*col+1]=a[0]^mul(a[1],2)^mul(a[2],3)^a[3];
        s[4*col+2]=a[0]^a[1]^mul(a[2],2)^mul(a[3],3);
        s[4*col+3]=mul(a[0],3)^a[1]^a[2]^mul(a[3],2);
      }
    }
    for(let i=0;i<16;i++) s[i]^=w[r*16+i];
  }
  return s;
}
function aesCtrDecrypt(key, counter, data){
  const w = expandKey(key); const out = new Uint8Array(data.length); const ctr = new Uint8Array(counter);
  for(let off=0; off<data.length; off+=16){
    const ks = aesEncryptBlock(w, ctr);
    const n = Math.min(16, data.length-off);
    for(let i=0;i<n;i++) out[off+i]=data[off+i]^ks[i];
    // increment last 8 bytes big-endian
    for(let i=15;i>=8;i--){ ctr[i]=(ctr[i]+1)&255; if(ctr[i]!==0) break; }
  }
  return out;
}
function b64d(s){ return Uint8Array.from(Buffer.from(s,'base64')); }
const parts=['hdXjwjFgMmg=','/TpC3v+X8Cg=','9xqVvntnhwU=','AAb0/wCy0B0='];
const C=fs.readFileSync('scratchpad/meow-payload.json','utf8') && JSON.parse(fs.readFileSync('scratchpad/meow-payload.json','utf8'));
// load C,V from file args
const pm = JSON.parse(fs.readFileSync('scratchpad/meow-pv.json','utf8'));
const keyMat=new Uint8Array(32); let off=0; for(const p of parts){const f=b64d(p); keyMat.set(f,off); off+=f.length;}
const ih=sha256('objectobjectstringfunction'); const key=new Uint8Array(32); for(let i=0;i<32;i++) key[i]=keyMat[i]^ih[i];
const wasm=aesCtrDecrypt(key,b64d(pm.V),b64d(pm.C));
console.log('wasm',wasm.length,Buffer.from(wasm.slice(0,4)).toString('hex'));
const mod=await WebAssembly.compile(wasm); const inst=await WebAssembly.instantiate(mod,{env:{abort(){throw new Error('abort')}},builtins:{}}); const ex=inst.exports; console.log('exports',Object.keys(ex));
const l=(o)=>{if(o==null)return 0;const c=o.length;const m=ex.__new(c<<1,2)>>>0;const g=new Uint16Array(ex.memory.buffer);for(let p=0;p<c;++p)g[(m>>>1)+p]=o.charCodeAt(p);return m;};
const s=(o)=>{if(!o)return null;const c=o+new Uint32Array(ex.memory.buffer)[o-4>>>2]>>>1;const m=new Uint16Array(ex.memory.buffer);let g=o>>>1,p='';for(;c-g>1024;)p+=String.fromCharCode(...m.subarray(g,g+=1024));return p+String.fromCharCode(...m.subarray(g,c));};
const payload=JSON.parse(fs.readFileSync('scratchpad/meow-payload.json','utf8'));
const res=s(ex.deobfuscate(l(String(payload.n)),l(String(payload.d)))>>>0);
console.log('decrypted',res);
