import fs from 'node:fs';
import crypto from 'node:crypto';
import { webcrypto } from 'node:crypto';
const st = globalThis;
// stub browser globals for chunk modules
st.window = st; st.self = st; st.document = { createElement(){ return {}; }, head:{appendChild(){}}, querySelector(){return null;}, getElementsByTagName(){return [];}, addEventListener(){} };
Object.defineProperty(st,'navigator',{value:{ userAgent: 'Mozilla/5.0', languages:['en'], plugins:[1] },configurable:true});
st.location = { href: 'https://meowtv.ru/', hostname:'meowtv.ru' };
st.performance = st.performance || { now(){ return Date.now(); } };
st.localStorage = { getItem(){return null;}, setItem(){}, removeItem(){} };
import { p as p0 } from './s-k0-BSUFeke4.js';
import { p as p1 } from './s-k1-fMuRteCM.js';
import { p as p2 } from './s-k2-DP0Bhe2q.js';
import { p as p3 } from './s-k3-CyNo2y3z.js';
import { C as ctB64, V as ctrB64 } from './s-p.js';
console.log('p lengths', p0.length, p1.length, p2.length, p3.length, 'C', ctB64.length, 'V', ctrB64.length);
const dec = (b64) => Uint8Array.from(Buffer.from(b64, 'base64'));
const keyMat = new Uint8Array(32); const parts = [p0,p1,p2,p3].map(dec); let off=0; for (const f of parts){ keyMat.set(f,off); off+=f.length; }
const types = 'objectobjectstringfunction';
const ih = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(types));
const key = new Uint8Array(32); for (let i=0;i<32;i++) key[i] = keyMat[i] ^ new Uint8Array(ih)[i];
const ct = dec(ctB64), ctr = dec(ctrB64);
const k = await webcrypto.subtle.importKey('raw', key.buffer, {name:'AES-CTR'}, false, ['decrypt']);
const plain = await webcrypto.subtle.decrypt({name:'AES-CTR', counter: ctr.buffer, length: 64}, k, ct.buffer);
const wasmBytes = new Uint8Array(plain);
console.log('wasm bytes', wasmBytes.length, 'magic', Buffer.from(wasmBytes.slice(0,4)).toString('hex'));
const mod = await WebAssembly.compile(wasmBytes);
const inst = await WebAssembly.instantiate(mod, { env: { abort(){ throw new Error('wasm abort'); } }, builtins:{}});
// test __new / deobfuscate
const ex = inst.exports;
console.log('exports', Object.keys(ex));
function l(o){ if(o==null) return 0; const c=o.length; const m=ex.__new(c<<1,2)>>>0; const g=new Uint16Array(ex.memory.buffer); for(let p=0;p<c;++p) g[(m>>>1)+p]=o.charCodeAt(p); return m; }
function s(o){ if(!o) return null; const c=o+new Uint32Array(ex.memory.buffer)[o-4>>>2]>>>1; const m=new Uint16Array(ex.memory.buffer); let g=o>>>1,p=''; for(;c-g>1024;) p+=String.fromCharCode(...m.subarray(g,g+=1024)); return p+String.fromCharCode(...m.subarray(g,c)); }
const payload = JSON.parse(fs.readFileSync('meow-payload.json','utf8'));
console.log('payload keys', Object.keys(payload));
const n=l(String(payload.n)); const d=l(String(payload.d));
const res = s(ex.deobfuscate(n,d)>>>0);
console.log('decrypted:', res);
