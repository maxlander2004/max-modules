/**
 * Movy 0.1.0-beta.13 - movies and TV from movy.sx.
 * Catalogue: TMDB (movy.sx uses TMDB ids; db.wecollege.net is the site's own
 * TMDB mirror and is used only when TMDB is unreachable).
 * Streams: the site's "original audio" servers on api.wecollege.net. Every
 * play fetches one short-lived seed, asks servers in small waves, decrypts the
 * answer and probes the stream before returning it.
 * German/French/Hindi/Spanish servers are not used: they are not English dub.
 * beta.7: every probed stream's length is checked against the expected runtime
 * (filler, trailers, wrong cuts and wrong episodes are skipped); dead servers
 * removed and the reliable ones asked first; vidrock "Atlas" is a last-resort
 * backup; 1080p is the default quality (4K and Auto stay selectable).
 */
(function () {
  'use strict';

  var MODULE = 'Movy';
  var SITE = 'https://www.movy.sx';
  var API = 'https://api.wecollege.net';
  var TMDB = 'https://api.themoviedb.org/3';
  var TMDB_KEY = 'e1a8efff4415028c5c266b3fcd50db6e';
  var TMDB_MIRROR = 'https://db.wecollege.net/3';
  var MAGIC = [109, 118, 109, 49];
  var UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  var FAKE = /tiktokcdn|ibyteimg|ad-site-i18n|\/obj\/ad-site|blank\.mp4|\.png(?:\?|$)/i;
  // Original-audio servers, asked in waves so a play costs one seed and a few
  // requests; later waves run only when earlier ones fail. beta.7 order comes
  // from two 28-title per-server sweeps (UK, 2026-12-18/19): Reno answered
  // with the right stream 28/28 both times, then Miami (26, 25), Boise (25,
  // 22) and Seattle (21, 21). Atlanta, Tampa and Orlando answered 404 on all
  // 56 calls each and are gone. Portland silently served 16.5-minute filler
  // or another cut for 7 titles in each sweep, so it is asked last and only
  // kept when its length passes the runtime check.
  // Within a wave, order is the preference for the route that plays first
  // (all are asked at once). Reno is listed last of wave 1: its own remux
  // sometimes ends in an empty 376-byte last segment (3 of 6 films checked),
  // so it serves as a backup and caption source rather than as the default.
  var SERVER_WAVES = [
    [
      { path: 'miami', name: 'Miami' },
      { path: 'boise', name: 'Boise' },
      { path: 'seattle', name: 'Seattle' },
      { path: 'reno', name: 'Reno' },
    ],
    [
      { path: 'vegas', name: 'Vegas' },
      { path: 'austin', name: 'Austin' },
      { path: 'phoenix', name: 'Phoenix' },
      { path: 'oakland', name: 'Oakland' },
    ],
    [
      { path: 'portland', name: 'Portland' },
    ],
  ];
  // Asked for subtitles only (no video checks) when the playing servers carry
  // no working English track. Austin never carried captions in the sweeps.
  var CAPTION_SERVERS = ['vegas', 'phoenix', 'oakland'];
  // Among routes that pass every check, the more reliable server plays first.
  function serverOrder(path) {
    var flat = [].concat.apply([], SERVER_WAVES).map(function (s) { return s.path; });
    var at = flat.indexOf(path);
    return at >= 0 ? at : (path === 'vidrock' ? 99 : 50);
  }
  // Last-resort backup provider, used only when no Movy server gives a stream
  // of the right length: vidrock's "Atlas" server (24/28 right in the sweep).
  // Its other servers (Nova, Astra) return image filler and are never used.
  var VIDROCK = 'https://vidrock.net';
  var VIDROCK_SERVERS = ['Atlas'];
  // The site's language servers. For a film whose original language matches,
  // they carry the original audio and join the first wave. Otherwise they are
  // a labelled last resort when no original-audio stream exists.
  var LANGUAGE_SERVERS = [
    { path: 'delhi', name: 'Delhi', audio: 'hi', serves: ['hi', 'ta', 'te', 'ml', 'kn', 'bn', 'mr', 'pa'] },
    { path: 'cancun', name: 'Cancun', audio: 'es', serves: ['es'] },
    { path: 'paris', name: 'Paris', audio: 'fr', serves: ['fr'] },
    { path: 'munich', name: 'Munich', audio: 'de', serves: ['de'], extra: { language: 'german' } },
    { path: 'berlin', name: 'Berlin', audio: 'de', serves: ['de'], germanTitle: true },
  ];
  var ENOUGH_SERVERS = 2;
  var WAVE_GRACE_MS = 1500;
  var REQUEST_LIMIT = 60;
  var RESOLVE_MS = 26000;
  // beta.9: wait after a "too many requests" answer that names no time. It
  // doubles on every further refusal (15 s up to 2 min) and starts over once
  // the host answers again. Before, one refusal blocked every play for 2 min.
  var COOLDOWN_MIN_MS = 15000;
  var COOLDOWN_MAX_MS = 120000;
  var refusals = {};
  var metadataCache = {};
  var metadataUrlCache = {};
  var sizeCache = {};
  var seedCache = {};
  var inflight = {};
  var seedRetryAt = 0;
  var mirrorPreferredUntil = 0;
  var hostRetryAt = {};
  var transportActive = 0;
  var transportQueue = [];

  function releaseTransport() {
    transportActive -= 1;
    while (transportQueue.length && transportActive < 4) {
      var entry = transportQueue.shift();
      if (entry.token.closed || !active(entry.ctx)) { entry.resolve(false); continue; }
      transportActive += 1;
      entry.resolve(true);
    }
  }

  function acquireTransport(ctx, token) {
    if (token.closed || !active(ctx)) return Promise.resolve(false);
    if (transportActive < 4) { transportActive += 1; return Promise.resolve(true); }
    return new Promise(function (resolve) { transportQueue.push({ ctx: ctx, token: token, resolve: resolve }); });
  }

  function cooldownUntil(response, host) {
    var value = String(header(response, 'retry-after') || '').trim();
    var delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
    if (isFinite(delay) && delay > 0) return Date.now() + delay;
    refusals[host] = (refusals[host] || 0) + 1;
    return Date.now() + Math.min(COOLDOWN_MAX_MS, COOLDOWN_MIN_MS * Math.pow(2, refusals[host] - 1));
  }

  function log(msg) {
    try { console.log('[' + MODULE + '] ' + String(msg || '')); } catch (_) {}
  }

  function clean(value) {
    return String(value == null ? '' : value).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function headers(extra) {
    var out = { 'User-Agent': UA, Accept: '*/*' };
    var src = extra || {};
    Object.keys(src).forEach(function (k) { out[k] = src[k]; });
    return out;
  }

  // beta.7: api.wecollege.net answers 403 {"error":"forbidden"} to /seed when
  // the request has no Accept-Language. Browsers and iOS (NSURLSession) send
  // one; Dart's HttpClient (Android, desktop) and node-fetch do not.
  function apiHeaders() {
    return { 'User-Agent': UA, Accept: 'application/json,text/plain,*/*',
      'Accept-Language': 'en-US,en;q=0.9', Origin: SITE, Referer: SITE + '/' };
  }

  // Every Movy CDN answers 403 without the site's Origin and Referer.
  function streamHeaders() {
    return { 'User-Agent': UA,
      Accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,video/*,*/*',
      Origin: SITE, Referer: SITE + '/' };
  }

  async function readBody(response) {
    if (!response) return '';
    if (typeof response.body === 'string' && response.body) return response.body;
    if (response.json && typeof response.json !== 'function') {
      try { return JSON.stringify(response.json); } catch (_) {}
    }
    if (typeof response.text === 'function') {
      try {
        var text = await response.text();
        if (typeof text === 'string' && text) return text;
      } catch (_) {}
    }
    if (typeof response.json === 'function') {
      try {
        var json = await response.json();
        if (json != null) return typeof json === 'string' ? json : JSON.stringify(json);
      } catch (_) {}
    }
    return '';
  }

  function header(response, name) {
    var values = response && response.headers;
    if (!values) return '';
    if (typeof values.get === 'function') return values.get(name) || '';
    var key = Object.keys(values).filter(function (k) { return k.toLowerCase() === name; })[0];
    return key ? String(values[key]) : '';
  }

  function failure(code, stage, status, text) {
    return { ok: false, status: status || 0, text: text || '', json: null, code: code, stage: stage };
  }

  function active(ctx) {
    return !ctx || (!ctx.closed && Date.now() < ctx.deadline && ctx.requests < REQUEST_LIMIT);
  }

  function withTimeout(promise, ms, fallback) {
    var timer;
    return Promise.race([promise, new Promise(function (resolve) {
      timer = setTimeout(function () { resolve(fallback); }, Math.max(1, ms));
    })]).then(function (value) {
      if (typeof clearTimeout === 'function') clearTimeout(timer);
      return value;
    }, function (error) {
      if (typeof clearTimeout === 'function') clearTimeout(timer);
      throw error;
    });
  }

  async function request(url, extraHeaders, ctx, stage) {
    stage = stage || 'metadata';
    if (!active(ctx)) return failure('budget_exhausted', stage);
    if (!safeUrl(url)) return failure('invalid_url', stage);
    var host = String(url).match(/^https:\/\/([^/?#]+)/i)[1].toLowerCase();
    if (Date.now() < (hostRetryAt[host] || 0)) {
      if (ctx) ctx.failure = failure('rate_limited', stage, 429);
      return failure('rate_limited', stage, 429);
    }
    if (ctx) ctx.requests += 1;
    var start = Date.now();
    var cap = ctx && ctx.catalogue ? 9000 : (stage === 'segment' || stage === 'variant' || stage === 'playlist' ? 6000 : 9000);
    // Subtitle lookups never hold playback for long: 1.5 s each, within a shared budget.
    if (/^caption/.test(stage)) {
      if (ctx && ctx.captionDeadline && start >= ctx.captionDeadline) return failure('caption_budget', stage);
      cap = Math.min(1500, ctx && ctx.captionDeadline ? ctx.captionDeadline - start : 1500);
    }
    var timeout = Math.min(cap, ctx ? ctx.deadline - start : cap);
    var token = { closed: false };
    var result = await withTimeout((async function () {
      if (!(await acquireTransport(ctx, token))) return failure('budget_exhausted', stage);
      try {
        if (token.closed || !active(ctx)) return failure('budget_exhausted', stage);
        if (Date.now() < (hostRetryAt[host] || 0)) return failure('rate_limited', stage, 429);
        if (typeof fetchv2 !== 'function') return failure('transport_missing', stage);
        var response = await fetchv2(url, headers(extraHeaders), 'GET', null,
          { maxBytesHint: stage === 'segment' ? 2500000 : 1500000, responseClass: stage === 'segment' ? 'binary' : 'text' });
        var status = Number(response && response.status) || 0;
        if (status === 429 || (status === 503 && header(response, 'retry-after'))) {
          var until = cooldownUntil(response, host);
          hostRetryAt[host] = Math.max(hostRetryAt[host] || 0, until);
          if (host === 'api.wecollege.net') seedRetryAt = Math.max(seedRetryAt, until);
          if (ctx) ctx.failure = failure('rate_limited', stage, status);
          return failure('rate_limited', stage, status);
        }
        if (ctx && (ctx.closed || Date.now() >= ctx.deadline)) return failure('budget_exhausted', stage);
        var text = await readBody(response);
        if (ctx && (ctx.closed || Date.now() >= ctx.deadline)) return failure('budget_exhausted', stage);
        if (status < 200 || status >= 300) {
          return failure(status === 429 ? 'rate_limited' : 'http_error', stage, status, text.slice(0, 200));
        }
        delete refusals[host];
        var json = null;
        try { json = JSON.parse(text); } catch (_) {}
        return { ok: true, status: status, text: text, json: json, stage: stage,
          contentType: header(response, 'content-type') };
      } catch (_) { return failure('transport_error', stage); }
      finally { releaseTransport(); }
    })(), timeout, failure('timeout', stage));
    token.closed = true;
    if (ctx && !ctx.closed) {
      if (result.code === 'timeout' && (!ctx.failure || ctx.failure.code !== 'rate_limited')) {
        ctx.failure = result;
      }
      ctx.diagnostics.push({ stage: stage, status: result.status, code: result.code || 'ok',
        ms: Date.now() - start });
    }
    return result;
  }

  // One retry for a transient failure (5xx or no answer at all), only while the
  // operation has time left for it. Timeouts, 4xx and rate limits are final.
  async function requestRetry(url, extraHeaders, ctx, stage) {
    var first = await request(url, extraHeaders, ctx, stage);
    var transient = !first.ok && first.code !== 'timeout' && first.code !== 'rate_limited' &&
      first.code !== 'budget_exhausted' && (first.status >= 500 || first.code === 'transport_error' ||
        (first.code === 'http_error' && !first.status));
    if (!transient || !active(ctx) || (ctx && ctx.deadline - Date.now() < 6000)) return first;
    await new Promise(function (resolve) { setTimeout(resolve, 400); });
    if (!active(ctx)) return first;
    if (ctx) ctx.diagnostics.push({ stage: stage, code: 'retry', status: first.status });
    return request(url, extraHeaders, ctx, stage);
  }

  function safeUrl(value) {
    var match = String(value || '').match(/^https:\/\/([a-z0-9.-]+)(?::443)?(?:[/?#]|$)/i);
    if (!match || /[\s\\]/.test(value)) return false;
    var host = match[1].toLowerCase();
    return host.indexOf('.') > 0 && !/^[\d.]+$/.test(host) &&
      !/(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(host);
  }

  // ---- Catalogue (TMDB) -------------------------------------------------

  async function tmdb(path, ctx) {
    if (!active(ctx)) throw new Error('Metadata request budget exhausted.');
    var cached = metadataCache[path];
    if (cached && cached.expires > Date.now()) return cached.data;
    var sep = path.indexOf('?') >= 0 ? '&' : '?';
    var urls = [
      TMDB + path + sep + 'api_key=' + encodeURIComponent(TMDB_KEY) + '&language=en-US',
      TMDB_MIRROR + path + sep + 'language=en',
    ];
    if (Date.now() < mirrorPreferredUntil) urls.reverse();
    var last = null;
    var lastUrlTried = urls[urls.length - 1];
    for (var i = 0; i < urls.length; i += 1) {
      lastUrlTried = urls[i];
      if (!active(ctx)) break;
      var mirror = urls[i].indexOf(TMDB_MIRROR) === 0;
      // The first host gets one retry on a 5xx/network failure; the second is the fallback.
      var res = await (i === 0 ? requestRetry : request)(urls[i], mirror ? apiHeaders() : { Accept: 'application/json', 'Accept-Language': 'en-US,en;q=0.9' }, ctx, 'metadata');
      var identity = path.match(/^\/(?:movie|tv)\/(\d+)(?:\?|$)/);
      var seasonIdentity = path.match(/^\/tv\/\d+\/season\/(\d+)(?:\?|$)/);
      if (res.ok && res.json && ((identity && String(res.json.id) !== identity[1]) ||
          (seasonIdentity && (!Array.isArray(res.json.episodes) ||
            (res.json.season_number != null && Number(res.json.season_number) !== Number(seasonIdentity[1])))))) {
        res = failure('metadata_identity_mismatch', 'metadata', res.status);
      }
      if (res.ok && res.json && typeof res.json === 'object' && !res.json.status_code) {
        if (!active(ctx)) break;
        // TMDB failed and the mirror answered: try the mirror first for a while.
        if (mirror) mirrorPreferredUntil = Date.now() + 600000;
        var keys = Object.keys(metadataCache);
        if (keys.length >= 40) delete metadataCache[keys[0]];
        metadataCache[path] = { data: res.json, expires: Date.now() + 300000 };
        metadataUrlCache[path] = urls[i];
        return res.json;
      }
      last = res.ok ? failure('invalid_json', 'metadata', res.status) : res;
    }
    var lastStatus = Number(last && last.status) || 0;
    var error = new Error(lastStatus === 0 ? 'Timed out.' : 'Metadata is unavailable.');
    error.result = last;
    error.status = lastStatus;
    error.url = lastUrlTried;
    throw error;
  }

  function href(type, id, season, episode) {
    var base = SITE + '/' + type + '/' + id;
    if (type === 'tv' && season && episode) return base + '/' + season + '/' + episode;
    return base;
  }

  /**
   * Accepts Movy links (with locale prefix and ?play=true), TMDB links and the
   * short "tv:ID:S:E" form, e.g. https://www.movy.sx/tv/247718/2/5?play=true.
   */
  function parseHref(value) {
    var raw = String(value || '').trim();
    var m = raw.match(/^(movie|tv):([1-9]\d*)(?::([1-9]\d*):([1-9]\d*))?$/i);
    if (!m) {
      m = raw.match(/^(?:https?:\/\/)?(?:www\.)?movy\.[a-z]+\/(?:[a-z]{2}\/)?(movie|tv)\/([1-9]\d*)(?:\/([1-9]\d*)\/([1-9]\d*))?\/?(?:[?#].*)?$/i);
    }
    if (!m) {
      var tm = raw.match(/^https:\/\/(?:www\.)?themoviedb\.org\/(movie|tv)\/([1-9]\d*)\/?(?:\?season=([1-9]\d*)&episode=([1-9]\d*))?(?:#.*)?$/i);
      if (tm) m = tm;
    }
    if (!m) return null;
    var type = m[1].toLowerCase();
    if (type === 'movie' && (m[3] || m[4])) return null;
    return {
      type: type,
      id: String(m[2]),
      season: m[3] ? Number(m[3]) : null,
      episode: m[4] ? Number(m[4]) : null,
    };
  }

  function image(path, size) {
    return path ? 'https://image.tmdb.org/t/p/' + (size || 'w500') + path : '';
  }

  function mapItem(row, forcedType) {
    if (!row) return null;
    var type = String(forcedType || row.media_type || '').toLowerCase();
    if (type !== 'movie' && type !== 'tv') return null;
    if (row.adult === true) return null;
    var id = Number(row.id);
    var title = clean(row.title || row.name || row.original_title || row.original_name);
    if (!Number.isSafeInteger(id) || id < 1 || !title) return null;
    var year = String(row.release_date || row.first_air_date || '').slice(0, 4);
    var poster = image(row.poster_path);
    return {
      id: href(type, id),
      href: href(type, id),
      title: title + (year ? ' (' + year + ')' : ''),
      image: poster,
      poster: poster,
      backdrop: image(row.backdrop_path, 'w1280'),
      type: type,
      mediaType: type,
      year: year || undefined,
      tmdbId: id,
    };
  }

  // ---- Source decryption (same scheme as the site's player) ---------------

  function u32(x) { return x >>> 0; }

  function imul(a, b) {
    if (typeof Math.imul === 'function') return Math.imul(a, b) >>> 0;
    a = a >>> 0;
    b = b >>> 0;
    var ah = (a >>> 16) & 0xffff, al = a & 0xffff;
    var bh = (b >>> 16) & 0xffff, bl = b & 0xffff;
    return ((al * bl + (((ah * bl + al * bh) << 16) >>> 0)) >>> 0) >>> 0;
  }

  function mix(e) {
    e = u32(e);
    e ^= e >>> 16;
    e = imul(e, 2246822507);
    e ^= e >>> 13;
    e = imul(e, 3266489909);
    e ^= e >>> 16;
    return u32(e);
  }

  function rotl(e, t) {
    e = u32(e);
    t = t & 31;
    if (!t) return e;
    return u32((e << t) | (e >>> (32 - t)));
  }

  function b64Decode(input) {
    var s = String(input || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
    var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var out = [], buf = 0, bits = 0;
    for (var i = 0; i < s.length; i += 1) {
      var ch = s.charAt(i);
      if (ch === '=') break;
      var v = alphabet.indexOf(ch);
      if (v < 0) continue;
      buf = ((buf << 6) | v) & 0xffffff;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out.push((buf >>> bits) & 0xff);
      }
    }
    return out;
  }

  function utf8Decode(bytes) {
    var out = '';
    var i = 0;
    while (i < bytes.length) {
      var c = bytes[i];
      i += 1;
      if (c < 0x80) out += String.fromCharCode(c);
      else if (c < 0xe0) {
        out += String.fromCharCode(((c & 0x1f) << 6) | (bytes[i] & 0x3f));
        i += 1;
      } else if (c < 0xf0) {
        out += String.fromCharCode(((c & 0x0f) << 12) | ((bytes[i] & 0x3f) << 6) | (bytes[i + 1] & 0x3f));
        i += 2;
      } else {
        var cp = ((c & 7) << 18) | ((bytes[i] & 0x3f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f);
        i += 3;
        cp -= 0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
      }
    }
    return out;
  }

  function keystate(seed, mediaId) {
    var S = Object.create(null);
    var fnv = 2166136261;
    var seedStr = String(seed || '');
    for (var i = 0; i < seedStr.length; i += 1) fnv = imul(fnv ^ seedStr.charCodeAt(i), 16777619);
    var a = mix(mix(fnv) ^ mix(u32(Number(mediaId) || 0) ^ 2654435769));
    for (var e = 0; e < 8; e += 1) {
      var slot = a % 61;
      a = rotl(u32(a + 2654435769), 7 + (7 & e));
      S[slot] = u32(a ^ mix(a));
      a = mix(u32(a + slot));
    }
    return { S: S, acc: mix(u32(2779096485 ^ a)) };
  }

  function nextWord(state, counter) {
    var r = state.S;
    var o = state.acc;
    var n = o % 61;
    var present = Object.prototype.hasOwnProperty.call(r, n);
    var mask = present ? 0xffffffff : 0;
    var l = present ? u32(r[n]) : 0;
    var aVal = u32(l ^ imul(2654435769, counter + 1));
    var d = u32(u32(o ^ aVal) | u32(o & aVal & mask));
    d = u32(rotl(u32(d + o), 31 & n) ^ rotl(o, 31 & imul(n, 7)));
    o = mix(u32(d + 2654435769));
    r[n] = o;
    state.acc = o;
    return o;
  }

  function decrypt(payload, seed, mediaId) {
    var raw = b64Decode(String(payload || '').trim().replace(/^"|"$/g, ''));
    if (raw.length <= MAGIC.length) throw new Error('empty payload');
    var state = keystate(seed, mediaId);
    var counter = 0;
    for (var i = 0; i < raw.length;) {
      var w = nextWord(state, counter);
      counter += 1;
      raw[i] ^= w & 255; i += 1;
      if (i < raw.length) { raw[i] ^= (w >>> 8) & 255; i += 1; }
      if (i < raw.length) { raw[i] ^= (w >>> 16) & 255; i += 1; }
      if (i < raw.length) { raw[i] ^= (w >>> 24) & 255; i += 1; }
    }
    for (var m = 0; m < MAGIC.length; m += 1) {
      if (raw[m] !== MAGIC[m]) throw new Error('decrypt magic mismatch');
    }
    return utf8Decode(raw.slice(MAGIC.length));
  }

  // ---- Seeds ------------------------------------------------------------

  /** One seed per title for its lifetime, as the site does; /seed is rate limited. */
  async function getSeed(mediaId, ctx, fresh) {
    if (Date.now() < seedRetryAt) {
      ctx.failure = failure('rate_limited', 'seed', 429);
      return '';
    }
    var cached = seedCache[mediaId];
    if (!fresh && cached && cached.expires > Date.now()) return cached.seed;
    var res = await requestRetry(API + '/seed?mediaId=' + encodeURIComponent(mediaId), apiHeaders(), ctx, 'seed');
    var seed = res.ok && res.json && res.json.seed ? String(res.json.seed) : '';
    if (!seed) {
      var limited = res.status === 429 || /rate_limited/.test(res.text || '');
      if (limited) seedRetryAt = Math.max(seedRetryAt, hostRetryAt['api.wecollege.net'] || Date.now() + COOLDOWN_MIN_MS);
      ctx.failure = limited ? failure('rate_limited', 'seed', res.status || 429) :
        (res.ok ? failure('empty_seed', 'seed', res.status) : res);
      return '';
    }
    var ttl = Number(res.json.ttlMs) || 30000;
    var keys = Object.keys(seedCache);
    if (keys.length >= 16) delete seedCache[keys[0]];
    seedCache[mediaId] = { seed: seed, expires: Date.now() + Math.max(5000, ttl - 5000) };
    return seed;
  }

  // ---- Streams ----------------------------------------------------------

  function attributes(line) {
    var out = {};
    var pattern = /([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g;
    var match;
    while ((match = pattern.exec(line))) out[match[1]] = match[2] == null ? match[3] : match[2];
    return out;
  }

  function joinUrl(base, rel) {
    rel = String(rel || '').trim();
    if (!rel || /[\s\\]/.test(rel)) return '';
    if (/^[a-z][a-z0-9+.-]*:/i.test(rel)) return safeUrl(rel) ? rel : '';
    var match = String(base).match(/^(https:\/\/[^/]+)(\/[^?#]*)?(?:\?[^#]*)?/i);
    if (!match) return '';
    if (rel.indexOf('//') === 0) return safeUrl('https:' + rel) ? 'https:' + rel : '';
    var path = match[2] || '/';
    if (rel.charAt(0) === '?') return match[1] + path + rel;
    if (rel.charAt(0) !== '/') rel = path.slice(0, path.lastIndexOf('/') + 1) + rel;
    var suffix = rel.match(/[?#].*$/);
    var parts = rel.replace(/[?#].*$/, '').split('/');
    var normalized = [];
    parts.forEach(function (part) {
      if (part === '..') normalized.pop();
      else if (part !== '.' && part !== '') normalized.push(part);
    });
    var result = match[1] + '/' + normalized.join('/') + (suffix ? suffix[0] : '');
    return safeUrl(result) ? result : '';
  }

  function firstVariant(text, base) {
    var lines = String(text || '').split(/\r?\n/);
    var best = '', bestHeight = -1, maxHeight = 0;
    for (var i = 0; i < lines.length; i += 1) {
      if (lines[i].indexOf('#EXT-X-STREAM-INF') !== 0) continue;
      var size = String(attributes(lines[i]).RESOLUTION || '').split('x');
      var h = Number(size[1]) || 0;
      if (h > maxHeight) maxHeight = h;
      for (var j = i + 1; j < lines.length; j += 1) {
        var next = lines[j].trim();
        if (!next || next.charAt(0) === '#') continue;
        // Probe a 1080p-or-lower rendition: cheaper than 4K, same token.
        var score = h > 1080 ? 0 : h;
        if (score > bestHeight) { bestHeight = score; best = joinUrl(base, next); }
        break;
      }
    }
    return { url: best, maxHeight: maxHeight };
  }

  /** Total length in seconds of a media playlist (sum of #EXTINF), or 0. */
  function playlistSeconds(text) {
    var total = 0;
    var pattern = /#EXTINF:\s*([\d.]+)/g;
    var match;
    while ((match = pattern.exec(String(text || '')))) total += Number(match[1]) || 0;
    return total;
  }

  /**
   * Is this stream the right length for the title? 'ok', 'suspect' (kept only
   * as a last resort) or 'bad' (never used). Thresholds come from the 2026-12-18
   * sweeps (212 right streams, 12 wrong ones, against TMDB runtimes):
   * - right films measured 0.91-1.10 x runtime (credits, Gladiator extended
   *   cut); wrong ones 0.10-0.83 x (16.5-min filler, other cuts). 'ok' is
   *   0.86-1.40 x (room for longer extended cuts), or within 10 min short /
   *   25 min long. Below 0.70 x or above 1.80 x is 'bad'.
   * - right episodes measured 0.91-1.53 x (a 32-min extended Office cut of a
   *   21-min episode); wrong ones 0.34 x and 0.79 x (filler) and 1.78 x
   *   (Stranger Things S4E1: another episode, 140 min for 79). 'ok' is
   *   0.85-1.60 x, or within 3 min short / 12 min long; 'bad' is below
   *   0.55 x or above 1.70 x.
   * - Without a known runtime only clear junk is caught: under 5 min is
   *   'bad' and a film under 20 min is 'suspect'.
   */
  function lengthVerdict(seconds, expect) {
    if (!seconds) return 'unknown';
    var minutes = seconds / 60;
    if (minutes < 5) return 'bad';
    var film = !expect || expect.type !== 'tv';
    if (!expect || !(expect.minutes > 0)) return film && minutes < 20 ? 'suspect' : 'ok';
    var ratio = minutes / expect.minutes, diff = minutes - expect.minutes;
    if (film) {
      if (ratio < 0.7 || ratio > 1.8) return 'bad';
      return (ratio >= 0.86 || diff >= -10) && (ratio <= 1.4 || diff <= 25) ? 'ok' : 'suspect';
    }
    if (ratio < 0.55 || ratio > 1.7) return 'bad';
    return (ratio >= 0.85 || diff >= -3) && (ratio <= 1.6 || diff <= 12) ? 'ok' : 'suspect';
  }

  function firstSegment(text, base) {
    var lines = String(text || '').split(/\r?\n/);
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === '#') continue;
      return joinUrl(base, line);
    }
    return '';
  }

  function looksLikeMedia(segment) {
    var sample = segment.text || '';
    if (!sample || sample.length < 16) return 'seg_empty';
    if (/^\s*(?:#EXTM3U|\{|\[)/.test(sample)) return 'seg_not_media';
    if (/^\s*<(?:!doctype|html|\?xml)/i.test(sample)) return 'seg_html';
    var ts = sample.charCodeAt(0) === 0x47;
    var mp4 = /^(?:ftyp|styp|moof|sidx)$/.test(sample.slice(4, 8));
    if (/PNG|JFIF|GIF8|WEBP/.test(sample.slice(0, 64)) && !ts && !mp4) return 'seg_image';
    if (/^(?:text\/|application\/(?:json|vnd.apple.mpegurl|x-mpegurl))/i.test(segment.contentType || '') &&
        !ts && !mp4) return 'seg_wrong_type';
    return '';
  }

  /** Checks the link answers like video: playlist, media playlist and a first segment. */
  async function probe(url, streamType, hdrs, ctx) {
    if (!url || FAKE.test(url)) return { ok: false, reason: 'fake_url' };
    if (streamType === 'mp4') {
      var head = await request(url, Object.assign({}, hdrs, { Range: 'bytes=0-4095' }), ctx, 'segment');
      if (!head.ok) return { ok: false, reason: 'mp4_' + (head.status || head.code) };
      var bad = looksLikeMedia(head);
      return bad ? { ok: false, reason: bad } : { ok: true };
    }
    var playlist = await request(url, hdrs, ctx, 'playlist');
    if (!playlist.ok || playlist.text.indexOf('#EXTM3U') < 0) {
      return { ok: false, reason: 'not_hls', status: playlist.status };
    }
    var body = playlist.text, mediaUrl = url, maxHeight = 0;
    if (body.indexOf('#EXT-X-STREAM-INF') >= 0) {
      var picked = firstVariant(body, url);
      mediaUrl = picked.url;
      maxHeight = picked.maxHeight;
      if (!mediaUrl) return { ok: false, reason: 'no_variant' };
      var variant = await request(mediaUrl, hdrs, ctx, 'variant');
      if (!variant.ok || variant.text.indexOf('#EXTM3U') < 0) return { ok: false, reason: 'variant_fail' };
      body = variant.text;
    }
    // The media playlist is already here, so its length costs no extra request.
    var seconds = playlistSeconds(body);
    var seg = firstSegment(body, mediaUrl);
    if (!seg || FAKE.test(seg)) return { ok: false, reason: 'no_segment' };
    var segment = await request(seg, Object.assign({}, hdrs, { Range: 'bytes=0-4095' }), ctx, 'segment');
    if (!segment.ok) return { ok: false, reason: 'seg_' + (segment.status || segment.code) };
    var reason = looksLikeMedia(segment);
    return reason ? { ok: false, reason: reason } : { ok: true, seconds: seconds, maxHeight: maxHeight,
      segments: mediaSegments(body, mediaUrl) };
  }

  /** probe() plus the length check; a 'bad' length is a failed probe. */
  async function probeLength(url, streamType, hdrs, ctx) {
    var check = await probe(url, streamType, hdrs, ctx);
    if (!check.ok) return check;
    check.length = lengthVerdict(check.seconds, ctx.expect);
    check.minutes = check.seconds ? Math.round(check.seconds / 6) / 10 : null;
    if (check.length === 'bad') return { ok: false, reason: 'wrong_length_' + check.minutes + 'min', minutes: check.minutes };
    return check;
  }

  /** Ordered media URLs (init map plus segments) from one HLS media playlist. */
  function mediaSegments(text, base) {
    var body = String(text || '');
    if (body.indexOf('#EXT-X-STREAM-INF') >= 0) return [];
    var out = [];
    var map = body.match(/#EXT-X-MAP:URI="([^"]+)"/);
    if (map) {
      var init = joinUrl(base, map[1]);
      if (init) out.push(init);
    }
    var lines = body.split(/\r?\n/);
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === '#') continue;
      var url = joinUrl(base, line);
      if (url) out.push(url);
    }
    return out;
  }

  function sizeKey(url) {
    var m = String(url || '').match(/^(https:\/\/[^/]+)(\/[^?#]*)/);
    return m ? m[1] + m[2] : String(url || '').split(/[?#]/)[0];
  }

  /**
   * Exact file size stated by the host. A 1-byte range request answers
   * Content-Range bytes 0-0/<total>. Returns 0 when the host does not state it.
   */
  async function rangeTotal(url, hdrs, waitMs) {
    if (typeof fetchv2 !== 'function' || !safeUrl(url)) return 0;
    try {
      var extra = Object.assign({}, hdrs, { Range: 'bytes=0-0' });
      var response = await withTimeout(fetchv2(url, headers(extra), 'GET', null,
        { maxBytesHint: 2048, responseClass: 'binary' }), waitMs || 5000, null);
      if (!response) return 0;
      var status = Number(response.status) || 0;
      if (status !== 206 && status !== 200) return 0;
      try {
        if (typeof response.text === 'function') await response.text();
        else if (typeof response.arrayBuffer === 'function') await response.arrayBuffer();
      } catch (_) {}
      var cr = String(header(response, 'content-range') || '');
      var total = Number((cr.match(/\/(\d+)\s*$/) || [])[1] || 0);
      if (!total && status === 206) total = Number(header(response, 'content-length') || 0) || 0;
      return Number.isSafeInteger(total) && total > 0 ? total : 0;
    } catch (_) { return 0; }
  }

  /**
   * Sum the host's own Content-Length for every segment (and init map) of a
   * media playlist. No estimates: any missing answer leaves the quality with no
   * size. A small cache avoids repeating ~1000 probes on later plays.
   */
  async function attachGroupSizes(row, ctx) {
    if (!row || !Array.isArray(row.qualities) || !row.qualities.length) return;
    if (typeof fetchv2 !== 'function') return;
    var hdrs = row.headers || {};
    var keys = row.qualities.map(function (q) { return sizeKey(q.url); });
    // The 1080p cap wrapper drops 4K rows when lower qualities exist, so do not
    // spend ~1000 extra probes on a row that will never be returned.
    var hasLower = row.qualities.some(function (q) { return q.height && q.height <= 1080; });
    var cached = {};
    row.qualities.forEach(function (q, qi) {
      var hit = sizeCache[keys[qi]];
      if (hit && hit.expires > Date.now()) {
        q.size = hit.bytes;
        q.videoSize = hit.bytes;
        cached[qi] = true;
      }
    });
    var pending = [];
    row.qualities.forEach(function (q, qi) {
      if (!cached[qi] && !(hasLower && q.height > 1080)) pending.push(qi);
    });
    if (pending.length) {
      var hardDeadline = Math.min(Date.now() + 15000, ctx.deadline - 4000);
      if (hardDeadline <= Date.now()) return;
      // Direct files: one range request each. HLS: one playlist per quality,
      // then shared workers sum every segment's stated length.
      var tasks = [];
      var expected = {};
      var sums = {};
      var bad = {};
      var done = {};
      for (var pi = 0; pi < pending.length; pi += 1) {
        var qi = pending[pi], q = row.qualities[qi];
        expected[qi] = 0; sums[qi] = 0; bad[qi] = false; done[qi] = 0;
        if (q.streamType === 'mp4') {
          var direct = await rangeTotal(q.url, hdrs, Math.min(6000, hardDeadline - Date.now()));
          if (direct) { sums[qi] = direct; expected[qi] = 1; done[qi] = 1; }
          else bad[qi] = true;
          continue;
        }
        var segments = [];
        if (q.url === row.url && Array.isArray(row.segments) && row.segments.length) {
          segments = row.segments;
        } else {
          if (ctx.requests >= REQUEST_LIMIT - 3 || Date.now() > hardDeadline - 1500) { bad[qi] = true; continue; }
          var pl = await request(q.url, hdrs, ctx, 'playlist');
          if (!pl.ok || pl.text.indexOf('#EXTM3U') < 0) { bad[qi] = true; continue; }
          segments = mediaSegments(pl.text, q.url);
        }
        if (!segments.length) { bad[qi] = true; continue; }
        expected[qi] = segments.length;
        for (var si = 0; si < segments.length; si += 1) tasks.push({ qi: qi, url: segments[si] });
      }
      if (tasks.length) {
        var next = 0;
        async function worker() {
          while (next < tasks.length && Date.now() < hardDeadline && !ctx.closed) {
            var task = tasks[next++];
            var bytes = await rangeTotal(task.url, hdrs, Math.min(6000, hardDeadline - Date.now()));
            if (bytes > 0) { sums[task.qi] += bytes; done[task.qi] += 1; }
            else bad[task.qi] = true;
          }
        }
        var workers = [];
        for (var wi = 0; wi < 20; wi += 1) workers.push(worker());
        await Promise.all(workers);
      }
      for (var pj = 0; pj < pending.length; pj += 1) {
        var qj = pending[pj];
        if (bad[qj] || !expected[qj] || done[qj] !== expected[qj] || !(sums[qj] > 0)) continue;
        row.qualities[qj].size = sums[qj];
        row.qualities[qj].videoSize = sums[qj];
        sizeCache[keys[qj]] = { bytes: sums[qj], expires: Date.now() + 6 * 3600 * 1000 };
      }
    }
    for (var i = 0; i < row.qualities.length; i += 1) {
      var qq = row.qualities[i];
      if (qq.url === row.url && qq.size) {
        row.size = qq.size;
        row.videoSize = qq.size;
        break;
      }
    }
    if (!row.size) {
      var first = row.qualities.filter(function (q) { return q.url === row.url && q.size; })[0];
      if (first) { row.size = first.size; row.videoSize = first.size; }
    }
  }

  function heightOf(value) {
    var text = String(value || '');
    if (/4k|2160|uhd/i.test(text)) return 2160;
    var m = text.match(/(\d{3,4})p/i);
    return m ? Number(m[1]) : 0;
  }

  function streamTypeOf(url) {
    return /\/mp4\/|\.mp4(?:[?#]|$)/i.test(url) ? 'mp4' : 'hls';
  }

  var LANG_CODES = { english: 'en', spanish: 'es', french: 'fr', german: 'de', italian: 'it',
    portuguese: 'pt', arabic: 'ar', japanese: 'ja', korean: 'ko', chinese: 'zh', russian: 'ru',
    hindi: 'hi', turkish: 'tr', dutch: 'nl', polish: 'pl', swedish: 'sv', greek: 'el',
    thai: 'th', vietnamese: 'vi', indonesian: 'id', romanian: 'ro', ukrainian: 'uk',
    czech: 'cs', danish: 'da', finnish: 'fi', hebrew: 'he', hungarian: 'hu', norwegian: 'no',
    eng: 'en', spa: 'es', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', por: 'pt',
    ara: 'ar', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh', rus: 'ru', hin: 'hi', tur: 'tr' };
  ['en','es','fr','de','it','pt','ar','ja','ko','zh','ru','hi','tr','nl','pl','sv','el','th','vi','id','ro','uk','cs','da','fi','he','hu','no'].forEach(function (code) { LANG_CODES[code] = code; });

  function subtitleLanguage(row, url) {
    var text = String(row.lang || row.language || row.label || '').toLowerCase();
    var words = text.split(/[^a-z]+/).filter(Boolean);
    for (var i = 0; i < words.length; i += 1) {
      if (LANG_CODES[words[i]]) return LANG_CODES[words[i]];
    }
    var ext = String(url).match(/\.([a-z]{2,3})\.(?:srt|vtt)(?:[?#]|$)/i);
    if (ext && LANG_CODES[ext[1].toLowerCase()]) return LANG_CODES[ext[1].toLowerCase()];
    if (LANG_CODES[words[0]]) return LANG_CODES[words[0]];
    return 'und';
  }

  var LANG_NAMES = {};
  Object.keys(LANG_CODES).forEach(function (name) {
    if (name.length > 3) LANG_NAMES[LANG_CODES[name]] = name.charAt(0).toUpperCase() + name.slice(1);
  });

  // "Original--English-United-Kingdom--SDH" -> "English (United Kingdom) SDH";
  // "eng (forced)" -> "English (forced)".
  function subtitleLabel(row, lang) {
    var raw = clean(row.label || row.lang || row.language || 'Subtitle');
    var label;
    if (/\s-\s/.test(raw)) {
      // "Arabic - Arabic" -> "Arabic"; "Chinese - Chinese Simplified" -> "Chinese Simplified"
      var halves = raw.split(/\s-\s/);
      label = halves[1].indexOf(halves[0]) === 0 ? halves[1] : halves.join(' - ');
    } else {
      var parts = raw.replace(/^Original--/i, '').split('--');
      var main = parts[0].split('-');
      label = main[0] + (main.length > 1 ? ' (' + main.slice(1).join(' ') + ')' : '');
      label = clean(label + (parts.length > 1 ? ' ' + parts.slice(1).join(' ') : '')) || 'Subtitle';
    }
    var code = label.match(/^([a-z]{2,3})\b(.*)$/i);
    if (code && LANG_CODES[code[1].toLowerCase()] && LANG_NAMES[lang]) label = LANG_NAMES[lang] + code[2];
    return label;
  }

  // Full English first, then SDH, then forced-only tracks, then other languages.
  function captionRank(track) {
    var forced = /forced/i.test(track.label) ? 2 : /sdh|cc\b/i.test(track.label) ? 1 : 0;
    return (track.lang === 'en' ? 0 : 10) + forced;
  }

  function mapCaptions(rawList, seen, out) {
    (Array.isArray(rawList) ? rawList : []).forEach(function (row) {
      if (!row || typeof row !== 'object') return;
      var file = String(row.url || row.file || row.src || '').trim();
      if (!safeUrl(file) || seen[file] || /thumb|sprite/i.test(file)) return;
      // Some servers name real WebVTT files "video.m3u8"; keep those only once checked.
      if (/\.m3u8(?:[?#]|$)/i.test(file) && !row._webvtt) return;
      var declared = String(row.format || '').toLowerCase();
      declared = { webvtt: 'vtt', 'text/vtt': 'vtt', subrip: 'srt', 'application/x-subrip': 'srt' }[declared] || declared;
      if ((declared && declared !== 'srt' && declared !== 'vtt') || /\.(?:ass|ssa|ttml|xml|json)(?:[?#]|$)/i.test(file)) return;
      var extension = row._webvtt ? [null, 'vtt'] : file.match(/\.(srt|vtt)(?:[?#]|$)/i);
      seen[file] = true;
      var lang = subtitleLanguage(row, file);
      var captionHeaders = streamHeaders();
      Object.keys(row.headers || {}).forEach(function (name) {
        var value = row.headers[name];
        if (/^[A-Za-z0-9-]+$/.test(name) && typeof value === 'string' && !/[\r\n]/.test(value)) captionHeaders[name] = value;
      });
      out.push({
        id: file,
        url: file,
        file: file,
        label: subtitleLabel(row, lang),
        language: lang,
        lang: lang,
        kind: 'subtitles',
        format: extension ? extension[1].toLowerCase() : (declared || undefined),
        headers: captionHeaders,
      });
    });
    return out;
  }

  // Austin and Delhi label sources by audio language ("Hindi", "Tamil")
  // instead of resolution.
  function qualityLanguage(value) {
    var word = String(value || '').trim().toLowerCase();
    return /^[a-z]{4,}$/.test(word) && LANG_CODES[word] ? LANG_CODES[word] : '';
  }

  function audioLabel(code) {
    return LANG_NAMES[code] ? LANG_NAMES[code] + ' audio' : 'audio ' + code;
  }

  async function buildGroup(server, list, hdrs, master, audio, original, ctx) {
    var qualities = list.map(function (src) {
      var url = String(src.url);
      var height = heightOf(src.quality);
      return { label: height ? height + 'p' : 'Auto', height: height, url: url, headers: hdrs,
        streamType: streamTypeOf(url) };
    }).sort(function (a, b) { return b.height - a.height; });
    // Unlabelled links (no height) become "Source 2", "Source 3" in the menu.
    var unnamed = 0;
    qualities.forEach(function (q) {
      if (!q.height) { unnamed += 1; q.label = 'Source ' + unnamed; }
    });
    // beta.7: start on the best labelled rendition at or below 1080p. The app
    // plays the highest numbered quality it is given, and a 4K (~16 Mbps)
    // rendition made films buffer. Without labelled renditions, the site's
    // master playlist ("Auto") is played.
    var sized = qualities.filter(function (q) { return q.height && q.height <= 1080; });
    var primary = sized.filter(function (q) { return q.streamType === 'hls'; })[0] ||
      (master ? { url: master, streamType: 'hls', label: 'Auto', height: 0 } : (sized[0] || qualities[0]));
    var check = await probeLength(primary.url, primary.streamType, hdrs, ctx);
    // A wrong length is the title's content, not the link: another rendition won't fix it.
    if (!check.ok && !/^wrong_length/.test(check.reason || '') && active(ctx)) {
      var fallback = master && primary.url !== master ? { url: master, streamType: 'hls', label: 'Auto', height: 0 } :
        qualities.filter(function (q) { return q.url !== primary.url; })[0];
      if (fallback) {
        var second = await probeLength(fallback.url, fallback.streamType, hdrs, ctx);
        if (second.ok) { primary = fallback; check = second; }
      }
    }
    if (!check.ok) return { server: null, reason: check.reason || 'probe_failed' };
    // A single unlabelled link that turned out to be a master playlist is "Auto".
    var label = primary.label || 'Auto';
    if (qualities.length === 1 && !primary.height && check.maxHeight) label = 'Auto';
    return {
      server: {
        name: server.name + (original ? ' (original audio)' : ' (' + audioLabel(audio) + ')'),
        url: primary.url,
        label: label,
        height: primary.height || 0,
        master: master || '',
        headers: hdrs,
        streamType: primary.streamType,
        lang: 'sub',
        audioLanguage: audio,
        original: original,
        qualities: qualities,
        length: check.length,
        minutes: check.minutes,
        segments: check.segments || [],
        maxHeight: Math.max(check.maxHeight || 0, primary.height || 0,
          qualities.reduce(function (m, q) { return Math.max(m, q.height || 0); }, 0)),
      },
    };
  }

  /** One server's answer -> playable server entries, one per audio language. */
  async function buildServers(server, data, hdrs, originalLanguage, ctx) {
    var list = (Array.isArray(data.sources) ? data.sources : []).filter(function (src) {
      var url = String(src && src.url || '');
      return safeUrl(url) && !FAKE.test(url) && !/\.(?:json|mpd)(?:[?#]|$)/i.test(url);
    }).slice(0, 8);
    if (!list.length) return [{ server: null, reason: 'no_sources' }];
    var groups = {}, order = [];
    list.forEach(function (src) {
      var lang = qualityLanguage(src.quality) || server.audio || originalLanguage;
      var key = lang + ':' + streamTypeOf(String(src.url));
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(src);
    });
    var master = safeUrl(data.playlist) && !FAKE.test(data.playlist) && order.length === 1 && /:hls$/.test(order[0])
      ? String(data.playlist) : '';
    // Original language first; at most two other languages per server.
    order.sort(function (a, b) { return (a.split(':')[0] === originalLanguage ? 0 : 1) - (b.split(':')[0] === originalLanguage ? 0 : 1); });
    return Promise.all(order.slice(0, 3).map(function (key) {
      var lang = key.split(':')[0];
      var labelled = order.length > 1 ? Object.assign({}, server, { name: server.name + ' ' + key.split(':')[1].toUpperCase() }) : server;
      return buildGroup(labelled, groups[key], hdrs, master, lang,
        lang === originalLanguage || originalLanguage === 'und', ctx);
    }));
  }

  function hostOf(url) {
    var m = String(url || '').match(/^https:\/\/([^/?#]+)/i);
    return m ? m[1].toLowerCase() : '';
  }

  // A server's caption list may point at files named ".m3u8" that are really
  // WebVTT. Fetch one per host per list: if it is WebVTT, accept that host's
  // tracks in the list as VTT; if it is an HLS playlist, they stay excluded.
  async function confirmCaptionRows(ctx) {
    for (var i = 0; i < ctx.captionRows.length && active(ctx) && (!ctx.captionDeadline || Date.now() < ctx.captionDeadline); i += 1) {
      var rows = Array.isArray(ctx.captionRows[i]) ? ctx.captionRows[i] : [];
      var byHost = {};
      rows.forEach(function (row) {
        var file = row && String(row.url || row.file || row.src || '');
        if (file && /\.m3u8(?:[?#]|$)/i.test(file) && !row._checked) {
          var h = hostOf(file);
          (byHost[h] = byHost[h] || []).push(row);
        }
      });
      var hosts = Object.keys(byHost);
      for (var j = 0; j < hosts.length && active(ctx); j += 1) {
        var group = byHost[hosts[j]];
        var english = group.filter(function (r) { return /^(en|eng|english)\b/i.test(String(r.lang || r.language || r.label || '')); })[0];
        var sample = english || group[0];
        var res = await request(String(sample.url || sample.file || sample.src), streamHeaders(), ctx, 'caption');
        var vtt = res.ok && /^\s*(?:\ufeff)?WEBVTT/.test(String(res.text || '').slice(0, 64));
        group.forEach(function (r) { r._checked = true; if (vtt) r._webvtt = true; });
        ctx.diagnostics.push({ stage: 'caption', code: vtt ? 'webvtt' : 'not_webvtt', status: res.status });
      }
    }
  }

  // Subtitles only: asks a server for its source list without testing video.
  async function askServerCaptions(server, ref, params, mediaId, ctx) {
    var stage = 'captions:' + server.name;
    var seed = await getSeed(mediaId, ctx, false);
    if (!seed) return;
    var query = Object.assign({}, params, server.extra || {}, { enc: '2', seed: seed });
    if (server.germanTitle && params.germanTitle) query.altTitle = params.germanTitle;
    delete query.germanTitle;
    var q = Object.keys(query).filter(function (k) {
      return query[k] != null && query[k] !== '';
    }).map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(String(query[k]));
    }).join('&');
    var res = await request(API + '/' + server.path + '/sources?' + q, apiHeaders(), ctx, stage);
    if (!res.ok || !res.text) return;
    var data;
    try {
      data = res.json && Array.isArray(res.json.sources) ? res.json : JSON.parse(decrypt(res.text, seed, mediaId));
    } catch (_) { return; }
    if (!data) return;
    // Same identity checks as playback: never take another title's captions.
    if (data.tmdbId != null && String(data.tmdbId) !== ref.id) return;
    if (data.mediaType != null && String(data.mediaType) !== ref.type) return;
    if (ref.type === 'tv' && ((data.seasonId != null && Number(data.seasonId) !== ref.season) ||
        (data.episodeId != null && Number(data.episodeId) !== ref.episode))) return;
    ctx.captionRows.push(data.subtitles || data.subs || []);
  }

  async function askServer(server, ref, params, mediaId, hdrs, originalLanguage, ctx) {
    var stage = 'sources:' + server.name;
    for (var attempt = 0; attempt < 2 && active(ctx); attempt += 1) {
      var seed = await getSeed(mediaId, ctx, attempt > 0);
      if (!seed) return [];
      var query = Object.assign({}, params, server.extra || {}, { enc: '2', seed: seed });
      if (server.germanTitle && params.germanTitle) query.altTitle = params.germanTitle;
      delete query.germanTitle;
      var q = Object.keys(query).filter(function (k) {
        return query[k] != null && query[k] !== '';
      }).map(function (k) {
        return encodeURIComponent(k) + '=' + encodeURIComponent(String(query[k]));
      }).join('&');
      var res = await requestRetry(API + '/' + server.path + '/sources?' + q, apiHeaders(), ctx, stage);
      // An expired or reused seed: fetch a new one once, like the site.
      if (!res.ok && res.status === 401 && attempt === 0) { delete seedCache[mediaId]; continue; }
      if (!res.ok || !res.text) return [];
      var data;
      try {
        data = res.json && Array.isArray(res.json.sources) ? res.json : JSON.parse(decrypt(res.text, seed, mediaId));
      } catch (_) {
        ctx.diagnostics.push({ stage: stage, code: 'invalid_source_payload', status: res.status });
        return [];
      }
      if (!data || !Array.isArray(data.sources)) return [];
      if (data.tmdbId != null && String(data.tmdbId) !== ref.id) return [];
      if (data.mediaType != null && String(data.mediaType) !== ref.type) return [];
      if (ref.type === 'tv' && ((data.seasonId != null && Number(data.seasonId) !== ref.season) ||
          (data.episodeId != null && Number(data.episodeId) !== ref.episode))) return [];
      ctx.captionRows.push(data.subtitles || data.subs || []);
      var built = await buildServers(server, data, hdrs, originalLanguage, ctx);
      built.forEach(function (row) {
        if (!row.server) ctx.diagnostics.push({ stage: 'media:' + server.name, code: row.reason });
      });
      return built.map(function (row) { return row.server; }).filter(Boolean);
    }
    return [];
  }

  // ---- Backup provider: vidrock "Atlas" ---------------------------------
  // GET /api/movie/<tmdbId> or /api/tv/<tmdbId>/<s>/<e> answers
  // { ServerName: { url } }, where url is AES-256-GCM encrypted (base64url:
  // 12-byte IV, ciphertext, 16-byte tag) with a 32-byte key the provider ships
  // in its own web player. The app sandbox has no WebCrypto, so AES (encrypt
  // direction only, for CTR and the GCM tag) is implemented here.

  var AES_SBOX = [
    0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
    0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
    0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
    0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
    0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
    0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
    0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
    0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
    0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
    0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
    0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
    0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
    0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
    0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
    0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
    0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
  ];
  var AES_RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];
  var VIDROCK_KEY = '7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f';

  function xtime(a) {
    a <<= 1;
    return (a & 0x100 ? a ^ 0x11b : a) & 0xff;
  }

  function aesExpandKey(key) {
    var nk = key.length / 4, nr = nk + 6, w = [], i;
    for (i = 0; i < nk; i += 1) w.push(key.slice(4 * i, 4 * i + 4));
    for (i = nk; i < 4 * (nr + 1); i += 1) {
      var t = w[i - 1].slice();
      if (i % nk === 0) {
        t = [AES_SBOX[t[1]] ^ AES_RCON[i / nk - 1], AES_SBOX[t[2]], AES_SBOX[t[3]], AES_SBOX[t[0]]];
      } else if (nk > 6 && i % nk === 4) {
        t = t.map(function (b) { return AES_SBOX[b]; });
      }
      w.push([w[i - nk][0] ^ t[0], w[i - nk][1] ^ t[1], w[i - nk][2] ^ t[2], w[i - nk][3] ^ t[3]]);
    }
    return { w: w, nr: nr };
  }

  // state[c][r] holds byte 4c+r (column-major, as the standard defines it).
  function aesEncryptBlock(rk, block) {
    var s = [block.slice(0, 4), block.slice(4, 8), block.slice(8, 12), block.slice(12, 16)];
    function addRoundKey(round) {
      for (var c = 0; c < 4; c += 1) for (var r = 0; r < 4; r += 1) s[c][r] ^= rk.w[round * 4 + c][r];
    }
    addRoundKey(0);
    for (var round = 1; round <= rk.nr; round += 1) {
      var c, r;
      for (c = 0; c < 4; c += 1) for (r = 0; r < 4; r += 1) s[c][r] = AES_SBOX[s[c][r]];
      for (r = 1; r < 4; r += 1) {
        var row = [s[0][r], s[1][r], s[2][r], s[3][r]];
        for (c = 0; c < 4; c += 1) s[c][r] = row[(c + r) % 4];
      }
      if (round !== rk.nr) {
        for (c = 0; c < 4; c += 1) {
          var a0 = s[c][0], a1 = s[c][1], a2 = s[c][2], a3 = s[c][3], x = a0 ^ a1 ^ a2 ^ a3;
          s[c][0] ^= x ^ xtime(a0 ^ a1);
          s[c][1] ^= x ^ xtime(a1 ^ a2);
          s[c][2] ^= x ^ xtime(a2 ^ a3);
          s[c][3] ^= x ^ xtime(a3 ^ a0);
        }
      }
      addRoundKey(round);
    }
    return s[0].concat(s[1], s[2], s[3]);
  }

  function gcmMultiply(x, y) {
    var z = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], v = y.slice();
    for (var i = 0; i < 128; i += 1) {
      if ((x[i >> 3] >> (7 - (i & 7))) & 1) for (var j = 0; j < 16; j += 1) z[j] ^= v[j];
      var lsb = v[15] & 1;
      for (var k = 15; k > 0; k -= 1) v[k] = ((v[k] >> 1) | ((v[k - 1] & 1) << 7)) & 0xff;
      v[0] >>= 1;
      if (lsb) v[0] ^= 0xe1;
    }
    return z;
  }

  /** AES-256-GCM decrypt (no AAD). Returns the plaintext bytes, or null if the tag fails. */
  function aesGcmDecrypt(key, iv, data, tag) {
    var rk = aesExpandKey(key);
    var j0 = iv.concat([0, 0, 0, 1]), counter = j0.slice(), plain = [], i, j;
    for (i = 0; i < data.length; i += 16) {
      for (j = 15; j >= 12; j -= 1) { counter[j] = (counter[j] + 1) & 0xff; if (counter[j]) break; }
      var ks = aesEncryptBlock(rk, counter);
      for (j = 0; j < 16 && i + j < data.length; j += 1) plain.push(data[i + j] ^ ks[j]);
    }
    var h = aesEncryptBlock(rk, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    var y = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (i = 0; i < data.length; i += 16) {
      for (j = 0; j < 16; j += 1) y[j] ^= i + j < data.length ? data[i + j] : 0;
      y = gcmMultiply(y, h);
    }
    var bits = data.length * 8; // length block: 64-bit AAD bits (0), 64-bit data bits
    var len = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, (bits >>> 24) & 255, (bits >>> 16) & 255, (bits >>> 8) & 255, bits & 255];
    for (j = 0; j < 16; j += 1) y[j] ^= len[j];
    y = gcmMultiply(y, h);
    var ek = aesEncryptBlock(rk, j0);
    for (j = 0; j < 16; j += 1) if ((y[j] ^ ek[j]) !== tag[j]) return null;
    return plain;
  }

  function vidrockUrl(encoded) {
    var raw = b64Decode(encoded);
    if (raw.length < 29) return '';
    var key = [];
    for (var i = 0; i < VIDROCK_KEY.length; i += 2) key.push(parseInt(VIDROCK_KEY.substr(i, 2), 16));
    var plain = aesGcmDecrypt(key, raw.slice(0, 12), raw.slice(12, raw.length - 16), raw.slice(raw.length - 16));
    return plain ? utf8Decode(plain).trim() : '';
  }

  // The CDN is hotlink-protected: it wants the provider's Referer and Origin.
  function vidrockHeaders() {
    return { 'User-Agent': UA, Accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,video/*,*/*',
      Referer: VIDROCK + '/', Origin: VIDROCK };
  }

  async function askVidrock(ref, originalLanguage, ctx) {
    var path = ref.type === 'tv' ? '/api/tv/' + ref.id + '/' + ref.season + '/' + ref.episode : '/api/movie/' + ref.id;
    var apiHeaders = { Accept: 'application/json,*/*', Referer: VIDROCK + '/', Origin: VIDROCK };
    function listed(answer) {
      return answer.ok && answer.json && typeof answer.json === 'object' &&
        VIDROCK_SERVERS.some(function (name) { return answer.json[name] && answer.json[name].url; });
    }
    var res = await requestRetry(VIDROCK + path, apiHeaders, ctx, 'sources:Vidrock');
    // The API lists a different set of servers from call to call: ask once more
    // when Atlas is missing.
    if (res.ok && !listed(res) && active(ctx) && ctx.deadline - Date.now() > 6000) {
      await new Promise(function (resolve) { setTimeout(resolve, 400); });
      var again = await request(VIDROCK + path, apiHeaders, ctx, 'sources:Vidrock');
      if (listed(again)) res = again;
    }
    if (!res.ok || !res.json || typeof res.json !== 'object') return [];
    var out = [];
    for (var i = 0; i < VIDROCK_SERVERS.length && active(ctx); i += 1) {
      var name = VIDROCK_SERVERS[i];
      var entry = res.json[name];
      var url = entry && entry.url ? vidrockUrl(String(entry.url)) : '';
      if (!safeUrl(url) || FAKE.test(url)) {
        ctx.diagnostics.push({ stage: 'media:Vidrock ' + name, code: entry && entry.url ? 'bad_url' : 'not_listed' });
        continue;
      }
      var hdrs = vidrockHeaders();
      var check = await probeLength(url, streamTypeOf(url), hdrs, ctx);
      if (!check.ok) {
        ctx.diagnostics.push({ stage: 'media:Vidrock ' + name, code: check.reason });
        continue;
      }
      // The API labels every row "English", yet Atlas carried the original
      // audio in testing (Parasite: Korean), so it is listed as original audio.
      out.push({
        name: name + ' (backup, original audio)',
        url: url,
        label: 'Auto',
        height: 0,
        master: '',
        headers: hdrs,
        streamType: streamTypeOf(url),
        lang: 'sub',
        audioLanguage: originalLanguage,
        original: true,
        qualities: [],
        length: check.length,
        minutes: check.minutes,
        maxHeight: check.maxHeight || 0,
        backup: true,
      });
    }
    return out;
  }

  // ---- Resolution -------------------------------------------------------

  /** Expected runtime: the film's, or this episode's (none when TMDB has none). */
  async function expectedRuntime(ref, meta, ctx) {
    if (ref.type !== 'tv') return { type: 'movie', minutes: Number(meta && meta.runtime) || 0 };
    try {
      // Usually cached: the app lists episodes (same request) before playing.
      var season = await tmdb('/tv/' + ref.id + '/season/' + ref.season, ctx);
      var ep = (season.episodes || []).filter(function (e) { return e && Number(e.episode_number) === ref.episode; })[0];
      return { type: 'tv', minutes: Number(ep && ep.runtime) || 0 };
    } catch (_) {
      return { type: 'tv', minutes: 0 };
    }
  }

  async function resolve(ref, ctx) {
    var meta = null;
    try {
      meta = await tmdb('/' + ref.type + '/' + ref.id + '?append_to_response=external_ids,translations', ctx);
    } catch (error) {
      // The backup provider only needs the TMDB id, so it can still answer.
      ctx.failure = error.result || failure('metadata_unavailable', 'metadata');
    }
    if (meta && String(meta.id) !== ref.id) throw new Error('metadata_identity_mismatch');
    var original = clean(meta && meta.original_language).toLowerCase() || 'und';
    var params = null;
    if (meta) {
      var title = clean(meta.title || meta.name || meta.original_title || meta.original_name);
      var year = String(meta.release_date || meta.first_air_date || '').slice(0, 4);
      var imdbId = clean((meta.external_ids && meta.external_ids.imdb_id) || meta.imdb_id);
      params = { title: title, mediaType: ref.type, year: year, tmdbId: ref.id, imdbId: imdbId };
      var german = ((meta.translations && meta.translations.translations) || []).filter(function (t) {
        return t && t.iso_639_1 === 'de' && t.data && (t.data.title || t.data.name);
      })[0];
      if (german) params.germanTitle = clean(german.data.title || german.data.name);
      if (ref.type === 'tv') {
        params.totalSeasons = Number(meta.number_of_seasons) || '';
        params.seasonId = Number(ref.season || 1);
        params.episodeId = Number(ref.episode || 1);
      }
    }
    var hdrs = streamHeaders();
    // The seed (shared by the whole wave) and the expected runtime load together.
    var ready = await Promise.all([
      params ? getSeed(ref.id, ctx, false) : Promise.resolve(''),
      expectedRuntime(ref, meta, ctx),
    ]);
    var seeded = !!ready[0];
    ctx.expect = ready[1];
    ctx.diagnostics.push({ stage: 'runtime', code: ctx.expect.minutes ? 'expected_' + ctx.expect.minutes + 'min' : 'unknown' });
    var native = LANGUAGE_SERVERS.filter(function (s) { return s.serves.indexOf(original) >= 0; });
    var foreign = LANGUAGE_SERVERS.filter(function (s) { return native.indexOf(s) < 0; });
    var waves = seeded ? [SERVER_WAVES[0].concat(native)].concat(SERVER_WAVES.slice(1)) : [];
    var servers = [];
    var asked = {};
    // Only routes of the right length count; a 'suspect' length is a last resort.
    function originals() { return servers.filter(function (s) { return s.original && s.length !== 'suspect'; }).length; }
    // beta.6: a wave no longer waits for its slowest server. Once one original-audio
    // route is verified, the others get a short grace window to join as backups and
    // playback starts; late answers are ignored. Before, one stalled server (9-12 s)
    // held every play even when a 4K route had answered in under a second.
    async function run(list, ask) {
      list.forEach(function (server) { asked[server.path] = true; });
      var finished = false;
      await new Promise(function (resolve) {
        var pending = list.length;
        var graceStarted = false;
        function finish() {
          if (finished) return;
          finished = true;
          resolve();
        }
        if (!pending) return finish();
        list.forEach(function (server) {
          Promise.resolve()
            .then(function () { return ask(server); })
            .then(function (group) {
              if (finished) return;
              (group || []).forEach(function (row) {
                row.order = serverOrder(server.path);
                if (!servers.some(function (s) { return s.url === row.url; })) servers.push(row);
              });
            }, function () {})
            .then(function () {
              pending -= 1;
              if (pending <= 0) return finish();
              if (!graceStarted && originals() >= 1) {
                graceStarted = true;
                setTimeout(finish, WAVE_GRACE_MS);
              }
            });
        });
      });
    }
    function askMovy(server) { return askServer(server, ref, params, ref.id, hdrs, original, ctx); }
    function timeLeft() { return ctx.deadline - Date.now() > 7000; }
    for (var w = 0; w < waves.length && active(ctx) && timeLeft(); w += 1) {
      // After the first wave one working original route is enough.
      if (originals() >= (w === 0 ? ENOUGH_SERVERS : 1)) break;
      await run(waves[w], askMovy);
      if (Date.now() < seedRetryAt) break;
    }
    // Last resort: the backup provider, when Movy has no route of the right length.
    if (!originals() && active(ctx) && ctx.deadline - Date.now() > 5000) {
      await run([{ path: 'vidrock', name: 'Vidrock' }], function () { return askVidrock(ref, original, ctx); });
    }
    // No original audio anywhere: offer dubbed servers, labelled, rather than nothing.
    if (!originals() && seeded && active(ctx) && timeLeft() && Date.now() >= seedRetryAt) await run(foreign, askMovy);
    // Right length first, then original audio, then 720p or better.
    function rank(s) {
      return (s.length === 'suspect' ? 4 : 0) + (s.original ? 0 : 2) + (s.maxHeight && s.maxHeight < 720 ? 1 : 0);
    }
    servers = servers.map(function (s, i) { return { s: s, i: i }; })
      .sort(function (a, b) { return rank(a.s) - rank(b.s) || a.s.order - b.s.order || a.i - b.i; })
      .map(function (x) { return x.s; });
    servers.forEach(function (s) {
      if (s.length === 'suspect') s.name += ' (length differs: ' + s.minutes + ' min)';
    });
    if (servers.length && active(ctx)) await attachGroupSizes(servers[0], ctx);
    function collectCaptions() {
      var seenFiles = {}, list = [];
      ctx.captionRows.forEach(function (rows) { mapCaptions(rows, seenFiles, list); });
      return list.map(function (track, i) { return { track: track, i: i }; })
        .sort(function (a, b) { return captionRank(a.track) - captionRank(b.track) || a.i - b.i; })
        .map(function (row) { return row.track; });
    }
    var deadCaptions = {};
    // At most ~3.5 s of subtitle work after the video is ready.
    ctx.captionDeadline = Date.now() + 3500;
    // The app picks the first English track by default, so make sure it loads.
    // Dead English tracks are dropped (up to three checks per pass).
    async function settleCaptions() {
      await confirmCaptionRows(ctx);
      var list = collectCaptions().filter(function (track) { return !deadCaptions[track.url]; });
      for (var probes = 0; probes < 3 && list.length && list[0].lang === 'en' && active(ctx) && Date.now() < ctx.captionDeadline; probes += 1) {
        var head = list[0];
        var check = await request(head.url, head.headers, ctx, 'caption');
        var body = String(check.text || '').slice(0, 200);
        if (check.ok && (/^\s*(?:\ufeff)?WEBVTT/.test(body) || /^\s*(?:\ufeff)?\d+\s*\r?\n\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->/.test(body))) break;
        ctx.diagnostics.push({ stage: 'caption', code: 'dead_default_dropped', status: check.status });
        deadCaptions[head.url] = true;
        list.shift();
      }
      // Several servers repeat the same language; keep one track per label.
      var labels = {};
      return list.filter(function (track) {
        var key = track.lang + '|' + String(track.label).toLowerCase();
        if (labels[key]) return false;
        labels[key] = true;
        return true;
      });
    }
    var captions = await settleCaptions();
    // The first servers often carry no working English subtitles while later
    // ones do. Then ask the servers not yet asked for subtitles only (no video
    // checks) and settle again. Playback never waits on more than this one pass.
    var hasEnglish = captions.length && captions[0].lang === 'en';
    if (servers.length && seeded && !hasEnglish && active(ctx) && ctx.deadline - Date.now() > 4000 && ctx.captionDeadline - Date.now() > 1500) {
      // Only servers that carried captions in testing, at most three small requests.
      var extra = SERVER_WAVES[1].filter(function (server) { return !asked[server.path] && CAPTION_SERVERS.indexOf(server.path) >= 0; });
      if (extra.length) {
        await Promise.all(extra.map(function (server) {
          asked[server.path] = true;
          return askServerCaptions(server, ref, params, ref.id, ctx);
        }));
        captions = await settleCaptions();
        ctx.diagnostics.push({ stage: 'captions', code: captions.length && captions[0].lang === 'en' ? 'english_found_on_other_servers' : 'no_working_english' });
      }
    }
    servers.forEach(function (row) { row.subtitles = captions; });
    return servers;
  }

  /**
   * Quality list for one route, default first. The app (8.6 through 9.1)
   * starts on the highest numbered quality it is given and ranks "Auto" last,
   * whatever order a module uses. So the default (1080p or lower, else the
   * site's Auto master) is the highest numbered entry: renditions above 1080p
   * are listed as "4K" with no height, selectable but never picked on their
   * own. When the default itself has no height (Auto), entries without a
   * height are left out so they cannot outrank it.
   */
  function qualityMenu(row) {
    var menu = [], seen = {};
    function add(q) {
      if (!q.url || seen[q.url]) return;
      seen[q.url] = true;
      var item = { label: q.label, url: q.url, headers: row.headers, streamType: q.streamType || row.streamType };
      if (q.height) item.height = q.height;
      if (q.size) { item.size = q.size; item.videoSize = q.size; }
      menu.push(item);
    }
    add({ label: row.label || 'Auto', height: row.height || 0, url: row.url, streamType: row.streamType, size: row.size });
    var rest = (row.qualities || []).filter(function (q) { return q.url !== row.url; });
    rest.filter(function (q) { return q.height && q.height <= 1080; }).forEach(add);
    if (row.height) {
      rest.filter(function (q) { return q.height > 1080; }).forEach(function (q, i) {
        add({ label: '4K' + (i ? ' ' + (i + 1) : ''), url: q.url, streamType: q.streamType });
      });
      rest.filter(function (q) { return !q.height; }).forEach(add);
    }
    if (row.master && row.master !== row.url) add({ label: 'Auto', url: row.master, streamType: 'hls' });
    return menu;
  }

  function pack(servers, ctx) {
    var primary = servers && servers[0];
    if (!primary || !primary.url) {
      var limited = Date.now() < seedRetryAt || (ctx && ctx.failure && ctx.failure.code === 'rate_limited');
      return {
        streams: [],
        subtitles: [],
        lang: 'sub',
        error: {
          code: ctx && ctx.failure ? ctx.failure.code : 'no_verified_stream',
          stage: ctx && ctx.failure ? ctx.failure.stage : 'resolution',
          message: limited
            ? 'Movy is limiting requests right now. Wait a little before trying again.'
            : 'Movy found no working stream for this title. Try again later or choose another source.',
        },
        diagnostics: ctx ? ctx.diagnostics : [],
      };
    }
    var menu = qualityMenu(primary);
    // Older app builds race stream candidates and keep the fastest, which can
    // be 360p. Only offer 720p and up (and Auto) for automatic choice; every
    // rendition stays in `qualities` for manual selection.
    var streams = menu.filter(function (q, i) { return i === 0 || q.height >= 720 || q.label === 'Auto'; });
    var out = {
      url: primary.url,
      streams: streams,
      headers: primary.headers,
      streamType: primary.streamType,
      lang: 'sub',
      audioLanguage: primary.audioLanguage,
      quality: menu[0].label,
      defaultQuality: menu[0].label,
      qualities: menu,
      subtitles: primary.subtitles || [],
      servers: servers.map(function (row) {
        return {
          name: row.name,
          label: row.name,
          url: row.url,
          headers: row.headers,
          streamType: row.streamType,
          lang: 'sub',
          audioLanguage: row.audioLanguage,
          subtitles: row.subtitles || [],
          qualities: qualityMenu(row),
        };
      }),
      provider: 'movy',
      diagnostics: ctx ? ctx.diagnostics : [],
    };
    if (menu[0] && menu[0].size) { out.size = menu[0].size; out.videoSize = menu[0].size; }
    return out;
  }

  // ---- Module API -------------------------------------------------------

  async function catalogueOperation(work, milliseconds) {
    var ctx = { catalogue: true, deadline: Date.now() + milliseconds, closed: false,
      requests: 0, diagnostics: [] };
    var timedOut = {};
    try {
      var result = await withTimeout(work(ctx), milliseconds, timedOut);
      if (result === timedOut) throw new Error('Movy catalogue is taking too long. Please retry.');
      return result;
    } finally { ctx.closed = true; }
  }

  async function catalogueMap(values, work, ctx) {
    var next = 0, results = [];
    async function worker() {
      while (next < values.length) {
        if (!active(ctx)) throw new Error('Movy catalogue request budget exhausted.');
        var at = next++;
        results[at] = await work(values[at]);
      }
    }
    var workers = [];
    for (var i = 0; i < Math.min(3, values.length); i += 1) workers.push(worker());
    await Promise.all(workers);
    return results;
  }

  async function searchResults(query, page) {
    var q = clean(query);
    var direct = parseHref(q);
    return catalogueOperation(async function (ctx) {
      if (direct) {
        var item = mapItem(await tmdb('/' + direct.type + '/' + direct.id, ctx), direct.type);
        return item ? [item] : [];
      }
      var p = Math.max(1, Number(page) || 1);
      var path = q
        ? '/search/multi?query=' + encodeURIComponent(String(q||'').replace(/\s*\((?:19|20)\d{2}\)\s*$/,'').trim()||q) + '&include_adult=false&page=' + p
        : '/trending/all/week?page=' + p;
      var data = await tmdb(path, ctx);
      if (!Array.isArray(data.results)) throw new Error('Movy returned an invalid catalogue response.');
      var rows = ((data && data.results) || []).filter(function (row) { return row && (row.media_type === 'movie' || row.media_type === 'tv' || !row.media_type); });
      // beta.6: when several results share the exact searched title ("The Batman": the
      // 2004 cartoon series and the 2022 film), put the most popular one first.
      if (q) {
        var norm = function (v) { return String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
        var nq = norm(q);
        rows = rows.map(function (row, i) { return { row: row, i: i, exact: norm(row.title || row.name) === nq || norm(row.original_title || row.original_name) === nq }; })
          .sort(function (a, b) {
            if (a.exact !== b.exact) return a.exact ? -1 : 1;
            if (a.exact && b.exact) return (Number(b.row.popularity) || 0) - (Number(a.row.popularity) || 0);
            return a.i - b.i;
          })
          .map(function (x) { return x.row; });
      }
      return rows.map(function (row) { return mapItem(row); }).filter(Boolean).slice(0, 40);
    }, 10000);
  }

  async function extractDetails(urlOrId) {
    var ref = parseHref(urlOrId);
    if (!ref) return { title: 'Unavailable', description: 'Select an exact catalogue entry.' };
    return catalogueOperation(async function (ctx) {
      var meta = await tmdb('/' + ref.type + '/' + ref.id, ctx);
      if (String(meta.id) !== ref.id) throw new Error('Movy catalogue identity mismatch.');
      var item = mapItem(meta, ref.type);
      if (!item) return { title: 'Unavailable', description: '', href: urlOrId };
      item.description = clean(meta.overview);
      item.synopsis = item.description;
      item.genres = (meta.genres || []).map(function (g) { return g && g.name; }).filter(Boolean);
      item.status = clean(meta.status);
      item.aliases = clean(meta.original_title || meta.original_name);
      item.airdate = clean(meta.release_date || meta.first_air_date);
      return item;
    }, 10000);
  }

  async function extractEpisodes(seriesId) {
    var ref = parseHref(seriesId);
    if (!ref) return [];
    if (ref.type === 'movie') {
      return [{ id: href('movie', ref.id), href: href('movie', ref.id), number: 1, episodeNumber: 1,
        title: 'Movie', subAvailable: true, dubAvailable: false }];
    }
    return catalogueOperation(async function (ctx) {
      var meta = await tmdb('/tv/' + ref.id, ctx);
      if (String(meta.id) !== ref.id || !Array.isArray(meta.seasons)) throw new Error('Movy returned an invalid series identity.');
      var seasons = meta.seasons.filter(function (row) {
        return row && Number.isSafeInteger(Number(row.season_number)) && Number(row.season_number) > 0;
      });
      var today = new Date().toISOString().slice(0, 10);
      var rows = await catalogueMap(seasons, async function (row) {
        var num = Number(row.season_number);
        var season = await tmdb('/tv/' + ref.id + '/season/' + num, ctx);
        if (!Array.isArray(season.episodes) || (season.season_number != null && Number(season.season_number) !== num)) {
          throw new Error('Movy returned an invalid season identity.');
        }
        var out = [], seen = {};
        var episodes = season.episodes;
        episodes.forEach(function (ep) {
          var n = Number(ep && ep.episode_number);
          if (!Number.isSafeInteger(n) || n < 1 || seen[n] ||
              (ep.season_number != null && Number(ep.season_number) !== num) ||
              (ep.show_id != null && String(ep.show_id) !== ref.id)) throw new Error('Movy returned an invalid episode identity.');
          seen[n] = true;
          // Unaired episodes have no stream yet.
          if (ep.air_date && ep.air_date > today) return;
          out.push({
            id: href('tv', ref.id, num, n),
            href: href('tv', ref.id, num, n),
            season: num,
            number: n,
            episodeNumber: n,
            title: clean(ep.name) || ('S' + num + 'E' + n),
            description: clean(ep.overview),
            image: image(ep.still_path, 'w300'),
            subAvailable: true,
            dubAvailable: false,
          });
        });
        return out.sort(function (a, b) { return a.number - b.number; });
      }, ctx);
      return [].concat.apply([], rows).slice(0, 600);
    }, 24000);
  }

  async function extractStreamUrl(episodeHref, lang) {
    var want = String(lang || 'sub').toLowerCase();
    if (want === 'dub' || want === 'vf') {
      return { streams: [], subtitles: [], lang: want,
        error: { code: 'dub_unavailable', message: 'Movy provides original audio only.' } };
    }
    var ref = parseHref(episodeHref);
    if (!ref) return { streams: [], subtitles: [], error: { message: 'Invalid Movy link.' } };
    if (ref.type === 'tv' && (!ref.season || !ref.episode)) {
      return { streams: [], subtitles: [], error: { message: 'Choose an episode to play.' } };
    }
    var key = ref.type + ':' + ref.id + ':' + ref.season + ':' + ref.episode;
    if (inflight[key]) return JSON.parse(JSON.stringify(await inflight[key]));
    if (Object.keys(inflight).length >= 2) {
      return { streams: [], subtitles: [],
        error: { code: 'busy', message: 'Another title is still loading. Try again in a moment.' } };
    }
    var ctx = { deadline: Date.now() + RESOLVE_MS, closed: false, requests: 0, diagnostics: [], captionRows: [] };
    var pending = (async function () {
      try {
        var servers = await withTimeout(resolve(ref, ctx), RESOLVE_MS, null);
        if (!servers) ctx.failure = failure('timeout', 'resolution');
        return pack(servers, ctx);
      } catch (error) {
        ctx.failure = error.result || failure('resolution_error', 'resolution');
        return pack(null, ctx);
      } finally { ctx.closed = true; }
    })();
    inflight[key] = pending;
    try { return JSON.parse(JSON.stringify(await pending)); }
    finally { delete inflight[key]; }
  }

  var FEEDS = {
    'movy-trending': { title: 'Trending this week', path: '/trending/all/week', style: 'hero' },
    'movy-movies': { title: 'Trending movies', path: '/trending/movie/week', type: 'movie' },
    'movy-tv': { title: 'Trending series', path: '/trending/tv/week', type: 'tv' },
    'movy-top-movies': { title: 'Top rated movies', path: '/movie/top_rated', type: 'movie' },
    'movy-top-tv': { title: 'Top rated series', path: '/tv/top_rated', type: 'tv' },
  };

  async function discoveryHome() {
    var ids = Object.keys(FEEDS);
    return catalogueOperation(async function (ctx) {
      var sections = await catalogueMap(ids, async function (id) {
        var feed = FEEDS[id];
        var urlPath = feed.path + '?page=1';
        try {
          var data = await tmdb(urlPath, ctx);
          var actualUrl = metadataUrlCache[urlPath] || (TMDB + urlPath);
          var items = (data.results || []).map(function (r) { return mapItem(r, feed.type); }).filter(Boolean);
          if (!items.length) return { id: id, title: feed.title, style: feed.style || 'poster', items: [], error: 'no home data', url: actualUrl, status: 200 };
          return { id: id, title: feed.title, style: feed.style || 'poster', url: actualUrl, status: 200,
            items: feed.style === 'hero' ? items.slice(0, 8) : items };
        } catch (e) {
          return { id: id, title: feed.title, style: feed.style || 'poster', items: [],
            error: (e && e.message) || 'Bad answer from provider',
            url: (e && e.url) || (TMDB + urlPath), status: (e && e.status) || 0 };
        }
      }, ctx);
      return { sections: sections };
    }, 30000);
  }

  async function discoveryFeed(feedId, page) {
    var p = Math.max(1, Number(page) || 1);
    var feed = FEEDS[feedId] || FEEDS['movy-trending'];
    return catalogueOperation(async function (ctx) {
      var data = await tmdb(feed.path + '?page=' + p, ctx);
      var items = (data.results || []).map(function (r) { return mapItem(r, feed.type); }).filter(Boolean);
      return { feedId: feedId || 'movy-trending', page: p, items: items, hasMore: items.length >= 18 };
    }, 15000);
  }

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;
})();

/* ------------------------------------------------------------------------
 * 1080p cap (added for lag reports on downloaded movies).
 * This CDN also offers 2160p: H.264 High@5.1 at about 16-21 Mbps, roughly
 * 19 GB per film. Many phones and TV sticks cannot decode that smoothly, even
 * from a finished download. The app plays the highest numeric quality by
 * default, and its downloader turns an "Auto" master playlist into the highest
 * variant. So when a source offers 4K, the 4K entries and the Auto entries that
 * lead to them are removed, and 1080p (or the best below it) becomes the
 * default. If a source offers only 4K it is left unchanged, so playback is
 * never removed.
 * ---------------------------------------------------------------------- */
;(function () {
  'use strict';
  var inner = globalThis.extractStreamUrl;
  if (typeof inner !== 'function') return;

  function capHeightOf(label, url, height) {
    var h = Number(height) || 0;
    if (h) return h;
    var text = String(label || '');
    if (/\b(4k|uhd)\b/i.test(text)) return 2160;
    var m = text.match(/(\d{3,4})\s*p\b/i);
    if (m) return parseInt(m[1], 10);
    var u = String(url || '').match(/[^a-z0-9](\d{3,4})p[^a-z0-9]/i);
    return u ? parseInt(u[1], 10) : 0;
  }
  function isUhd(h) { return h >= 1440; }
  function isAuto(label, h) { return !h && (/auto/i.test(String(label || '')) || !label); }

  // Returns { keep: [entries], dropped: bool } for object entries.
  // sourceHasUhd: the result as a whole offered 4K, so its Auto masters lead to 4K too.
  function filterObjects(list, sourceHasUhd) {
    if (!Array.isArray(list)) return { keep: list, dropped: false, best: null };
    var objs = list.filter(function (e) { return e && typeof e === 'object' && e.url; });
    if (!objs.length) return { keep: list, dropped: false, best: null };
    var heights = objs.map(function (e) { return capHeightOf(e.label || e.title || e.quality, e.url, e.height); });
    var hasUhd = sourceHasUhd || heights.some(isUhd);
    var hasLower = heights.some(function (h) { return h >= 240 && !isUhd(h); });
    if (!hasUhd || !hasLower) return { keep: list, dropped: false, best: null };
    var keep = [], best = null, bestH = -1;
    list.forEach(function (e) {
      if (!(e && typeof e === 'object' && e.url)) { keep.push(e); return; }
      var h = capHeightOf(e.label || e.title || e.quality, e.url, e.height);
      if (isUhd(h) || isAuto(e.label || e.title || e.quality, h)) return;
      keep.push(e);
      if (h > bestH) { bestH = h; best = e; }
    });
    return { keep: keep, dropped: true, best: best, bestH: bestH };
  }

  function filterFlat(list, sourceHasUhd) {
    // House flat form: [label, url, label, url, ...]
    if (!Array.isArray(list) || !list.length || typeof list[0] !== 'string') return { keep: list, dropped: false };
    var pairs = [];
    for (var i = 0; i + 1 < list.length; i += 2) pairs.push({ label: list[i], url: list[i + 1] });
    var r = filterObjects(pairs, sourceHasUhd);
    if (!r.dropped) return { keep: list, dropped: false };
    var flat = [];
    r.keep.forEach(function (p) { flat.push(p.label, p.url); });
    return { keep: flat, dropped: true, best: r.best, bestH: r.bestH };
  }

  function cap(result) {
    if (!result || typeof result !== 'object') return result;
    var removed = {};
    var anyUhd = false;
    function scan(list) {
      if (!Array.isArray(list)) return;
      if (typeof list[0] === 'string') {
        for (var i = 0; i + 1 < list.length; i += 2) if (isUhd(capHeightOf(list[i], list[i + 1], 0))) anyUhd = true;
        return;
      }
      list.forEach(function (e) {
        if (e && typeof e === 'object' && isUhd(capHeightOf(e.label || e.title || e.quality, e.url, e.height))) anyUhd = true;
      });
    }
    scan(result.qualities); scan(result.streams);
    (result.servers || []).forEach(function (srv) { if (srv && typeof srv === 'object') scan(srv.qualities); });
    var q = filterObjects(result.qualities, anyUhd);
    var s = Array.isArray(result.streams) && typeof result.streams[0] === 'string'
      ? filterFlat(result.streams, anyUhd) : filterObjects(result.streams, anyUhd);
    if (!q.dropped && !s.dropped) {
      // Still cap per-server ladders below.
    }
    var best = q.best || s.best || null;
    var bestH = Math.max(q.bestH || -1, s.bestH || -1);
    if (q.dropped) result.qualities = q.keep;
    if (s.dropped) result.streams = s.keep;
    [q, s].forEach(function (r) {
      if (!r.dropped) return;
      // Remember which urls survived so the top-level url can be checked.
      (r.keep || []).forEach(function (e) { if (e && typeof e === 'object') removed['keep:' + e.url] = true; else if (typeof e === 'string') removed['keep:' + e] = true; });
    });
    if (Array.isArray(result.servers)) {
      result.servers.forEach(function (srv) {
        if (!srv || typeof srv !== 'object') return;
        var sq = filterObjects(srv.qualities, anyUhd);
        if (!sq.dropped) return;
        srv.qualities = sq.keep;
        var srvH = capHeightOf(srv.label || srv.quality, srv.url, srv.height);
        if (sq.best && (isUhd(srvH) || isAuto(srv.label || srv.quality, srvH))) {
          srv.url = sq.best.url;
          if (sq.best.headers) srv.headers = sq.best.headers;
          srv.label = sq.best.label || srv.label;
          if (srv.height) srv.height = sq.best.height || sq.bestH;
        }
      });
    }
    if ((q.dropped || s.dropped) && best && result.url && !removed['keep:' + result.url]) {
      result.url = best.url;
      if (best.headers) result.headers = best.headers;
      if (best.streamType) result.streamType = best.streamType;
      var label = best.label || (bestH > 0 ? bestH + 'p' : '');
      if (label) { result.quality = label; result.defaultQuality = label; }
    } else if ((q.dropped || s.dropped) && best && /auto|4k|2160/i.test(String(result.defaultQuality || ''))) {
      var label2 = best.label || (bestH > 0 ? bestH + 'p' : '');
      if (label2) { result.quality = label2; result.defaultQuality = label2; }
    }
    return result;
  }

  globalThis.extractStreamUrl = async function () {
    var out = await inner.apply(this, arguments);
    if (typeof out === 'string') {
      try { return JSON.stringify(cap(JSON.parse(out))); } catch (_) { return out; }
    }
    try { return cap(out); } catch (_) { return out; }
  };
})();

/* max-modules search rank (non-destructive) */
(function () {
// Shared, non-destructive search ranking for max-modules.
// Ranking never deletes a result. It only reorders and fills missing
// type/year/TMDB id fields from data already present on the item.
(function (root) {
  function normTitle(value) {
    return String(value == null ? '' : value)
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stripYear(value) {
    return String(value == null ? '' : value)
      .replace(/\(\s*(19|20)\d{2}\s*\)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function queryYear(query) {
    var text = String(query == null ? '' : query);
    var m = text.match(/\(\s*((?:19|20)\d{2})\s*\)/);
    if (!m) m = text.match(/\b((?:19|20)\d{2})\b/);
    return m ? m[1] : '';
  }

  function itemYear(item) {
    if (!item) return '';
    var y = item.year || item.release_year || item.releaseYear || '';
    if (!y) y = String(item.release_date || item.first_air_date || '').slice(0, 4);
    if (!y) {
      var m = String(item.title || item.name || '').match(/\(\s*((?:19|20)\d{2})\s*\)/);
      if (m) y = m[1];
    }
    return String(y || '').slice(0, 4);
  }

  function itemType(item) {
    if (!item) return '';
    var t = String(item.type || item.media_type || item.mediaType || '').toLowerCase();
    if (t === 'series' || t === 'show' || t === 'tv') return 'tv';
    if (t === 'movie' || t === 'film') return 'movie';
    var ref = String(item.href || item.url || item.id || item.link || '');
    if (/(?:^|[:/])tv(?:[:/]|$)/i.test(ref)) return 'tv';
    if (/(?:^|[:/])movie(?:[:/]|$)/i.test(ref)) return 'movie';
    return t || '';
  }

  function tmdbIdOf(item) {
    if (!item) return '';
    var direct = item.tmdbId || item.tmdb_id || item.tmdbID || item.tmdb;
    if (direct != null && /^\d+$/.test(String(direct))) return String(direct);
    var refs = [item.href, item.url, item.id, item.link].filter(Boolean);
    for (var i = 0; i < refs.length; i += 1) {
      var ref = String(refs[i]);
      var m = ref.match(/(?:tmdb|mdb)\s*[:/]\s*(?:movie|tv|series)\s*[:/]\s*(\d+)/i);
      if (m) return m[1];
      m = ref.match(/themoviedb\.org\/(?:movie|tv)\/(\d+)/i);
      if (m) return m[1];
      m = ref.match(/alpha:(?:movie|tv):(\d+)/i);
      if (m) return m[1];
      m = ref.match(/\.php\?[^#]*?\bid=(\d+)/i);
      if (m) return m[1];
    }
    return '';
  }

  function imdbIdOf(item) {
    if (!item) return '';
    var direct = item.imdbId || item.imdb_id || item.imdbID || item.imdb;
    if (direct) return String(direct);
    var m = String(item.href || item.id || item.url || '').match(/tt\d{6,}/);
    return m ? m[0] : '';
  }

  function altTitlesOf(item) {
    if (!item) return [];
    var out = [];
    var keys = ['alternativeTitles', 'alternative_titles', 'alternate_titles', 'aliases', 'original_title', 'original_name', 'originalTitle'];
    for (var k = 0; k < keys.length; k += 1) {
      var v = item[keys[k]];
      if (!v) continue;
      if (Array.isArray(v)) {
        for (var i = 0; i < v.length; i += 1) {
          if (typeof v[i] === 'string') out.push(v[i]);
          else if (v[i] && (v[i].title || v[i].name)) out.push(v[i].title || v[i].name);
        }
      } else if (typeof v === 'string') {
        out.push(v);
      }
    }
    return out;
  }

  function idKeys(query, opts) {
    opts = opts || {};
    var keys = [];
    if (opts.tmdbId) keys.push('tmdb:' + String(opts.tmdbId));
    if (opts.imdbId) keys.push(String(opts.imdbId).toLowerCase());
    var q = String(query == null ? '' : query).trim();
    if (!q) return keys;
    var m = q.match(/^tmdb\s*[:/]\s*(?:movie|tv|series)?\s*[:/]?\s*(\d+)$/i);
    if (m) keys.push('tmdb:' + m[1]);
    m = q.match(/^https?:\/\/(?:www\.)?themoviedb\.org\/(?:movie|tv)\/(\d+)/i);
    if (m) keys.push('tmdb:' + m[1]);
    m = q.match(/^mdb:(?:movie|tv):(\d+)/i);
    if (m) keys.push('tmdb:' + m[1]);
    m = q.match(/^alpha:(?:movie|tv):(\d+)/i);
    if (m) keys.push('tmdb:' + m[1]);
    if (/^tt\d{6,}$/i.test(q)) keys.push(q.toLowerCase());
    return keys;
  }

  function itemIdKeys(item) {
    var keys = [];
    var tmdb = tmdbIdOf(item);
    if (tmdb) keys.push('tmdb:' + tmdb);
    var imdb = imdbIdOf(item);
    if (imdb) keys.push(String(imdb).toLowerCase());
    return keys;
  }

  function rankValue(item, query, opts) {
    var q = String(query == null ? '' : query).trim();
    var qNorm = normTitle(stripYear(q));
    var year = queryYear(q);
    var wantedIds = idKeys(q, opts);
    var ids = itemIdKeys(item);
    var idMatch = wantedIds.some(function (k) { return ids.indexOf(k) >= 0; });
    var names = [item.title, item.name, item.original_title, item.original_name].concat(altTitlesOf(item))
      .filter(Boolean)
      .map(function (v) { return normTitle(stripYear(v)); })
      .filter(Boolean);
    var titleRank = 4;
    if (qNorm) {
      if (names.indexOf(qNorm) >= 0) titleRank = 1;
      else if (names.some(function (n) { return n.indexOf(qNorm) === 0; })) titleRank = 2;
      else if (names.some(function (n) { return n.indexOf(qNorm) >= 0; })) titleRank = 3;
    }
    var rank = idMatch ? 0 : titleRank;
    // Year is only a tie-breaker inside the same rank; it never removes a result.
    var yearRank = 1;
    if (year) {
      var iy = itemYear(item);
      if (iy && String(iy) === String(year)) yearRank = 0;
      else if (iy) yearRank = 2;
    }
    var pop = Number((item && (item.popularity || item.popularity_score || item.popularityScore)) || 0);
    if (!isFinite(pop)) pop = 0;
    return { rank: rank, yearRank: yearRank, pop: pop };
  }

  function fillFields(item) {
    if (!item || typeof item !== 'object') return item;
    if (item.image == null) item.image = item.poster || '';
    if (item.poster == null) item.poster = item.image || '';
    var y = itemYear(item);
    if (item.year == null || item.year === '') item.year = y || '';
    var t = itemType(item);
    if (t) {
      if (item.type == null || item.type === '') item.type = t;
      if (item.mediaType == null || item.mediaType === '') item.mediaType = t;
    } else {
      if (item.type == null) item.type = '';
      if (item.mediaType == null) item.mediaType = item.type || '';
    }
    var tmdb = tmdbIdOf(item);
    if (tmdb) {
      if (item.tmdbId == null || item.tmdbId === '') item.tmdbId = tmdb;
    } else if (item.tmdbId == null) {
      item.tmdbId = '';
    }
    return item;
  }

  function rankResults(results, query, opts) {
    if (!Array.isArray(results)) return results;
    var list = results.map(function (item, index) {
      fillFields(item);
      var r = rankValue(item || {}, query, opts);
      return { item: item, index: index, rank: r.rank, yearRank: r.yearRank, pop: r.pop };
    });
    list.sort(function (a, b) {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.yearRank !== b.yearRank) return a.yearRank - b.yearRank;
      if (a.pop !== b.pop) return b.pop - a.pop;
      return a.index - b.index;
    });
    return list.map(function (x) { return x.item; });
  }

  // Pick a candidate for an identity when a site only supports text search.
  // Returns null when nothing passes. It never falls back to the first row.
  function pickBestCandidate(candidates, identity, query) {
    identity = identity || {};
    var list = Array.isArray(candidates) ? candidates.slice() : [];
    var wantedType = String(identity.type || identity.mediaType || '').toLowerCase();
    if (wantedType === 'series') wantedType = 'tv';
    var wantedYear = Number(identity.year || 0);
    var wantedAnim = identity.animation;
    var wantedId = identity.tmdbId || identity.tmdb_id || '';
    var filtered = list.filter(function (item) {
      if (!item) return false;
      var it = itemType(item);
      if (wantedType && it && it !== wantedType) return false;
      var iy = Number(itemYear(item) || 0);
      if (wantedYear && iy && Math.abs(iy - wantedYear) > 1) return false;
      if (wantedAnim != null) {
        var ia = item.animation;
        if (ia == null) ia = item.isAnimation;
        if (ia == null && Array.isArray(item.genre_ids)) ia = item.genre_ids.indexOf(16) >= 0;
        if (ia != null && Boolean(ia) !== Boolean(wantedAnim)) return false;
      }
      return true;
    });
    if (!filtered.length) return null;
    var ranked = rankResults(filtered, query || identity.title || '', {
      tmdbId: wantedId || undefined,
      imdbId: identity.imdbId || undefined,
    });
    if (!ranked.length) return null;
    if (wantedId) {
      var byId = ranked.filter(function (it) { return String(tmdbIdOf(it)) === String(wantedId); });
      if (byId.length) return byId[0];
    }
    var best = ranked[0];
    // Require the selected row to have a title signal; a non-matching row is not used.
    var r = rankValue(best, query || identity.title || '', { tmdbId: wantedId || undefined, imdbId: identity.imdbId || undefined });
    if (r.rank === 4 && !wantedId) return null;
    return best;
  }

  var api = {
    normTitle: normTitle,
    stripYear: stripYear,
    queryYear: queryYear,
    itemYear: itemYear,
    itemType: itemType,
    tmdbIdOf: tmdbIdOf,
    imdbIdOf: imdbIdOf,
    altTitlesOf: altTitlesOf,
    fillFields: fillFields,
    rankResults: rankResults,
    pickBestCandidate: pickBestCandidate,
  };

  root.__searchRank = api;
  root.__normTitle = normTitle;
  root.__rankSearch = rankResults;
  root.__pickBestCandidate = pickBestCandidate;

})(typeof globalThis !== 'undefined' ? globalThis : this);

  try {
    var __api = globalThis.__searchRank;
    var __orig = globalThis.searchResults;
    if (typeof __orig === 'function') {
      globalThis.searchResults = async function (q) {
        var r = await __orig.apply(this, arguments);
        return __api ? __api.rankResults(r, q) : r;
      };
      if (typeof module !== 'undefined' && module.exports && module.exports.searchResults === __orig) {
        module.exports.searchResults = globalThis.searchResults;
      }
    }
  } catch (_) {}
})();
