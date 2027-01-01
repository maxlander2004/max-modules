// List search results for a module from the local mods/<name>/index.js (live network).
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
const name = process.argv[2];
const q = process.argv[3] || 'Continuum (2012)';
const root = process.cwd();
const code = fs.readFileSync(path.join(root, 'mods', name, 'index.js'), 'utf8');
async function rawFetch(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal, redirect: opts.redirect || 'follow' });
    const text = await res.text();
    return { status: res.status, text, headers: res.headers, finalUrl: res.url, ok: res.ok };
  } catch (e) { return { status: 0, text: '', headers: {}, finalUrl: url, ok: false }; }
  finally { clearTimeout(t); }
}
const wrap = (r) => ({ status: r.status, ok: r.ok, headers: r.headers, finalUrl: r.finalUrl, bodyDropped: false, bodyBytes: (r.text || '').length, body: r.text, text: async () => r.text || '', json: async () => JSON.parse(r.text || 'null') });
const sandbox = { console: { log() {}, warn() {}, error() {}, info() {}, debug() {} }, fetch: async (u, o = {}) => wrap(await rawFetch(u, o)), fetchv2: async (u, h, m, b, o = {}) => wrap(await rawFetch(u, { method: m || 'GET', headers: h || {}, body: b || undefined })), URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa, setTimeout, clearTimeout, setInterval, clearInterval, AbortController, AbortSignal, crypto: globalThis.crypto, Response, Request, Headers };
sandbox.globalThis = sandbox; sandbox.self = sandbox;
const ctx = vm.createContext(sandbox);
vm.runInContext(code, ctx, { timeout: 8000 });
const res = await sandbox.searchResults(q);
console.log(JSON.stringify((res || []).map((x, i) => ({ i, title: x.title || x.name, year: x.year, type: x.type || x.mediaType, tmdbId: x.tmdbId, href: x.href })).slice(0, 25), null, 1));
process.exit(0);
