// Full live audit: search -> meta -> episodes -> stream -> real HTTP probe.
// Usage: node scratchpad/audit.mjs <modDir> [query]
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const name = process.argv[2];
const queryArg = process.argv[3] || '';
const root = process.cwd();
const modDir = path.join(root, 'mods', name);
const code = fs.readFileSync(path.join(modDir, 'index.js'), 'utf8');
const meta = JSON.parse(fs.readFileSync(path.join(modDir, 'module.json'), 'utf8'));
const streamHeaders = (meta.config && meta.config.streamHeaders) || {};

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

async function rawFetch(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || 25000);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal, redirect: opts.redirect || 'follow' });
    const buf = Buffer.from(await res.arrayBuffer());
    let text = buf.toString('utf8');
    if (text.length > 2500000) text = text.slice(0, 2500000);
    return { status: res.status, text, headers: Object.fromEntries(res.headers.entries()), finalUrl: res.url, ok: res.ok };
  } catch (e) {
    return { status: 0, text: '', headers: {}, finalUrl: url, ok: false, error: String(e && e.message || e) };
  } finally { clearTimeout(timer); }
}
function wrap(r) {
  return { status: r.status, ok: r.ok, headers: r.headers || {}, finalUrl: r.finalUrl, bodyDropped: false,
    bodyBytes: (r.text || '').length, body: r.text, text: async () => r.text || '',
    json: async () => JSON.parse(r.text || 'null') };
}
const sandbox = {
  console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
  fetch: async (url, opts = {}) => wrap(await rawFetch(url, opts)),
  fetchv2: async (url, hdrs, method, body, opts = {}) => wrap(await rawFetch(url, { method: method || 'GET', headers: hdrs || {}, body: body == null ? undefined : body })),
  URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa, setTimeout, clearTimeout, setInterval, clearInterval,
  AbortController, AbortSignal, crypto: globalThis.crypto, Response, Request, Headers,
};
sandbox.globalThis = sandbox; sandbox.self = sandbox;
const ctx = vm.createContext(sandbox);

function withTimeout(p, ms, label) {
  return Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout in ' + label)), ms))]);
}
function clip(v, n) { return String(v == null ? '' : v).slice(0, n || 200); }
function probeHeaders(extra) {
  const h = { 'User-Agent': UA, ...streamHeaders };
  for (const [k, v] of Object.entries(extra || {})) if (v != null) h[k] = String(v);
  if (!h.Referer && h.referer) h.Referer = h.referer;
  return h;
}
async function probe(url, headers) {
  if (!url) return { status: 0, error: 'no url' };
  const r = await rawFetch(url, { headers: probeHeaders(headers), method: 'GET', timeoutMs: 20000 });
  const ct = r.headers['content-type'] || '';
  const len = Number(r.headers['content-length'] || 0) || 0;
  const cr = r.headers['content-range'] || '';
  const total = cr ? Number((cr.match(/\/(\d+)$/) || [])[1] || 0) : len;
  return { status: r.status, contentType: ct, sizeBytes: total || null, contentRange: cr || undefined, bytesRead: (r.text || '').length, url: clip(url, 150) };
}
async function probeHls(url, headers) {
  const r = await rawFetch(url, { headers: probeHeaders(headers), method: 'GET', timeoutMs: 20000 });
  const text = r.text || '';
  const ct = r.headers['content-type'] || '';
  const isMaster = /#EXT-X-STREAM-INF/.test(text);
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  let variantUrl = '';
  if (isMaster) {
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
        for (let j = i + 1; j < lines.length; j += 1) {
          if (lines[j] && !lines[j].startsWith('#')) { variantUrl = new URL(lines[j], url).href; break; }
        }
        if (variantUrl) break;
      }
    }
  }
  const target = variantUrl || url;
  let mediaText = text;
  if (variantUrl) {
    const vr = await rawFetch(variantUrl, { headers: probeHeaders(headers), method: 'GET', timeoutMs: 20000 });
    mediaText = vr.text || '';
  }
  const mlines = mediaText.split(/\r?\n/).map((l) => l.trim());
  let seg = '', dur = 0, segCount = 0;
  for (let i = 0; i < mlines.length; i += 1) {
    if (mlines[i].startsWith('#EXTINF:')) { dur = parseFloat(mlines[i].slice(8)) || 0; continue; }
    if (mlines[i] && !mlines[i].startsWith('#')) {
      segCount += 1;
      if (!seg) seg = new URL(mlines[i], target).href;
    }
  }
  const segProbe = seg ? await probe(seg, headers) : { status: 0 };
  return {
    status: r.status, contentType: ct, isHls: /mpegurl/i.test(ct + ' ' + text.slice(0, 20)) || text.includes('#EXTM3U'),
    isMaster: isMaster, variants: isMaster ? lines.filter((l) => l.startsWith('#EXT-X-STREAM-INF')).length : 1,
    segmentCount: segCount, firstSegmentDuration: dur || null,
    firstSegment: { status: segProbe.status, contentType: segProbe.contentType, sizeBytes: segProbe.sizeBytes },
    live: /#EXT-X-ENDLIST/.test(mediaText) ? false : true,
  };
}

(async () => {
  const out = { module: name, id: meta.id, version: meta.moduleVersion || meta.version, query: queryArg, steps: {} };
  try { vm.runInContext(code, ctx, { timeout: 8000 }); }
  catch (e) { out.ok = false; out.error = 'load: ' + clip(e && e.message || e); console.log(JSON.stringify(out)); process.exit(0); }

  // 1. home item from own catalogue
  let homeItem = null, homeSections = 0;
  if (typeof sandbox.discoveryHome === 'function') {
    try {
      const home = await withTimeout(sandbox.discoveryHome(), 30000, 'home');
      const sections = (home && home.sections) || [];
      homeSections = sections.length;
      for (const s of sections) { if (s && Array.isArray(s.items) && s.items.length) { homeItem = s.items[0]; break; } }
      out.steps.home = { status: 'ok', sections: homeSections, first: homeItem ? clip(homeItem.title || homeItem.name, 120) : '' };
    } catch (e) { out.steps.home = { status: 'error', error: clip(e && e.message || e) }; }
  } else out.steps.home = { status: 'missing' };

  // 2. search
  const query = queryArg || (homeItem && (homeItem.title || homeItem.name)) || 'Continuum';
  const cleanQuery = String(query).replace(/\s*\(\s*(19|20)\d{2}\s*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  let items = [];
  if (typeof sandbox.searchResults === 'function') {
    try {
      const r = await withTimeout(sandbox.searchResults(cleanQuery), 30000, 'search');
      items = Array.isArray(r) ? r : [];
      out.steps.search = { status: 'ok', query: cleanQuery, count: items.length, first: items[0] ? clip(items[0].title || items[0].name, 120) : '' };
    } catch (e) { out.steps.search = { status: 'error', query: cleanQuery, error: clip(e && e.message || e) }; }
  } else out.steps.search = { status: 'missing' };

  // 3. choose target: prefer a search result that looks like the query, else home item, else first result
  let target = items.find((x) => x && new RegExp(cleanQuery.split(/\s+/).slice(0, 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*'), 'i').test(String(x.title || x.name || ''))) || items[0] || homeItem;
  if (!target) { out.ok = false; out.reason = 'no catalogue/search item'; out.steps.target = null; console.log(JSON.stringify(out)); process.exit(0); }
  out.steps.target = { title: clip(target.title || target.name, 140), href: clip(target.href || target.id || target.link, 200), type: target.type || target.mediaType || '', year: target.year || '' };

  // 4. details
  let details = null;
  const targetHref = target.href || target.id || target.link || '';
  if (typeof sandbox.extractDetails === 'function' && targetHref) {
    try {
      details = await withTimeout(sandbox.extractDetails(targetHref), 30000, 'details');
      out.steps.meta = { status: 'ok', title: clip(details && (details.title || details.name), 140), type: details && (details.type || details.mediaType), year: details && details.year };
    } catch (e) { out.steps.meta = { status: 'error', error: clip(e && e.message || e) }; }
  } else out.steps.meta = { status: 'missing' };

  // 5. episodes
  let episodeHref = targetHref;
  let episodes = [];
  const epSource = (details && (details.href || details.id)) || targetHref;
  if (typeof sandbox.extractEpisodes === 'function' && epSource) {
    try {
      const eps = await withTimeout(sandbox.extractEpisodes(epSource), 40000, 'episodes');
      episodes = Array.isArray(eps) ? eps : [];
      out.steps.episodes = { status: 'ok', count: episodes.length, first: episodes[0] ? clip(episodes[0].title || episodes[0].name, 120) : '' };
      if (episodes.length) episodeHref = episodes[0].href || episodes[0].id || episodes[0].link || epSource;
    } catch (e) { out.steps.episodes = { status: 'error', error: clip(e && e.message || e) }; }
  } else out.steps.episodes = { status: 'missing' };
  out.steps.playRef = clip(episodeHref, 200);

  // 6. stream
  let streamResult = null;
  if (typeof sandbox.extractStreamUrl === 'function') {
    try {
      streamResult = await withTimeout(sandbox.extractStreamUrl(episodeHref), 50000, 'stream');
      const list = (streamResult && (streamResult.streams || streamResult.qualities)) || (streamResult && streamResult.servers) || [];
      const primary = (streamResult && streamResult.url) || (list[0] && (list[0].url || list[0].link)) || '';
      out.steps.stream = {
        status: 'ok', count: Array.isArray(list) ? list.length : (primary ? 1 : 0),
        primaryUrl: clip(primary, 160), quality: (list[0] && (list[0].quality || list[0].label)) || (streamResult && streamResult.quality) || '',
        headers: (list[0] && list[0].headers) || (streamResult && streamResult.headers) || {},
        error: streamResult && streamResult.error && streamResult.error.message ? clip(streamResult.error.message, 160) : undefined,
        urls: Array.isArray(list) ? list.slice(0, 12).map((s) => ({ url: s.url || s.link || '', quality: s.quality || s.label || '', type: s.type || s.streamType || '', headers: s.headers || {}, server: s.server || s.name || '', size: s.size || '' })) : [],
      };
      out.steps.stream.headers = undefined;
      if (primary) {
        const isHls = /\.m3u8(\?|#|$)/i.test(primary) || /^hls$/i.test(String((list[0] && (list[0].type || list[0].streamType)) || ''));
        const hdrs = (list[0] && list[0].headers) || (streamResult && streamResult.headers) || {};
        out.steps.probe = isHls ? await probeHls(primary, hdrs) : await probe(primary, hdrs);
        // download link: first non-HLS direct file in the list (even if primary is HLS), else primary
        let dl = null;
        for (const s of (Array.isArray(list) ? list : [])) {
          const u = s.url || s.link || '';
          if (u && !/\.m3u8(\?|#|$)/i.test(u) && !/^hls$/i.test(String(s.type || s.streamType || ''))) { dl = s; break; }
        }
        if (dl) {
          const dh = dl.headers || {};
          out.steps.download = { kind: 'direct', quality: dl.quality || dl.label || '', server: dl.server || dl.name || '', url: clip(dl.url || dl.link, 150), sizeLabel: dl.size || '', ...(await probe(dl.url || dl.link, dh)) };
        } else {
          out.steps.download = { kind: 'hls', quality: (list[0] && (list[0].quality || list[0].label)) || (streamResult && streamResult.quality) || '', url: clip(primary, 150), ...out.steps.probe };
        }
      }
      if (streamResult && streamResult.error && !primary) out.steps.stream.status = 'error';
    } catch (e) { out.steps.stream = { status: 'error', error: clip(e && e.message || e) }; }
  } else out.steps.stream = { status: 'missing' };

  const s = out.steps;
  const pass = s.search && s.search.status === 'ok' && s.meta && s.meta.status === 'ok' && s.stream && s.stream.status === 'ok' && s.probe && s.probe.status >= 200 && s.probe.status < 400;
  out.ok = !!pass;
  if (!pass) out.reason = [
    s.search && s.search.status !== 'ok' ? 'search ' + s.search.status : '',
    s.meta && s.meta.status !== 'ok' ? 'meta ' + s.meta.status : '',
    s.episodes && s.episodes.status === 'error' ? 'episodes error' : '',
    s.stream && s.stream.status !== 'ok' ? 'stream ' + s.stream.status + (s.stream.error ? ' (' + s.stream.error + ')' : '') : '',
    s.probe && !(s.probe.status >= 200 && s.probe.status < 400) ? 'probe HTTP ' + s.probe.status : '',
  ].filter(Boolean).join('; ') || 'unknown';
  console.log(JSON.stringify(out));
  process.exit(0);
})();
