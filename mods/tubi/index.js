/**
 * Tubi 1.0.0 - movies and TV from tubitv.com (English).
 * Catalogue and streams come from Tubi's public web API with an anonymous
 * device token (HMAC-SHA256 handshake, implemented in plain JS so the module
 * needs no WebCrypto). Streams are HLS master playlists: every variant is
 * returned as its own entry named by its real resolution and bandwidth.
 */
(function () {
  'use strict';

  var MODULE = 'Tubi';
  var SITE = 'https://tubitv.com';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  var ACCOUNT = 'https://account.production-public.tubi.io';
  var SEARCH = 'https://search.production-public.tubi.io';
  var CONTENT = 'https://content-cdn.production-public.tubi.io';
  var TENSOR = 'https://tensor-cdn.production-public.tubi.io';
  var IMG_Q = 'images[posterarts]=w408h583_poster&images[backgrounds]=w1614h906_background';

  function log(msg) {
    try { console.log('[' + MODULE + '] ' + String(msg || '')); } catch (_) {}
  }
  function clean(value) {
    return String(value == null ? '' : value).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function enc(value) { return encodeURIComponent(String(value == null ? '' : value)); }

  // ---- plain-JS SHA-256 / HMAC-SHA256 / base64 ---------------------------

  var K256 = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  function utf8Bytes(str) {
    var out = [], s = String(str);
    for (var i = 0; i < s.length; i += 1) {
      var c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) { out.push(0xc0 | (c >> 6), 0x80 | (c & 63)); }
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        var c2 = s.charCodeAt(i + 1);
        var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        i += 1;
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      } else { out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)); }
    }
    return out;
  }

  function sha256(bytes) {
    var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var data = bytes.slice();
    var len = data.length;
    data.push(0x80);
    while (data.length % 64 !== 56) data.push(0);
    var hi = Math.floor(len / 536870912) >>> 0;
    var lo = (len << 3) >>> 0;
    data.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255,
      (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    var w = new Array(64);
    for (var i = 0; i < data.length; i += 64) {
      var t;
      for (t = 0; t < 16; t += 1) {
        w[t] = (data[i + 4 * t] << 24) | (data[i + 4 * t + 1] << 16) | (data[i + 4 * t + 2] << 8) | data[i + 4 * t + 3];
      }
      for (t = 16; t < 64; t += 1) {
        var s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        var s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (t = 0; t < 64; t += 1) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (hh + S1 + ch + K256[t] + w[t]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
    }
    var out = [];
    for (var j = 0; j < 8; j += 1) {
      out.push((h[j] >>> 24) & 255, (h[j] >>> 16) & 255, (h[j] >>> 8) & 255, h[j] & 255);
    }
    return out;
  }

  function hex(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 1) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return s;
  }
  function sha256hex(str) { return hex(sha256(utf8Bytes(str))); }

  function hmacSha256(keyBytes, msgBytes) {
    var k = keyBytes.slice();
    if (k.length > 64) k = sha256(k);
    while (k.length < 64) k.push(0);
    var inner = [], outer = [];
    for (var i = 0; i < 64; i += 1) { inner.push(k[i] ^ 0x36); outer.push(k[i] ^ 0x5c); }
    return sha256(outer.concat(sha256(inner.concat(msgBytes))));
  }

  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function b64Decode(input) {
    var s = String(input || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
    var out = [], buf = 0, bits = 0;
    for (var i = 0; i < s.length; i += 1) {
      var ch = s.charAt(i);
      if (ch === '=') break;
      var v = B64.indexOf(ch);
      if (v < 0) continue;
      buf = ((buf << 6) | v) & 0xffffff;
      bits += 6;
      if (bits >= 8) { bits -= 8; out.push((buf >>> bits) & 255); }
    }
    return out;
  }
  function b64Url(bytes) {
    var out = '', buf = 0, bits = 0;
    for (var i = 0; i < bytes.length; i += 1) {
      buf = (buf << 8) | bytes[i];
      bits += 8;
      while (bits >= 6) { bits -= 6; out += B64.charAt((buf >>> bits) & 63); }
    }
    if (bits > 0) out += B64.charAt((buf << (6 - bits)) & 63);
    while (out.length % 4 !== 0) out += '=';
    return out.replace(/\+/g, '-').replace(/\//g, '_');
  }

  function randomBytes(n) {
    var out = [];
    try {
      if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
        var arr = new Uint8Array(n);
        crypto.getRandomValues(arr);
        for (var i = 0; i < n; i += 1) out.push(arr[i]);
        return out;
      }
    } catch (_) {}
    for (var j = 0; j < n; j += 1) out.push(Math.floor(Math.random() * 256));
    return out;
  }
  function uuid() {
    var b = randomBytes(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = hex(b);
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  // ---- transport ----------------------------------------------------------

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
    if (typeof res.json === 'function') {
      try { var j = await res.json(); return j == null ? '' : (typeof j === 'string' ? j : JSON.stringify(j)); } catch (_) {}
    }
    return '';
  }

  async function request(url, headers, method, body, timeoutMs) {
    var opts = method === 'POST' ? { method: 'POST', headers: headers, body: body } : { headers: headers };
    var call;
    if (typeof fetchv2 === 'function') {
      call = fetchv2(url, headers, method || 'GET', body == null ? null : body);
    } else if (typeof fetch === 'function') {
      call = fetch(url, opts);
    } else {
      throw new Error(MODULE + ': no HTTP transport available');
    }
    var res = await withTimeout(call, timeoutMs || 15000, 'request');
    var text = await readText(res);
    var status = Number(res && res.status) || 0;
    return { status: status, ok: status >= 200 && status < 300, text: text };
  }

  function parseJson(res) {
    if (!res.ok) throw new Error(MODULE + ': API answered HTTP ' + res.status);
    try { return JSON.parse(res.text); } catch (_) { throw new Error(MODULE + ': API returned invalid JSON'); }
  }

  // ---- anonymous device token --------------------------------------------

  var device = null;
  var tokenCache = { token: '', exp: 0 };

  function getDevice() {
    if (!device) device = { id: uuid(), verifier: hex(randomBytes(16)) };
    return device;
  }

  function jwtExp(token) {
    try {
      var part = String(token).split('.')[1];
      var json = JSON.parse((function (bytes) {
        var s = '';
        for (var i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
        return decodeURIComponent(escape(s));
      })(b64Decode(part)));
      return Number(json.exp) || 0;
    } catch (_) { return 0; }
  }

  async function mintToken() {
    var dev = getDevice();
    var base = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Origin: 'https://tubitv.com',
      Referer: 'https://tubitv.com/login',
      'User-Agent': UA
    };
    var keyRes = await request(ACCOUNT + '/device/anonymous/signing_key', base, 'POST',
      JSON.stringify({ challenge: b64Url(sha256(utf8Bytes(dev.verifier))), version: '1.0.0', platform: 'web', device_id: dev.id }), 15000);
    var keyJson = parseJson(keyRes);
    if (!keyJson || !keyJson.key || !keyJson.id) throw new Error(MODULE + ': anonymous handshake failed');

    var payload = { verifier: dev.verifier, id: keyJson.id, platform: 'web', device_id: dev.id };
    var body = JSON.stringify(payload);
    var canonical = ['POST', '/device/anonymous/token', '', 'content-type:application/json', '', 'content-type', sha256hex(body)].join('\n');
    var stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    var sts = ['TUBI-HMAC-SHA256', stamp, sha256hex(canonical)].join('\n');
    var key = utf8Bytes('TUBI').concat(b64Decode(keyJson.key));
    key = hmacSha256(key, utf8Bytes(stamp.split('T')[0]));
    key = hmacSha256(key, utf8Bytes('tubi_request'));
    var sig = hex(hmacSha256(key, utf8Bytes(sts)));
    var q = 'X-Tubi-Algorithm=TUBI-HMAC-SHA256&X-Tubi-Date=' + enc(stamp) + '&X-Tubi-Expires=30&X-Tubi-SignedHeaders=content-type&X-Tubi-Signature=' + sig;
    var tokRes = await request(ACCOUNT + '/device/anonymous/token?' + q, base, 'POST', body, 15000);
    var tokJson = parseJson(tokRes);
    if (!tokJson || !tokJson.access_token) throw new Error(MODULE + ': anonymous token was not issued');
    var exp = jwtExp(tokJson.access_token);
    if (!exp) exp = Math.floor(Date.now() / 1000) + (Number(tokJson.expires_in) || 86400);
    tokenCache = { token: tokJson.access_token, exp: exp };
    return tokenCache.token;
  }

  async function getToken(fresh) {
    if (!fresh && tokenCache.token && tokenCache.exp - 3600 > Math.floor(Date.now() / 1000)) return tokenCache.token;
    return mintToken();
  }

  function apiHeaders(token) {
    return {
      Authorization: 'Bearer ' + token,
      Accept: 'application/json',
      'User-Agent': UA,
      Origin: 'https://tubitv.com',
      Referer: 'https://tubitv.com/'
    };
  }

  async function apiGet(url, timeoutMs) {
    var token = await getToken(false);
    var res = await request(url, apiHeaders(token), 'GET', null, timeoutMs || 15000);
    if (res.status === 401) {
      token = await getToken(true);
      res = await request(url, apiHeaders(token), 'GET', null, timeoutMs || 15000);
    }
    if (res.status >= 500 && res.status <= 599) {
      await new Promise(function (r) { setTimeout(r, 800); });
      token = await getToken(false);
      res = await request(url, apiHeaders(token), 'GET', null, timeoutMs || 15000);
    }
    return parseJson(res);
  }

  // ---- hrefs -------------------------------------------------------------

  function href(type, id, season, episode) {
    if (type === 'tv') {
      if (season && episode) return SITE + '/series/' + id + '/s' + season + 'e' + episode;
      return SITE + '/series/' + id;
    }
    return SITE + '/movies/' + id;
  }

  function parseHref(value) {
    var raw = String(value || '').trim();
    var m = raw.match(/^(movie|tv):([0-9]+)(?::([0-9]+):([0-9]+))?$/i);
    if (!m) m = raw.match(/^(?:https?:\/\/)?(?:www\.)?tubitv\.com\/(movies?|series|tv)\/([0-9]+)(?:\/s([0-9]+)e([0-9]+))?\/?(?:[?#].*)?$/i);
    if (!m) return null;
    var kind = m[1].toLowerCase();
    var type = (kind === 'series' || kind === 'tv') ? 'tv' : 'movie';
    return { type: type, id: String(m[2]), season: m[3] ? Number(m[3]) : null, episode: m[4] ? Number(m[4]) : null };
  }

  function hashCode(str) {
    var h = 5381;
    for (var i = 0; i < str.length; i += 1) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  function imageUrl(list, fallback) {
    if (Array.isArray(list) && list.length) return String(list[0] || fallback || '');
    return fallback || '';
  }

  function yearOf(row) { return row && row.year ? String(row.year) : ''; }

  function mapItem(row) {
    if (!row || !row.id) return null;
    var type = (row.detailed_type === 'series' || row.type === 's') ? 'tv' : 'movie';
    var title = clean(row.title);
    if (!title) return null;
    var year = yearOf(row);
    var poster = imageUrl(row.posterarts, '');
    var backdrop = imageUrl(row.backgrounds, '');
    return {
      id: href(type, row.id),
      href: href(type, row.id),
      title: title + (year ? ' (' + year + ')' : ''),
      image: poster,
      poster: poster,
      backdrop: backdrop,
      type: type,
      mediaType: type,
      year: year || undefined
    };
  }

  // ---- metadata -----------------------------------------------------------

  function contentUrl(id, full) {
    var u = CONTENT + '/api/v3/content?app_id=tubitv&platform=web&content_id=' + enc(id) + '&device_id=' + enc(getDevice().id);
    if (full) {
      u += '&video_resources[]=hlsv3&video_resources[]=hlsv6&limit_resolutions[]=h264_1080p&limit_resolutions[]=h265_1080p';
    }
    return u + '&' + IMG_Q;
  }

  async function searchResults(query) {
    var q = clean(query);
    if (!q) return [];
    var direct = parseHref(q);
    if (direct) {
      try {
        var row = await apiGet(contentUrl(direct.id, false));
        var one = mapItem(row);
        return one ? [one] : [];
      } catch (_) { return []; }
    }
    var url = SEARCH + '/api/v3/search?search=' + enc(q) + '&include_channels=true&include_linear=true&is_kids_mode=false&' + IMG_Q;
    var data = await apiGet(url, 20000);
    var contents = (data && data.contents) || {};
    var out = [], seen = {};
    var containers = (data && data.containers) || [];
    var order = [];
    (containers[0] && containers[0].items ? containers[0].items : []).forEach(function (it) {
      if (it && it.id && it.type === 'content') order.push(String(it.id));
    });
    if (!order.length) order = Object.keys(contents);
    order.forEach(function (key) {
      var row = contents[key];
      if (!row) row = contents['0' + key] || contents[String(key).replace(/^0+/, '')];
      if (!row || seen[row.id]) return;
      seen[row.id] = true;
      var item = mapItem(row);
      if (item) out.push(item);
    });
    return out.slice(0, 40);
  }

  async function extractDetails(urlOrId) {
    var ref = parseHref(urlOrId);
    if (!ref) return { title: 'Unavailable', description: 'Select an exact Tubi entry.' };
    var row = await apiGet(contentUrl(ref.id, false));
    var item = mapItem(row) || { id: href(ref.type, ref.id), href: href(ref.type, ref.id), title: clean(row && row.title) || 'Unavailable' };
    var desc = clean(row && row.description);
    item.description = desc;
    item.synopsis = desc;
    item.status = 'Available on Tubi';
    item.airdate = yearOf(row);
    item.genres = (Array.isArray(row && row.genres) ? row.genres : []).map(function (g) { return typeof g === 'string' ? g : (g && (g.name || g.title)); }).filter(Boolean);
    if (row && row.duration) item.runtime = Math.round(Number(row.duration) / 60);
    if (row && row.type === 's') item.type = item.mediaType = 'tv';
    return item;
  }

  async function mapLimit(list, limit, work) {
    var out = new Array(list.length), next = 0;
    async function worker() {
      while (next < list.length) {
        var at = next++;
        try { out[at] = await work(list[at], at); } catch (_) { out[at] = null; }
      }
    }
    var workers = [];
    for (var i = 0; i < Math.min(limit, list.length); i += 1) workers.push(worker());
    await Promise.all(workers);
    return out;
  }

  async function extractEpisodes(seriesId) {
    var ref = parseHref(seriesId);
    if (!ref) return [];
    if (ref.type === 'movie') {
      return [{ id: href('movie', ref.id), href: href('movie', ref.id), number: 1, episodeNumber: 1, title: 'Movie' }];
    }
    var data = await apiGet(CONTENT + '/api/v3/series/' + enc(ref.id) + '/episodes?app_id=tubitv&platform=web&device_id=' + enc(getDevice().id), 20000);
    var seasons = (data && data.episodes_by_season) || [];
    var flat = [];
    seasons.slice(0, 12).forEach(function (block) {
      var seasonNo = Number(block && block.season) || 1;
      (block && block.episodes ? block.episodes : []).forEach(function (ep) {
        if (!ep || !ep.id) return;
        flat.push({ id: String(ep.id), season: seasonNo, number: Number(ep.num) || 0 });
      });
    });
    var limited = flat.slice(0, 40);
    await mapLimit(limited, 5, async function (ep) {
      try {
        var row = await apiGet(contentUrl(ep.id, false), 10000);
        ep.title = clean(row && row.title).replace(/^S\d+\s*:?\s*E\d+\s*[-–—:]\s*/i, '') || ('Episode ' + ep.number);
        ep.duration = row && row.duration ? Math.round(Number(row.duration) / 60) : null;
        ep.year = yearOf(row);
        if (row && row.episode_number) ep.number = Number(row.episode_number) || ep.number;
      } catch (_) {
        ep.title = 'Episode ' + ep.number;
      }
    });
    return limited.map(function (ep) {
      var h = href('tv', ref.id, ep.season, ep.number);
      return {
        id: h, href: h, season: ep.season, number: ep.number, episodeNumber: ep.number,
        title: ep.title || ('S' + ep.season + 'E' + ep.number),
        duration: ep.duration || undefined
      };
    }).sort(function (a, b) { return a.season - b.season || a.number - b.number; });
  }

  // ---- HLS master parsing -------------------------------------------------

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
    var lines = String(text || '').split(/\r?\n/);
    var out = [];
    for (var i = 0; i < lines.length; i += 1) {
      if (lines[i].indexOf('#EXT-X-STREAM-INF') !== 0) continue;
      var attrs = attributes(lines[i]);
      var uri = '';
      for (var j = i + 1; j < lines.length; j += 1) {
        var next = lines[j].trim();
        if (!next) continue;
        if (next.charAt(0) === '#') break;
        uri = next;
        break;
      }
      if (!uri) continue;
      var size = String(attrs.RESOLUTION || '').split('x');
      var height = Number(size[1]) || 0;
      var width = Number(size[0]) || 0;
      var bw = Number(attrs['AVERAGE-BANDWIDTH'] || attrs.BANDWIDTH) || 0;
      out.push({ url: joinUrl(baseUrl, uri), height: height, width: width, bandwidth: bw, codecs: attrs.CODECS || '' });
    }
    return out;
  }

  function streamHeaders() {
    return {
      'User-Agent': UA,
      Referer: 'https://tubitv.com/',
      Origin: 'https://tubitv.com',
      Accept: '*/*'
    };
  }

  async function extractStreamUrl(episodeHref) {
    var ref = parseHref(episodeHref);
    if (!ref) return { streams: [], subtitles: [], error: { message: 'Invalid Tubi link.' } };
    if (ref.type === 'tv' && (!ref.season || !ref.episode)) {
      return { streams: [], subtitles: [], error: { message: 'Choose an episode to play.' } };
    }
    var contentId = ref.id;
    if (ref.type === 'tv') {
      // Resolve the episode id from the series list when the link has S/E numbers only.
      var epId = ref.episodeId || await findEpisodeId(ref);
      if (!epId) return { streams: [], subtitles: [], error: { message: 'Episode not found on Tubi.' } };
      contentId = epId;
    }
    var row = await apiGet(contentUrl(contentId, true), 20000);
    var resources = ((row && row.video_resources) || []).filter(function (r) { return r && r.manifest && r.manifest.url; });
    if (!resources.length) return { streams: [], subtitles: [], error: { message: 'Tubi lists no video for this title.' } };
    // Use the best resource per codec ladder: H.265 (hlsv6) and H.264 (hlsv6,
    // or hlsv3 on titles that have no newer H.264 ladder). Together they carry
    // every rendition Tubi offers for the title.
    var resRank = function (r) { var m = String(r.resolution || '').match(/(\d{3,4})P/i); return m ? Number(m[1]) : 0; };
    var ordered = resources.slice().sort(function (a, b) {
      var t = (String(b.type) === 'hlsv6' ? 1 : 0) - (String(a.type) === 'hlsv6' ? 1 : 0);
      return t || resRank(b) - resRank(a);
    });
    var usedKey = {}, pickedResources = [];
    ordered.forEach(function (r) {
      var family = /265|hevc|hvc/i.test(String(r.codec || '') + String(r.type || '')) ? 'hevc' : 'h264';
      if (usedKey[family]) return;
      usedKey[family] = true;
      pickedResources.push(r);
    });
    var hdrs = streamHeaders();
    var entries = [], seenUrl = {};
    var loadedAny = false;
    for (var ri = 0; ri < pickedResources.length; ri += 1) {
      var picked = pickedResources[ri];
      var masterUrl = picked.manifest.url;
      var mres = await request(masterUrl, { 'User-Agent': UA, Referer: 'https://tubitv.com/' }, 'GET', null, 15000);
      if (!mres.ok || mres.text.indexOf('#EXTM3U') < 0) continue;
      loadedAny = true;
      var variants = parseMaster(mres.text, masterUrl);
      if (variants.length) {
        variants.forEach(function (v) {
          if (!v.url || !v.height || seenUrl[v.url]) return;
          seenUrl[v.url] = true;
          var codec = /hvc|hev/i.test(v.codecs) ? 'HEVC' : (/avc/i.test(v.codecs) ? 'H.264' : '');
          var kbps = v.bandwidth ? Math.round(v.bandwidth / 1000) : 0;
          var label = v.height + 'p' + (kbps ? ' \u00b7 ' + kbps + ' kbps' : '') + (codec ? ' \u00b7 ' + codec : '');
          entries.push({
            url: v.url, type: 'hls', streamType: 'hls', quality: label, label: label,
            height: v.height, width: v.width || undefined, bandwidth: v.bandwidth || undefined,
            codecs: v.codecs || undefined, headers: hdrs, requiresHeaders: true, lang: 'en'
          });
        });
      } else if (!entries.length) {
        // Single-rendition media playlist: name it by the resource's declared resolution.
        var rm = String(picked.resolution || '').match(/(\d{3,4})P/i);
        var h = rm ? Number(rm[1]) : 0;
        var one = h ? h + 'p' : 'Auto';
        if (!seenUrl[masterUrl]) {
          seenUrl[masterUrl] = true;
          entries.push({
            url: masterUrl, type: 'hls', streamType: 'hls', quality: one, label: one,
            height: h || undefined, headers: hdrs, requiresHeaders: true, lang: 'en'
          });
        }
      }
    }
    if (!loadedAny || !entries.length) {
      return { streams: [], subtitles: [], error: { message: 'Tubi stream playlist did not load.' } };
    }
    entries.sort(function (a, b) { return (b.height || 0) - (a.height || 0) || (b.bandwidth || 0) - (a.bandwidth || 0); });
    var primary = entries.filter(function (e) { return e.height && e.height <= 1080; })[0] || entries[0];
    return {
      url: primary.url,
      streams: entries,
      headers: hdrs,
      streamType: 'hls',
      quality: primary.label,
      defaultQuality: primary.label,
      qualities: entries,
      subtitles: [],
      lang: 'en',
      provider: 'tubi'
    };
  }

  async function findEpisodeId(ref) {
    try {
      var data = await apiGet(CONTENT + '/api/v3/series/' + enc(ref.id) + '/episodes?app_id=tubitv&platform=web&device_id=' + enc(getDevice().id), 15000);
      var seasons = (data && data.episodes_by_season) || [];
      for (var i = 0; i < seasons.length; i += 1) {
        var block = seasons[i];
        if (Number(block && block.season) !== Number(ref.season)) continue;
        var eps = (block && block.episodes) || [];
        for (var j = 0; j < eps.length; j += 1) {
          if (Number(eps[j] && eps[j].num) === Number(ref.episode)) return String(eps[j].id);
        }
      }
    } catch (_) {}
    return '';
  }

  // ---- discovery ----------------------------------------------------------

  async function containerItems(containerId, cursor, limit) {
    var url = TENSOR + '/api/v7/containers/' + enc(containerId) + '?contents_limit=' + (limit || 20) + '&cursor=' + (cursor || 0) +
      '&is_kids_mode=false&include_channels=true&include_sponsorships=true&' + IMG_Q;
    var data = await apiGet(url, 15000);
    var contents = (data && data.contents) || {};
    var children = (data && data.container && data.container.children) || [];
    var out = [], seen = {};
    children.forEach(function (child) {
      if (!child) return;
      var key = child.id || child;
      var row = contents[key] || contents['0' + key] || contents[String(key).replace(/^0+/, '')] || (typeof child === 'object' ? child : null);
      if (!row || !row.id || seen[row.id]) return;
      seen[row.id] = true;
      var item = mapItem(row);
      if (item) out.push(item);
    });
    return out;
  }

  var HOME_SKIP = { continue_watching: 1, my_list: 1, recommended_for_you: 1, recommended_tv: 1 };

  async function discoveryHome() {
    for (var attempt = 0; attempt < 2; attempt += 1) {
      try {
        var list = await apiGet(TENSOR + '/api/v1/browse_list?is_kids_mode=false', 15000);
        var containers = (list && list.containers) || [];
        var picked = containers.filter(function (c) { return c && c.id && !HOME_SKIP[c.id]; }).slice(0, 8);
        var rows = await mapLimit(picked, 3, async function (c) {
          try {
            var items = await containerItems(c.id, 0, 20);
            if (!items.length) return null;
            return { id: String(c.id), title: clean(c.title || c.name || c.id), style: 'poster', items: items };
          } catch (_) { return null; }
        });
        return { sections: rows.filter(Boolean) };
      } catch (e) {
        if (attempt === 0) { await new Promise(function (r) { setTimeout(r, 800); }); continue; }
        return { sections: [], reason: 'Tubi: ' + String((e && e.message) || e) };
      }
    }
    return { sections: [], reason: 'Tubi: home unavailable' };
  }

  async function discoveryFeed(feedId, page) {
    var id = String(feedId || '').trim() || 'most_popular';
    var p = Math.max(1, Number(page) || 1);
    var items = await containerItems(id, (p - 1) * 20, 20);
    return { feedId: id, page: p, items: items, hasMore: items.length >= 20 };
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
