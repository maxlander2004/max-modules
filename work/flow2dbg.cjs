// Full flow test for one module zip:
//   node work/flow2.cjs <zipname> <movie|tv> "<query>"
// Prints search -> details -> episodes -> stream sources -> probes for every source.
const fs = require('fs'), vm = require('vm'), path = require('path'), cp = require('child_process');
const zip = process.argv[2], mode = process.argv[3] || 'movie', q = process.argv[4] || 'Inception';
const root = path.join(__dirname, '..');
const isZip = zip.endsWith('.zip');
let dir;
if (isZip) {
  dir = path.join(__dirname, 'scan2', path.basename(zip, '.zip'));
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    cp.execFileSync('unzip', ['-o', '-q', path.join(root, 'synthetiq', 'modules', zip), '-d', dir]);
  }
} else dir = zip;
const code = fs.readFileSync(path.join(dir, 'index.js'), 'utf8');
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8'));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

async function raw(url, headers, method, body, opts = {}) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), opts.timeout || 25000);
  try {
    const r = await fetch(url, { method: method || 'GET', headers: headers || {}, body: body || undefined, signal: c.signal, redirect: opts.redirect || 'follow' });
    const txt = opts.cap ? Buffer.from(await r.arrayBuffer()).toString('utf8') : await r.text();
    return { status: r.status, ok: r.ok, headers: Object.fromEntries(r.headers), text: txt, finalUrl: r.url };
  } catch (e) { return { status: 0, text: '', headers: {}, finalUrl: url, ok: false, err: String(e && e.message || e) }; }
  finally { clearTimeout(t); }
}
const wrap = (r) => ({
  status: r.status, ok: r.ok, headers: r.headers, finalUrl: r.finalUrl, bodyDropped: false, bodyBytes: r.text.length, body: r.text,
  text: async () => r.text, json: async () => JSON.parse(r.text),
});
const sb = {
  console: { log: (...a)=>console.log('[MOD]',...a), warn:(...a)=>console.log('[MOD-W]',...a), error:(...a)=>console.log('[MOD-E]',...a) },
  fetch: async (u, o = {}) => wrap(await raw(u, o.headers, o.method, o.body, { redirect: o.redirect })),
  fetchv2: async (u, h, m, b, o = {}) => wrap(await raw(u, h, m, b, { redirect: o.followRedirects === false ? 'manual' : 'follow' })),
  URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa, setTimeout, clearTimeout, setInterval, clearInterval,
  AbortController, AbortSignal, crypto: globalThis.crypto, Response, Request, Headers,
};
sb.globalThis = sb; sb.self = sb;
const ctx = vm.createContext(sb);
sb.__GJ_DBG=[];
ctx.globalThis.__GJ_DBG=sb.__GJ_DBG;
const out = { id: meta.id, name: meta.name, version: meta.moduleVersion, mode, q };
const tmo = (p, ms, l) => Promise.race([Promise.resolve(p), new Promise((_, r) => setTimeout(() => r(new Error('timeout ' + l)), ms))]);
function errText(e) { return String(e && e.message || e).slice(0, 180); }

async function probeSource(src, label) {
  const url = src.url; const hdr = Object.assign({}, src.headers || {});
  // full request, small cap, no Range
  const plain = await raw(url, hdr, 'GET', null, { timeout: 20000 });
  const res = { url: String(url).slice(0, 140), host: (() => { try { return new URL(url).host; } catch (e) { return ''; } })(),
    type: src.streamType || src.type || '', label: src.label || src.quality || label || '', quality: src.quality || '', height: src.height || null,
    plainStatus: plain.status, ctype: (plain.headers['content-type'] || '').split(';')[0], acceptRanges: plain.headers['accept-ranges'] || '', len: plain.text.length };
  const isPlaylist = /mpegurl/i.test(res.ctype) || /^#EXTM3U/.test(plain.text);
  res.kind = isPlaylist ? (/^#EXTM3U[\s\S]*#EXT-X-STREAM-INF/.test(plain.text.slice(0, 20000)) ? 'hls-master' : 'hls-media') : (/video\//i.test(res.ctype) ? 'progressive' : 'other');
  if (isPlaylist) {
    const variants = [...plain.text.matchAll(/#EXT-X-STREAM-INF:([^\n]*)\n([^\n#][^\n]*)/g)].map((m) => {
      const rm = m[1].match(/RESOLUTION=(\d+)x(\d+)/); return { h: rm ? Number(rm[2]) : null, bw: (m[1].match(/BANDWIDTH=(\d+)/) || [])[1] || '', url: m[2].trim() };
    });
    res.variants = variants.map((v) => ({ h: v.h, bw: v.bw }));
    if (variants.length) {
      const v0 = variants.slice().sort((a, b) => (b.h || 0) - (a.h || 0))[0];
      const vu = new URL(v0.url, url).toString();
      const vr = await raw(vu, hdr, 'GET', null, { timeout: 20000 });
      res.variantProbe = { h: v0.h, status: vr.status, ctype: (vr.headers['content-type'] || '').split(';')[0], head: vr.text.slice(0, 20).replace(/\n/g, '\\n'), segments: (vr.text.match(/\.ts|\.m4s|\.mp4/g) || []).length };
    }
  }
  // Range request
  const rr = await raw(url, Object.assign({ Range: 'bytes=0-1023' }, hdr), 'GET', null, { timeout: 20000, cap: true });
  res.range = { status: rr.status, contentRange: (rr.headers['content-range'] || '').slice(0, 40), len: Buffer.byteLength(rr.text) };
  // token / expiry hints
  try {
    const u = new URL(url); const params = [...u.searchParams.keys()];
    res.params = params;
    const exp = u.searchParams.get('expires') || u.searchParams.get('exp') || u.searchParams.get('e') || u.searchParams.get('s');
    if (exp && /^\d+$/.test(exp) && exp.length >= 9) { const expSec = Number(exp) < 1e12 ? Number(exp) : Number(exp) / 1000; res.expiresInSec = Math.round(expSec - Date.now() / 1000); }
    const m = u.pathname.match(/\/(\d{9,12})\//); if (m) { const expSec = Number(m[1]) < 1e12 ? Number(m[1]) : Number(m[1]) / 1000; res.expiresInSec = Math.round(expSec - Date.now() / 1000); }
  } catch (e) {}
  return res;
}

(async () => {
  try {
    vm.runInContext(code, ctx, { timeout: 8000 });
    if (sb.discoveryHome) {
      try { const h = await tmo(sb.discoveryHome(), 30000, 'home'); out.home = Array.isArray(h) ? h.length : (h && h.sections ? h.sections.length : 1); } catch (e) { out.homeErr = errText(e); }
    }
    const s = await tmo(sb.searchResults(q), 35000, 'search');
    out.searchCount = Array.isArray(s) ? s.length : 0;
    out.top = (s || []).slice(0, 3).map((x) => String(x && (x.title || x.name) || '').slice(0, 60));
    if (!out.searchCount) { console.log(JSON.stringify(out)); process.exit(0); }
    const href = s[0].href || s[0].url || s[0].id || s[0];
    out.pick = String(s[0].title || s[0].name || href).slice(0, 70);
    let d;
    try { d = await tmo(sb.extractDetails(href), 35000, 'details'); out.details = !!d; } catch (e) { out.detailsErr = errText(e); console.log(JSON.stringify(out)); process.exit(0); }
    const dhref = (d && (d.href || d.id || d.url)) || href;
    let e;
    try { e = await tmo(sb.extractEpisodes(dhref), 35000, 'episodes'); } catch (e2) { out.episodesErr = errText(e2); }
    let eps = Array.isArray(e) ? e : (e && e.episodes) || [];
    console.log('FLOW2DBG dhref=',dhref,'epsLen=',eps.length,'rawType=',typeof e);
    out.episodeCount = eps.length;
    if (mode === 'tv') {
      out.ep1 = eps[0] ? String(eps[0].title || eps[0].name || '').slice(0, 70) : '';
      out.epPick = eps[0] ? (typeof eps[0] === 'string' ? eps[0] : (eps[0].href || eps[0].url || eps[0].id)) : null;
    }
    const ehref = mode === 'tv' ? ((eps[0] && (eps[0].href || eps[0].url || eps[0].id)) || dhref) : (eps[0] ? (typeof eps[0] === 'string' ? eps[0] : (eps[0].href || eps[0].url || eps[0].id)) : dhref);
    if (mode === 'movie') out.pick2 = eps.length ? String(eps[0].title || eps[0].name || '').slice(0, 40) : '(direct)';
    let st;
    try { st = await tmo(sb.extractStreamUrl(ehref), 60000, 'stream'); } catch (e3) { out.streamErr = errText(e3); console.log(JSON.stringify(out)); process.exit(0); }
    out.streamErrMsg = st && st.error && (st.error.message || st.error);
    const list = Array.isArray(st) ? st : (st && Array.isArray(st.streams) && st.streams.length && typeof st.streams[0] === 'object' ? st.streams : (st && typeof st.url === 'string' ? [st] : []));
    out.sourceCount = list.length;
    out.sourceLabels = list.map((x) => x.label || x.quality || x.serverName || x.server || '');
    // Deduplicate by URL for probing (keep labels)
    const seen = new Map();
    for (const src of list) { if (!src || !src.url) continue; if (!seen.has(src.url)) seen.set(src.url, src); }
    out.sources = [];
    let n = 0;
    for (const src of seen.values()) { if (n++ >= 8) break; out.sources.push(await probeSource(src, '')); }
  } catch (err) { out.error = errText(err); }
  out.__dbg=sb.__GJ_DBG;
  console.log(JSON.stringify(out));
  process.exit(0);
})();
