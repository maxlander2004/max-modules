// Live stream + download audit for every published module in repository.json.
// Usage:
//   node audit/live-audit.mjs [--all] [--out audit/live-audit-results.json] [--only id,id]
//   node audit/live-audit.mjs --module meowtv --query "Continuum (2012)" [--out file]
// Tests search/meta/episodes, probes first bytes of every distinct stream host,
// checks true full size + range support, and records the first working URL.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const opt = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const outFile = opt('--out', 'audit/live-audit-results.json');
const onlyList = (opt('--only', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const oneModule = opt('--module', '');
const oneQuery = opt('--query', '');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const AUDIT_QUERIES = {
  'anikoto-v4': ['One Piece'],
  'dramacool-v1': ['Family Register (2026) Episode 113'],
  'meowtv-v1': ['Avatar (2009)', 'A Working Man (2025)', 'Continuum (2012)'],
  'megakino-v1': ['Inception'],
  'moviezz-v1': ['Harry Potter (2026)'],
  'rareanimes-v1': ['Naruto'],
  'tubi-v1': ['A Working Man (2025)'],
};
const DIRS = {
  'alpha-movies': 'alphamovies', 'anikoto-v4': 'anikoto', 'anime-sama-v1': 'animesama',
  'animeav1-v1': 'animeav1', 'animeheaven-v2-1': 'animeheaven', 'animeworld-v1': 'animeworld',
  'castletv-v1': 'castle', 'dw-live-v1': 'dwlive', 'documentaryarea-v1': 'documentaryarea',
  'dramacool-v1': 'dramacool', 'dramafun-v3': 'dramafun', 'justanime-v1': 'justanime',
  'meowtv-v1': 'meowtv', 'megakino-v1': 'megakino', 'moviedb-wiki-v1': 'moviedb', 'moviezz-v1': 'moviezz',
  'movy-v1': 'movy', 'plaviohd-v1': 'plaviohd', 'public-sports-live-v1': 'publicsports',
  'public-tv-live-v1': 'publictv', 'rareanimes-v1': 'rareanimes', 'raptor-v1': 'raptor',
  'shahiid-v1': 'shahiid', 'toontales-v1': 'toontales', 'tubi-v1': 'tubi',
  'world-tv-live-v1': 'worldtv', 'xstream-v1': 'xstream', 'yastream-v1': 'yastream',
};

function hostOf(u) { try { return new URL(u).host.toLowerCase(); } catch (_) { return ''; } }
function clip(v, n) { return String(v == null ? '' : v).slice(0, n || 200); }
function now() { return Date.now(); }

async function rawFetch(url, opts = {}) {
  const ctrl = new AbortController();
  const ms = opts.timeoutMs || 15000;
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal, redirect: opts.redirect || 'follow' });
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      status: res.status, ok: res.ok, url: res.url,
      headers: Object.fromEntries(res.headers.entries()),
      bytes: buf,
      text: buf.toString('utf8'),
    };
  } catch (e) {
    return { status: 0, ok: false, url, headers: {}, bytes: Buffer.alloc(0), text: '', error: String(e && e.message || e) };
  } finally { clearTimeout(timer); }
}

function wrap(r) {
  return {
    status: r.status, ok: r.ok, headers: r.headers || {}, finalUrl: r.url,
    bodyDropped: false, bodyBytes: r.bytes.length, body: r.text,
    text: async () => r.text,
    json: async () => JSON.parse(r.text || 'null'),
  };
}

function loadModule(dir) {
  const code = fs.readFileSync(path.join(root, 'mods', dir, 'index.js'), 'utf8');
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(path.join(root, 'mods', dir, 'module.json'), 'utf8')); } catch (_) {}
  const logs = [];
  const sandbox = {
    console: { log(m) { logs.push(String(m)); }, warn() {}, error() {}, info() {}, debug() {} },
    fetch: async (url, opts = {}) => wrap(await rawFetch(url, opts)),
    fetchv2: async (url, hdrs, method, body, opts = {}) =>
      wrap(await rawFetch(url, { method: method || 'GET', headers: hdrs || {}, body: body == null ? undefined : body, redirect: opts.followRedirects === false ? 'manual' : 'follow', timeoutMs: opts.timeoutMs })),
    URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    AbortController, AbortSignal, crypto: globalThis.crypto, Response, Request, Headers,
    WebAssembly, performance: globalThis.performance,
    document: { createElement() { return { getContext() { return {}; }, setAttribute() {}, remove() {}, style: {} }; }, head: { appendChild() {} }, body: { appendChild() {} }, querySelector() { return null; }, querySelectorAll() { return []; }, getElementsByTagName() { return []; }, addEventListener() {} },
    navigator: { userAgent: UA, languages: ['en-US'], plugins: [1] },
    location: { href: 'https://module.synthetiq.invalid/', hostname: 'module.synthetiq.invalid', protocol: 'https:' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    screen: { width: 1280, height: 720 },
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(code, ctx, { timeout: 8000 });
  return { sandbox, meta, logs };
}

function withTimeout(p, ms, label) {
  let t;
  return Promise.race([
    Promise.resolve(p),
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout ' + ms + 'ms in ' + label)), ms); }),
  ]).finally(() => clearTimeout(t));
}

function mergeHeaders(base, extra) {
  const h = { 'User-Agent': UA };
  for (const src of [base, extra]) {
    if (!src || typeof src !== 'object') continue;
    for (const [k, v] of Object.entries(src)) if (v != null) h[canon(k)] = String(v);
  }
  if (h.referer && !h.Referer) h.Referer = h.referer;
  if (h.origin && !h.Origin) h.Origin = h.origin;
  return h;
}
function canon(k) {
  return String(k).toLowerCase().split('-').map((p) => p ? p[0].toUpperCase() + p.slice(1) : '').join('-');
}

function flattenStreams(result) {
  const list = [];
  if (!result) return list;
  const push = (s, serverName) => {
    if (!s) return;
    const url = s.url || s.link || s.file || s.src || '';
    if (!url || !/^https?:\/\//i.test(String(url))) return;
    list.push({
      url: String(url),
      headers: s.headers || {},
      quality: s.quality || s.label || '',
      height: s.height,
      type: s.type || s.streamType || '',
      streamType: s.streamType || s.type || '',
      server: s.server || s.name || serverName || '',
      size: s.size || s.videoSize || '',
      videoSize: s.videoSize || '',
    });
  };
  if (Array.isArray(result.qualities)) result.qualities.forEach((x) => push(x));
  if (Array.isArray(result.streams)) result.streams.forEach((x) => push(x));
  if (Array.isArray(result.servers)) {
    for (const srv of result.servers) {
      if (srv && Array.isArray(srv.qualities) && srv.qualities.length) srv.qualities.forEach((x) => push(x, srv.name || srv.label || srv.server));
      else push(srv);
    }
  }
  if (Array.isArray(result)) result.forEach((x) => push(x));
  if (!list.length && result.url) push(result);
  // de-duplicate identical urls
  const seen = new Set();
  return list.filter((s) => { if (seen.has(s.url)) return false; seen.add(s.url); return true; });
}

function isHls(st) {
  return /\.m3u8(?:[?#]|$)/i.test(st.url) || /^(hls|m3u8)$/i.test(String(st.type || st.streamType || ''));
}

function looksVideo(buf, contentType) {
  if (!buf || !buf.length) return false;
  if (/^video\//i.test(contentType || '')) return true;
  if (/application\/octet-stream/i.test(contentType || '') && buf.length > 1024) return true;
  if (buf[0] === 0x47 && buf.length > 188) return true; // TS sync
  if (buf.length > 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') return true; // MP4
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true; // WebM
  if (/mpegurl/i.test(contentType || '')) return false;
  return false;
}

const DRM_RE = /(widevine|playready|fairplay|cenc|\/drm\b|license|licence|\.mpd(?:[?#]|$))/i;
function opts_short(st) { return /short/i.test(String(st.quality || '') + ' ' + String(st.type || '') + ' ' + String(st.server || '')) || st._short === true; }

async function probeMedia(st, wantDownload) {
  const url = st.url;
  const headers = mergeHeaders(st.headers);
  const base = { url: clip(url, 180), host: hostOf(url), quality: st.quality, server: st.server, hls: isHls(st) };
  if (DRM_RE.test(url)) return { ...base, ok: false, problems: ['DRM URL'] };

  if (isHls(st)) {
    const p = await rawFetch(url, { method: 'GET', headers, timeoutMs: 15000 });
    if (p.status < 200 || p.status >= 400) return { ...base, status: p.status, ok: false, problems: ['playlist HTTP ' + p.status + (p.error ? ' ' + p.error : '')] };
    const ct = p.headers['content-type'] || '';
    if (/text\/html/i.test(ct) || /^\s*<!doctype|<html/i.test(p.text.slice(0, 200))) return { ...base, status: p.status, contentType: ct, ok: false, problems: ['html page'] };
    if (!/#EXTM3U/i.test(p.text)) return { ...base, status: p.status, contentType: ct, ok: false, problems: ['not m3u8'] };
    let media = p.text;
    let mediaUrl = url;
    let variantRes = '';
    if (/#EXT-X-STREAM-INF/i.test(p.text)) {
      const lines = p.text.split(/\r?\n/).map((l) => l.trim());
      let best = null;
      for (let i = 0; i < lines.length; i += 1) {
        if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
        const resm = lines[i].match(/RESOLUTION=(\d+)x(\d+)/) || [];
        let next = '';
        for (let j = i + 1; j < lines.length; j += 1) { if (lines[j] && !lines[j].startsWith('#')) { next = lines[j]; break; } }
        if (!next) continue;
        const h = Number(resm[2] || 0);
        if (!best || h > best.h) best = { h, res: resm[1] ? resm[1] + 'x' + resm[2] : '', url: new URL(next, url).href };
      }
      if (!best) return { ...base, ok: false, problems: ['empty master'] };
      variantRes = best.res;
      mediaUrl = best.url;
      const vr = await rawFetch(mediaUrl, { method: 'GET', headers, timeoutMs: 15000 });
      if (vr.status < 200 || vr.status >= 400) return { ...base, status: vr.status, ok: false, problems: ['variant HTTP ' + vr.status] };
      media = vr.text;
      if (!/#EXTM3U/i.test(media)) return { ...base, ok: false, problems: ['variant not m3u8'] };
    }
    const lines = media.split(/\r?\n/).map((l) => l.trim());
    let dur = 0, segCount = 0, segDur = 0, drmKey = '';
    const segs = [];
    let curDur = 0;
    for (const line of lines) {
      if (line.startsWith('#EXTINF:')) { curDur = parseFloat(line.slice(8)) || 0; continue; }
      if (/^#EXT-X-KEY/i.test(line)) {
        const method = (line.match(/METHOD=([^,\s]+)/) || [])[1] || '';
        if (!/NONE/i.test(method)) drmKey = method || 'KEY';
        continue;
      }
      if (line.startsWith('#EXT-X-MAP')) {
        const m = line.match(/URI="([^"]+)"/);
        if (m && !segs.length) segs.push({ url: new URL(m[1], mediaUrl).href, dur: 0 });
        continue;
      }
      if (line && !line.startsWith('#')) {
        segCount += 1; if (!segDur) segDur = curDur; dur += curDur;
        segs.push({ url: new URL(line, mediaUrl).href, dur: curDur });
      }
    }
    const problems = [];
    if (drmKey) problems.push('DRM key ' + drmKey);
    if (segCount === 0) problems.push('empty playlist');
    const live = !/#EXT-X-ENDLIST/i.test(media);
    let segProbe = null;
    // Probe a middle segment so an init or first-chunk quirk does not skew size.
    const mediaSegs = segs.filter((s) => s.dur > 0);
    const pickSeg = mediaSegs.length ? mediaSegs[Math.floor(mediaSegs.length / 2)] : segs[0];
    if (pickSeg) {
      const sr = await rawFetch(pickSeg.url, { method: 'GET', headers: { ...headers, Range: 'bytes=0-1048575' }, timeoutMs: 20000 });
      const sct = sr.headers['content-type'] || '';
      const cr = sr.headers['content-range'] || '';
      const segTotal = cr ? Number((cr.match(/\/(\d+)$/) || [])[1] || 0) || sr.bytes.length : sr.bytes.length;
      const vid = looksVideo(sr.bytes, sct);
      segProbe = { status: sr.status, contentType: sct, bytes: sr.bytes.length, fullBytes: segTotal, video: vid };
      if (sr.status < 200 || sr.status >= 300) problems.push('segment HTTP ' + sr.status);
      else if (sr.status === 206 && sr.bytes.length < 1000) problems.push('segment too small ' + sr.bytes.length);
      else if (/text\/html/i.test(sct)) problems.push('segment html');
      else if (!vid) problems.push('segment not video (' + (sct || 'no content-type') + ')');
    } else problems.push('no segment');
    let estimatedBytes = null;
    if (segProbe && segProbe.fullBytes > 0 && segCount > 0) {
      estimatedBytes = Math.round(segProbe.fullBytes * Math.max(1, mediaSegs.length || segCount));
    }
    if (wantDownload && !live && !st._short) {
      if (dur > 0 && dur < 300) problems.push('short playlist ' + Math.round(dur) + 's');
      if (estimatedBytes && estimatedBytes < 50 * 1024 * 1024) problems.push('estimated size ' + (estimatedBytes / 1048576).toFixed(1) + 'MB < 50MB');
    }
    return {
      ...base, status: p.status, contentType: ct, variantRes, live, durationSec: Math.round(dur),
      segmentCount: segCount, segment: segProbe, estimatedBytes, drmKey: drmKey || undefined,
      playlistPreview: clip(p.text.slice(0, 400), 400), headers: Object.keys(headers),
      rangeSupported: segProbe ? segProbe.status === 206 : false,
      downloadOk: !live && !!segProbe && segProbe.status >= 200 && segProbe.status < 300 && segProbe.video && (!estimatedBytes || estimatedBytes >= 50 * 1024 * 1024),
      ok: problems.length === 0, problems,
    };
  }

  // Direct URL
  const r = await rawFetch(url, { method: 'GET', headers: { ...headers, Range: 'bytes=0-262143' }, timeoutMs: 20000 });
  const ct = r.headers['content-type'] || '';
  if ((/mpegurl/i.test(ct) || /^\s*#EXTM3U/i.test(r.text)) && !/^video\//i.test(ct)) {
    return probeMedia({ ...st, type: 'hls', streamType: 'hls' }, wantDownload);
  }
  const cr = r.headers['content-range'] || '';
  let total = cr ? Number((cr.match(/\/(\d+)$/) || [])[1] || 0) : Number(r.headers['content-length'] || 0) || 0;
  const problems = [];
  if (r.status === 0 || r.status >= 400) problems.push('HTTP ' + r.status + (r.error ? ' ' + r.error : ''));
  else {
    if (/text\/html/i.test(ct) || /^\s*<!doctype|<html/i.test(r.text.slice(0, 200))) problems.push('html page');
    if (/image\/|text\/plain|application\/json/i.test(ct)) problems.push('content-type ' + ct);
    if (!looksVideo(r.bytes, ct) && !problems.length) problems.push('first bytes are not video');
    if (r.status === 200 && r.headers['accept-ranges'] && !/bytes/i.test(r.headers['accept-ranges'])) problems.push('no range support');
    if (!cr && !total && r.status === 206) problems.push('no full size');
    if (total && total < 50 * 1024 * 1024 && wantDownload && !opts_short(st)) problems.push('size ' + (total / 1048576).toFixed(1) + 'MB < 50MB');
  }
  // HEAD or second range probe for accept-ranges/full size
  let acceptRanges = r.headers['accept-ranges'] || '';
  if (!acceptRanges) {
    const h = await rawFetch(url, { method: 'HEAD', headers, timeoutMs: 12000 });
    acceptRanges = h.headers['accept-ranges'] || '';
    if (!total) total = Number(h.headers['content-length'] || 0) || 0;
  }
  const rangeSupported = r.status === 206 || /bytes/i.test(acceptRanges);
  if (wantDownload && !rangeSupported) problems.push('range not accepted');
  return {
    ...base, status: r.status, contentType: ct, totalBytes: total || null, rangeSupported,
    firstBytes: r.bytes.length, video: looksVideo(r.bytes, ct),
    downloadOk: r.status >= 200 && r.status < 300 && looksVideo(r.bytes, ct) && rangeSupported && (!total || opts_short(st) || total >= 50 * 1024 * 1024),
    ok: problems.length === 0, problems,
  };
}

function norm(s) { return String(s == null ? '' : s).normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }

async function auditTitle(mod, query, opts = {}) {
  const s = mod.sandbox;
  const test = { query, steps: {}, startedAt: now() };
  const t0 = now();
  let results = [];
  try {
    results = await withTimeout(s.searchResults(query), 25000, 'search');
    if (!Array.isArray(results)) results = [];
  } catch (e) {
    test.steps.search = { error: clip(e && e.message || e) };
    test.ok = false; test.reason = 'search error';
    return test;
  }
  const qClean = String(query).replace(/\s*\((19|20)\d{2}\)\s*$/, '').trim();
  const qNorm = norm(qClean);
  const qYear = (String(query).match(/\b(19|20)\d{2}\b/) || [])[0] || '';
  const words = qNorm.split(/\s+/).filter(Boolean);
  // choose best match: exact title, then all words, then first
  let target = results.find((x) => norm(x && (x.title || x.name)).replace(/\s*\(?\b(19|20)\d{2}\)?\s*$/, '').trim() === qNorm);
  if (!target) target = results.find((x) => { const t = norm(x && (x.title || x.name)); return words.length && words.every((w) => t.includes(w)); });
  if (!target) target = results[0];
  test.steps.search = {
    count: results.length,
    top: results.slice(0, 5).map((x) => ({ title: clip(x && (x.title || x.name), 100), year: x && x.year, type: x && (x.type || x.mediaType), href: clip(x && (x.href || x.id), 140) })),
  };
  if (!target) { test.ok = false; test.reason = 'no search result'; test.durationMs = now() - t0; return test; }
  const tTitle = String(target.title || target.name || '');
  const tYear = String(target.year || '');
  test.steps.search.match = { title: clip(tTitle, 100), year: target.year, type: target.type || target.mediaType };
  test.steps.search.titleOk = norm(tTitle).includes(qNorm.split(' ')[0] || '') || qNorm.includes(norm(tTitle));
  test.steps.search.yearOk = !qYear || !tYear || String(tYear) === qYear;
  test.steps.search.type = target.type || target.mediaType || '';
  let href = target.href || target.id || target.link || '';
  if (!href) { test.ok = false; test.reason = 'no href'; test.durationMs = now() - t0; return test; }
  // details
  let details = null;
  if (typeof s.extractDetails === 'function') {
    try { details = await withTimeout(s.extractDetails(href), 20000, 'details'); test.steps.meta = { title: clip(details && (details.title || details.name), 100), year: details && details.year, type: details && (details.type || details.mediaType) }; }
    catch (e) { test.steps.meta = { error: clip(e && e.message || e) }; }
  }
  const typeRaw = String((target.type || target.mediaType || (details && (details.type || details.mediaType)) || '')).toLowerCase();
  const isTv = typeRaw === 'tv' || typeRaw === 'series' || /\/tv(?:[/?]|$)|:tv:/.test(href);
  let playRef = (details && (details.href || details.id)) || href;
  let episodes = [];
  if (typeof s.extractEpisodes === 'function') {
    try {
      episodes = await withTimeout(s.extractEpisodes(playRef), 30000, 'episodes');
      if (!Array.isArray(episodes)) episodes = [];
      const first = episodes.find((e) => Number(e.season ?? e.seasonNumber ?? 1) <= 1 && Number(e.number ?? e.episodeNumber ?? e.episode ?? 1) === 1) || episodes[0];
      test.steps.episodes = { count: episodes.length, first: episodes[0] ? clip(episodes[0].title || episodes[0].name, 100) : '', picked: first ? clip(first.title || first.name || first.href, 120) : null };
      if (first && episodes.length && !(episodes.length === 1 && /^movie$/i.test(String(first.title || first.name || '')))) playRef = first.href || first.id || first.link || playRef;
    } catch (e) {
      test.steps.episodes = { error: clip(e && e.message || e) };
    }
  }
  test.steps.playRef = clip(playRef, 160);
  test.steps.kind = isTv || episodes.length > 1 ? 'tv' : 'movie';
  // streams
  if (typeof s.extractStreamUrl !== 'function') { test.ok = false; test.reason = 'no extractStreamUrl'; test.durationMs = now() - t0; return test; }
  const stStart = now();
  let streamResult = null;
  try { streamResult = await withTimeout(s.extractStreamUrl(playRef), opts.streamTimeoutMs || 45000, 'stream'); }
  catch (e) {
    test.steps.stream = { error: clip(e && e.message || e) };
    test.ok = false; test.reason = 'stream error: ' + clip(e && e.message || e, 180); test.durationMs = now() - t0;
    return test;
  }
  const streamMs = now() - stStart;
  const list = flattenStreams(streamResult);
  const errMsg = streamResult && streamResult.error && (streamResult.error.message || streamResult.error);
  const hosts = [...new Set(list.map((x) => hostOf(x.url)).filter(Boolean))];
  test.steps.stream = {
    count: list.length, hosts, error: errMsg ? clip(errMsg, 180) : undefined,
    top: { quality: streamResult && (streamResult.quality || streamResult.defaultQuality) || '', size: streamResult && (streamResult.size || streamResult.videoSize) || 0 },
    entries: list.slice(0, 16).map((x) => ({ url: clip(x.url, 150), host: hostOf(x.url), quality: x.quality, type: x.type || x.streamType, streamType: x.streamType, server: clip(x.server, 60), size: x.size, headers: Object.keys(x.headers || {}), sampleHeaders: x.headers })),
    responseMs: streamMs,
  };
  if (!list.length) {
    test.ok = false; test.reason = errMsg ? 'no stream: ' + clip(errMsg, 160) : 'no stream entries';
    test.durationMs = now() - t0;
    return test;
  }
  // probe each distinct host, up to 4
  const moduleHeaders = (mod.meta && mod.meta.config && mod.meta.config.streamHeaders) || {};
  const probes = [];
  const seen = new Set();
  for (const st of list) {
    const h = hostOf(st.url);
    if (seen.has(h)) continue;
    seen.add(h);
    if (probes.length >= 4) break;
    st.headers = mergeHeaders(moduleHeaders, st.headers);
    st._short = /short/i.test(typeRaw);
    const pr = await probeMedia(st, !opts.isLive);
    pr.requestMs = now() - stStart;
    probes.push(pr);
  }
  test.steps.probes = probes;
  const good = probes.filter((p) => p.ok);
  const downloadGood = probes.filter((p) => p.downloadOk);
  test.steps.streamOk = good.length > 0;
  test.steps.downloadOk = opts.isLive ? null : downloadGood.length > 0;
  test.steps.hostsReturned = hosts.length;
  test.steps.distinctWorkingHosts = good.length;
  test.steps.fallback = hosts.length > 1 ? (good.length > 1 ? 'ok (' + good.length + '/' + probes.length + ' hosts)' : 'FAILED (only ' + good.length + ' working host; failed: ' + probes.filter((p) => !p.ok).map((p) => p.host + '=' + (p.problems || []).join('/')).join(', ') + ')') : (probes.length ? 'single host' : 'none');
  test.ok = opts.isLive ? good.length > 0 : (good.length > 0 && downloadGood.length > 0);
  if (!test.ok) test.reason = !good.length
    ? 'no working stream: ' + probes.map((p) => p.host + ' [' + (p.problems || []).join('; ') + ']').join(' | ')
    : 'stream plays but download check failed: ' + probes.filter((p) => !p.downloadOk).map((p) => p.host + '[' + (p.problems || []).join('; ') + ']').join(' | ');
  test.durationMs = now() - t0;
  return test;
}

async function auditLive(mod, id) {
  const s = mod.sandbox;
  const t0 = now();
  const out = { query: '', steps: {}, live: true };
  let items = [];
  try {
    const home = await withTimeout(s.liveHome ? s.liveHome() : s.discoveryHome(), 15000, 'liveHome');
    items = Array.isArray(home) ? home : (home && (home.items || home.sections || [])) || [];
    if (items.length && items[0] && Array.isArray(items[0].items)) items = items[0].items;
  } catch (e) { out.steps.home = { error: clip(e && e.message || e) }; }
  out.steps.home = { count: items.length, first: items.slice(0, 3).map((x) => clip(x && (x.title || x.name || x.id), 80)) };
  if (!items.length) { out.ok = false; out.reason = 'no live channels'; out.durationMs = now() - t0; return out; }
  // test up to 2 channels is too slow; test first channel with a fallback to next if it fails
  let last = null;
  for (const it of items.slice(0, 3)) {
    const ref = it.id || it.href || it.url || '';
    if (!ref) continue;
    out.query = it.title || it.name || ref;
    try {
      let sr = [];
      try { sr = await withTimeout(s.searchResults(out.query), 15000, 'search'); } catch (_) {}
      out.steps.search = { count: Array.isArray(sr) ? sr.length : 0, top: Array.isArray(sr) ? sr.slice(0, 2).map((x) => clip(x && (x.title || x.name), 80)) : [] };
      const res = await withTimeout(s.extractStreamUrl(ref), 30000, 'stream');
      const list = flattenStreams(res);
      const hosts = [...new Set(list.map((x) => hostOf(x.url)).filter(Boolean))];
      out.steps.stream = { count: list.length, hosts, entries: list.slice(0, 4).map((x) => ({ url: clip(x.url, 150), host: hostOf(x.url), quality: x.quality })) };
      const moduleHeaders = (mod.meta && mod.meta.config && mod.meta.config.streamHeaders) || {};
      const probes = [];
      const seen = new Set();
      for (const st of list) {
        const h = hostOf(st.url);
        if (seen.has(h)) continue;
        seen.add(h);
        if (probes.length >= 3) break;
        st.headers = mergeHeaders(moduleHeaders, st.headers);
        probes.push(await probeMedia(st, false));
      }
      out.steps.probes = probes;
      const good = probes.filter((p) => p.ok);
      out.steps.streamOk = good.length > 0;
      out.ok = good.length > 0;
      if (!out.ok) out.reason = 'no working live stream: ' + probes.map((p) => p.host + ' [' + (p.problems || []).join('; ') + ']').join(' | ');
      last = out;
      if (out.ok) break;
    } catch (e) {
      out.steps.stream = { error: clip(e && e.message || e) };
      out.ok = false; out.reason = 'stream error: ' + clip(e && e.message || e, 160);
      last = out;
    }
  }
  const r = last || out;
  r.durationMs = now() - t0;
  return r;
}

async function auditModule(modId, dir, queries) {
  const res = { moduleId: modId, dir, startedAt: now(), tests: [] };
  try {
    const mod = loadModule(dir);
    res.version = mod.meta.moduleVersion || mod.meta.version || '';
    res.name = mod.meta.name || '';
    const isLive = typeof mod.sandbox.liveHome === 'function' || (!mod.sandbox.searchResults && /live/i.test(modId)) || (mod.meta.config && mod.meta.config.capabilities && mod.meta.config.capabilities.live_discovery_v1);
    if (isLive) {
      res.live = true;
      res.tests.push(await auditLive(mod, res));
    } else {
      let qs = queries && queries.length ? queries.slice() : [];
      if (!qs.length && AUDIT_QUERIES[modId]) qs = AUDIT_QUERIES[modId].slice();
      if (!qs.length) {
        // try module home for a real title
        if (typeof mod.sandbox.discoveryHome === 'function') {
          try {
            const home = await withTimeout(mod.sandbox.discoveryHome(), 25000, 'home');
            const sections = home && Array.isArray(home.sections) ? home.sections : [];
            const firstItem = sections.flatMap((x) => (x && Array.isArray(x.items) ? x.items : []))[0];
            if (firstItem) qs.push(firstItem.title || firstItem.name);
          } catch (e) { res.homeError = clip(e && e.message || e); }
        }
        if (!qs.length) qs.push('One Piece');
      }
      for (const q of qs) {
        try { res.tests.push(await auditTitle(mod, q, {})); }
        catch (e) { res.tests.push({ query: q, ok: false, reason: 'crash: ' + clip(e && e.message || e) }); }
      }
    }
    res.ok = res.tests.some((t) => t.ok);
    res.okCount = res.tests.filter((t) => t.ok).length;
    res.hostsWithWorkingStreams = [...new Set(res.tests.flatMap((t) => (t.steps && t.steps.probes || []).filter((p) => p.ok).map((p) => p.host)))];
    res.hostsReturned = [...new Set(res.tests.flatMap((t) => (t.steps && t.steps.stream && t.steps.stream.hosts) || []))];
    res.fallbacksTested = res.tests.reduce((n, t) => n + Math.max(0, ((t.steps && t.steps.probes) || []).length - 1), 0);
    res.fallbacksWorking = res.tests.reduce((n, t) => n + Math.max(0, ((t.steps && t.steps.probes) || []).filter((p) => p.ok).length - 1), 0);
    res.durationMs = now() - res.startedAt;
    res.logs = mod.logs.slice(-40).map((l) => clip(l, 240));
  } catch (e) {
    res.ok = false; res.okCount = 0; res.error = clip(e && e.message || e, 300);
    res.durationMs = now() - res.startedAt;
  }
  return res;
}

(async () => {
  const repo = JSON.parse(fs.readFileSync(path.join(root, 'repository.json'), 'utf8'));
  let entries;
  if (oneModule) {
    const dir = DIRS[oneModule] || oneModule;
    const qs = oneQuery ? oneQuery.split('|').map((x) => x.trim()).filter(Boolean) : [];
    const r = await auditModule(oneModule, dir, qs);
    const txt = JSON.stringify(r, null, 1);
    fs.writeFileSync(outFile, txt);
    console.log(txt);
    process.exit(r.ok ? 0 : 2);
  }
  entries = repo.modules.map((m) => ({ id: m.moduleId, dir: DIRS[m.moduleId] || m.moduleId }));
  if (onlyList.length) entries = entries.filter((e) => onlyList.includes(e.id));
  const results = [];
  const concurrency = 4;
  let idx = 0;
  async function worker() {
    while (idx < entries.length) {
      const e = entries[idx++];
      const r = await auditModule(e.id, e.dir, []);
      results.push(r);
      console.log('[done] ' + e.id + ' ok=' + !!r.ok + ' tests=' + (r.tests || []).length + ' ' + (r.durationMs || 0) + 'ms');
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, worker));
  results.sort((a, b) => entries.findIndex((e) => e.id === a.moduleId) - entries.findIndex((e) => e.id === b.moduleId));
  const summary = {
    generatedAt: new Date().toISOString(),
    modules: results.length,
    ok: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).map((r) => r.moduleId),
    results,
  };
  fs.writeFileSync(outFile, JSON.stringify(summary, null, 1));
  console.log('\n=== SUMMARY ===');
  for (const r of results) {
    const t = r.tests && r.tests[0];
    const probes = t && t.steps && t.steps.probes || [];
    const good = probes.filter((p) => p.ok).map((p) => p.host);
    console.log([r.moduleId, r.ok ? 'OK' : 'FAIL', r.tests ? r.tests.length : 0, r.okCount || 0, r.fallbacksTested || 0, r.fallbacksWorking || 0, (r.hostsReturned || []).join(','), good.join(','), r.reason || (t && t.reason) || ''].join('\t'));
  }
  console.log('wrote ' + outFile);
  process.exit(0);
})();
