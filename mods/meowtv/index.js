/**
 * MeowTV 1.0.0 - movies and TV from meowtv.ru (English audio).
 * Search, details and episodes come from TMDB (the site's own ids are TMDB
 * ids). Playback asks the site's stream API with a single-use ticket, decrypts
 * the answer through enc-dec.app and returns the HLS playlist. The source has
 * one quality per title (720p) and the signed URL expires in about 2 hours.
 */
(function () {
  'use strict';

  var MODULE = 'MeowTV';
  var SITE = 'https://meowtv.ru';
  var STREAM_API = 'https://api.meowtv.ru';
  var DEC_API = 'https://enc-dec.app/api/dec-meowtv';
  var TMDB = 'https://api.themoviedb.org/3';
  var TMDB_KEY = 'e1a8efff4415028c5c266b3fcd50db6e';
  var IMG = 'https://image.tmdb.org/t/p/';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

  function log(msg) {
    try { console.log('[' + MODULE + '] ' + String(msg || '')); } catch (_) {}
  }
  function clean(value) {
    return String(value == null ? '' : value).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function enc(value) { return encodeURIComponent(String(value == null ? '' : value)); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function withTimeout(promise, ms, label) {
    var timer;
    return Promise.race([
      promise,
      new Promise(function (_, reject) {
        timer = setTimeout(function () { reject(new Error(MODULE + ' ' + (label || 'request') + ' timed out')); }, Math.max(1, ms));
      })
    ]).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
  }

  async function readText(res) {
    if (!res) return '';
    if (typeof res.body === 'string' && res.body) return res.body;
    if (typeof res.text === 'function') {
      try { var t = await res.text(); if (typeof t === 'string' && t) return t; } catch (_) {}
    }
    if (res.body && typeof res.body === 'object') {
      try { return JSON.stringify(res.body); } catch (_) {}
    }
    return '';
  }

  async function request(url, headers, method, body, timeoutMs) {
    var call;
    if (typeof fetchv2 === 'function') call = fetchv2(url, headers, method || 'GET', body == null ? null : body);
    else if (typeof fetch === 'function') call = fetch(url, method === 'POST' ? { method: 'POST', headers: headers, body: body } : { headers: headers });
    else throw new Error(MODULE + ': no HTTP transport available');
    var res = await withTimeout(call, timeoutMs || 15000, 'request');
    var text = await readText(res);
    var status = Number(res && res.status) || 0;
    return { status: status, ok: status >= 200 && status < 300, text: text };
  }

  function parseJson(res, what) {
    if (!res.ok) throw new Error(MODULE + ': ' + (what || 'API') + ' answered HTTP ' + res.status);
    try { return JSON.parse(res.text); } catch (_) { throw new Error(MODULE + ': ' + (what || 'API') + ' returned invalid JSON'); }
  }

  // ---- TMDB catalogue -----------------------------------------------------

  var tmdbCache = {};
  async function tmdb(path, timeoutMs) {
    var cached = tmdbCache[path];
    if (cached && cached.expires > Date.now()) return cached.data;
    var sep = path.indexOf('?') >= 0 ? '&' : '?';
    var url = TMDB + path + sep + 'api_key=' + enc(TMDB_KEY) + '&language=en-US';
    var res = await request(url, { Accept: 'application/json', 'User-Agent': UA }, 'GET', null, timeoutMs || 10000);
    var data = parseJson(res, 'TMDB');
    if (!data || typeof data !== 'object' || data.status_code) throw new Error(MODULE + ': TMDB has no such title.');
    var keys = Object.keys(tmdbCache);
    if (keys.length >= 40) delete tmdbCache[keys[0]];
    tmdbCache[path] = { data: data, expires: Date.now() + 300000 };
    return data;
  }

  function href(type, id, season, episode) {
    if (type === 'tv') {
      if (season && episode) return 'https://www.themoviedb.org/tv/' + id + '/season/' + season + '/episode/' + episode;
      return 'https://www.themoviedb.org/tv/' + id;
    }
    return 'https://www.themoviedb.org/movie/' + id;
  }

  function parseHref(value) {
    var raw = String(value || '').trim();
    var m = raw.match(/^(movie|tv):([1-9][0-9]*)(?::([1-9][0-9]*):([1-9][0-9]*))?$/i);
    if (!m) m = raw.match(/^(?:https?:\/\/)?(?:www\.)?themoviedb\.org\/(movie|tv)\/([1-9][0-9]*)(?:\/season\/([1-9][0-9]*)\/episode\/([1-9][0-9]*))?\/?(?:[?#].*)?$/i);
    if (!m) m = raw.match(/^(?:https?:\/\/)?(?:www\.)?meowtv\.(?:ru|art)\/(movie|tv)\/([1-9][0-9]*)(?:\/([1-9][0-9]*)\/([1-9][0-9]*))?\/?(?:[?#].*)?$/i);
    if (!m) return null;
    var type = m[1].toLowerCase();
    if (type === 'movie' && (m[3] || m[4])) return null;
    return { type: type, id: String(m[2]), season: m[3] ? Number(m[3]) : null, episode: m[4] ? Number(m[4]) : null };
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
    var poster = row.poster_path ? IMG + 'w500' + row.poster_path : '';
    return {
      id: href(type, id),
      href: href(type, id),
      title: title + (year ? ' (' + year + ')' : ''),
      image: poster,
      poster: poster,
      backdrop: row.backdrop_path ? IMG + 'w1280' + row.backdrop_path : '',
      type: type,
      mediaType: type,
      year: year || undefined,
      tmdbId: id
    };
  }

  async function searchResults(query) {
    var q = clean(query);
    if (!q) return [];
    var direct = parseHref(q);
    if (direct) {
      var item = mapItem(await tmdb('/' + direct.type + '/' + direct.id, 12000), direct.type);
      return item ? [item] : [];
    }
    var data = await tmdb('/search/multi?query=' + enc(String(q||'').replace(/\s*\((?:19|20)\d{2}\)\s*$/,'').trim()||q) + '&include_adult=false&page=1', 10000);
    var rows = (data.results || []).filter(function (r) { return r && (r.media_type === 'movie' || r.media_type === 'tv'); });
    var mapped = rows.map(function (r) { return mapItem(r); }).filter(Boolean);
    return mapped.slice(0, 40);
  }

  async function extractDetails(urlOrId) {
    var ref = parseHref(urlOrId);
    if (!ref) return { title: 'Unavailable', description: 'Select an exact TMDB entry.' };
    var meta = await tmdb('/' + ref.type + '/' + ref.id, 12000);
    var item = mapItem(meta, ref.type) || { title: 'Unavailable', description: '' };
    item.description = clean(meta.overview);
    item.synopsis = item.description;
    item.genres = (meta.genres || []).map(function (g) { return g && g.name; }).filter(Boolean);
    item.status = clean(meta.status);
    item.airdate = clean(meta.release_date || meta.first_air_date);
    if (meta.runtime) item.runtime = Number(meta.runtime);
    return item;
  }

  async function extractEpisodes(seriesId) {
    var ref = parseHref(seriesId);
    if (!ref) return [];
    if (ref.type === 'movie') {
      return [{ id: href('movie', ref.id), href: href('movie', ref.id), number: 1, episodeNumber: 1, title: 'Movie' }];
    }
    var meta = await tmdb('/tv/' + ref.id, 12000);
    var seasons = (meta.seasons || []).filter(function (s) { return s && Number(s.season_number) > 0; });
    var out = [];
    for (var i = 0; i < seasons.length; i += 1) {
      var num = Number(seasons[i].season_number);
      try {
        var season = await tmdb('/tv/' + ref.id + '/season/' + num, 10000);
        (season.episodes || []).forEach(function (ep) {
          var n = Number(ep && ep.episode_number);
          if (!Number.isSafeInteger(n) || n < 1) return;
          var h = href('tv', ref.id, num, n);
          out.push({
            id: h, href: h, season: num, number: n, episodeNumber: n,
            title: clean(ep.name) || ('S' + num + 'E' + n),
            description: clean(ep.overview),
            image: ep.still_path ? IMG + 'w300' + ep.still_path : undefined
          });
        });
      } catch (e) { log('season ' + num + ': ' + (e && e.message)); }
      if (out.length >= 5000) break;
    }
    return out.sort(function (a, b) { return a.season - b.season || a.number - b.number; });
  }

  // ---- Streams ------------------------------------------------------------

  function attributes(line) {
    var out = {};
    var pattern = /([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g;
    var match;
    while ((match = pattern.exec(line))) out[match[1]] = match[2] == null ? match[3] : match[2];
    return out;
  }
  function joinUrl(base, rel) {
    rel = String(rel || '').trim();
    if (!rel) return '';
    if (/^https?:\/\//i.test(rel)) return rel;
    if (rel.indexOf('//') === 0) return 'https:' + rel;
    var m = String(base).match(/^(https?:\/\/[^/?#]+)([^?#]*)/i);
    if (!m) return '';
    var path = m[2] || '/';
    if (rel.charAt(0) === '?') return m[1] + path + rel;
    if (rel.charAt(0) !== '/') rel = path.slice(0, path.lastIndexOf('/') + 1) + rel;
    var suffix = (rel.match(/[?#].*$/) || [''])[0];
    var parts = rel.replace(/[?#].*$/, '').split('/');
    var norm = [];
    parts.forEach(function (p) { if (p === '..') norm.pop(); else if (p !== '.' && p !== '') norm.push(p); });
    return m[1] + '/' + norm.join('/') + suffix;
  }
  function parseMaster(text, baseUrl) {
    var lines = String(text || '').split(/\r?\n/), out = [];
    for (var i = 0; i < lines.length; i += 1) {
      if (lines[i].indexOf('#EXT-X-STREAM-INF') !== 0) continue;
      var attrs = attributes(lines[i]), uri = '';
      for (var j = i + 1; j < lines.length; j += 1) {
        var next = lines[j].trim();
        if (!next) continue;
        if (next.charAt(0) === '#') break;
        uri = next;
        break;
      }
      if (!uri) continue;
      var size = String(attrs.RESOLUTION || '').split('x');
      out.push({ url: joinUrl(baseUrl, uri), height: Number(size[1]) || 0, width: Number(size[0]) || 0, bandwidth: Number(attrs['AVERAGE-BANDWIDTH'] || attrs.BANDWIDTH) || 0, codecs: attrs.CODECS || '' });
    }
    return out;
  }

  // ---- Streams ------------------------------------------------------------

  // MeowTV moved to per-source stream routes (peak, dcloud, acme, tik, hindi, english)
  // and encrypts every stream answer with a per-device wasm blob.  The site's own
  // loader decrypts the blob with a key derived from the browser environment; we
  // reproduce that loader in pure JS so the module stays self-contained.

  function b64Bytes(text) {
    var s = String(text || '');
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var out = [];
    var buf = 0, bits = 0;
    for (var i = 0; i < s.length; i += 1) {
      var c = s.charAt(i);
      if (c === '=') break;
      var v = chars.indexOf(c);
      if (v < 0) continue;
      buf = (buf << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); }
    }
    return new Uint8Array(out);
  }
  function utf8Bytes(text) {
    var s = unescape(encodeURIComponent(String(text == null ? '' : text)));
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i) & 255;
    return out;
  }
  function sha256Bytes(msg) {
    var m = typeof msg === 'string' ? utf8Bytes(msg) : msg;
    var K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var l = m.length;
    var pad = new Uint8Array((((l + 9 + 63) >> 6) << 6));
    pad.set(m); pad[l] = 0x80;
    var dv = new DataView(pad.buffer);
    dv.setUint32(pad.length - 4, (l * 8) >>> 0, false);
    dv.setUint32(pad.length - 8, Math.floor(l / 0x20000000), false);
    var w = new Uint32Array(64);
    for (var off = 0; off < pad.length; off += 64) {
      for (var i = 0; i < 16; i += 1) w[i] = dv.getUint32(off + i * 4, false);
      for (var i2 = 16; i2 < 64; i2 += 1) {
        var s0 = ((w[i2 - 15] >>> 7) | (w[i2 - 15] << 25)) ^ ((w[i2 - 15] >>> 18) | (w[i2 - 15] << 14)) ^ (w[i2 - 15] >>> 3);
        var s1 = ((w[i2 - 2] >>> 17) | (w[i2 - 2] << 15)) ^ ((w[i2 - 2] >>> 19) | (w[i2 - 2] << 13)) ^ (w[i2 - 2] >>> 10);
        w[i2] = (w[i2 - 16] + s0 + w[i2 - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (var j = 0; j < 64; j += 1) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[j] + w[j]) >>> 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var out = new Uint8Array(32); var od = new DataView(out.buffer);
    for (var k = 0; k < 8; k += 1) od.setUint32(k * 4, H[k], false);
    return out;
  }
  var AES_SBOX = null;
  function aesSbox() {
    if (AES_SBOX) return AES_SBOX;
    var box = new Uint8Array(256);
    var p = 1, q = 1;
    do {
      p = p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0); p &= 255;
      q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255;
      if (q & 0x80) q ^= 0x09;
      var x = q ^ ((q << 1) | (q >> 7)) ^ ((q << 2) | (q >> 6)) ^ ((q << 3) | (q >> 5)) ^ ((q << 4) | (q >> 4));
      box[p] = (x ^ 0x63) & 255;
    } while (p !== 1);
    box[0] = 0x63;
    AES_SBOX = box;
    return box;
  }
  function aesXtime(a) { return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 255; }
  function aesMul(a, b) { var r = 0; while (b) { if (b & 1) r ^= a; a = aesXtime(a); b >>= 1; } return r; }
  function aesExpand(key) {
    var S = aesSbox();
    var w = new Uint8Array(16 * 15);
    w.set(key);
    var rcon = [0,1,2,4,8,16,32,64,128,27,54,108,216,171];
    for (var i = 8; i < 60; i += 1) {
      var t = [w[(i - 1) * 4], w[(i - 1) * 4 + 1], w[(i - 1) * 4 + 2], w[(i - 1) * 4 + 3]];
      if (i % 8 === 0) t = [S[t[1]] ^ rcon[i / 8], S[t[2]], S[t[3]], S[t[0]]];
      else if (i % 8 === 4) t = [S[t[0]], S[t[1]], S[t[2]], S[t[3]]];
      for (var j = 0; j < 4; j += 1) w[i * 4 + j] = w[(i - 8) * 4 + j] ^ t[j];
    }
    return w;
  }
  function aesBlock(w, inp) {
    var S = aesSbox();
    var s = new Uint8Array(inp);
    for (var i = 0; i < 16; i += 1) s[i] ^= w[i];
    for (var r = 1; r <= 14; r += 1) {
      for (var i2 = 0; i2 < 16; i2 += 1) s[i2] = S[s[i2]];
      var t = s.slice();
      for (var col = 0; col < 4; col += 1) for (var row = 1; row < 4; row += 1) s[row + 4 * col] = t[row + 4 * ((col + row) % 4)];
      if (r < 14) {
        for (var c2 = 0; c2 < 4; c2 += 1) {
          var a = [s[4 * c2], s[4 * c2 + 1], s[4 * c2 + 2], s[4 * c2 + 3]];
          s[4 * c2] = aesMul(a[0], 2) ^ aesMul(a[1], 3) ^ a[2] ^ a[3];
          s[4 * c2 + 1] = a[0] ^ aesMul(a[1], 2) ^ aesMul(a[2], 3) ^ a[3];
          s[4 * c2 + 2] = a[0] ^ a[1] ^ aesMul(a[2], 2) ^ aesMul(a[3], 3);
          s[4 * c2 + 3] = aesMul(a[0], 3) ^ a[1] ^ a[2] ^ aesMul(a[3], 2);
        }
      }
      for (var i3 = 0; i3 < 16; i3 += 1) s[i3] ^= w[r * 16 + i3];
    }
    return s;
  }
  function aesCtrDecrypt(key, counter, data) {
    var w = aesExpand(key);
    var out = new Uint8Array(data.length);
    var ctr = new Uint8Array(counter);
    for (var off = 0; off < data.length; off += 16) {
      var ks = aesBlock(w, ctr);
      var n = Math.min(16, data.length - off);
      for (var i = 0; i < n; i += 1) out[off + i] = data[off + i] ^ ks[i];
      for (var i2 = 15; i2 >= 8; i2 -= 1) { ctr[i2] = (ctr[i2] + 1) & 255; if (ctr[i2] !== 0) break; }
    }
    return out;
  }
  function restoreGlobals(saved) {
    for (var k in saved) {
      if (!saved.hasOwnProperty(k)) continue;
      try { if (saved[k] === null) delete globalThis[k]; else globalThis[k] = saved[k]; } catch (_) {}
    }
  }
  function withBrowserGlobals(fn) {
    var keys = ['window', 'document', 'navigator', 'location', 'localStorage', 'screen'];
    var saved = {};
    var missing = false;
    for (var i = 0; i < keys.length; i += 1) {
      saved[keys[i]] = typeof globalThis[keys[i]] === 'undefined' ? null : globalThis[keys[i]];
      if (saved[keys[i]] === null) missing = true;
    }
    if (missing) {
      try {
        if (saved.window === null) globalThis.window = globalThis;
        if (saved.document === null) globalThis.document = { createElement: function () { return { getContext: function () { return {}; }, setAttribute: function () {}, remove: function () {}, style: {} }; }, head: { appendChild: function () {} }, body: { appendChild: function () {} }, querySelector: function () { return null; }, querySelectorAll: function () { return []; }, getElementsByTagName: function () { return []; }, addEventListener: function () {} };
        if (saved.navigator === null) globalThis.navigator = { userAgent: UA, languages: ['en-US'], plugins: [1] };
        if (saved.location === null) globalThis.location = { href: SITE + '/', hostname: 'meowtv.ru', protocol: 'https:' };
        if (saved.localStorage === null) globalThis.localStorage = { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} };
        if (saved.screen === null) globalThis.screen = { width: 1280, height: 720 };
      } catch (_) {}
    }
    try { return fn(); } finally { restoreGlobals(saved); }
  }
  function evalChunk(source) {
    var match = String(source || '').match(/export\{([^}]+)\}/);
    if (!match) throw new Error('asset chunk has no export');
    var pairs = match[1].split(',').map(function (part) {
      var bits = part.trim().split(/\s+as\s+/);
      return [bits[1] || bits[0], bits[0]];
    });
    var body = String(source).replace(/export\{[^}]+\}/, 'return {' + pairs.map(function (p) { return JSON.stringify(p[0]) + ':' + p[1]; }).join(',') + '};');
    return new Function(body)();
  }

  var decryptorPromise = null;
  async function loadDecryptor() {
    if (decryptorPromise) return decryptorPromise;
    decryptorPromise = (async function () {
      var parts = ['hdXjwjFgMmg=', '/TpC3v+X8Cg=', '9xqVvntnhwU=', 'AAb0/wCy0B0='];
      var pm = { C: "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", V: "rOBv3j1fnve6bOu47gxyKQ==" };
      var keyMat = new Uint8Array(32);
      var off = 0;
      for (var i = 0; i < parts.length; i += 1) {
        var bytes = b64Bytes(parts[i]);
        for (var j = 0; j < bytes.length && off < 32; j += 1) keyMat[off++] = bytes[j];
      }
      var digest = sha256Bytes('objectobjectstringfunction');
      var key = new Uint8Array(32);
      for (var q = 0; q < 32; q += 1) key[q] = keyMat[q] ^ digest[q];
      var wasmBytes = aesCtrDecrypt(key, b64Bytes(pm.V), b64Bytes(pm.C));
      if (typeof WebAssembly === 'undefined') throw new Error('WebAssembly is not available for MeowTV decrypt');
      var compiled = await WebAssembly.compile(wasmBytes);
      var inst = await WebAssembly.instantiate(compiled, { env: { abort: function () { throw new Error('MeowTV decrypt aborted'); } }, builtins: {} });
      var ex = inst.exports;
      function writeUtf16(str) {
        if (str == null) return 0;
        var len = str.length;
        var ptr = ex.__new(len << 1, 2) >>> 0;
        var view = new Uint16Array(ex.memory.buffer);
        for (var a = 0; a < len; a += 1) view[(ptr >>> 1) + a] = str.charCodeAt(a);
        return ptr;
      }
      function readUtf16(ptr) {
        if (!ptr) return null;
        var end = ptr + (new Uint32Array(ex.memory.buffer)[(ptr - 4) >>> 2] >>> 1);
        var view2 = new Uint16Array(ex.memory.buffer);
        var start = ptr >>> 1;
        var out = '';
        while (end - start > 1024) { out += String.fromCharCode.apply(null, view2.subarray(start, start + 1024)); start += 1024; }
        return out + String.fromCharCode.apply(null, view2.subarray(start, end));
      }
      return function decryptPayload(obj) {
        var n = writeUtf16(String(obj.n));
        var d = writeUtf16(String(obj.d));
        var ptr = ex.deobfuscate(n, d) >>> 0;
        var raw = String(readUtf16(ptr) || '');
        var start = raw.indexOf('{');
        if (start < 0) throw new Error('MeowTV decrypt returned no JSON');
        for (var pos = start; pos < raw.length; pos += 1) {
          if (raw[pos] !== '{') continue;
          var depth = 0, inStr = false, esc = false, end = -1;
          for (var q = pos; q < raw.length; q += 1) {
            var ch = raw[q];
            if (inStr) {
              if (esc) esc = false;
              else if (ch === '\\') esc = true;
              else if (ch === '"') inStr = false;
              continue;
            }
            if (ch === '"') inStr = true;
            else if (ch === '{') depth += 1;
            else if (ch === '}') { depth -= 1; if (depth === 0) { end = q; break; } }
          }
          if (end < 0) break;
          try { return JSON.parse(raw.slice(pos, end + 1)); } catch (_) {}
        }
        throw new Error('MeowTV decrypt returned invalid JSON');
      };
    })();
    decryptorPromise = decryptorPromise.catch(function (e) { decryptorPromise = null; throw e; });
    return decryptorPromise;
  }

  async function getTicket() {
    var h = { 'User-Agent': UA, Origin: SITE, Referer: SITE + '/', Accept: 'application/json', 'Content-Type': 'application/json' };
    for (var attempt = 0; attempt < 4; attempt += 1) {
      if (attempt > 0) await sleep(300);
      try {
        var res = await request(STREAM_API + '/streams/ticket', h, 'POST', '{}', 8000);
        if (res.status !== 200) continue;
        var json = JSON.parse(res.text || 'null');
        if (json && json.ticket) return String(json.ticket);
      } catch (_) {}
    }
    throw new Error(MODULE + ': ticket service did not answer. Try again in a moment.');
  }

  var SOURCE_LABELS = {
    peak: 'Peak', dcloud: 'Dcloud', acme: 'Acme', tik: 'TCloud', hindi: 'Hindi', english: 'English'
  };
  var SOURCES = ['peak', 'dcloud', 'acme', 'tik', 'hindi', 'english'];

  async function askSource(path, source, deadline) {
    for (var attempt = 0; attempt < 6; attempt += 1) {
      if (Date.now() > deadline - 400) throw new Error('deadline');
      if (attempt > 0) await sleep(300);
      var ticket;
      try { ticket = await getTicket(); } catch (e) { continue; }
      if (Date.now() > deadline - 300) throw new Error('deadline');
      var h = { 'User-Agent': UA, Origin: SITE, Referer: SITE + '/', Accept: 'application/json', 'X-Stream-Ticket': ticket };
      var res;
      try {
        res = await request(STREAM_API + '/streams/' + path + '?s=' + source, h, 'GET', null, Math.min(7000, Math.max(1500, deadline - Date.now())));
      } catch (_) { continue; }
      if (res.status === 404) return null;
      if (res.status !== 200) continue;
      var payload;
      try { payload = JSON.parse(res.text); } catch (_) { return null; }
      if (!payload) return null;
      var result = payload;
      if (!payload.url) {
        if (!payload.n || !payload.d) return null;
        var decryptPayload = await loadDecryptor();
        result = decryptPayload(payload);
      }
      var url = String((result && result.url) || '');
      if (!/^https?:\/\//i.test(url)) return null;
      var extra = (result && result.headers && typeof result.headers === 'object') ? result.headers : {};
      var hdrs = { 'User-Agent': UA, Origin: SITE, Referer: extra.Referer || extra.referer || SITE + '/', Accept: '*/*' };
      for (var k in extra) if (extra.hasOwnProperty(k) && extra[k] != null) hdrs[k] = String(extra[k]);
      return {
        url: url,
        headers: hdrs,
        language: (result && result.language) || 'English',
        source: source,
        label: SOURCE_LABELS[source] || source
      };
    }
    return null;
  }

  async function askAcmeList(path, deadline) {
    for (var attempt = 0; attempt < 4; attempt += 1) {
      if (Date.now() > deadline - 400) return [];
      if (attempt > 0) await sleep(300);
      var ticket;
      try { ticket = await getTicket(); } catch (e) { continue; }
      if (Date.now() > deadline - 300) return [];
      var h = { 'User-Agent': UA, Origin: SITE, Referer: SITE + '/', Accept: 'application/json', 'X-Stream-Ticket': ticket };
      var res;
      try {
        res = await request(STREAM_API + '/streams/' + path + '?s=acme&list=1', h, 'GET', null, Math.min(7000, Math.max(1500, deadline - Date.now())));
      } catch (_) { continue; }
      if (res.status === 404) return [];
      if (res.status !== 200) continue;
      var payload;
      try { payload = JSON.parse(res.text); } catch (_) { return []; }
      if (!payload) return [];
      var data = payload;
      if (!payload.streams && !payload.url) {
        if (!payload.n || !payload.d) return [];
        try { data = (await loadDecryptor())(payload); } catch (_) { return []; }
      }
      var list = Array.isArray(data && data.streams) ? data.streams : (data && data.url ? [data] : []);
      var out = [];
      for (var i = 0; i < list.length && out.length < 6; i += 1) {
        var item = list[i] || {};
        var url = String(item.url || '');
        if (!/^https?:\/\//i.test(url)) continue;
        var extra = (item.headers && typeof item.headers === 'object') ? item.headers : {};
        var hdrs = { 'User-Agent': UA, Origin: SITE, Referer: extra.Referer || extra.referer || SITE + '/', Accept: '*/*' };
        for (var k in extra) if (extra.hasOwnProperty(k) && extra[k] != null) hdrs[k] = String(extra[k]);
        out.push({ url: url, headers: hdrs, language: item.language || 'Auto', source: 'acme', label: 'Acme' + (item.language && item.language !== 'Auto' ? ' - ' + item.language : '') });
      }
      return out;
    }
    return [];
  }

  function heightFromUrl(url) {
    var m = String(url || '').match(/(\d{3,4})p\b/i);
    return m ? Number(m[1]) : 0;
  }

  async function extractStreamUrl(episodeHref) {
    var ref = parseHref(episodeHref);
    if (!ref) return { streams: [], subtitles: [], error: { message: 'Invalid MeowTV link.' } };
    if (ref.type === 'tv' && (!ref.season || !ref.episode)) {
      ref.season = 1;
      ref.episode = 1;
    }
    var season = Number(ref.season) || 1;
    var episode = Number(ref.episode) || 1;
    var path = ref.type === 'tv' ? 'tv/' + ref.id + '/' + season + '/' + episode : 'movie/' + ref.id;
    var deadline = Date.now() + 17000;
    var entries = [];
    var seen = {};
    var lastErr = '';
    // Fetch the decrypt assets in the background while asking the first source.
    loadDecryptor().catch(function (e) { lastErr = e && e.message; });
    for (var i = 0; i < SOURCES.length; i += 1) {
      if (Date.now() > deadline - 500) break;
      var source = SOURCES[i];
      try {
        var gotList;
        if (source === 'acme') {
          gotList = await askAcmeList(path, deadline);
        } else {
          var single = await askSource(path, source, deadline);
          gotList = single ? [single] : [];
        }
        for (var gi = 0; gi < gotList.length; gi += 1) {
          var got = gotList[gi];
          if (!got || seen[got.url]) continue;
          seen[got.url] = true;
          var h = heightFromUrl(got.url);
          var label = h ? h + 'p' : (got.label || 'Auto');
          entries.push({
            url: got.url, type: 'hls', streamType: 'hls', quality: label, label: label,
            height: h || undefined, headers: got.headers, requiresHeaders: true,
            server: got.label, lang: 'en'
          });
        }
        if (entries.length >= 3) break;
      } catch (e) {
        if (e && /deadline/.test(String(e.message))) break;
        lastErr = (e && e.message) || lastErr;
      }
    }
    if (!entries.length) {
      return { streams: [], subtitles: [], error: { message: MODULE + ': MeowTV has no stream for this title.' + (lastErr ? ' (' + String(lastErr).slice(0, 80) + ')' : '') } };
    }
    entries.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });
    var primary = entries[0];
    return {
      url: primary.url,
      streams: entries,
      headers: primary.headers,
      streamType: 'hls',
      quality: primary.quality,
      defaultQuality: primary.quality,
      qualities: entries,
      subtitles: [],
      lang: 'en',
      provider: 'meowtv'
    };
  }

  // ---- Discovery (TMDB lists; the site itself has no browse API) -----------

  var FEEDS = {
    'meow-trending': { title: 'Trending this week', path: '/trending/all/week', style: 'hero' },
    'meow-movies': { title: 'Popular movies', path: '/movie/popular', type: 'movie' },
    'meow-tv': { title: 'Popular series', path: '/tv/popular', type: 'tv' },
    'meow-top-movies': { title: 'Top rated movies', path: '/movie/top_rated', type: 'movie' },
    'meow-top-tv': { title: 'Top rated series', path: '/tv/top_rated', type: 'tv' }
  };

  async function discoveryHome() {
    var ids = Object.keys(FEEDS), sections = [];
    for (var i = 0; i < ids.length; i += 1) {
      var feed = FEEDS[ids[i]];
      try {
        var data = await tmdb(feed.path + '?page=1', 12000);
        var items = (data.results || []).map(function (r) { return mapItem(r, feed.type); }).filter(Boolean);
        if (items.length) sections.push({ id: ids[i], title: feed.title, style: feed.style || 'poster', items: feed.style === 'hero' ? items.slice(0, 8) : items });
      } catch (_) {}
    }
    return { sections: sections };
  }

  async function discoveryFeed(feedId, page) {
    var key = FEEDS[feedId] ? feedId : 'meow-trending';
    var feed = FEEDS[key];
    var p = Math.max(1, Number(page) || 1);
    var data = await tmdb(feed.path + '?page=' + p, 12000);
    var items = (data.results || []).map(function (r) { return mapItem(r, feed.type); }).filter(Boolean);
    return { feedId: key, page: p, items: items, hasMore: p < Math.min(500, Number(data.total_pages) || 1) };
  }

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;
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

/* max-modules exact size wrapper (non-destructive)
 * Fills size/videoSize in bytes on stream entries that do not have one.
 * Direct files: Content-Range from a 1-byte range request.
 * HLS media playlists: sum the host's Content-Range/Content-Length for the
 * init map and every segment. HLS master with one video variant also adds its
 * separate audio playlists. Live and adaptive multi-variant masters stay
 * unknown. No estimates.
 */
;(function () {
  'use strict';
  var inner = globalThis.extractStreamUrl;
  if (typeof inner !== 'function' || globalThis.__maxModulesSizeWrapper) return;
  globalThis.__maxModulesSizeWrapper = true;
  var cache = {};
  var TTL = 6 * 3600 * 1000;
  var WORKERS = 60;

  function keyOf(url) {
    var m = String(url || '').match(/^(https:\/\/[^/]+)(\/[^?#]*)/);
    return m ? m[1] + m[2] : String(url || '').split(/[?#]/)[0];
  }
  function isHls(url, obj) {
    var t = String((obj && (obj.streamType || obj.type)) || '').toLowerCase();
    return t === 'hls' || t === 'm3u8' || /\.m3u8(?:[?#]|$)/i.test(String(url || ''));
  }
  function cleanHeaders(h) {
    var out = {};
    if (!h || typeof h !== 'object') return out;
    Object.keys(h).forEach(function (k) {
      if (/^[A-Za-z0-9-]+$/.test(k) && typeof h[k] === 'string' && !/[\r\n]/.test(h[k])) out[k] = h[k];
    });
    return out;
  }
  function header(response, name) {
    var values = response && response.headers;
    if (!values) return '';
    if (typeof values.get === 'function') return values.get(name) || '';
    var key = Object.keys(values).filter(function (k) { return k.toLowerCase() === String(name).toLowerCase(); })[0];
    return key ? String(values[key]) : '';
  }
  function timed(promise, ms, fallback) {
    var timer;
    return Promise.race([Promise.resolve(promise), new Promise(function (resolve) {
      timer = setTimeout(function () { resolve(fallback); }, Math.max(1, ms));
    })]).then(function (v) { clearTimeout(timer); return v; }, function () { clearTimeout(timer); return fallback; });
  }
  function fetchCall(url, hdrs, method, body, opts) {
    if (typeof fetchv2 === 'function') return fetchv2(url, hdrs, method || 'GET', body == null ? null : body, opts || {});
    if (typeof fetch === 'function') return fetch(url, { method: method || 'GET', headers: hdrs, body: body == null ? undefined : body });
    return Promise.reject(new Error('no transport'));
  }
  async function readText(res) {
    if (!res) return '';
    if (typeof res.body === 'string' && res.body) return res.body;
    if (typeof res.text === 'function') {
      try { var t = await res.text(); if (typeof t === 'string') return t; } catch (_) {}
    }
    return '';
  }
  async function getText(url, hdrs, waitMs) {
    var res = await timed(fetchCall(url, hdrs, 'GET', null, { maxBytesHint: 2000000, responseClass: 'text' }), waitMs || 8000, null);
    if (!res || Number(res.status) < 200 || Number(res.status) >= 300) return '';
    return readText(res);
  }
  async function rangeTotal(url, hdrs, waitMs) {
    var rangeHeaders = Object.assign({}, hdrs, { Range: 'bytes=0-0' });
    var res = await timed(fetchCall(url, rangeHeaders, 'GET', null, { maxBytesHint: 2048, responseClass: 'binary' }), waitMs || 6000, null);
    if (!res) return 0;
    var status = Number(res.status) || 0;
    if (status !== 206 && status !== 200) return 0;
    var cr = String(header(res, 'content-range') || '');
    var total = Number((cr.match(/\/(\d+)\s*$/) || [])[1] || 0);
    if (!total && status === 206) total = Number(header(res, 'content-length') || 0) || 0;
    if (!total && status === 200) total = Number(header(res, 'content-length') || 0) || 0;
    return Number.isSafeInteger(total) && total > 0 ? total : 0;
  }
  function resolveUrl(base, rel) {
    rel = String(rel || '').trim();
    if (!rel) return '';
    try { return new URL(rel, base).href; } catch (_) {}
    if (/^https:\/\//i.test(rel)) return rel;
    return '';
  }
  function mediaUrls(text, base) {
    var body = String(text || '');
    if (body.indexOf('#EXT-X-STREAM-INF') >= 0) return [];
    var out = [];
    var map = body.match(/#EXT-X-MAP:URI="([^"]+)"/);
    if (map) { var init = resolveUrl(base, map[1]); if (init) out.push(init); }
    var lines = body.split(/\r?\n/);
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === '#') continue;
      var u = resolveUrl(base, line);
      if (u) out.push(u);
    }
    return out;
  }
  function masterInfo(text, base) {
    var lines = String(text || '').split(/\r?\n/);
    var variants = [], audio = [];
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i].trim();
      if (line.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO/i.test(line)) {
        var a = line.match(/URI="([^"]+)"/);
        var au = a && resolveUrl(base, a[1]);
        if (au) audio.push(au);
      }
      if (line.startsWith('#EXT-X-STREAM-INF')) {
        for (var j = i + 1; j < lines.length; j += 1) {
          var next = lines[j].trim();
          if (!next || next.charAt(0) === '#') continue;
          var vu = resolveUrl(base, next);
          if (vu) variants.push({ url: vu });
          break;
        }
      }
    }
    return { variants: variants, audio: audio };
  }
  function positive(v) {
    var n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  function collect(result) {
    var out = [];
    var seenObj = [];
    function add(e) {
      if (!e || typeof e !== 'object' || Array.isArray(e)) return;
      if (seenObj.indexOf(e) >= 0) return;
      var url = e.url || e.file || e.link || e.src || '';
      if (!/^https?:\/\//i.test(String(url))) return;
      if (!e.headers || (typeof e.headers === 'object' && !Object.keys(e.headers).length)) e.headers = (result && result.headers) || {};
      seenObj.push(e);
      out.push(e);
    }
    if (!result || typeof result !== 'object') return out;
    function list(a) { if (Array.isArray(a)) a.forEach(add); }
    list(result.qualities);
    list(result.streams);
    if (Array.isArray(result.servers)) {
      result.servers.forEach(function (srv) {
        if (!srv || typeof srv !== 'object') return;
        if (Array.isArray(srv.qualities) && srv.qualities.length) list(srv.qualities);
        add(srv);
      });
    }
    // Top-level object as the primary entry.
    if (result.url && out.indexOf(result) < 0) add(result);
    return out;
  }

  async function decorate(result) {
    if (!result || typeof result !== 'object') return result;
    var entries = collect(result);
    if (!entries.length) return result;
    var deadline = Date.now() + 20000;
    var groups = {}; // key -> { objs, urls, expected, done, sum, bad, direct, hint }
    var keys = [];
    entries.forEach(function (e) {
      var url = String(e.url || e.file || e.link || e.src || '');
      if (!url) return;
      if (positive(e.size) || positive(e.videoSize)) return;
      var key = keyOf(url);
      if (!groups[key]) {
        groups[key] = { objs: [], urls: [], expected: 0, done: 0, sum: 0, bad: false, hint: e, url: url };
        keys.push(key);
      }
      groups[key].objs.push(e);
    });
    if (!keys.length) return result;
    var tasks = [];
    // Resolve playlists and cache hits first.
    await Promise.all(keys.map(async function (key) {
      var g = groups[key];
      var hit = cache[key];
      if (hit && hit.expires > Date.now()) {
        g.sum = hit.bytes; g.expected = 1; g.done = 1;
        return;
      }
      var hdrs = cleanHeaders(g.hint.headers || (result && result.headers) || {});
      if (!isHls(g.url, g.hint)) {
        g.direct = true;
        var headRes = await timed(fetchCall(g.url, hdrs, 'HEAD', null, { maxBytesHint: 2048, responseClass: 'binary' }), Math.min(8000, deadline - Date.now()), null);
        var headSize = 0;
        if (headRes && Number(headRes.status) >= 200 && Number(headRes.status) < 300) {
          headSize = Number(header(headRes, 'content-length') || 0) || 0;
        }
        if (headSize > 0) { g.sum = headSize; g.expected = 1; g.done = 1; return; }
        var one = await rangeTotal(g.url, hdrs, Math.min(5000, deadline - Date.now()));
        if (one > 0) { g.sum = one; g.expected = 1; g.done = 1; }
        else g.bad = true;
        return;
      }
      var text = await getText(g.url, hdrs, Math.min(8000, deadline - Date.now()));
      if (text.indexOf('#EXTM3U') < 0) { g.bad = true; return; }
      if (text.indexOf('#EXT-X-STREAM-INF') >= 0) {
        var info = masterInfo(text, g.url);
        if (info.variants.length !== 1) { g.bad = true; return; }
        var vText = await getText(info.variants[0].url, hdrs, Math.min(8000, deadline - Date.now()));
        if (vText.indexOf('#EXTM3U') < 0 || vText.indexOf('#EXT-X-STREAM-INF') >= 0) { g.bad = true; return; }
        var urls = mediaUrls(vText, info.variants[0].url);
        for (var ai = 0; ai < info.audio.length; ai += 1) {
          var aText = await getText(info.audio[ai], hdrs, Math.min(8000, deadline - Date.now()));
          if (aText.indexOf('#EXTM3U') < 0) { g.bad = true; return; }
          urls = urls.concat(mediaUrls(aText, info.audio[ai]));
        }
        if (!urls.length) { g.bad = true; return; }
        g.urls = urls;
      } else {
        if (text.indexOf('#EXT-X-ENDLIST') < 0) { g.bad = true; return; } // live: no single total size
        var media = mediaUrls(text, g.url);
        if (!media.length) { g.bad = true; return; }
        g.urls = media;
      }
      g.expected = g.urls.length;
      for (var i = 0; i < g.urls.length; i += 1) tasks.push({ key: key, url: g.urls[i], hdrs: hdrs });
    }));
    if (tasks.length) {
      var next = 0;
      async function worker() {
        while (next < tasks.length && Date.now() < deadline) {
          var task = tasks[next++];
          var bytes = await rangeTotal(task.url, task.hdrs, Math.min(5000, deadline - Date.now()));
          var tg = groups[task.key];
          if (bytes > 0) { tg.sum += bytes; tg.done += 1; }
          else tg.bad = true;
        }
      }
      var workers = [];
      for (var w = 0; w < WORKERS; w += 1) workers.push(worker());
      await Promise.all(workers);
    }
    keys.forEach(function (key) {
      var g = groups[key];
      if (g.bad || !g.expected || g.done !== g.expected || !(g.sum >= 10 * 1024 * 1024)) return;
      cache[key] = { bytes: g.sum, expires: Date.now() + TTL };
      g.objs.forEach(function (e) { e.size = g.sum; e.videoSize = g.sum; });
    });
    if (!result.quality) result.quality = (entries[0] && (entries[0].quality || entries[0].label)) || 'Auto';
    if (!result.defaultQuality) result.defaultQuality = result.quality;
    // Copy the primary URL size to the top-level result fields.
    var topKey = keyOf(result.url || '');
    var topHit = cache[topKey];
    if (topHit && topHit.expires > Date.now()) {
      result.size = topHit.bytes;
      result.videoSize = topHit.bytes;
    }
    return result;
  }

  globalThis.extractStreamUrl = async function () {
    var out = await inner.apply(this, arguments);
    if (typeof out === 'string') {
      try { return JSON.stringify(await decorate(JSON.parse(out))); } catch (_) { return out; }
    }
    try { return await decorate(out); } catch (_) { return out; }
  };
})();
