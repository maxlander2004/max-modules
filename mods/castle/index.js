/**
 * Castle TV (480p-720p) - movies and series from api.hlowb.com (Castle TV app API).
 * No account, no login, no key. The API answers with an AES-128-CBC payload;
 * the key comes from the public security-key endpoint. Streams are HLS.
 */
(function () {
  'use strict';

  var MODULE = 'CastleTV';
  var API = 'https://api.hlowb.com';
  var CHANNEL = 'IndiaA';
  var CLIENT_TYPE = '1';
  var LANG = 'en-US';
  var MODE = '1';
  var PACKAGE = 'com.external.castle';
  var APP_MARKET = 'GuanWang';
  var APK_SIGN = 'ED0955EB04E67A1D9F3305B95454FED485261475';
  var ANDROID_VER = '13';
  var LOCATION_ID = '1001';
  var UA = 'okhttp/4.9.0';
  var SUFFIX = 'T!BgJB';
  var SERIES_TYPES = { '1': 1, '3': 1, '5': 1 };
  var QUALITY_NAME = { '3': '1080p', '2': '720p', '1': '480p' };
  var QUALITY_NUM = { '3': 1080, '2': 720, '1': 480 };
  var RESOLUTIONS = ['3', '2', '1'];
  var SKIP_HOME_ROWS = { 'Hot Erotic Series': 1, 'Bollywood Star': 1 };
  var PAGE_LIMIT = 20;

  function log(msg) { try { console.log('[' + MODULE + '] ' + String(msg || '')); } catch (_) {} }
  function enc(v) { return encodeURIComponent(String(v == null ? '' : v)); }
  function clean(v) { return String(v == null ? '' : v).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }

  // ---- AES-128-CBC (plain JS, no WebCrypto) --------------------------------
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
    0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
  ];
  var AES_INV_SBOX = new Uint8Array(256);
  for (var ai = 0; ai < 256; ai += 1) AES_INV_SBOX[AES_SBOX[ai]] = ai;
  var AES_RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

  function aes128KeyExpansion(keyBytes) {
    var w = new Uint32Array(44), i;
    for (i = 0; i < 4; i += 1) {
      w[i] = (keyBytes[4 * i] << 24) | (keyBytes[4 * i + 1] << 16) | (keyBytes[4 * i + 2] << 8) | keyBytes[4 * i + 3];
    }
    for (i = 4; i < 44; i += 1) {
      var temp = w[i - 1];
      if (i % 4 === 0) {
        temp = (temp << 8) | (temp >>> 24);
        temp = (AES_SBOX[(temp >>> 24) & 0xff] << 24) | (AES_SBOX[(temp >>> 16) & 0xff] << 16) |
          (AES_SBOX[(temp >>> 8) & 0xff] << 8) | AES_SBOX[temp & 0xff];
        temp ^= AES_RCON[i / 4] << 24;
      }
      w[i] = w[i - 4] ^ temp;
    }
    return w;
  }
  function aesMul(a, b) {
    var p = 0, i;
    for (i = 0; i < 8; i += 1) {
      if (b & 1) p ^= a;
      var hi = a & 0x80;
      a = (a << 1) & 0xff;
      if (hi) a ^= 0x1b;
      b >>= 1;
    }
    return p;
  }
  var AES_MUL9 = new Uint8Array(256), AES_MUL11 = new Uint8Array(256), AES_MUL13 = new Uint8Array(256), AES_MUL14 = new Uint8Array(256);
  for (var mi = 0; mi < 256; mi += 1) {
    AES_MUL9[mi] = aesMul(0x09, mi); AES_MUL11[mi] = aesMul(0x0b, mi);
    AES_MUL13[mi] = aesMul(0x0d, mi); AES_MUL14[mi] = aesMul(0x0e, mi);
  }
  var AES_T0 = new Int32Array(256), AES_T1 = new Int32Array(256), AES_T2 = new Int32Array(256), AES_T3 = new Int32Array(256);
  for (var ti = 0; ti < 256; ti += 1) {
    var tb = AES_INV_SBOX[ti];
    var tw = (AES_MUL14[tb] << 24) | (AES_MUL9[tb] << 16) | (AES_MUL13[tb] << 8) | AES_MUL11[tb];
    AES_T0[ti] = tw; AES_T1[ti] = (tw >>> 8) | (tw << 24); AES_T2[ti] = (tw >>> 16) | (tw << 16); AES_T3[ti] = (tw >>> 24) | (tw << 8);
  }
  function aesDecryptBlock128(block, w) {
    var t0 = ((block[0] << 24) | (block[1] << 16) | (block[2] << 8) | block[3]) ^ w[40];
    var t1 = ((block[4] << 24) | (block[5] << 16) | (block[6] << 8) | block[7]) ^ w[41];
    var t2 = ((block[8] << 24) | (block[9] << 16) | (block[10] << 8) | block[11]) ^ w[42];
    var t3 = ((block[12] << 24) | (block[13] << 16) | (block[14] << 8) | block[15]) ^ w[43];
    var r;
    for (r = 9; r > 0; r -= 1) {
      var a = AES_T0[t0 >>> 24] ^ AES_T1[(t3 >>> 16) & 255] ^ AES_T2[(t2 >>> 8) & 255] ^ AES_T3[t1 & 255] ^ w[r * 4];
      var b = AES_T0[t1 >>> 24] ^ AES_T1[(t0 >>> 16) & 255] ^ AES_T2[(t3 >>> 8) & 255] ^ AES_T3[t2 & 255] ^ w[r * 4 + 1];
      var c = AES_T0[t2 >>> 24] ^ AES_T1[(t1 >>> 16) & 255] ^ AES_T2[(t0 >>> 8) & 255] ^ AES_T3[t3 & 255] ^ w[r * 4 + 2];
      var d = AES_T0[t3 >>> 24] ^ AES_T1[(t2 >>> 16) & 255] ^ AES_T2[(t1 >>> 8) & 255] ^ AES_T3[t0 & 255] ^ w[r * 4 + 3];
      t0 = a; t1 = b; t2 = c; t3 = d;
    }
    var o = new Uint8Array(16), words = [t0, t1, t2, t3], c;
    for (c = 0; c < 4; c += 1) {
      o[4 * c] = AES_INV_SBOX[words[c] >>> 24] ^ ((w[c] >>> 24) & 255);
      o[4 * c + 1] = AES_INV_SBOX[(words[(c + 3) % 4] >>> 16) & 255] ^ ((w[c] >>> 16) & 255);
      o[4 * c + 2] = AES_INV_SBOX[(words[(c + 2) % 4] >>> 8) & 255] ^ ((w[c] >>> 8) & 255);
      o[4 * c + 3] = AES_INV_SBOX[words[(c + 1) % 4] & 255] ^ (w[c] & 255);
    }
    return o;
  }
  function inverseMixWord(word) {
    var a = word >>> 24, b = (word >>> 16) & 255, c = (word >>> 8) & 255, d = word & 255;
    return ((AES_MUL14[a] ^ AES_MUL11[b] ^ AES_MUL13[c] ^ AES_MUL9[d]) << 24)
      | ((AES_MUL9[a] ^ AES_MUL14[b] ^ AES_MUL11[c] ^ AES_MUL13[d]) << 16)
      | ((AES_MUL13[a] ^ AES_MUL9[b] ^ AES_MUL14[c] ^ AES_MUL11[d]) << 8)
      | (AES_MUL11[a] ^ AES_MUL13[b] ^ AES_MUL9[c] ^ AES_MUL14[d]);
  }
  function aes128CbcDecrypt(cipherBytes, keyBytes) {
    var w = aes128KeyExpansion(keyBytes), out = new Uint8Array(cipherBytes.length), ki;
    for (ki = 4; ki < 40; ki += 1) w[ki] = inverseMixWord(w[ki]);
    var prev = keyBytes, offset;
    for (offset = 0; offset + 16 <= cipherBytes.length; offset += 16) {
      var block = cipherBytes.subarray(offset, offset + 16);
      var dec = aesDecryptBlock128(block, w), i;
      for (i = 0; i < 16; i += 1) out[offset + i] = dec[i] ^ prev[i];
      prev = block;
    }
    var pad = out[out.length - 1];
    if (pad > 0 && pad <= 16) return out.subarray(0, out.length - pad);
    return out;
  }
  function base64ToBytes(b64) {
    var c = String(b64 || '').replace(/\s/g, '').replace(/=+$/, '');
    var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    if (c.length % 4 === 1 || /[^A-Za-z0-9+/]/.test(c)) throw new Error('CastleTV: invalid base64 response');
    var bytes = new Uint8Array(Math.floor(c.length * 6 / 8)), value = 0, bits = 0, off = 0, i;
    for (i = 0; i < c.length; i += 1) {
      value = (value << 6) | alphabet.indexOf(c[i]);
      bits += 6;
      if (bits >= 8) { bits -= 8; bytes[off++] = (value >>> bits) & 255; }
    }
    return bytes;
  }
  function utf8ToBytes(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(s));
    var esc = unescape(encodeURIComponent(String(s))), b = new Uint8Array(esc.length), i;
    for (i = 0; i < esc.length; i += 1) b[i] = esc.charCodeAt(i);
    return b;
  }
  function bytesToUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') { try { return new TextDecoder('utf-8').decode(bytes); } catch (_) {} }
    var chunks = [], off;
    for (off = 0; off < bytes.length; off += 8192) {
      chunks.push(String.fromCharCode.apply(null, Array.prototype.slice.call(bytes.subarray(off, off + 8192))));
    }
    var raw = chunks.join('');
    try { return decodeURIComponent(escape(raw)); } catch (_) { return raw; }
  }
  function deriveKey(securityKeyB64) {
    var decBytes = base64ToBytes(securityKeyB64), suffixBytes = utf8ToBytes(SUFFIX);
    var key = new Uint8Array(16), idx = 0, i;
    for (i = 0; i < decBytes.length && idx < 16; i += 1) key[idx++] = decBytes[i];
    for (i = 0; i < suffixBytes.length && idx < 16; i += 1) key[idx++] = suffixBytes[i];
    return key;
  }
  function decryptCBC(cipherB64, key) {
    var text = bytesToUtf8(aes128CbcDecrypt(base64ToBytes(cipherB64), key));
    if (!text) throw new Error('CastleTV: AES decrypt produced empty output');
    return text;
  }
  function safeParse(text) {
    var cleaned = String(text).replace(/"([A-Za-z0-9_]*Id|id)"\s*:\s*(-?\d+)/g, '"$1":"$2"');
    return JSON.parse(cleaned);
  }

  // ---- transport -----------------------------------------------------------
  async function req(url, headers, method, body) {
    var call;
    if (typeof fetchv2 === 'function') call = fetchv2(url, headers || {}, method || 'GET', body == null ? null : body);
    else call = fetch(url, { method: method || 'GET', headers: headers || {}, body: body == null ? undefined : body });
    var res = await call;
    var text = '';
    try { text = await res.text(); } catch (_) { text = typeof res.body === 'string' ? res.body : ''; }
    var status = Number(res && res.status) || 0;
    return { status: status, ok: status >= 200 && status < 300, text: text };
  }

  var keyCache = { key: null, at: 0 };
  async function getKey() {
    if (keyCache.key && Date.now() - keyCache.at < 5 * 60 * 1000) return keyCache.key;
    var res = await req(API + '/v0.1/system/getSecurityKey/1?channel=' + CHANNEL + '&clientType=' + CLIENT_TYPE + '&lang=' + LANG, { 'User-Agent': UA }, 'GET', null);
    if (!res.ok) throw new Error('CastleTV: security key HTTP ' + res.status);
    var data = null;
    try { data = JSON.parse(res.text); } catch (_) {}
    if (!data || data.code !== 200 || !data.data) throw new Error('CastleTV: failed to fetch security key');
    keyCache.key = deriveKey(data.data);
    keyCache.at = Date.now();
    return keyCache.key;
  }
  function unwrap(text, key) {
    var body = String(text || '').trim();
    try {
      var j = JSON.parse(body);
      if (j && typeof j === 'object' && j.data && typeof j.data === 'object') return j;
    } catch (_) {}
    var cipher = body;
    try {
      var j2 = JSON.parse(body);
      if (j2 && typeof j2.data === 'string') cipher = j2.data;
    } catch (_) {}
    try { var d = JSON.parse(cipher); if (d && typeof d === 'object') return d; } catch (_) {}
    return safeParse(decryptCBC(cipher, key));
  }
  async function getJson(url) {
    var key = await getKey();
    var res = await req(url, { 'User-Agent': UA }, 'GET', null);
    if (!res.ok) throw new Error('CastleTV: HTTP ' + res.status);
    return unwrap(res.text, key);
  }
  async function postJson(url, body) {
    var key = await getKey();
    var res = await req(url, { 'User-Agent': UA, 'Content-Type': 'application/json; charset=utf-8' }, 'POST', JSON.stringify(body));
    if (!res.ok) throw new Error('CastleTV: HTTP ' + res.status);
    return unwrap(res.text, key);
  }

  // ---- API -----------------------------------------------------------------
  function apiHome(page) {
    return getJson(API + '/film-api/v0.1/category/home?channel=' + CHANNEL + '&clientType=' + CLIENT_TYPE + '&clientType=' + CLIENT_TYPE +
      '&lang=' + LANG + '&locationId=' + LOCATION_ID + '&mode=' + MODE + '&packageName=' + PACKAGE + '&page=' + page + '&size=30');
  }
  function apiSearch(query, page) {
    return getJson(API + '/film-api/v1.1.0/movie/searchByKeyword?channel=' + CHANNEL + '&clientType=' + CLIENT_TYPE + '&clientType=' + CLIENT_TYPE +
      '&keyword=' + enc(query) + '&lang=' + LANG + '&mode=' + MODE + '&packageName=' + PACKAGE + '&page=' + page + '&size=30');
  }
  function apiMovieDetails(movieId) {
    return getJson(API + '/film-api/v1.9.9/movie?channel=' + CHANNEL + '&clientType=' + CLIENT_TYPE + '&clientType=' + CLIENT_TYPE +
      '&lang=' + LANG + '&movieId=' + enc(movieId) + '&packageName=' + PACKAGE);
  }
  function apiVideoUrl(movieId, episodeId, resolution, languageId) {
    var body = {
      mode: MODE, appMarket: APP_MARKET, clientType: CLIENT_TYPE, woolUser: 'false', apkSignKey: APK_SIGN,
      androidVersion: ANDROID_VER, movieId: String(movieId), episodeId: String(episodeId), isNewUser: 'true',
      resolution: String(resolution), packageName: PACKAGE
    };
    if (languageId != null && languageId !== '') body.languageId = String(languageId);
    return postJson(API + '/film-api/v2.0.1/movie/getVideo2?clientType=' + CLIENT_TYPE + '&packageName=' + PACKAGE + '&channel=' + CHANNEL + '&lang=' + LANG, body);
  }
  function pickDetails(env) {
    var outer = env && env.data;
    if (!outer || typeof outer !== 'object') return {};
    var inner = outer.data;
    if (inner && typeof inner === 'object' && (inner.title || inner.episodes || inner.seasons || inner.id)) return inner;
    return outer;
  }
  function pickRows(env) {
    var d = env && env.data;
    if (!d) return [];
    if (Array.isArray(d.rows)) return d.rows;
    if (d.data && Array.isArray(d.data.rows)) return d.data.rows;
    return [];
  }

  // ---- URL scheme ----------------------------------------------------------
  function mediaLink(id) { return 'castle://media/' + enc(id); }
  function seasonLink(id) { return 'castle://season/' + enc(id); }
  function playLink(movieId, episodeId) { return 'castle://play/' + enc(movieId) + '_' + enc(episodeId); }
  function parseMediaLink(link) {
    var raw = String(link || '').trim();
    if (raw.indexOf('castle://media/') === 0) return decodeURIComponent(raw.substring('castle://media/'.length));
    var tail = raw.substring(raw.lastIndexOf('/') + 1);
    return tail || raw;
  }
  function parseSeasonLink(link) {
    var raw = String(link || '').trim();
    if (raw.indexOf('castle://season/') === 0) return decodeURIComponent(raw.substring('castle://season/'.length));
    if (raw.indexOf('castle://media/') === 0) return decodeURIComponent(raw.substring('castle://media/'.length));
    return raw;
  }
  function parsePlayLink(link) {
    var raw = String(link || '').trim(), payload = raw;
    if (raw.indexOf('castle://media/') === 0) return { movieId: parseMediaLink(raw), episodeId: '' };
    if (raw.indexOf('castle://play/') === 0) payload = decodeURIComponent(raw.substring('castle://play/'.length));
    var idx = payload.indexOf('_');
    if (idx === -1) return { movieId: payload, episodeId: '' };
    return { movieId: payload.substring(0, idx), episodeId: payload.substring(idx + 1) };
  }
  function yearOf(ts) {
    if (!ts) return '';
    var n = Number(ts);
    if (!isFinite(n)) return '';
    try { return String(new Date(n).getFullYear()); } catch (_) { return ''; }
  }

  // ---- mapping -------------------------------------------------------------
  function mapItem(item) {
    if (!item) return null;
    var id = item.id != null ? item.id : item.redirectId;
    var title = item.title || item.name;
    if (!id || !title) return null;
    var year = yearOf(item.publishTime || item.year);
    var image = item.coverVerticalImage || item.coverHorizontalImage || item.coverImage || '';
    var type = SERIES_TYPES[String(item.movieType)] ? 'tv' : 'movie';
    return {
      id: mediaLink(id), href: mediaLink(id),
      title: clean(title), image: image, poster: image,
      type: type, mediaType: type, year: year || undefined
    };
  }

  async function searchResults(query) {
    var q = clean(query);
    if (!q) return [];
    var env = await apiSearch(q, 1);
    var rows = pickRows(env), out = [], seen = {}, i;
    for (i = 0; i < rows.length; i += 1) {
      var p = mapItem(rows[i]);
      if (p && !seen[p.href]) { seen[p.href] = 1; out.push(p); if (out.length >= PAGE_LIMIT) break; }
    }
    return out;
  }

  async function discoveryHome() {
    try {
      var env = await apiHome(1);
      var rows = pickRows(env), sections = [];
      for (var i = 0; i < rows.length; i += 1) {
        var row = rows[i];
        if (!row || SKIP_HOME_ROWS[String(row.name || '')]) continue;
        var contents = row.contents || [], items = [];
        for (var j = 0; j < contents.length && items.length < 20; j += 1) {
          var p = mapItem(contents[j]);
          if (p) items.push(p);
        }
        if (items.length) sections.push({ id: String(row.id || row.name || i), title: clean(row.name || row.title || 'Castle TV'), style: 'poster', items: items });
        if (sections.length >= 8) break;
      }
      return { sections: sections };
    } catch (e) {
      return { sections: [], reason: 'CastleTV: ' + String(e && e.message || e) };
    }
  }

  async function extractDetails(href) {
    var movieId = parseMediaLink(href);
    if (!movieId) return { title: 'Unavailable', description: 'Select a Castle TV title.' };
    var env = await apiMovieDetails(movieId);
    var d = pickDetails(env);
    if (!d || !d.title) return { title: 'Unavailable', description: 'Castle TV has no details for this title.' };
    var episodes = Array.isArray(d.episodes) ? d.episodes : [];
    var seasons = Array.isArray(d.seasons) ? d.seasons : [];
    var isSeries = !!SERIES_TYPES[String(d.movieType)] || episodes.length > 1 || seasons.length > 1;
    var image = d.coverVerticalImage || d.coverHorizontalImage || d.coverImage || '';
    return {
      id: mediaLink(d.id != null ? d.id : movieId), href: mediaLink(d.id != null ? d.id : movieId),
      title: clean(d.title), description: clean(d.briefIntroduction || ''), synopsis: clean(d.briefIntroduction || ''),
      image: image, poster: image, backdrop: d.coverHorizontalImage || '',
      type: isSeries ? 'tv' : 'movie', mediaType: isSeries ? 'tv' : 'movie',
      year: yearOf(d.publishTime) || undefined, rating: d.score ? String(d.score) : undefined
    };
  }

  async function episodesFor(movieId) {
    var env = await apiMovieDetails(movieId);
    var d = pickDetails(env);
    var eps = Array.isArray(d.episodes) ? d.episodes : [];
    var ownerId = String(d.id != null ? d.id : movieId);
    var out = [];
    eps.forEach(function (ep, i) {
      if (!ep || !ep.id) return;
      var num = ep.number != null ? ep.number : (i + 1);
      var name = ep.title || ('Episode ' + num);
      var h = playLink(ownerId, ep.id);
      out.push({
        id: h, href: h, number: Number(num) || (i + 1), episodeNumber: Number(num) || (i + 1),
        title: num + '. ' + clean(name)
      });
    });
    return out;
  }

  async function extractEpisodes(href) {
    var movieId = parseMediaLink(href);
    if (!movieId) return [];
    var env = await apiMovieDetails(movieId);
    var d = pickDetails(env);
    var episodes = Array.isArray(d.episodes) ? d.episodes : [];
    var seasons = Array.isArray(d.seasons) ? d.seasons : [];
    var isSeries = !!SERIES_TYPES[String(d.movieType)] || episodes.length > 1 || seasons.length > 1;
    if (!isSeries) {
      var ep = episodes[0];
      if (!ep || !ep.id) return [];
      var h = playLink(d.id != null ? d.id : movieId, ep.id);
      return [{ id: h, href: h, number: 1, episodeNumber: 1, title: 'Movie' }];
    }
    var list = seasons.length ? seasons : [{ movieId: d.id != null ? d.id : movieId, number: 1 }];
    var out = [];
    for (var i = 0; i < list.length && i < 12; i += 1) {
      var s = list[i];
      if (!s || !s.movieId) continue;
      var seasonNo = Number(s.number) || (i + 1);
      var eps;
      if (String(s.movieId) === String(d.id != null ? d.id : movieId)) eps = await episodesFor(s.movieId);
      else eps = await episodesFor(s.movieId);
      eps.forEach(function (e) {
        e.season = seasonNo; e.seasonNumber = seasonNo;
        out.push(e);
      });
    }
    out.sort(function (a, b) { return (a.season - b.season) || (a.episodeNumber - b.episodeNumber); });
    return out;
  }

  async function extractStreamUrl(playHref) {
    var ref = parsePlayLink(playHref);
    if (!ref.movieId) return { streams: [], error: { message: 'Invalid Castle TV link.' } };
    try {
      var env = await apiMovieDetails(ref.movieId);
      var d = pickDetails(env);
      var episodes = Array.isArray(d.episodes) ? d.episodes : [];
      if (!episodes.length) return { streams: [], error: { message: 'Castle TV has no video for this title.' } };
      var episode = (ref.episodeId && episodes.filter(function (e) { return String(e.id) === String(ref.episodeId); })[0]) ||
        (episodes.length === 1 ? episodes[0] : null) || episodes[0];
      if (!episode || !episode.id) return { streams: [], error: { message: 'Castle TV episode not found.' } };
      var epId = String(episode.id), title = clean(d.title || 'Castle TV');
      var tracks = Array.isArray(episode.tracks) ? episode.tracks : [];
      var perLang = tracks.some(function (t) { return t && t.existIndividualVideo === true; });
      var streams = [], seen = {};
      async function tryOne(langId, langName, res) {
        try {
          var envV = await apiVideoUrl(ref.movieId, epId, res, langId);
          var v = (envV && envV.data && envV.data.data) || (envV && envV.data) || {};
          var url = v.videoUrl;
          if (!url || v.permissionDenied === true || seen[url]) return;
          seen[url] = 1;
          var parts = [title];
          if (langName) parts.push(langName);
          if (QUALITY_NAME[res]) parts.push(QUALITY_NAME[res]);
          var qn = QUALITY_NUM[res] || Number(res) || 720;
          streams.push({
            url: url, type: /\.m3u8(\?|#|$)/i.test(url) ? 'hls' : 'mp4',
            streamType: /\.m3u8(\?|#|$)/i.test(url) ? 'hls' : 'mp4',
            quality: qn + 'p', label: qn + 'p', height: qn, server: parts.join(' - '), name: parts.join(' - ')
          });
        } catch (_) {}
      }
      if (!perLang) {
        var langName = tracks.map(function (t) { return t && (t.languageName || t.abbreviate); }).filter(Boolean).join(', ') || 'Default';
        for (var ri = 0; ri < RESOLUTIONS.length; ri += 1) await tryOne(null, langName, RESOLUTIONS[ri]);
      } else {
        for (var i = 0; i < tracks.length; i += 1) {
          var t = tracks[i];
          if (!t || t.languageId == null) continue;
          var lname = t.languageName || t.abbreviate || 'Unknown';
          for (var r2 = 0; r2 < RESOLUTIONS.length; r2 += 1) await tryOne(String(t.languageId), lname, RESOLUTIONS[r2]);
        }
      }
      if (!streams.length) return { streams: [], error: { message: 'Castle TV returned no playable stream.' } };
      streams.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });
      var primary = streams[0];
      return {
        url: primary.url, streams: streams, qualities: streams, headers: {},
        streamType: primary.streamType, quality: primary.label, defaultQuality: primary.label, provider: 'castle'
      };
    } catch (e) {
      return { streams: [], error: { message: 'Castle TV: ' + String(e && e.message || e) } };
    }
  }

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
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
