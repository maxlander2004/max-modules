import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
const st = globalThis;
st.window = st; st.self = st;
st.document = { createElement(){ return { getContext(){return {}}, setAttribute(){}, remove(){}, style:{} }; }, head:{appendChild(){}}, body:{appendChild(){}}, querySelector(){return null;}, querySelectorAll(){return [];}, getElementsByTagName(){return [];}, addEventListener(){}, createElementNS(){return {};} };
Object.defineProperty(st,'navigator',{value:{ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36', languages:['en'], plugins:[1] },configurable:true});
st.location = { href: 'https://meowtv.ru/', hostname:'meowtv.ru', protocol:'https:' };
st.performance = st.performance || { now(){ return Date.now(); } };
st.localStorage = { getItem(){return null;}, setItem(){}, removeItem(){} };
st.screen = { width: 1920, height: 1080 };
st.setInterval = () => 1; st.clearInterval = () => {}; st.requestAnimationFrame = () => 1;
const log = (...a)=>console.log(...a);
log('importing chunks');
const mods = [];
for (const f of ['./s-k0-BSUFeke4.js','./s-k1-fMuRteCM.js','./s-k2-DP0Bhe2q.js','./s-k3-CyNo2y3z.js','./s-p.js']) {
  const t0=Date.now(); const m = await import(f); log('imported', f, Object.keys(m), Date.now()-t0);
  mods.push(m);
}
const [m0,m1,m2,m3,mp] = mods;
const p0=m0.p,p1=m1.p,p2=m2.p,p3=m3.p, ctB64=mp.C, ctrB64=mp.V;
console.log('lens', p0&&p0.length, p1&&p1.length, p2&&p2.length, p3&&p3.length, 'C', ctB64&&ctB64.length, 'V', ctrB64&&ctrB64.length);
const dec = (b64) => Uint8Array.from(Buffer.from(b64, 'base64'));
const keyMat = new Uint8Array(32); let off=0; for (const f of [p0,p1,p2,p3].map(dec)){ keyMat.set(f,off); off+=f.length; }
const types = 'objectobjectstringfunction';
const ih = new Uint8Array(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(types)));
const key = new Uint8Array(32); for (let i=0;i<32;i++) key[i] = keyMat[i] ^ ih[i];
const k = await webcrypto.subtle.importKey('raw', key.buffer, {name:'AES-CTR'}, false, ['decrypt']);
const plain = await webcrypto.subtle.decrypt({name:'AES-CTR', counter: dec(ctrB64).buffer, length: 64}, k, dec(ctB64).buffer);
const wasmBytes = new Uint8Array(plain);
log('wasm', wasmBytes.length, Buffer.from(wasmBytes.slice(0,4)).toString('hex'));
const mod = await WebAssembly.compile(wasmBytes);
const inst = await WebAssembly.instantiate(mod, { env: { abort(){ throw new Error('wasm abort'); } }, builtins:{} });
const ex = inst.exports; log('exports', Object.keys(ex));
function l(o){ if(o==null) return 0; const c=o.length; const m=ex.__new(c<<1,2)>>>0; const g=new Uint16Array(ex.memory.buffer); for(let p=0;p<c;++p) g[(m>>>1)+p]=o.charCodeAt(p); return m; }
function s(o){ if(!o) return null; const c=o+new Uint32Array(ex.memory.buffer)[o-4>>>2]>>>1; const m=new Uint16Array(ex.memory.buffer); let g=o>>>1,p=''; for(;c-g>1024;) p+=String.fromCharCode(...m.subarray(g,g+=1024)); return p+String.fromCharCode(...m.subarray(g,c)); }
const payload = JSON.parse(fs.readFileSync('meow-payload.json','utf8'));
log('payload', Object.keys(payload), payload.n);
const n=l(String(payload.n)); const d=l(String(payload.d));
const res = s(ex.deobfuscate(n,d)>>>0);
log('decrypted:', res);
