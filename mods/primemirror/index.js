/*
 * Prime Mirror 480p-1080p - movies and series from the NetMirror mobile API.
 * Engine ported from Zenda-Cross/vega-providers netMirrorCommon.ts.
 * Cloudflare clearance uses window.solveSite (hidden WebView bridge) when present.
 * Built from shared/netmirror.js by scripts/build_mirror_modules.mjs.
 */
(function () {
  'use strict';
/*
 * NetMirror engine for max-modules (ported from Zenda-Cross/vega-providers
 * netMirrorCommon.ts). One toggleable module per OTT prefix:
 *   netflix-mirror-v1 (""), prime-mirror-v1 ("pv"), disney-mirror-v1 ("hs").
 *
 * Cloudflare clearance uses the contract WebView bridge: window.solveSite(url)
 * returns {ok, status, html, cookies, userAgent, challenge, solved}. The app
 * saves and reuses that clearance; this engine merges the returned cookies and
 * user agent into its own requests and retries once. When solveSite is missing
 * or fails, requests fail with a short honest reason.
 */
(function (root) {
  'use strict';

  var APP_UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 5 Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/144.0.7559.132 Safari/537.36 /OS.Gatu v3.0';
  var NEWTV_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0 /OS.GatuNewTV v1.0';
  var DEFAULT_BASE = 'https://net90.cc';
  var DISCOVERY = [
    'https://mobiledetects.com',
    'https://mobiledetect.app',
    'https://mobidetect.cc',
    'https://mobidetect.art',
    'https://mobidetect.shop',
    'https://mobidetects.top'
  ];
  var SESSION_TTL_MS = 43200000;
  var BASE_TTL_MS = 3600000;
  var SEARCH_LIMIT = 24;
  var HOME_LIMIT = 20;

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function withTimeout(p, ms, label) {
    return Promise.race([
      Promise.resolve(p),
      new Promise(function (_, rej) { setTimeout(function () { rej(new Error(label || 'timeout')); }, ms); })
    ]);
  }
  function parseJson(value) {
    if (value && typeof value === 'object') return value;
    if (typeof value !== 'string') return null;
    var s = value.trim();
    if (!s || s.charAt(0) === '<') return null;
    try { var v = JSON.parse(s); return v && typeof v === 'object' ? v : null; } catch (_) { return null; }
  }
  function decodeBase64Utf8(value) {
    var s = String(value || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    if (!s) return '';
    s = s.padEnd(Math.ceil(s.length / 4) * 4, '=');
    try {
      if (typeof atob === 'function') {
        var bin = atob(s);
        if (typeof TextDecoder === 'function') {
          var bytes = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
          return new TextDecoder().decode(bytes);
        }
        return bin;
      }
      if (typeof Buffer !== 'undefined') return Buffer.from(s, 'base64').toString('utf-8');
    } catch (_) {}
    return '';
  }
  function originOf(raw) {
    if (typeof raw !== 'string') return '';
    var s = raw.trim();
    if (!/^https?:\/\//i.test(s)) return '';
    try { var u = new URL(s); return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : ''; } catch (_) { return ''; }
  }
  function hostOf(raw) { try { return new URL(raw).hostname.toLowerCase(); } catch (_) { return ''; } }
  function clean(v) { return String(v == null ? '' : v).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
  function utf8Decode(v) { try { return decodeURIComponent(v); } catch (_) { return v; } }
  function parseSizeValue(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return isFinite(v) && v > 0 ? Math.round(v) : 0;
    var m = String(v).match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB|B)/i);
    if (!m) { var n = Number(v); return isFinite(n) && n > 0 ? Math.round(n) : 0; }
    var num = Number(m[1]);
    var unit = m[2].toUpperCase();
    var mult = unit === 'TB' ? 1099511627776 : unit === 'GB' ? 1073741824 : unit === 'MB' ? 1048576 : unit === 'KB' ? 1024 : 1;
    return Math.round(num * mult);
  }
  function normalizeHeaders(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object') return out;
    if (typeof raw.forEach === 'function' && typeof raw.get === 'function') {
      try { raw.forEach(function (v, k) { out[String(k).toLowerCase()] = String(v); }); return out; } catch (_) {}
    }
    Object.keys(raw).forEach(function (k) {
      var v = raw[k];
      if (v == null) return;
      out[String(k).toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
    });
    return out;
  }

  root.__netMirror = function createNetMirror(cfg) {
    cfg = cfg || {};
    var PREFIX = cfg.prefix || '';
    var OTT = cfg.ott || (PREFIX === 'hs' ? 'dp' : PREFIX === 'pv' ? 'pv' : 'nf');
    var SERVICE = cfg.service || 'NetMirror';
    var PROVIDER = cfg.provider || 'netmirror';
    var MODULE_TAG = cfg.tag || SERVICE;
    var marker = PREFIX ? PREFIX + '/' : '';

    var baseCache = { url: '', ts: 0 };
    var newtvCache = { url: '', ts: 0 };
    var jar = {};                 // origin -> { name: value }
    var cf = {};                  // origin -> { ua, ts }
    var session = { token: '', ts: 0 };
    var unlocking = null;
    var lastError = '';

    function log(msg) { try { console.log('[' + MODULE_TAG + '] ' + String(msg || '')); } catch (_) {} }

    function mergeCookies() {
      var map = {};
      for (var i = 0; i < arguments.length; i += 1) {
        var part = arguments[i];
        if (!part) continue;
        if (typeof part === 'object') {
          Object.keys(part).forEach(function (k) { if (part[k] != null && String(part[k]) !== '') map[k] = String(part[k]); });
          continue;
        }
        String(part).split(';').forEach(function (seg) {
          var t = seg.trim(); if (!t) return;
          var eq = t.indexOf('='); if (eq <= 0) return;
          map[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
        });
      }
      return Object.keys(map).map(function (k) { return k + '=' + map[k]; }).join('; ');
    }
    function jarCookie(origin) {
      var map = jar[origin] || {};
      return Object.keys(map).map(function (k) { return k + '=' + map[k]; }).join('; ');
    }
    function absorbCookies(origin, headers) {
      if (!origin || !headers) return;
      var sc = headers['set-cookie'] || headers['Set-Cookie'];
      if (!sc) return;
      var list = Array.isArray(sc) ? sc : String(sc).split(/,(?=\s*[^;,\s]+=)/);
      if (!jar[origin]) jar[origin] = {};
      list.forEach(function (raw) {
        var pair = String(raw).split(';')[0].trim();
        var eq = pair.indexOf('='); if (eq <= 0) return;
        var name = pair.slice(0, eq).trim();
        var value = pair.slice(eq + 1).trim();
        if (!name) return;
        if (/max-age\s*=\s*0/i.test(String(raw)) || value === '') delete jar[origin][name];
        else jar[origin][name] = value;
      });
    }

    function usableToken(value) {
      if (typeof value !== 'string' || !value.trim()) return '';
      var token = value.trim();
      try { token = decodeURIComponent(token); } catch (_) {}
      if (token.indexOf('::99') >= 0) return '';
      var ts = token.split('::')[2];
      if (ts && /^\d{10}$/.test(ts) && Date.now() / 1000 - Number(ts) >= 43200) return '';
      return token;
    }
    function absorbToken(res) {
      if (!res || !res.headers) return;
      var sc = res.headers['set-cookie'] || res.headers['Set-Cookie'];
      if (!sc) return;
      var list = Array.isArray(sc) ? sc : [String(sc)];
      for (var i = 0; i < list.length; i += 1) {
        var m = String(list[i]).match(/(?:^|[;,\s])t_hash_t=([^;]+)/);
        if (m) {
          var tok = usableToken(m[1]);
          if (tok) { session.token = tok; session.ts = Date.now(); }
        }
      }
    }

    function isChallenge(res) {
      if (!res) return false;
      if (res.error && /cloudflare|challenge/i.test(res.error)) return true;
      var h = res.headers || {};
      if (String(h['cf-mitigated'] || '').toLowerCase().indexOf('challenge') >= 0) return true;
      var txt = String(res.text || '').slice(0, 6000).toLowerCase();
      if (res.status === 403 || res.status === 503 || res.status === 429) {
        if (/just a moment|challenge-platform|cf-challenge|attention required|checking your browser|enable javascript and cookies|error - bs444|error code: 1020|cloudflare/.test(txt)) return true;
      }
      if (/<title>\s*just a moment/.test(txt)) return true;
      return false;
    }
    function challengeReason(res) {
      var status = res && res.status ? 'HTTP ' + res.status : 'network error';
      return 'NetMirror is behind Cloudflare (' + status + '). Open the module in the Vesper app so the hidden WebView can clear it.';
    }
    function netError(res, fallback) {
      if (!res) return fallback || 'NetMirror did not answer.';
      if (isChallenge(res)) return challengeReason(res);
      if (res.error) return 'NetMirror request failed: ' + res.error;
      if (res.status) return 'NetMirror returned HTTP ' + res.status + '.';
      return fallback || 'NetMirror did not answer.';
    }

    // ---- transport ---------------------------------------------------------
    async function rawReq(url, headers, method, body, timeoutMs) {
      var hdr = {};
      if (headers) Object.keys(headers).forEach(function (k) { if (headers[k] != null) hdr[k] = String(headers[k]); });
      var call;
      try {
        if (typeof root.fetchv2 === 'function') call = root.fetchv2(url, hdr, method || 'GET', body == null ? null : body);
        else call = root.fetch(url, { method: method || 'GET', headers: hdr, body: body == null ? undefined : body });
        var res = await withTimeout(call, timeoutMs || 15000, 'timeout');
        var text = '';
        if (res && typeof res.text === 'function') {
          try { text = await res.text(); } catch (_) { text = res && typeof res.body === 'string' ? res.body : ''; }
        } else if (res && typeof res.body === 'string') text = res.body;
        else if (res && res.body && typeof res.body === 'object') text = JSON.stringify(res.body);
        if (!text && res && res.json && typeof res.json === 'object') text = JSON.stringify(res.json);
        var status = Number(res && res.status) || 0;
        var out = {
          status: status,
          ok: status >= 200 && status < 300,
          text: text,
          headers: normalizeHeaders(res && res.headers),
          error: res && res.error ? String(res.error) : ''
        };
        return out;
      } catch (e) {
        return { status: 0, ok: false, text: '', headers: {}, error: String(e && e.message || e) };
      }
    }

    async function solveOrigin(url) {
      if (typeof root.solveSite !== 'function') return null;
      var origin = originOf(url);
      try {
        var r = await withTimeout(root.solveSite(url), 40000, 'WebView check timeout');
        if (!r || typeof r !== 'object') return null;
        var map = {};
        if (r.cookies && typeof r.cookies === 'object') {
          Object.keys(r.cookies).forEach(function (k) {
            if (r.cookies[k] != null && String(r.cookies[k]) !== '') map[k] = String(r.cookies[k]);
          });
        } else if (typeof r.cookies === 'string') {
          r.cookies.split(';').forEach(function (seg) {
            var t = seg.trim(); var eq = t.indexOf('=');
            if (eq > 0) map[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
          });
        }
        if (origin && Object.keys(map).length) {
          jar[origin] = jar[origin] || {};
          Object.keys(map).forEach(function (k) { jar[origin][k] = map[k]; });
        }
        if (origin && r.userAgent) cf[origin] = { ua: String(r.userAgent), ts: Date.now() };
        return { solved: r.solved !== false && !r.challenge, cookies: map, ua: String(r.userAgent || ''), html: String(r.html || ''), status: Number(r.status) || 0 };
      } catch (e) {
        log('solveSite failed: ' + (e && e.message || e));
        return null;
      }
    }

    async function nreq(path, opts) {
      opts = opts || {};
      var base = (opts.base || await resolveBase()).replace(/\/+$/, '');
      var origin = originOf(base);
      var url = /^https?:\/\//i.test(path) ? path : base + (path.charAt(0) === '/' ? path : '/' + path);
      var reqOrigin = originOf(url) || origin;
      var baseOrigin = origin;

      async function attempt() {
        var cfEntry = cf[reqOrigin] || {};
        var cookie = mergeCookies(jarCookie(reqOrigin), opts.cookie || '');
        var headers = {
          'User-Agent': cfEntry.ua || APP_UA,
          'Referer': base + '/home',
          'Origin': baseOrigin,
          'Accept': 'application/json, text/plain, */*'
        };
        if (opts.headers) Object.keys(opts.headers).forEach(function (k) { if (opts.headers[k] != null) headers[k] = opts.headers[k]; });
        if (cookie) headers.Cookie = cookie;
        var r = await rawReq(url, headers, opts.method || 'GET', opts.body == null ? null : opts.body, opts.timeout || 12000);
        absorbCookies(reqOrigin, r.headers);
        absorbToken(r);
        return r;
      }

      var res = await attempt();
      if (isChallenge(res) && opts.allowSolve !== false) {
        var solved = await solveOrigin(opts.solveUrl || (url));
        if (solved && solved.solved) {
          res = await attempt();
          if (isChallenge(res)) {
            var solved2 = await solveOrigin(opts.solveUrl || url);
            if (solved2 && solved2.solved) res = await attempt();
          }
        }
      }
      return res;
    }

    // ---- base URL discovery -------------------------------------------------
    async function resolveBase() {
      if (baseCache.url && Date.now() - baseCache.ts < BASE_TTL_MS) return baseCache.url;
      for (var i = 0; i < DISCOVERY.length; i += 1) {
        try {
          var r = await rawReq(DISCOVERY[i] + '/check.php', {
            'User-Agent': APP_UA,
            'X-Requested-With': 'com.netmirror.app',
            'Accept': 'application/json, text/plain, */*'
          }, 'GET', null, 4000);
          if (!r.ok) continue;
          var body = parseJson(r.text);
          if (!body || !body.token_hash) continue;
          var decoded = decodeBase64Utf8(body.token_hash).trim();
          var origin = originOf(decoded);
          if (!origin) continue;
          if (/\/check\.php/i.test(decoded) && /^https:\/\/net\d+\.cc$/i.test(origin)) {
            var page = await rawReq(decoded, {
              'User-Agent': APP_UA,
              'X-Requested-With': 'com.netmirror.app',
              'Accept': 'application/json, text/plain, */*'
            }, 'GET', null, 4500);
            var m = String(page.text || '').match(/\bCHECK_URL\s*=\s*["'](https:\/\/net\d+\.cc)\/block-check\.php["']/);
            if (m) origin = m[1];
          }
          baseCache.url = origin;
          baseCache.ts = Date.now();
          return origin;
        } catch (_) {}
      }
      return DEFAULT_BASE;
    }

    // ---- session unlock (ad verification gate) -----------------------------
    function extractVerifyConfig(html, base, addhash) {
      var host = base.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      var active = String(html || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
      var rand = Math.random();
      var vsiteM = active.match(/\b(?:var|let|const)\s+Vsite2?\s*=\s*["']([^"']+)["']/);
      var vsite = vsiteM ? vsiteM[1] : 'userver';
      var quryM = active.match(/\b(?:var|let|const)\s+Qury\s*=\s*["']([^"']+)["']/);
      var qury = quryM ? quryM[1] : 'ffr455';
      var msiteDyn = active.match(/\b(?:var|let|const)\s+Msite\s*=\s*["'](https?:\/\/)["']\s*\+\s*Vsite2?\s*\+\s*["']([^"']+)["']/);
      var msiteLit = active.match(/\b(?:var|let|const)\s+Msite\s*=\s*["'](https?:\/\/[^"']+)["']/);
      var msite = msiteDyn ? (msiteDyn[1] + vsite + msiteDyn[2]) : msiteLit ? msiteLit[1] : ('https://' + vsite + '.' + host + '/');
      var userverUrl = '';
      var caseA = active.match(/window\.open\(\s*Msite\s*\+\s*["']([^"']*?)["']\s*\+\s*Qury\s*\+\s*["']([^"']*?)["']\s*\+\s*\w+(?:\s*\+\s*["']([^"']*?)["'])?/);
      if (caseA) {
        var sep1 = caseA[1] || '', sep2 = caseA[2] || '', suffix = caseA[3] || '';
        userverUrl = msite + sep1 + qury + sep2 + addhash + suffix + (suffix.slice(-1) === '=' ? String(rand) : '');
      } else {
        var caseB = active.match(/(?:window\.open\(\s*|window\.location(?:\.href)?\s*=\s*)["'](https?:\/\/[^"']+|\/[^"']+)["']\s*\+\s*addhash\w*(?:\s*\+\s*["']([^"']*)["'])?/);
        if (caseB) {
          var rawPrefix = caseB[1];
          var prefixUrl = rawPrefix.charAt(0) === '/' ? (base + rawPrefix) : rawPrefix;
          var suffixB = caseB[2] || '';
          userverUrl = prefixUrl + addhash + suffixB + (suffixB.slice(-1) === '=' ? String(rand) : '');
        } else {
          userverUrl = msite.replace(/\/?$/, '/') + '?' + qury + '=' + addhash + '&a=y&t=' + rand;
        }
      }
      var ajax = active.match(/\$\.ajax\(\s*\{[\s\S]*?url\s*:\s*["']([^"']*verify[^"']*)["'][\s\S]*?data\s*:\s*\{\s*([a-zA-Z0-9_]+)\s*:/);
      var verifyUrl = base + '/mobile/verify2.php';
      var verifyField = 'verify';
      if (ajax) {
        var vp = ajax[1];
        verifyUrl = /^https?:/i.test(vp) ? vp : (vp.charAt(0) === '/' ? base + vp : base + '/' + vp);
        verifyField = ajax[2] || 'verify';
      }
      return { userverUrl: userverUrl, verifyUrl: verifyUrl, verifyField: verifyField };
    }

    async function unlockSession(base) {
      if (unlocking) return unlocking;
      unlocking = (async function () {
        var origin = originOf(base);
        session.token = '';
        if (jar[origin]) delete jar[origin].t_hash_t;
        var homePath = '/mobile/home?app=1';
        var homeHeaders = {
          'X-Requested-With': 'com.netmirror.app',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
        };
        var home = await nreq(homePath, { base: base, headers: homeHeaders, allowSolve: true, timeout: 15000 });
        if (isChallenge(home)) { lastError = challengeReason(home); return ''; }
        var token = session.token || ((jar[origin] || {}).t_hash_t || '');
        token = usableToken(token);
        if (token) { session.token = token; session.ts = Date.now(); return token; }
        var html = String(home.text || '');
        var m = html.match(/data-addhash\s*=\s*["']([^"']+)["']/i);
        var addhash = m ? m[1] : '';
        if (!addhash) {
          token = usableToken((jar[origin] || {}).t_hash_t);
          if (token) { session.token = token; session.ts = Date.now(); return token; }
          lastError = 'NetMirror did not return a session token.';
          return '';
        }
        var vc = extractVerifyConfig(html, base, addhash);
        var uvOrigin = originOf(vc.userverUrl) || origin;
        var uvHeaders = {
          'User-Agent': (cf[uvOrigin] || {}).ua || APP_UA,
          'Referer': base + '/mobile/home?app=1',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
        };
        var uvCookie = jarCookie(uvOrigin);
        if (uvCookie) uvHeaders.Cookie = uvCookie;
        var uv = await rawReq(vc.userverUrl, uvHeaders, 'GET', null, 8000);
        if (isChallenge(uv) || uv.status === 0) {
          var solved = await solveOrigin(vc.userverUrl);
          if (!solved || !solved.solved) {
            lastError = isChallenge(uv) ? challengeReason(uv) : 'NetMirror ad gate needs the hidden WebView check.';
            return '';
          }
          var uvHeaders2 = {
            'User-Agent': (cf[uvOrigin] || {}).ua || APP_UA,
            'Referer': base + '/mobile/home?app=1',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
          };
          var uvCookie2 = jarCookie(uvOrigin);
          if (uvCookie2) uvHeaders2.Cookie = uvCookie2;
          uv = await rawReq(vc.userverUrl, uvHeaders2, 'GET', null, 8000);
          if (isChallenge(uv)) { lastError = challengeReason(uv); return ''; }
        }
        var pollCookie = mergeCookies('ext_name=ojplmecpdpgccookcobabopnaifgidhf', 'addhash=' + encodeURIComponent(addhash));
        var start = Date.now();
        while (Date.now() - start < 45000) {
          await sleep(2000);
          var vres = await nreq(vc.verifyUrl, {
            base: base,
            method: 'POST',
            body: vc.verifyField + '=' + encodeURIComponent(addhash),
            cookie: pollCookie,
            headers: {
              'X-Requested-With': 'XMLHttpRequest',
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              'Referer': base + '/mobile/home',
              'Origin': base
            },
            allowSolve: false,
            timeout: 8000
          });
          token = usableToken(session.token || (jar[origin] || {}).t_hash_t);
          if (token) { session.token = token; session.ts = Date.now(); return token; }
          if (isChallenge(vres)) { lastError = challengeReason(vres); return ''; }
          var vd = parseJson(vres.text);
          var statusup = vd && vd.statusup ? String(vd.statusup) : '';
          if (/all done/i.test(statusup)) {
            var reload = await nreq(homePath, { base: base, cookie: pollCookie, headers: homeHeaders, allowSolve: false, timeout: 8000 });
            token = usableToken(session.token || (jar[origin] || {}).t_hash_t);
            if (token) { session.token = token; session.ts = Date.now(); return token; }
            if (isChallenge(reload)) { lastError = challengeReason(reload); return ''; }
            break;
          }
        }
        lastError = 'NetMirror ad verification did not finish. Try again.';
        return '';
      })().finally(function () { unlocking = null; });
      return unlocking;
    }

    async function getToken(base, allowUnlock) {
      var origin = originOf(base);
      var token = usableToken(session.token);
      if (token && Date.now() - session.ts < SESSION_TTL_MS) return token;
      token = usableToken((jar[origin] || {}).t_hash_t);
      if (token) { session.token = token; session.ts = Date.now(); return token; }
      if (allowUnlock === false) return '';
      return unlockSession(base);
    }
    function cookieStr(token) {
      return [token ? 't_hash_t=' + token : '', 'hd=on', 'ott=' + OTT].filter(Boolean).join('; ');
    }
    async function getCookie(base, allowUnlock) {
      var token = await getToken(base, allowUnlock);
      return cookieStr(token);
    }
    async function refreshCookie(base) {
      session.token = '';
      var token = await unlockSession(base);
      return cookieStr(token);
    }

    // ---- helpers ------------------------------------------------------------
    function posterUrl(id) {
      if (PREFIX === 'pv') return id.length > 10 ? 'https://imgcdn.kim/pv/v/350/' + id + '.jpg' : 'https://imgcdn.kim/pv/341/' + id + '.jpg';
      if (PREFIX === 'hs') return 'https://imgcdn.kim/hs/v/166/' + id + '.jpg';
      return 'https://imgcdn.kim/poster/v/' + id + '.jpg';
    }
    function typeOfPost(data) {
      if (!data || typeof data !== 'object') return '';
      var t = String(data.type || '').trim().toLowerCase();
      if (t === 't' || t === 'tv' || t === 'series' || t === 'show') return 'tv';
      if (t === 'm' || t === 'movie' || t === 'film') return 'movie';
      var seasons = Array.isArray(data.season) ? data.season.filter(function (s) { return s && s.id; }) : [];
      if (seasons.length > 0) return 'tv';
      var eps = Array.isArray(data.episodes) ? data.episodes.filter(function (e) { return e && e.id; }) : [];
      if (eps.length > 1) return 'tv';
      if (eps.length === 1) {
        var e = eps[0];
        if (String(e.id) !== String(data.id) || e.ep || e.s) return 'tv';
      }
      return 'movie';
    }
    function parseLink(raw) {
      var s = String(raw == null ? '' : raw).trim();
      var parts = s.split('|');
      var out = { id: parts[0] || '', prefix: parts[1] || PREFIX, title: '', season: 0, episode: 0 };
      if (parts[1] == null || parts[1] === '') out.prefix = PREFIX;
      if (parts[2]) out.title = utf8Decode(parts[2]);
      if (parts[3]) out.season = parseInt(parts[3].replace(/[^0-9]/g, ''), 10) || 0;
      if (parts[4]) out.episode = parseInt(parts[4].replace(/[^0-9]/g, ''), 10) || 0;
      if (!s) return null;
      return out;
    }
    function linkFor(id, title, season, episode) {
      var link = id + '|' + PREFIX + '|' + encodeURIComponent(title || '');
      if (season != null && episode != null) link += '|' + season + '|' + episode;
      return link;
    }
    function isInvalidSession(body) {
      if (!body || typeof body !== 'object') return false;
      var err = typeof body.error === 'string' ? body.error : '';
      return /invalid\s+user|session\s+expired|invalid\s+session/i.test(err);
    }
    function readTitle(res, section) {
      if (!res) throw new Error('NetMirror could not load ' + section + ' (no response).');
      if (isChallenge(res)) throw new Error(challengeReason(res));
      if (res.status < 200 || res.status >= 300) throw new Error('NetMirror could not load ' + section + ' (HTTP ' + res.status + ').');
      var body = parseJson(res.text);
      if (!body) throw new Error('NetMirror returned invalid ' + section + '.');
      if (isInvalidSession(body)) throw new Error('NetMirror session is invalid or expired. Try again.');
      if (body.success === false || body.error) throw new Error('NetMirror returned invalid ' + section + '.');
      var inner = parseJson(body.data);
      return inner || body.data || body;
    }
    async function postFor(base, id, cookie, allowSolve) {
      var t = Math.floor(Date.now() / 1000);
      var res = await nreq('/mobile/' + marker + 'post.php?id=' + encodeURIComponent(id) + '&t=' + t, {
        base: base, cookie: cookie, allowSolve: allowSolve !== false, timeout: 10000
      });
      if (isChallenge(res)) return { res: res, error: netError(res) };
      if (res.status < 200 || res.status >= 300) return { res: res, error: 'NetMirror post.php returned HTTP ' + res.status + '.' };
      var body = parseJson(res.text);
      if (!body) return { res: res, error: 'NetMirror post.php returned invalid JSON.' };
      if (isInvalidSession(body)) return { res: res, invalid: true };
      if (body.error || body.success === false) return { res: res, error: 'NetMirror post.php returned an error.' };
      var data = parseJson(body.data) || body.data || body;
      return { res: res, data: data };
    }
    async function postWithRetry(base, id) {
      var cookie = await getCookie(base, true);
      if (!cookie) return { error: lastError || 'NetMirror session is not ready.' };
      var r = await postFor(base, id, cookie, true);
      if (r.invalid || (r.res && (r.res.status === 401 || r.res.status === 403) && !isChallenge(r.res))) {
        cookie = await refreshCookie(base);
        if (!cookie) return { error: lastError || 'NetMirror session refresh failed.' };
        r = await postFor(base, id, cookie, false);
      }
      return r;
    }

    // ---- HLS / quality ------------------------------------------------------
    function qualityFromText(text) {
      var s = String(text || '').toLowerCase();
      var m = s.match(/(\d{3,4})\s*p\b/);
      if (m) return parseInt(m[1], 10) || 0;
      if (/2160|4k|uhd/.test(s)) return 2160;
      if (/full\s*hd/.test(s)) return 1080;
      if (/mid\s*hd/.test(s)) return 720;
      if (/low\s*hd/.test(s)) return 480;
      return 0;
    }
    function parseMaster(text, baseUrl) {
      var lines = String(text || '').split(/\r?\n/);
      var out = [];
      for (var i = 0; i < lines.length; i += 1) {
        var line = lines[i].trim();
        if (line.indexOf('#EXT-X-STREAM-INF') !== 0) continue;
        var height = 0;
        var res = line.match(/RESOLUTION=(\d+)x(\d+)/i);
        if (res) height = parseInt(res[2], 10) || 0;
        if (!height) { var h = line.match(/(\d{3,4})p/); if (h) height = parseInt(h[1], 10) || 0; }
        for (var j = i + 1; j < lines.length; j += 1) {
          var next = lines[j].trim();
          if (!next || next.charAt(0) === '#') continue;
          try { out.push({ url: new URL(next, baseUrl).href, height: height }); } catch (_) {}
          i = j;
          break;
        }
      }
      return out;
    }
    async function probeSize(url, headers) {
      try {
        var h = {};
        Object.keys(headers || {}).forEach(function (k) { h[k] = headers[k]; });
        h.Range = 'bytes=0-0';
        var r = await rawReq(url, h, 'GET', null, 7000);
        if (!r.status) return 0;
        var cr = String(r.headers['content-range'] || '');
        var total = cr ? Number((cr.match(/\/(\d+)\s*$/) || [])[1] || 0) : 0;
        if (!total) total = Number(r.headers['content-length'] || 0) || 0;
        return total > 0 ? total : 0;
      } catch (_) { return 0; }
    }

    // ---- public API ---------------------------------------------------------
    async function searchResults(query) {
      var q = clean(query);
      if (!q) return [];
      var base = await resolveBase();
      var cookie = await getCookie(base, true);
      if (!cookie) return [];
      var t = Math.floor(Date.now() / 1000);
      var res = await nreq('/mobile/' + marker + 'search.php?s=' + encodeURIComponent(q) + '&t=' + t, {
        base: base, cookie: cookie, allowSolve: true, timeout: 12000
      });
      if (isChallenge(res)) { lastError = challengeReason(res); return []; }
      if (res.status < 200 || res.status >= 300) { lastError = 'NetMirror search returned HTTP ' + res.status + '.'; return []; }
      var body = parseJson(res.text);
      var rows = body && Array.isArray(body.searchResult) ? body.searchResult : [];
      var items = [];
      rows.forEach(function (it) {
        if (!it || !it.id) return;
        var title = clean(it.t || it.title || '');
        if (!title) return;
        var type = '';
        var r = String(it.r || '').toLowerCase();
        if (/series|tv|show/.test(r)) type = 'tv';
        else if (/movie|film/.test(r)) type = 'movie';
        items.push({
          id: String(it.id),
          title: title,
          year: String(it.y || '').slice(0, 4),
          type: type,
          poster: posterUrl(String(it.id))
        });
      });
      items = items.slice(0, SEARCH_LIMIT);

      // Enrich title, year and type from post.php so search never shows a wrong type.
      var idx = 0;
      async function worker() {
        while (idx < items.length) {
          var item = items[idx++];
          try {
            var pr = await postFor(base, item.id, cookie, false);
            if (pr && pr.data) {
              var d = pr.data;
              if (d.title) item.title = clean(d.title);
              if (d.year) item.year = String(d.year).slice(0, 4);
              var pt = typeOfPost(d);
              if (pt) item.type = pt;
              if (!item.poster && d.thumb) item.poster = d.thumb;
            }
          } catch (_) {}
        }
      }
      var workers = [];
      for (var w = 0; w < 5; w += 1) workers.push(worker());
      await Promise.all(workers);

      return items.map(function (item) {
        var out = {
          id: item.id,
          href: linkFor(item.id, item.title),
          title: item.title,
          image: item.poster,
          poster: item.poster,
          year: item.year || '',
          type: item.type || '',
          mediaType: item.type || ''
        };
        return out;
      });
    }

    async function discoveryHome() {
      try {
        var base = await resolveBase();
        var cookie = await getCookie(base, true);
        if (!cookie) return { sections: [], reason: lastError || 'NetMirror session is not ready.' };
        var headers = {
          'X-Requested-With': 'XMLHttpRequest',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          Referer: base + '/mobile/home?app=1'
        };
        var res = await nreq('/mobile/home?app=1', { base: base, cookie: cookie, headers: headers, allowSolve: true, timeout: 15000 });
        if (isChallenge(res)) return { sections: [], reason: challengeReason(res) };
        if (res.status < 200 || res.status >= 300) return { sections: [], reason: 'NetMirror home returned HTTP ' + res.status + '.' };
        var html = String(res.text || '');
        if (/data-addhash/i.test(html) && !/tray-container/.test(html)) {
          cookie = await refreshCookie(base);
          if (cookie) {
            res = await nreq('/mobile/home?app=1', { base: base, cookie: cookie, headers: headers, allowSolve: false, timeout: 15000 });
            html = String(res.text || '');
          }
        }
        var sections = [];
        var parts = html.split(/class="[^"]*tray-container[^"]*"/);
        for (var i = 1; i < parts.length && sections.length < 10; i += 1) {
          var sec = parts[i];
          var hm = sec.match(/<h2[^>]*>([\s\S]*?)<\/h2>/);
          var title = hm ? clean(hm[1]) : '';
          var arts = sec.match(/<article[\s\S]*?<\/article>/g) || [];
          var items = [];
          for (var j = 0; j < arts.length && items.length < HOME_LIMIT; j += 1) {
            var art = arts[j];
            var idm = art.match(/data-post="([^"]+)"/) || art.match(/data-post='([^']+)'/);
            if (!idm) continue;
            var id = idm[1];
            var imgm = art.match(/data-src="([^"]+)"/) || art.match(/src="([^"]+)"/);
            var altm = art.match(/alt="([^"]*)"/);
            var t = altm && altm[1] ? clean(altm[1]) : '';
            if (!t) continue;
            var href = linkFor(id, t);
            items.push({
              id: id, href: href, title: t,
              image: imgm ? imgm[1] : posterUrl(id),
              poster: imgm ? imgm[1] : posterUrl(id),
              type: '', mediaType: ''
            });
            var map = items[items.length - 1];
            map.__t = t;
          }
          if (title && items.length) sections.push({ id: 'tray-' + sections.length, title: title, style: 'poster', items: items });
        }
        return { sections: sections };
      } catch (e) {
        return { sections: [], reason: 'NetMirror: ' + String(e && e.message || e) };
      }
    }

    async function extractDetails(href) {
      var ref = parseLink(href);
      if (!ref || !ref.id) return { title: 'Unavailable', description: 'Select a NetMirror title.' };
      var base = await resolveBase();
      var r = await postWithRetry(base, ref.id);
      if (!r || !r.data) {
        return { id: href, href: href, title: ref.title || 'Unavailable', description: r && r.error ? r.error : 'NetMirror has no details for this title.', type: '', mediaType: '', year: '' };
      }
      var d = r.data;
      var title = clean(d.title || ref.title || 'Unknown');
      var type = typeOfPost(d);
      var poster = posterUrl(ref.id);
      var out = {
        id: href,
        href: href,
        title: title,
        description: clean(d.desc || ''),
        synopsis: clean(d.desc || ''),
        image: poster,
        poster: poster,
        backdrop: poster,
        type: type,
        mediaType: type,
        year: d.year ? String(d.year).slice(0, 4) : ''
      };
      if (d.genre) out.genres = String(d.genre).split(',').map(clean).filter(Boolean);
      return out;
    }

    async function extractEpisodes(href) {
      var ref = parseLink(href);
      if (!ref || !ref.id) return [];
      var base = await resolveBase();
      var r = await postWithRetry(base, ref.id);
      if (!r || !r.data) return [];
      var d = r.data;
      var title = clean(d.title || ref.title || '');
      var type = typeOfPost(d);

      if (type !== 'tv') {
        return [{ id: href, href: href, number: 1, episodeNumber: 1, title: 'Movie', season: 0, mediaType: 'movie' }];
      }

      var out = [];
      var seen = {};
      function pushEp(ep, seasonNum, fallbackNum) {
        if (!ep || !ep.id) return;
        var epNum = parseInt(String(ep.ep == null ? '' : ep.ep).replace(/[^0-9]/g, ''), 10) || fallbackNum;
        var sNum = parseInt(String(ep.s == null ? '' : ep.s).replace(/[^0-9]/g, ''), 10) || seasonNum;
        var epTitle = ep.t ? ('Episode ' + epNum + ': ' + clean(ep.t)) : ('Episode ' + epNum);
        var h = linkFor(String(ep.id), title, sNum, epNum);
        if (seen[h]) return;
        seen[h] = 1;
        out.push({
          id: h, href: h, title: epTitle,
          number: epNum, episodeNumber: epNum,
          season: sNum, seasonNumber: sNum
        });
      }

      var seasons = Array.isArray(d.season) ? d.season.filter(function (s) { return s && s.id; }) : [];
      if (seasons.length) {
        var cookie = await getCookie(base, false);
        for (var si = 0; si < seasons.length && si < 40; si += 1) {
          var s = seasons[si];
          var seasonNum = parseInt(String(s.s || s.name || '').replace(/[^0-9]/g, ''), 10) || (si + 1);
          var page = 1;
          var guard = 0;
          while (page <= 30 && guard < 30) {
            guard += 1;
            var t = Math.floor(Date.now() / 1000);
            var res = await nreq('/mobile/' + marker + 'episodes.php?s=' + encodeURIComponent(s.id) + '&series=' + encodeURIComponent(ref.id) + '&t=' + t + '&page=' + page, {
              base: base, cookie: cookie, allowSolve: page === 1, timeout: 12000
            });
            if (isChallenge(res) || res.status < 200 || res.status >= 300) break;
            var body = parseJson(res.text);
            if (!body) break;
            if (isInvalidSession(body) || body.error || body.success === false) break;
            var data = parseJson(body.data) || body.data || body;
            var eps = Array.isArray(data.episodes) ? data.episodes : [];
            if (!eps.length) break;
            var before = out.length;
            eps.forEach(function (ep, k) { pushEp(ep, seasonNum, k + 1); });
            var next = Number(data.nextPageShow || 0);
            if (next > 0 && out.length > before) page += 1;
            else break;
          }
        }
      } else {
        var direct = Array.isArray(d.episodes) ? d.episodes.filter(function (e) { return e && e.id; }) : [];
        if (direct.length > 1 || (direct.length === 1 && (String(direct[0].id) !== String(ref.id) || direct[0].ep || direct[0].s))) {
          direct.forEach(function (ep, k) { pushEp(ep, 1, k + 1); });
        }
      }
      out.sort(function (a, b) { return (a.season - b.season) || (a.number - b.number); });
      return out;
    }

    async function resolveNewTvBase() {
      if (newtvCache.url && Date.now() - newtvCache.ts < BASE_TTL_MS) return newtvCache.url;
      for (var i = 0; i < DISCOVERY.length; i += 1) {
        try {
          var r = await rawReq(DISCOVERY[i] + '/checknewtv.php', {
            'X-Requested-With': 'NetmirrorNewTV v1.0',
            'User-Agent': NEWTV_UA,
            'Accept': 'application/json, text/plain, */*'
          }, 'GET', null, 4000);
          if (!r.ok) continue;
          var body = parseJson(r.text);
          if (!body || !body.token_hash) continue;
          var apiBase = decodeBase64Utf8(body.token_hash).trim().replace(/\/+$/, '');
          if (originOf(apiBase)) { newtvCache.url = apiBase; newtvCache.ts = Date.now(); return apiBase; }
        } catch (_) {}
      }
      return 'https://tv.imgcdn.kim';
    }

    async function extractStreamUrl(playHref) {
      var ref = parseLink(playHref);
      if (!ref || !ref.id) return { streams: [], error: { message: 'Invalid NetMirror link.' } };
      var base = await resolveBase();
      var title = ref.title || '';
      var cookie = await getCookie(base, true);
      if (!cookie) {
        var why = lastError || 'NetMirror session is not ready.';
        return { streams: [], error: { message: why } };
      }
      var id = ref.id;
      var tm = Math.floor(Date.now() / 1000);
      var paths = [];
      if (marker) paths.push('/mobile/' + marker + 'playlist.php?id=' + encodeURIComponent(id) + '&t=' + encodeURIComponent(title || 'Title') + '&tm=' + tm);
      paths.push('/mobile/playlist.php?id=' + encodeURIComponent(id) + '&t=' + encodeURIComponent(title || 'Title') + '&tm=' + tm);

      var plData = null;
      var lastRes = null;
      for (var pi = 0; pi < paths.length && !plData; pi += 1) {
        var plRes = await nreq(paths[pi], {
          base: base, cookie: cookie, timeout: 10000, allowSolve: pi === 0,
          headers: { 'X-Requested-With': 'app.netmirror.netmirrornew', Accept: '*/*' }
        });
        lastRes = plRes;
        if (isChallenge(plRes) || plRes.status < 200 || plRes.status >= 300) continue;
        var parsed = parseJson(plRes.text);
        var rd = Array.isArray(parsed) ? parsed[0] : parsed;
        if (rd && rd.error && isInvalidSession(rd)) {
          cookie = await refreshCookie(base);
          if (cookie) {
            plRes = await nreq(paths[pi], {
              base: base, cookie: cookie, timeout: 10000, allowSolve: false,
              headers: { 'X-Requested-With': 'app.netmirror.netmirrornew', Accept: '*/*' }
            });
            lastRes = plRes;
            parsed = parseJson(plRes.text);
            rd = Array.isArray(parsed) ? parsed[0] : parsed;
          }
        }
        if (rd && Array.isArray(rd.sources) && rd.sources.length) plData = rd;
      }

      if (!plData) {
        // Fallback: POST /play.php returns h, then playlist.php with h.
        try {
          var playRes = await nreq('/play.php', {
            base: base, method: 'POST', body: 'id=' + encodeURIComponent(id), cookie: cookie,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
            allowSolve: false, timeout: 8000
          });
          if (isChallenge(playRes)) lastRes = playRes;
          var pd = parseJson(playRes.text);
          if (pd && pd.h) {
            var hRes = await nreq('/playlist.php?id=' + encodeURIComponent(id) + '&t=' + encodeURIComponent(title || 'Title') + '&tm=' + Math.floor(Date.now() / 1000) + '&h=' + encodeURIComponent(pd.h), {
              base: base, cookie: cookie, timeout: 10000, allowSolve: false,
              headers: { Accept: 'application/json, text/javascript, */*; q=0.01', 'X-Requested-With': 'XMLHttpRequest' }
            });
            lastRes = hRes;
            var hp = parseJson(hRes.text);
            var hd = Array.isArray(hp) ? hp[0] : hp;
            if (hd && Array.isArray(hd.sources) && hd.sources.length) plData = hd;
          }
        } catch (_) {}
      }

      var sources = [];
      var subtitles = [];
      var baseOrigin = originOf(base);
      var cfUa = (cf[baseOrigin] || {}).ua || '';
      var playbackHeaders = {
        'User-Agent': cfUa || APP_UA,
        'Referer': base + '/home',
        'Origin': base,
        'Accept': '*/*'
      };
      var playbackCookie = mergeCookies(jarCookie(baseOrigin), cookie);
      if (playbackCookie) playbackHeaders.Cookie = playbackCookie;

      if (plData) {
        if (Array.isArray(plData.tracks)) {
          plData.tracks.forEach(function (tr) {
            if (!tr) return;
            var uri = String(tr.file || '');
            if (uri.indexOf('//') === 0) uri = 'https:' + uri;
            if (!uri) return;
            subtitles.push({ title: tr.label || 'Subtitle', language: tr.label || 'English', type: /\.vtt(\?|$)/i.test(uri) ? 'text/vtt' : 'application/x-subrip', uri: uri });
          });
        }
        (plData.sources || []).forEach(function (s) { if (s && s.file) sources.push(s); });
      }

      async function mapSources(srcList, hdrs) {
        var entries = [];
        for (var i = 0; i < srcList.length; i += 1) {
          var s = srcList[i];
          var rawFile = String(s.file || '');
          var fileUrl = rawFile.indexOf('//') === 0 ? 'https:' + rawFile : (/^https?:\/\//i.test(rawFile) ? rawFile : base + (rawFile.charAt(0) === '/' ? '' : '/') + rawFile);
          var label = clean(s.label || '');
          var labelQ = qualityFromText(label) || qualityFromText(fileUrl);
          var isHls = /\.m3u8(\?|#|$)/i.test(fileUrl) || /mpegurl/i.test(fileUrl);
          var size = parseSizeValue(s.size != null ? s.size : (s.sizeBytes != null ? s.sizeBytes : s.contentLength));

          if (isHls) {
            var probe = await rawReq(fileUrl, hdrs, 'GET', null, 10000);
            var txt = String(probe.text || '');
            if (txt.indexOf('220884') >= 0 || /only valid users allowed/i.test(txt)) return { abuse: true };
            var h = labelQ;
            if (/#EXT-X-STREAM-INF/.test(txt)) {
              var variants = parseMaster(txt, fileUrl);
              if (variants.length) {
                var best = variants[0];
                for (var vi = 1; vi < variants.length; vi += 1) {
                  if ((variants[vi].height || 0) > (best.height || 0)) best = variants[vi];
                }
                if (!h && best.height) h = best.height;
              }
            }
            var q2 = h ? h + 'p' : (labelQ ? labelQ + 'p' : 'Quality unknown');
            entries.push(makeEntry(fileUrl, 'hls', q2, h || labelQ, label, hdrs, 0, subtitles));
          } else {
            if (!size) size = await probeSize(fileUrl, hdrs);
            var q3 = labelQ ? labelQ + 'p' : 'Quality unknown';
            entries.push(makeEntry(fileUrl, 'mp4', q3, labelQ, label, hdrs, size, subtitles));
          }
        }
        return { entries: entries };
      }
      function makeEntry(url, kind, quality, height, label, hdrs, size, subs) {
        var e = {
          url: url,
          type: kind,
          streamType: kind,
          quality: quality,
          label: quality,
          server: SERVICE + (label ? ' ' + label : ' ' + quality),
          name: SERVICE + (label ? ' ' + label : ' ' + quality),
          headers: hdrs,
          requiresHeaders: Object.keys(hdrs || {}).length > 0
        };
        if (height) e.height = height;
        if (size) { e.size = size; e.videoSize = size; }
        if (subs && subs.length) e.subtitles = subs;
        return e;
      }

      var entries = [];
      if (sources.length) {
        var mapped = await mapSources(sources, playbackHeaders);
        if (mapped && mapped.abuse) {
          // Session rejected with STOP Abuse teezer: refresh once and retry the playlist.
          cookie = await refreshCookie(base);
          if (!cookie) return { streams: [], error: { message: lastError || 'NetMirror session refresh failed.' } };
          playbackCookie = mergeCookies(jarCookie(baseOrigin), cookie);
          if (playbackCookie) playbackHeaders.Cookie = playbackCookie;
          var retryPl = null;
          for (var ri = 0; ri < paths.length && !retryPl; ri += 1) {
            var rr = await nreq(paths[ri], { base: base, cookie: cookie, timeout: 10000, allowSolve: false, headers: { 'X-Requested-With': 'app.netmirror.netmirrornew', Accept: '*/*' } });
            if (isChallenge(rr) || rr.status < 200 || rr.status >= 300) continue;
            var rp = parseJson(rr.text);
            var rdd = Array.isArray(rp) ? rp[0] : rp;
            if (rdd && Array.isArray(rdd.sources) && rdd.sources.length) retryPl = rdd;
          }
          if (!retryPl) return { streams: [], error: { message: 'NetMirror rejected the session (STOP Abuse screen). Try again.' } };
          sources = [];
          retryPl.sources.forEach(function (s) { if (s && s.file) sources.push(s); });
          mapped = await mapSources(sources, playbackHeaders);
          if (mapped && mapped.abuse) return { streams: [], error: { message: 'NetMirror rejected the session (STOP Abuse screen). Try again.' } };
        }
        if (mapped && mapped.entries) entries = entries.concat(mapped.entries);
      }

      // Fallback: NewTV player API, only when the mirror playlist failed.
      if (!entries.length) {
        try {
          var apiBase = await resolveNewTvBase();
          var playerRes = await rawReq(apiBase + '/newtv/player.php?id=' + encodeURIComponent(id), {
            'Ott': OTT,
            'X-Requested-With': 'NetmirrorNewTV v1.0',
            'User-Agent': NEWTV_UA,
            'Accept': 'application/json, text/plain, */*'
          }, 'GET', null, 8000);
          var pdata = parseJson(playerRes.text);
          if (pdata && pdata.status === 'ok' && pdata.video_link && String(pdata.video_link).indexOf('220884') < 0) {
            var link = String(pdata.video_link);
            var refHdr = String(pdata.referer || (base + '/'));
            var linkHeaders = { 'User-Agent': NEWTV_UA, Referer: refHdr, Origin: originOf(refHdr) || base, Accept: '*/*' };
            var lr = await rawReq(link, linkHeaders, 'GET', null, 8000);
            var ltxt = String(lr.text || '');
            if (ltxt.indexOf('220884') < 0) {
              if (/#EXT-X-STREAM-INF/.test(ltxt)) {
                parseMaster(ltxt, link).forEach(function (v) {
                  var h = v.height || 0;
                  entries.push(makeEntry(v.url, 'hls', h ? h + 'p' : 'Quality unknown', h, 'NewTV', linkHeaders, 0, subtitles));
                });
              } else if (/#EXTM3U/.test(ltxt)) {
                var lq = qualityFromText(link);
                entries.push(makeEntry(link, 'hls', lq ? lq + 'p' : 'Quality unknown', lq, 'NewTV', linkHeaders, 0, subtitles));
              }
            }
          }
        } catch (_) {}
      }

      entries = entries.filter(function (e) { return e && e.url && e.url.indexOf('220884') < 0; });
      if (!entries.length) {
        var why = lastRes && isChallenge(lastRes) ? challengeReason(lastRes) : (lastRes && lastRes.status ? 'NetMirror returned HTTP ' + lastRes.status + '.' : 'No playlist source was returned.');
        return { streams: [], error: { message: 'NetMirror returned no playable stream. ' + why } };
      }
      entries.sort(function (a, b) { return (b.height || parseInt(b.quality, 10) || 0) - (a.height || parseInt(a.quality, 10) || 0); });
      var primary = entries[0];
      return {
        url: primary.url,
        streams: entries,
        qualities: entries,
        headers: primary.headers || {},
        streamType: primary.streamType || 'hls',
        quality: primary.label || primary.quality,
        defaultQuality: primary.label || primary.quality,
        subtitles: subtitles,
        provider: PROVIDER
      };
    }

    return {
      searchResults: searchResults,
      extractDetails: extractDetails,
      extractEpisodes: extractEpisodes,
      extractStreamUrl: extractStreamUrl,
      discoveryHome: discoveryHome
    };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);

  var api = globalThis.__netMirror({"prefix":"pv","ott":"pv","service":"Prime Video","provider":"primemirror","tag":"PrimeMirror"});
  globalThis.searchResults = api.searchResults;
  globalThis.extractDetails = api.extractDetails;
  globalThis.extractEpisodes = api.extractEpisodes;
  globalThis.extractStreamUrl = api.extractStreamUrl;
  globalThis.discoveryHome = api.discoveryHome;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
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
