// Home rows audit: loads a module, calls discoveryHome, prints rows + source.
// Usage: node scratchpad/home-audit.mjs <modDir> [outJson]
//        node scratchpad/home-audit.mjs --all [outJson]
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const root = process.cwd();
const args = process.argv.slice(2);
const all = args[0] === '--all';
const outFile = all ? (args[1] || 'scratchpad/home-audit.json') : (args[1] || '');
const one = all ? '' : args[0];

const repo = JSON.parse(fs.readFileSync(path.join(root, 'repository.json'), 'utf8'));
const mods = repo.modules.map((m) => m.moduleId);
const dirFor = {
  'alpha-movies': 'alphamovies', 'anikoto-v4': 'anikoto', 'anime-sama-v1': 'animesama',
  'animeav1-v1': 'animeav1', 'animeheaven-v2-1': 'animeheaven', 'animeworld-v1': 'animeworld',
  'castletv-v1': 'castle', 'dw-live-v1': 'dwlive', 'documentaryarea-v1': 'documentaryarea',
  'dramacool-v1': 'dramacool', 'dramafun-v3': 'dramafun', 'justanime-v1': 'justanime',
  'meowtv-v1': 'meowtv', 'moviedb-wiki-v1': 'moviedb', 'moviezz-v1': 'moviezz',
  'movy-v1': 'movy', 'plaviohd-v1': 'plaviohd', 'public-sports-live-v1': 'publicsports',
  'public-tv-live-v1': 'publictv', 'rareanimes-v1': 'rareanimes', 'raptor-v1': 'raptor',
  'shahiid-v1': 'shahiid', 'toontales-v1': 'toontales', 'tubi-v1': 'tubi',
  'world-tv-live-v1': 'worldtv', 'xstream-v1': 'xstream', 'yastream-v1': 'yastream',
};

const TMDB_HOSTS = /(^|\.)(themoviedb\.org|wecollege\.net)$/i;

async function rawFetch(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || 25000);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal, redirect: opts.redirect || 'follow' });
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, text: buf.toString('utf8'), headers: Object.fromEntries(res.headers.entries()), finalUrl: res.url, ok: res.ok };
  } catch (e) {
    return { status: 0, text: '', headers: {}, finalUrl: url, ok: false, error: String(e && e.message || e) };
  } finally { clearTimeout(timer); }
}
function wrap(r) {
  return { status: r.status, ok: r.ok, headers: r.headers || {}, finalUrl: r.finalUrl, bodyDropped: false,
    bodyBytes: (r.text || '').length, body: r.text, text: async () => r.text || '', json: async () => JSON.parse(r.text || 'null') };
}

function clip(v, n) { return String(v == null ? '' : v).slice(0, n || 120); }
function hostOf(u) { try { return new URL(u).host.toLowerCase(); } catch (_) { return ''; } }

async function audit(modId) {
  const dir = dirFor[modId] || modId;
  const modDir = path.join(root, 'mods', dir);
  const result = { moduleId: modId, dir, rows: [], rowCount: 0, source: 'empty', hosts: [], error: '', hasFunction: false, firstRowTitle: '', firstTitles: [] };
  if (!fs.existsSync(path.join(modDir, 'index.js'))) { result.error = 'missing module folder'; return result; }
  const code = fs.readFileSync(path.join(modDir, 'index.js'), 'utf8');
  const hosts = [];
  const logs = [];
  const sandbox = {
    console: { log(m) { logs.push(String(m)); }, warn() {}, error() {}, info() {}, debug() {} },
    fetch: async (url, opts = {}) => { const h = hostOf(url); if (h) hosts.push(h); return wrap(await rawFetch(url, opts)); },
    fetchv2: async (url, hdrs, method, body) => { const h = hostOf(url); if (h) hosts.push(h); return wrap(await rawFetch(url, { method: method || 'GET', headers: hdrs || {}, body: body == null ? undefined : body })); },
    URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa, setTimeout, clearTimeout, setInterval, clearInterval,
    AbortController, AbortSignal, crypto: globalThis.crypto, Response, Request, Headers,
  };
  sandbox.globalThis = sandbox; sandbox.self = sandbox;
  const ctx = vm.createContext(sandbox);
  try { vm.runInContext(code, ctx, { timeout: 10000 }); }
  catch (e) { result.error = 'load: ' + clip(e && e.message || e, 200); return result; }
  const fn = sandbox.discoveryHome || sandbox.getHomeContent;
  if (typeof fn !== 'function') { result.error = 'no discoveryHome'; result.hosts = [...new Set(hosts)]; return result; }
  result.hasFunction = true;
  let home = null;
  try {
    home = await Promise.race([
      fn(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout 45s in discoveryHome')), 45000)),
    ]);
  } catch (e) { result.error = 'discoveryHome: ' + clip(e && e.message || e, 200); result.hosts = [...new Set(hosts)]; return result; }
  const sections = Array.isArray(home) ? [{ title: 'Home', items: home }] : ((home && Array.isArray(home.sections)) ? home.sections : []);
  result.rows = sections.map((s) => ({
    title: clip(s && s.title || s && s.id || '', 100),
    id: s && s.id,
    count: Array.isArray(s && s.items) ? s.items.length : 0,
    first5: (Array.isArray(s && s.items) ? s.items : []).slice(0, 5).map((it) => clip(it && (it.title || it.name || it.href), 100)),
    url: clip(s && s.url || '', 160),
  }));
  result.rowCount = result.rows.length;
  result.firstRowTitle = result.rows[0] ? result.rows[0].title : '';
  result.firstTitles = result.rows[0] ? result.rows[0].first5 : [];
  result.hosts = [...new Set(hosts)];
  const tmdbHit = result.hosts.some((h) => TMDB_HOSTS.test(h));
  const nonTmdb = result.hosts.filter((h) => !TMDB_HOSTS.test(h));
  const rowUrls = sections.map((s) => hostOf(s && s.url || '')).filter(Boolean).filter((h) => !TMDB_HOSTS.test(h));
  if (!sections.some((s) => Array.isArray(s && s.items) && s.items.length)) result.source = 'empty';
  else if (tmdbHit && !nonTmdb.length && !rowUrls.length) result.source = 'TMDB';
  else if (tmdbHit && !rowUrls.length && nonTmdb.length === 0) result.source = 'TMDB';
  else result.source = 'site';
  result.tmdbHit = tmdbHit;
  result.logs = logs.slice(-8).map((l) => clip(l, 160));
  return result;
}

(async () => {
  const ids = all ? mods : [one];
  const allResults = [];
  for (const id of ids) {
    const r = await audit(id);
    allResults.push(r);
    console.log('\n=== ' + r.moduleId + ' (' + r.dir + ') ===');
    console.log('source=' + r.source + ' rows=' + r.rowCount + (r.error ? ' error=' + r.error : '') + ' hosts=' + r.hosts.join(','));
    for (const row of r.rows) {
      console.log('  ROW "' + row.title + '" (' + row.count + '): ' + row.first5.join(' | '));
    }
  }
  const data = all ? allResults : allResults[0];
  if (outFile) { fs.writeFileSync(outFile, JSON.stringify(data, null, 1)); console.log('\nwrote ' + outFile); }
  process.exit(0);
})();
