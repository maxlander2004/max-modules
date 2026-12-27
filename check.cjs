// Health check: load one module's index.js in a sandbox and call its public functions.
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const name = process.argv[2];
const dir = path.join(__dirname, 'mods', name);
const code = fs.readFileSync(path.join(dir, 'index.js'), 'utf8');
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8'));

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

async function rawFetch(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal, redirect: opts.redirect || 'follow' });
    const buf = await res.arrayBuffer();
    let text = Buffer.from(buf).toString('utf8');
    if (text.length > 2500000) text = text.slice(0, 2500000);
    return { status: res.status, text, headers: res.headers, finalUrl: res.url, ok: res.ok };
  } catch (e) {
    return { status: 0, text: '', headers: {}, finalUrl: url, ok: false, error: String(e && e.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

function wrapResponse(r) {
  return {
    status: r.status,
    ok: r.ok,
    headers: r.headers || {},
    finalUrl: r.finalUrl,
    bodyDropped: false,
    bodyBytes: (r.text || '').length,
    text: async () => r.text || '',
    json: async () => JSON.parse(r.text || 'null'),
    body: r.text || '',
  };
}

const sandbox = {
  console: { log: () => {}, warn: () => {}, error: () => {}, info: () => {}, debug: () => {} },
  fetch: async (url, opts = {}) => wrapResponse(await rawFetch(url, opts)),
  fetchv2: async (url, hdrs, method, body, opts = {}) =>
    wrapResponse(await rawFetch(url, { method: method || 'GET', headers: hdrs || {}, body: body || undefined, redirect: opts.followRedirects === false ? 'manual' : 'follow' })),
  URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa, setTimeout, clearTimeout, setInterval, clearInterval,
  AbortController, AbortSignal, crypto: globalThis.crypto, Response, Request, Headers,
};
sandbox.globalThis = sandbox;
sandbox.self = sandbox;
const ctx = vm.createContext(sandbox);

function withTimeout(p, ms, label) {
  return Promise.race([
    Promise.resolve(p),
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + ms + 'ms in ' + label)), ms)),
  ]);
}

function pick(result) {
  if (Array.isArray(result)) return { count: result.length, sample: result.slice(0, 2).map(x => (x && (x.title || x.name || x.href || x.url)) || String(x).slice(0, 60)) };
  if (result && typeof result === 'object') {
    if (Array.isArray(result.items)) return { count: result.items.length, sample: result.items.slice(0, 2).map(x => x && (x.title || x.name)) };
    if (Array.isArray(result.sections)) return { count: result.sections.length, sections: result.sections.map(s => (s.title || s.id) + ':' + ((s.items || []).length)) };
    if (Array.isArray(result.episodes)) return { count: result.episodes.length };
    return { count: 1, keys: Object.keys(result).slice(0, 6) };
  }
  return { count: result ? 1 : 0, value: String(result).slice(0, 80) };
}

(async () => {
  const out = { name, id: meta.id, version: meta.moduleVersion, ok: true, checks: {} };
  try {
    vm.runInContext(code, ctx, { timeout: 8000 });
  } catch (e) {
    out.ok = false;
    out.loadError = String(e && e.message || e);
    console.log(JSON.stringify(out));
    return;
  }
  const jobs = [
    ['search', () => sandbox.searchResults && sandbox.searchResults('one piece')],
    ['home', () => sandbox.discoveryHome && sandbox.discoveryHome()],
  ];
  for (const [label, fn] of jobs) {
    if (!sandbox[label === 'search' ? 'searchResults' : 'discoveryHome']) { out.checks[label] = { missing: true }; continue; }
    try {
      const r = await withTimeout(fn(), 35000, label);
      out.checks[label] = { ok: true, ...pick(r) };
    } catch (e) {
      out.checks[label] = { ok: false, error: String(e && e.message || e).slice(0, 200) };
      out.ok = false;
    }
  }
  console.log(JSON.stringify(out));
  process.exit(0);
})();
