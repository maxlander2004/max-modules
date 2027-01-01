// Full live audit: search -> meta -> episodes -> stream -> DRM/size/HLS checks -> fallbacks.
// Usage: node scratchpad/audit-full.mjs <modDir> "<q1>|<q2>|<q3>" [outJson]
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const name = process.argv[2];
const queries = (process.argv[3] || 'Continuum (2012)').split('|').map((s) => s.trim()).filter(Boolean);
const outFile = process.argv[4] || '';
const root = process.cwd();
const modDir = path.join(root, 'mods', name);
const code = fs.readFileSync(path.join(modDir, 'index.js'), 'utf8');
const meta = JSON.parse(fs.readFileSync(path.join(modDir, 'module.json'), 'utf8'));
const streamHeaders = (meta.config && meta.config.streamHeaders) || {};
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const logs = [];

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
    bodyBytes: (r.text || '').length, body: r.text, text: async () => r.text || '',
    json: async () => JSON.parse(r.text || 'null') };
}
const sandbox = {
  console: { log(m) { logs.push(String(m)); }, warn() {}, error() {}, info() {}, debug() {} },
  fetch: async (url, opts = {}) => wrap(await rawFetch(url, opts)),
  fetchv2: async (url, hdrs, method, body) => wrap(await rawFetch(url, { method: method || 'GET', headers: hdrs || {}, body: body == null ? undefined : body })),
  URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa, setTimeout, clearTimeout, setInterval, clearInterval,
  AbortController, AbortSignal, crypto: globalThis.crypto, Response, Request, Headers,
};
sandbox.globalThis = sandbox; sandbox.self = sandbox;
const ctx = vm.createContext(sandbox);

function withTimeout(p, ms, label) {
  let t;
  return Promise.race([Promise.resolve(p), new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout in ' + label)), ms); })]).finally(() => clearTimeout(t));
}
function clip(v, n) { return String(v == null ? '' : v).slice(0, n || 200); }
function hostOf(u) { try { return new URL(u).host; } catch (_) { return ''; } }
function probeHeaders(extra) {
  const h = { 'User-Agent': UA, ...streamHeaders };
  for (const [k, v] of Object.entries(extra || {})) if (v != null) h[k] = String(v);
  if (!h.Referer && h.referer) h.Referer = h.referer;
  return h;
}
const DRM_RE = /(cenc|widevine|playready|fairplay|license|licence|\/drm\b|api\.cineruv|\.mpd(\?|$))/i;
const PROXY_RE = /(api\.cyneva\.space\/api\/v1\/proxy|hls-proxy|workers\.dev\/.*proxy|\/proxy\/hls\/|cineruv|api\.vidlove\.cc|vidzen\.fun\/api|vidpop\.stream|moviesapi\.to\/api)/i;
function isHlsUrl(url, s) {
  return /\.m3u8(\?|#|$)/i.test(url || '') || /^hls$/i.test(String((s && (s.type || s.streamType)) || '')) || (s && s.streamType === 'hls');
}

async function probeDirect(url, headers, fullCheck) {
  const H = probeHeaders(headers);
  const r = await rawFetch(url, { headers: fullCheck ? { ...H, Range: 'bytes=0-262143' } : { ...H, Range: 'bytes=0-1023' }, method: 'GET', timeoutMs: 25000 });
  const ct = r.headers['content-type'] || '';
  const cr = r.headers['content-range'] || '';
  let total = cr ? Number((cr.match(/\/(\d+)$/) || [])[1] || 0) : (Number(r.headers['content-length'] || 0) || 0);
  return {
    status: r.status, contentType: ct, sizeBytes: total || null, bytesRead: r.text.length,
    html: /text\/html/i.test(ct) || /^\s*<!doctype|<html/i.test(r.text.slice(0, 200)),
    video: /^video\//i.test(ct) || /octet-stream|application\/vnd\.apple\.mpegurl/i.test(ct),
    error: r.error,
  };
}
async function probeHls(url, headers) {
  const H = probeHeaders(headers);
  const r = await rawFetch(url, { headers: H, method: 'GET', timeoutMs: 25000 });
  const text = r.text || '';
  const ct = r.headers['content-type'] || '';
  if (r.status < 200 || r.status >= 400) return { status: r.status, contentType: ct, isHls: false, error: r.error || ('HTTP ' + r.status) };
  const isM3u8 = /#EXTM3U/i.test(text);
  if (!isM3u8) return { status: r.status, contentType: ct, isHls: false, html: /text\/html/i.test(ct), error: 'not m3u8' };
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  let variantUrl = '';
  let variantRes = '';
  if (/#EXT-X-STREAM-INF/i.test(text)) {
    let best = null;
    for (let i = 0; i < lines.length; i += 1) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      const res = (lines[i].match(/RESOLUTION=(\d+x\d+)/) || [])[1] || '';
      let next = '';
      for (let j = i + 1; j < lines.length; j += 1) { if (lines[j] && !lines[j].startsWith('#')) { next = lines[j]; break; } }
      if (!next) continue;
      const h = Number((res.split('x')[1]) || 0);
      if (!best || h > best.h) best = { h, res, url: new URL(next, url).href };
    }
    if (best) { variantUrl = best.url; variantRes = best.res; }
  }
  const target = variantUrl || url;
  let media = text;
  if (variantUrl) {
    const vr = await rawFetch(variantUrl, { headers: H, method: 'GET', timeoutMs: 25000 });
    media = vr.text || '';
    if (vr.status < 200 || vr.status >= 400) return { status: vr.status, contentType: ct, isHls: true, isMaster: true, error: 'variant HTTP ' + vr.status };
  }
  const mlines = media.split(/\r?\n/).map((l) => l.trim());
  let dur = 0, segCount = 0, seg = '', key = '';
  for (let i = 0; i < mlines.length; i += 1) {
    if (mlines[i].startsWith('#EXTINF:')) { dur += parseFloat(mlines[i].slice(8)) || 0; continue; }
    if (/^#EXT-X-KEY/i.test(mlines[i])) {
      const method = (mlines[i].match(/METHOD=([^,\s]+)/) || [])[1] || '';
      if (!/NONE/i.test(method)) key = method || 'KEY';
      continue;
    }
    if (mlines[i].startsWith('#EXT-X-MAP')) {
      const m = mlines[i].match(/URI="([^"]+)"/); if (m && !seg) seg = new URL(m[1], target).href;
      continue;
    }
    if (mlines[i] && !mlines[i].startsWith('#')) {
      segCount += 1;
      if (!seg) seg = new URL(mlines[i], target).href;
    }
  }
  let segProbe = null;
  if (seg) {
    const sr = await rawFetch(seg, { headers: H, method: 'GET', timeoutMs: 30000 });
    segProbe = { status: sr.status, contentType: sr.headers['content-type'] || '', bytes: sr.text.length };
  }
  return {
    status: r.status, contentType: ct, isHls: true, isMaster: !!variantUrl, variantRes: variantRes || undefined,
    durationSec: Math.round(dur), segmentCount: segCount, drmKey: key || undefined,
    live: !/#EXT-X-ENDLIST/.test(media), firstSegment: segProbe,
    originHost: hostOf(target),
  };
}

async function probeStream(s, fullDownload) {
  const url = s.url || s.link || '';
  const headers = s.headers || {};
  if (!url) return { ok: false, reason: 'no url' };
  const drmUrl = DRM_RE.test(url);
  const proxy = PROXY_RE.test(url);
  const hls = isHlsUrl(url, s);
  let p;
  if (hls) p = await probeHls(url, headers);
  else p = await probeDirect(url, headers, fullDownload);
  const problems = [];
  if (drmUrl) problems.push('DRM URL');
  if (proxy) problems.push('proxy');
  if (p.status === 0 || p.status >= 400) problems.push('HTTP ' + p.status);
  if (p.drmKey) problems.push('DRM key ' + p.drmKey);
  if (p.html) problems.push('html page');
  if (!hls && p.status >= 200 && p.status < 400) {
    if (!p.video) problems.push('content-type ' + p.contentType);
    if (p.sizeBytes && p.sizeBytes < 20 * 1024 * 1024) problems.push('tiny file ' + p.sizeBytes);
  }
  if (hls && p.isHls) {
    if (p.segmentCount === 0) problems.push('empty playlist');
    if (p.durationSec && p.durationSec < 300 && !p.live) problems.push('short playlist ' + p.durationSec + 's');
    if (p.firstSegment && (p.firstSegment.status >= 400 || p.firstSegment.bytes < 1000)) problems.push('bad segment ' + (p.firstSegment && p.firstSegment.status) + '/' + (p.firstSegment && p.firstSegment.bytes));
    if (p.firstSegment && /text\/html/i.test(p.firstSegment.contentType || '')) problems.push('segment html');
  }
  return { url: clip(url, 150), host: hostOf(url), quality: s.quality || s.label || '', server: s.server || s.name || '', size: s.size || s.videoSize || '', drmUrl, proxy, hls, ...p, ok: problems.length === 0, problems };
}

function passQuality(nameStr, qualities) {
  const m = String(nameStr || '').match(/(\d{3,4})p/i);
  if (!m) return '';
  const want = Number(m[1]);
  const got = qualities.map((q) => Number(String(q).match(/(\d{3,4})/)?.[1] || 0)).filter(Boolean);
  // An HLS master exposes exact resolution; direct entries expose labels.
  if (!got.length) return 'quality unknown';
  const max = Math.max(...got);
  if (max < want) return 'name says ' + want + 'p, best observed ' + max + 'p';
  return '';
}

async function runOne(query) {
  const item = { query, steps: {} };
  const s = sandbox;
  // search
  let results = [];
  if (typeof s.searchResults === 'function') {
    try {
      results = await withTimeout(s.searchResults(query), 40000, 'search');
      if (!Array.isArray(results)) results = [];
      item.steps.search = { count: results.length, top: results.slice(0, 4).map((x) => ({ title: clip(x && (x.title || x.name), 100), year: x && x.year, type: x && (x.type || x.mediaType), href: clip(x && (x.href || x.id), 140) })) };
    } catch (e) { item.steps.search = { error: clip(e && e.message || e) }; }
  }
  const baseTitle = String(query).replace(/\s*\(\s*(19|20)\d{2}\s*\)\s*/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const titleWords = baseTitle.split(/\s+/).slice(0, 3);
  let target = results.find((x) => {
    const t = String((x && (x.title || x.name)) || '').toLowerCase();
    return titleWords.every((w) => t.includes(w));
  }) || null;
  // type/year score
  const qYear = (String(query).match(/\b(19|20)\d{2}\b/) || [])[0] || '';
  const wantTv = /:1:1|s01e01|season 1|episode 1/i.test(query) || /continuum/i.test(query);
  item.steps.search.match = target ? { title: clip(target.title || target.name, 100), year: target.year, type: target.type || target.mediaType } : null;
  item.steps.search.titleOk = !!target && (!qYear || String(target.year || clip(target.title || target.name, 120)).includes(qYear));
  if (!target) target = results[0];
  if (!target) { item.ok = false; item.reason = 'no search result'; return item; }
  const targetHref = target.href || target.id || target.link || '';
  item.steps.target = { title: clip(target.title || target.name, 120), href: clip(targetHref, 160), type: target.type || target.mediaType, year: target.year };

  let details = null;
  if (typeof s.extractDetails === 'function' && targetHref) {
    try { details = await withTimeout(s.extractDetails(targetHref), 40000, 'details'); item.steps.meta = { title: clip(details && (details.title || details.name), 120), year: details && details.year, type: details && (details.type || details.mediaType) }; }
    catch (e) { item.steps.meta = { error: clip(e && e.message || e) }; }
  }
  let eps = [];
  const epSource = (details && (details.href || details.id)) || targetHref;
  let playRef = targetHref;
  const isTv = String((target.type || target.mediaType || '')).toLowerCase() === 'tv' || /\/tv\//.test(targetHref) || /:tv:/.test(targetHref);
  if (isTv && typeof s.extractEpisodes === 'function' && epSource) {
    try {
      eps = await withTimeout(s.extractEpisodes(epSource), 50000, 'episodes');
      if (!Array.isArray(eps)) eps = [];
      item.steps.episodes = { count: eps.length, first: eps[0] ? clip(eps[0].title || eps[0].name, 100) : '' };
      let pick = eps.find((e) => Number(e.season || e.seasonNumber) === 1 && Number(e.number || e.episodeNumber || e.episode) === 1) || eps[0];
      if (pick) playRef = pick.href || pick.id || pick.link || epSource;
    } catch (e) { item.steps.episodes = { error: clip(e && e.message || e) }; }
  } else if (isTv && typeof s.extractEpisodes !== 'function') {
    item.steps.episodes = { error: 'no extractEpisodes' };
  }
  item.steps.playRef = clip(playRef, 160);

  // stream
  let streamResult = null;
  if (typeof s.extractStreamUrl !== 'function') { item.ok = false; item.reason = 'no extractStreamUrl'; return item; }
  logs.length = 0;
  try { streamResult = await withTimeout(s.extractStreamUrl(playRef), 90000, 'stream'); }
  catch (e) { item.steps.stream = { error: clip(e && e.message || e) }; item.ok = false; item.reason = 'stream error: ' + clip(e && e.message || e); return item; }
  const listRaw = (streamResult && (streamResult.streams || streamResult.qualities)) || (streamResult && streamResult.servers) || [];
  let list = Array.isArray(listRaw) ? listRaw.slice() : [];
  if (!list.length && streamResult && streamResult.url) list = [{ url: streamResult.url, quality: streamResult.quality, headers: streamResult.headers, streamType: streamResult.streamType }];
  const errMsg = streamResult && streamResult.error && (streamResult.error.message || streamResult.error);
  item.steps.stream = {
    count: list.length, quality: (list[0] && (list[0].quality || list[0].label)) || (streamResult && streamResult.quality) || '',
    error: errMsg ? clip(errMsg, 180) : undefined,
    urls: list.slice(0, 15).map((x) => ({ url: clip(x.url || x.link, 150), host: hostOf(x.url || x.link), quality: x.quality || x.label || '', type: x.type || x.streamType || '', server: x.server || x.name || '', size: x.size || '', headers: x.headers ? Object.keys(x.headers) : [] })),
    logs: logs.slice(-12).map((l) => clip(l, 160)),
  };
  if (!list.length) { item.ok = false; item.reason = errMsg ? 'stream error: ' + clip(errMsg, 160) : 'no stream entries'; return item; }

  // probe primary and distinct-host alternates
  const probes = [];
  const seenHosts = new Set();
  for (const st of list) {
    const h = hostOf(st.url || st.link);
    if (seenHosts.has(h) && probes.length >= 1) continue;
    if (probes.length >= 4) break;
    seenHosts.add(h);
    const pr = await probeStream(st, false);
    probes.push(pr);
  }
  item.steps.probes = probes;
  item.steps.hosts = [...new Set(list.map((x) => hostOf(x.url || x.link)).filter(Boolean))];
  const good = probes.filter((p) => p.ok);
  const bad = probes.filter((p) => !p.ok);
  item.steps.streamOk = good.length > 0;
  item.steps.downloadOk = good.some((p) => (p.hls ? p.firstSegment && p.firstSegment.bytes > 10000 : p.status === 206 || p.status === 200));
  item.steps.alternates = good.length;
  // fallback proof: at least 2 distinct working hosts when list has more than one host
  item.steps.fallback = probes.length > 1 ? (good.length > 1 ? 'ok (' + good.length + ' hosts)' : 'FAILED (only 1 working host: ' + (good[0] && good[0].host) + '; failed: ' + bad.map((b) => b.host + '=' + (b.problems || []).join('/')).join(', ') + ')') : 'single host';
  const qualities = good.map((p) => (p.variantRes || p.quality || '')).filter(Boolean);
  const nameIssue = passQuality(meta.name, qualities.concat(good.map((p) => p.quality)));
  item.steps.nameCheck = nameIssue || 'ok (' + (qualities.join(', ') || 'unknown') + ')';
  item.ok = !!item.steps.streamOk;
  item.reason = item.ok ? '' : 'no working stream: ' + probes.map((p) => p.host + ' [' + (p.problems || []).join('; ') + ']').join(' | ');
  return item;
}

(async () => {
  const out = { module: name, id: meta.id, name: meta.name, version: meta.moduleVersion || meta.version, tests: [] };
  try { vm.runInContext(code, ctx, { timeout: 10000 }); }
  catch (e) { out.error = 'load: ' + clip(e && e.message || e); console.log(JSON.stringify(out)); process.exit(0); }
  for (const q of queries) {
    try { out.tests.push(await runOne(q)); }
    catch (e) { out.tests.push({ query: q, ok: false, reason: 'crash: ' + clip(e && e.message || e) }); }
  }
  out.okCount = out.tests.filter((t) => t.ok).length;
  const text = JSON.stringify(out, null, 1);
  if (outFile) fs.writeFileSync(outFile, text);
  console.log(text);
  process.exit(0);
})();
