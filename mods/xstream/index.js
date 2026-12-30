(() => {
  'use strict';

  const MODULE_NAME = 'XStream';
  const SITE = 'https://xstream.free.nf';
  const IMG = 'https://image.tmdb.org/t/p';
  const TMDB = 'https://api.themoviedb.org/3';
  // Public TMDB v3 key used by several Synthetiq movie modules for metadata only.
  const TMDB_KEY = 'e1a8efff4415028c5c266b3fcd50db6e';
  // Main stream provider. Its own captions are forwarded (1.3.5-beta.3).
  const LOOKMOVIE = 'https://www.lookmovie2.to';
  // Origin/Referer the shared subtitle service's files have always been requested with.
  const VIDEASY_PLAYER = 'https://player.videasy.to';
  // Server-side Wyzie proxy (keys never ship in the module).
  const SUBS_API = 'https://one.synthetiq.uk/v1/subs';
  const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

  // free.nf anti-bot challenge constants (key/iv are site-stable; ciphertext rotates).
  const FREEHOST_KEY_HEX = 'f655ba9d09a112d4968c63579db590b4';
  const FREEHOST_IV_HEX = '98344c2eee86c3994890592585b49f80';

  let freehostCookie = '';
  let freehostCookieAt = 0;
  const FREEHOST_COOKIE_TTL_MS = 4 * 60 * 60 * 1000;

  const detailsCache = Object.create(null);
  const streamCache = Object.create(null);
  const seasonCache = Object.create(null);
  const lookmovieHitCache = Object.create(null);
  const inFlightDetailsMap = Object.create(null);
  const inFlightStreamMap = Object.create(null);
  // Session-only provider state. It is deliberately not persisted or sent to
  // the backend; it only prevents a failing provider from delaying a session.
  const providerHealth = Object.create(null);
  const providerHalfOpen = Object.create(null);
  const hostCooldowns = Object.create(null);
  let freshRequestNonce = 0;
  const PROVIDER_MAX_ATTEMPTS = 2;
  const STREAM_CACHE_TTL_MS = 60 * 1000;
  const PROVIDER_QUARANTINE_MS = 60 * 1000;

  function log(message) {
    try {
      console.log('[' + MODULE_NAME + '] ' + String(message || ''));
    } catch (_) {}
  }

  function cleanText(value) {
    return String(value == null ? '' : value)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#0?39;|&apos;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function settleWithin(promise, timeoutMs, fallback) {
    const waitMs = Math.max(1, Number(timeoutMs) || 0);
    let timer;
    return Promise.race([promise, new Promise(resolve => {
      timer = setTimeout(() => resolve(fallback), waitMs);
    })]).finally(() => { if (typeof clearTimeout === 'function') clearTimeout(timer); });
  }

  /* -------------------- compact AES-128-CBC (hex) -------------------- */

  const SBOX = [
    99, 124, 119, 123, 242, 107, 111, 197, 48, 1, 103, 43, 254, 215, 171, 118, 202, 130, 201, 125, 250, 89, 71, 240, 173,
    212, 162, 175, 156, 164, 114, 192, 183, 253, 147, 38, 54, 63, 247, 204, 52, 165, 229, 241, 113, 216, 49, 21, 4, 199,
    35, 195, 24, 150, 5, 154, 7, 18, 128, 226, 235, 39, 178, 117, 9, 131, 44, 26, 27, 110, 90, 160, 82, 59, 214, 179, 41,
    227, 47, 132, 83, 209, 0, 237, 32, 252, 177, 91, 106, 203, 190, 57, 74, 76, 88, 207, 208, 239, 170, 251, 67, 77, 51,
    133, 69, 249, 2, 127, 80, 60, 159, 168, 81, 163, 64, 143, 146, 157, 56, 245, 188, 182, 218, 33, 16, 255, 243, 210, 205,
    12, 19, 236, 95, 151, 68, 23, 196, 167, 126, 61, 100, 93, 25, 115, 96, 129, 79, 220, 34, 42, 144, 136, 70, 238, 184,
    20, 222, 94, 11, 219, 224, 50, 58, 10, 73, 6, 36, 92, 194, 211, 172, 98, 145, 149, 228, 121, 231, 200, 55, 109, 141,
    213, 78, 169, 108, 86, 244, 234, 101, 122, 174, 8, 186, 120, 37, 46, 28, 166, 180, 198, 232, 221, 116, 31, 75, 189,
    139, 138, 112, 62, 181, 102, 72, 3, 246, 14, 97, 53, 87, 185, 134, 193, 29, 158, 225, 248, 152, 17, 105, 217, 142, 148,
    155, 30, 135, 233, 206, 85, 40, 223, 140, 161, 137, 13, 191, 230, 66, 104, 65, 153, 45, 15, 176, 84, 187, 22,
  ];
  const RSBOX = [
    82, 9, 106, 213, 48, 54, 165, 56, 191, 64, 163, 158, 129, 243, 215, 251, 124, 227, 57, 130, 155, 47, 255, 135, 52, 142,
    67, 68, 196, 222, 233, 203, 84, 123, 148, 50, 166, 194, 35, 61, 238, 76, 149, 11, 66, 250, 195, 78, 8, 46, 161, 102, 40,
    217, 36, 178, 118, 91, 162, 73, 109, 139, 209, 37, 114, 248, 246, 100, 134, 104, 152, 22, 212, 164, 92, 204, 93, 101,
    182, 146, 108, 112, 72, 80, 253, 237, 185, 218, 94, 21, 70, 87, 167, 141, 157, 132, 144, 216, 171, 0, 140, 188, 211,
    10, 247, 228, 88, 5, 184, 179, 69, 6, 208, 44, 30, 143, 202, 63, 15, 2, 193, 175, 189, 3, 1, 19, 138, 107, 58, 145, 17,
    65, 79, 103, 220, 234, 151, 242, 207, 206, 240, 180, 230, 115, 150, 172, 116, 34, 231, 173, 53, 133, 226, 249, 55, 232,
    28, 117, 223, 110, 71, 241, 26, 113, 29, 41, 197, 137, 111, 183, 98, 14, 170, 24, 190, 27, 252, 86, 62, 75, 198, 210,
    121, 32, 154, 219, 192, 254, 120, 205, 90, 244, 31, 221, 168, 51, 136, 7, 199, 49, 177, 18, 16, 89, 39, 128, 236, 95,
    96, 81, 127, 169, 25, 181, 74, 13, 45, 229, 122, 159, 147, 201, 156, 239, 160, 224, 59, 77, 174, 42, 245, 176, 200, 235,
    187, 60, 131, 83, 153, 97, 23, 43, 4, 126, 186, 119, 214, 38, 225, 105, 20, 99, 85, 33, 12, 125,
  ];
  const RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

  function hexToBytes(hex) {
    const out = [];
    const s = String(hex || '').replace(/\s+/g, '');
    for (let i = 0; i < s.length; i += 2) out.push(parseInt(s.substr(i, 2), 16));
    return out;
  }

  function bytesToHex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      const h = bytes[i].toString(16);
      out += h.length === 1 ? '0' + h : h;
    }
    return out;
  }

  function gmul(a, b) {
    let p = 0;
    for (let i = 0; i < 8; i++) {
      if (b & 1) p ^= a;
      const hi = a & 0x80;
      a = (a << 1) & 0xff;
      if (hi) a ^= 0x1b;
      b >>= 1;
    }
    return p;
  }

  function expandKey(key) {
    const Nk = 4;
    const Nr = 10;
    const w = new Array(4 * (Nr + 1));
    for (let i = 0; i < Nk; i++) {
      w[i] = [key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]];
    }
    for (let i = Nk; i < 4 * (Nr + 1); i++) {
      let temp = w[i - 1].slice();
      if (i % Nk === 0) {
        temp = [SBOX[temp[1]], SBOX[temp[2]], SBOX[temp[3]], SBOX[temp[0]]];
        temp[0] ^= RCON[i / Nk];
      }
      w[i] = [
        w[i - Nk][0] ^ temp[0],
        w[i - Nk][1] ^ temp[1],
        w[i - Nk][2] ^ temp[2],
        w[i - Nk][3] ^ temp[3],
      ];
    }
    return w;
  }

  function addRoundKey(state, w, round) {
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) state[r][c] ^= w[round * 4 + c][r];
    }
  }

  function invSubBytes(state) {
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) state[r][c] = RSBOX[state[r][c]];
  }

  function invShiftRows(state) {
    const t = state[1][3];
    state[1][3] = state[1][2];
    state[1][2] = state[1][1];
    state[1][1] = state[1][0];
    state[1][0] = t;
    const a = state[2][0];
    const b = state[2][1];
    state[2][0] = state[2][2];
    state[2][1] = state[2][3];
    state[2][2] = a;
    state[2][3] = b;
    const x = state[3][0];
    state[3][0] = state[3][1];
    state[3][1] = state[3][2];
    state[3][2] = state[3][3];
    state[3][3] = x;
  }

  function invMixColumns(state) {
    for (let c = 0; c < 4; c++) {
      const a0 = state[0][c];
      const a1 = state[1][c];
      const a2 = state[2][c];
      const a3 = state[3][c];
      state[0][c] = gmul(a0, 0x0e) ^ gmul(a1, 0x0b) ^ gmul(a2, 0x0d) ^ gmul(a3, 0x09);
      state[1][c] = gmul(a0, 0x09) ^ gmul(a1, 0x0e) ^ gmul(a2, 0x0b) ^ gmul(a3, 0x0d);
      state[2][c] = gmul(a0, 0x0d) ^ gmul(a1, 0x09) ^ gmul(a2, 0x0e) ^ gmul(a3, 0x0b);
      state[3][c] = gmul(a0, 0x0b) ^ gmul(a1, 0x0d) ^ gmul(a2, 0x09) ^ gmul(a3, 0x0e);
    }
  }

  function decryptBlock(input, w) {
    const state = [
      [input[0], input[4], input[8], input[12]],
      [input[1], input[5], input[9], input[13]],
      [input[2], input[6], input[10], input[14]],
      [input[3], input[7], input[11], input[15]],
    ];
    const Nr = 10;
    addRoundKey(state, w, Nr);
    for (let round = Nr - 1; round >= 1; round--) {
      invShiftRows(state);
      invSubBytes(state);
      addRoundKey(state, w, round);
      invMixColumns(state);
    }
    invShiftRows(state);
    invSubBytes(state);
    addRoundKey(state, w, 0);
    const out = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = state[r][c];
    return out;
  }

  function aesCbcDecryptHex(cipherHex, keyHex, ivHex) {
    const key = hexToBytes(keyHex);
    const iv = hexToBytes(ivHex);
    const cipher = hexToBytes(cipherHex);
    if (cipher.length % 16 !== 0 || !cipher.length) return '';
    const w = expandKey(key);
    const plain = [];
    let prev = iv.slice();
    for (let i = 0; i < cipher.length; i += 16) {
      const block = cipher.slice(i, i + 16);
      const dec = decryptBlock(block, w);
      for (let j = 0; j < 16; j++) plain.push(dec[j] ^ prev[j]);
      prev = block;
    }
    // free.nf uses toHex(decrypt(...)) of the full 16-byte block (padding included).
    return bytesToHex(plain);
  }

  function extractChallenge(html) {
    const nums = String(html || '').match(/toNumbers\(\"([0-9a-f]+)\"\)/gi);
    if (!nums || nums.length < 3) return null;
    const values = nums.slice(0, 3).map((n) => {
      const m = n.match(/toNumbers\(\"([0-9a-f]+)\"\)/i);
      return m ? m[1] : '';
    });
    if (values.some((v) => !v)) return null;
    return { a: values[0], b: values[1], c: values[2] };
  }

  function isChallengePage(html) {
    const text = String(html || '');
    return text.indexOf('toNumbers') >= 0 && text.indexOf('slowAES') >= 0 && text.length < 4000;
  }

  /* -------------------- HTTP -------------------- */

  async function readBody(res) {
    if (!res) return '';
    if (typeof res.body === 'string' && res.body.length) return res.body;
    if (typeof res.text === 'function') {
      try {
        const text = await res.text();
        if (typeof text === 'string' && text.length) return text;
      } catch (_) {}
    }
    if (typeof res.json === 'function') {
      try {
        return JSON.stringify(await res.json());
      } catch (_) {}
    }
    return '';
  }

  async function rawRequest(url, options) {
    const cfg = options || {};
    const headers = Object.assign(
      {
        'User-Agent': USER_AGENT,
        Accept: cfg.accept || '*/*',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      cfg.headers || {},
    );
    const method = cfg.method || 'GET';
    const body = cfg.body == null ? null : cfg.body;
    let res = null;
    try {
      if (typeof fetchv2 === 'function') {
        res = await fetchv2(url, headers, method, body);
      } else if (typeof fetch === 'function') {
        res = await fetch(url, { method, headers, body });
      } else {
        return { ok: false, status: 0, body: '', headers: {}, url };
      }
    } catch (e) {
      log('rawRequest fail ' + String(url || '').slice(0, 90) + ': ' + (e && e.message ? e.message : e));
      return { ok: false, status: 0, body: '', headers: {}, url };
    }
    const status = Number((res && res.status) || 0);
    const ok =
      res &&
      (res.ok === true ||
        res.ok === 1 ||
        (!status && res.ok !== false) ||
        (status >= 200 && status < 400));
    const text = await readBody(res);
    const resHeaders =
      (res && res.headers) ||
      (res && typeof res.get === 'function'
        ? { 'content-type': res.get('content-type') || res.get('Content-Type') || '' }
        : {});
    return { ok: !!ok, status, body: text || '', headers: resHeaders, url };
  }

  async function ensureFreehostCookie(force) {
    const now = Date.now();
    if (!force && freehostCookie && now - freehostCookieAt < FREEHOST_COOKIE_TTL_MS) {
      return freehostCookie;
    }
    const challenge = await rawRequest(SITE + '/?i=1', {
      accept: 'text/html,*/*',
      headers: { Referer: SITE + '/' },
    });
    const ch = extractChallenge(challenge.body);
    if (!ch) {
      // Sometimes the host already lets us through.
      freehostCookie = freehostCookie || 'ok';
      freehostCookieAt = now;
      return freehostCookie;
    }
    const key = ch.a || FREEHOST_KEY_HEX;
    const iv = ch.b || FREEHOST_IV_HEX;
    const cookie = aesCbcDecryptHex(ch.c, key, iv);
    if (!cookie) {
      log('freehost cookie decrypt failed');
      return freehostCookie || '';
    }
    freehostCookie = cookie;
    freehostCookieAt = now;
    log('freehost cookie ready');
    return freehostCookie;
  }

  async function siteRequest(pathOrUrl, options) {
    const cfg = options || {};
    const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : SITE + (pathOrUrl.charAt(0) === '/' ? pathOrUrl : '/' + pathOrUrl);
    await ensureFreehostCookie(false);
    const headers = Object.assign(
      {
        Referer: SITE + '/',
        Cookie: freehostCookie && freehostCookie !== 'ok' ? '__test=' + freehostCookie : '',
      },
      cfg.headers || {},
    );
    let res = await rawRequest(url, Object.assign({}, cfg, { headers }));
    if (isChallengePage(res.body)) {
      await ensureFreehostCookie(true);
      headers.Cookie = '__test=' + freehostCookie;
      res = await rawRequest(url, Object.assign({}, cfg, { headers }));
    }
    return res;
  }

  async function siteJson(pathOrUrl, options) {
    const res = await siteRequest(pathOrUrl, Object.assign({ accept: 'application/json,*/*' }, options || {}));
    if (!res.body) return null;
    try {
      return JSON.parse(res.body);
    } catch (_) {
      return null;
    }
  }

  function freshRequestUrl(url, attempt) {
    const raw = String(url || '');
    if (!raw || !attempt) return raw;
    const nonce =
      Date.now().toString(36) +
      '-' +
      (++freshRequestNonce).toString(36) +
      '-' +
      String(attempt);
    return raw + (raw.indexOf('?') >= 0 ? '&' : '?') + '_xstream_retry=' + encodeURIComponent(nonce);
  }

  async function externalRequest(url, options) {
    const cfg = options || {};
    const host = String((String(url).match(/^https?:\/\/([^/?#]+)/i) || [])[1] || '').toLowerCase();
    const until = hostCooldowns[host] || 0;
    if (until > Date.now()) {
      return { status: 429, body: '', headers: { 'retry-after': String(Math.ceil((until - Date.now()) / 1000)) } };
    }
    delete hostCooldowns[host];
    const requestUrl = cfg.fresh ? freshRequestUrl(url, cfg.attempt || 1) : url;
    const requestOptions = Object.assign({}, cfg);
    delete requestOptions.fresh;
    delete requestOptions.attempt;
    const response = await rawRequest(requestUrl, requestOptions);
    const status = Number(response && response.status);
    const headers = (response && response.headers) || {};
    const headerKey = Object.keys(headers).find(function (key) { return key.toLowerCase() === 'retry-after'; });
    const value = String(typeof headers.get === 'function' ? headers.get('retry-after') || '' : headers[headerKey] || '').trim();
    if (status === 429 || (status === 503 && value)) {
      const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
      hostCooldowns[host] = Math.max(hostCooldowns[host] || 0, Date.now() + (Number.isFinite(delay) ? Math.max(1000, delay) : 60000));
    }
    return response;
  }

  /* -------------------- IDs / mapping -------------------- */

  function posterUrl(path, size) {
    if (!path) return '';
    const raw = String(path);
    if (/^https?:\/\//i.test(raw)) return raw;
    return IMG + '/' + (size || 'w500') + (raw.charAt(0) === '/' ? raw : '/' + raw);
  }

  // IMPORTANT: use real site paths (not custom schemes). The app joins baseUrl +
  // href for extractDetails; custom schemes become unparseable and show as the title.
  function encodeHref(type, id, season, episode) {
    if (type === 'tv') {
      if (season != null && episode != null) {
        return (
          SITE +
          '/watch.php?type=tv&id=' +
          id +
          '&season=' +
          season +
          '&episode=' +
          episode
        );
      }
      return SITE + '/tv.php?id=' + id;
    }
    if (season != null && episode != null) {
      return SITE + '/watch.php?type=movie&id=' + id;
    }
    return SITE + '/movie.php?id=' + id;
  }

  function parseHref(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;

    // App may prepend baseUrl to an already-absolute or custom href — strip it.
    let cleaned = raw;
    cleaned = cleaned.replace(/^https?:\/\/xstream\.free\.nf\/+https?:\/\//i, 'https://');
    cleaned = cleaned.replace(/^https?:\/\/xstream\.free\.nf\/+xstream:\/\//i, 'xstream://');
    if (/xstream:\/\//i.test(cleaned) && cleaned.indexOf('http') === 0) {
      const idx = cleaned.toLowerCase().indexOf('xstream://');
      if (idx >= 0) cleaned = cleaned.slice(idx);
    }

    let m = cleaned.match(/^xstream:\/\/(movie|tv)\/(\d+)(?:\/(\d+)\/(\d+))?$/i);
    if (m) {
      return {
        type: m[1].toLowerCase(),
        id: m[2],
        season: m[3] ? Number(m[3]) : null,
        episode: m[4] ? Number(m[4]) : null,
      };
    }
    m = cleaned.match(/watch\.php\?[^#]*type=(movie|tv)&id=(\d+)(?:&season=(\d+)&episode=(\d+))?/i);
    if (m) {
      return {
        type: m[1].toLowerCase(),
        id: m[2],
        season: m[3] ? Number(m[3]) : null,
        episode: m[4] ? Number(m[4]) : null,
      };
    }
    m = cleaned.match(/(movie|tv)\.php\?id=(\d+)/i);
    if (m) return { type: m[1].toLowerCase(), id: m[2], season: null, episode: null };
    m = cleaned.match(/\/(movie|tv)\/(\d+)(?:\/(\d+)\/(\d+))?/i);
    if (m) {
      return {
        type: m[1].toLowerCase(),
        id: m[2],
        season: m[3] ? Number(m[3]) : null,
        episode: m[4] ? Number(m[4]) : null,
      };
    }
    m = cleaned.match(/^(movie|tv):(\d+)(?::(\d+):(\d+))?$/i);
    if (m) {
      return {
        type: m[1].toLowerCase(),
        id: m[2],
        season: m[3] ? Number(m[3]) : null,
        episode: m[4] ? Number(m[4]) : null,
      };
    }
    if (/^\d+$/.test(cleaned)) return { type: 'movie', id: cleaned, season: null, episode: null };
    return null;
  }

  function mediaTypeOf(item) {
    const t = String((item && (item.media_type || item.mediaType || item.type)) || '').toLowerCase();
    if (t === 'tv' || t === 'show' || t === 'series') return 'tv';
    if (t === 'movie') return 'movie';
    if (item && (item.first_air_date || item.name) && !item.title) return 'tv';
    return 'movie';
  }

  function itemTitle(item) {
    return cleanText((item && (item.title || item.name || item.original_title || item.original_name)) || '');
  }

  function mapTmdbCard(item) {
    if (!item || item.id == null) return null;
    const type = mediaTypeOf(item);
    const id = String(item.id);
    const title = itemTitle(item);
    if (!title) return null;
    const image = posterUrl(item.poster_path || item.backdrop_path, 'w500');
    const year = String((item.release_date || item.first_air_date || '').slice(0, 4) || '');
    const rating =
      item.vote_average != null && item.vote_average !== ''
        ? String(Number(item.vote_average).toFixed(1))
        : '';
    return {
      id: encodeHref(type, id),
      href: encodeHref(type, id),
      title,
      image: image || '',
      poster: image || '',
      description: cleanText(item.overview || ''),
      type,
      mediaType: type,
      rating,
      releaseDate: item.release_date || item.first_air_date || '',
      year,
    };
  }

  function parseHtmlCards(html) {
    const out = [];
    const seen = Object.create(null);
    const text = String(html || '');

    // Home/search use content-card; anime.php uses anime-card.
    const re =
      /<div class="(?:content-card|anime-card)"[^>]*data-id="(\d+)"[^>]*data-type="(movie|tv)"[\s\S]*?<img[^>]*src="([^"]*)"[^>]*alt="([^"]*)"/gi;
    let m;
    while ((m = re.exec(text))) {
      const id = m[1];
      const type = m[2].toLowerCase();
      const key = type + ':' + id;
      if (seen[key]) continue;
      seen[key] = true;
      let image = String(m[3] || '').trim();
      if (/placeholder|via\.placeholder/i.test(image)) image = '';
      const title = cleanText(m[4]);
      if (!title) continue;
      // rating/year optional — scan a small window after the match
      const window = text.slice(m.index, m.index + 900);
      const rating = cleanText((window.match(/class="card-rating"[^>]*>[\s\S]*?<\/i>\s*([\d.]+)/i) || [])[1] || '');
      const year = cleanText((window.match(/class="card-year"[^>]*>([^<]+)/i) || [])[1] || '');
      out.push({
        id: encodeHref(type, id),
        href: encodeHref(type, id),
        title,
        image: image || '',
        poster: image || '',
        type,
        mediaType: type,
        rating,
        year,
      });
    }

    // Looser fallback: any data-id/data-type card with nearby image + alt.
    if (!out.length) {
      const loose =
        /data-id="(\d+)"[^>]*data-type="(movie|tv)"[\s\S]{0,800}?<img[^>]*src="([^"]*)"[^>]*alt="([^"]*)"/gi;
      while ((m = loose.exec(text))) {
        const id = m[1];
        const type = m[2].toLowerCase();
        const key = type + ':' + id;
        if (seen[key]) continue;
        seen[key] = true;
        let image = String(m[3] || '').trim();
        if (/placeholder|via\.placeholder/i.test(image)) image = '';
        const title = cleanText(m[4]);
        if (!title) continue;
        out.push({
          id: encodeHref(type, id),
          href: encodeHref(type, id),
          title,
          image,
          poster: image,
          type,
          mediaType: type,
        });
      }
    }
    return out;
  }

  async function tmdbJson(path, options) {
    const url =
      TMDB +
      path +
      (path.indexOf('?') >= 0 ? '&' : '?') +
      'api_key=' +
      encodeURIComponent(TMDB_KEY) +
      '&language=en-US';
    const res = await settleWithin(
      externalRequest(url, Object.assign(
        {
        accept: 'application/json,*/*',
        headers: { 'User-Agent': USER_AGENT, Referer: 'https://www.themoviedb.org/' },
        },
        options && options.fresh ? { fresh: true, attempt: options.attempt || 1 } : {},
      )),
      10000,
      null,
    );
    if (!res || !res.body) return null;
    try {
      return JSON.parse(res.body);
    } catch (_) {
      return null;
    }
  }

  /* -------------------- catalogue -------------------- */

  async function loadMorePage(page, type) {
    const pageNum = Math.max(1, Number(page) || 1);
    // xstream.free.nf is suspended by the free host ("Domain Suspended"), so the
    // site catalogue endpoints are dead. TMDB is the catalogue now; the stream
    // pipeline never depended on the site.
    let path;
    if (type === 'movie') path = '/movie/popular?page=' + pageNum;
    else if (type === 'tv') path = '/tv/popular?page=' + pageNum;
    else if (type === 'anime')
      path =
        '/discover/tv?with_genres=16&with_origin_country=JP&sort_by=popularity.desc&page=' +
        pageNum;
    else path = '/trending/all/week?page=' + pageNum;
    const data = await tmdbJson(path);
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const forcedType =
      type === 'anime' ? 'tv' : type === 'movie' || type === 'tv' ? type : '';
    const items = rows
      .map((row) => {
        if (!row) return null;
        if (forcedType && !row.media_type) row.media_type = forcedType;
        if (String(row.media_type || '').toLowerCase() === 'person') return null;
        return mapTmdbCard(row);
      })
      .filter(Boolean);
    const totalPages = Number((data && data.total_pages) || 0);
    return {
      items,
      page: Number((data && data.page) || pageNum),
      hasMore: totalPages ? pageNum < totalPages : items.length >= 15,
      totalPages,
    };
  }

  function searchKey(value) {
    let s = cleanText(value).toLowerCase();
    try {
      if (typeof s.normalize === 'function') s = s.normalize('NFKD');
    } catch (_) {}
    return s
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  /**
   * TMDB multi-search order is relevance only: "The Batman" put the 2004 cartoon
   * and an animated series above the 2022 film. Results whose title is exactly
   * the query come first, most popular (then newest) first; everything else
   * keeps TMDB's order after them.
   */
  function rankSearchRows(rows, query) {
    const list = Array.isArray(rows) ? rows : [];
    const q = searchKey(query);
    if (!q) return list.slice();
    return list
      .map(function (row, i) {
        const names = [row && row.title, row && row.name, row && row.original_title, row && row.original_name];
        const exact = names.some(function (n) { return n && searchKey(n) === q; });
        const year = Number(String((row && (row.release_date || row.first_air_date)) || '').slice(0, 4)) || 0;
        return { row: row, i: i, exact: exact, pop: Number(row && row.popularity) || 0, year: year };
      })
      .sort(function (a, b) {
        if (a.exact !== b.exact) return a.exact ? -1 : 1;
        if (a.exact) return b.pop - a.pop || b.year - a.year || a.i - b.i;
        return a.i - b.i;
      })
      .map(function (x) { return x.row; });
  }

  async function searchApi(query, page) {
    const q = String(query || '').trim();
    if (!q) return loadMorePage((Number(page) || 0) + 1);
    // Site search died with the suspended host; TMDB multi-search is primary.
    const pageNum = Math.max(0, Number(page) || 0);
    const data = await tmdbJson(
      '/search/multi?query=' +
        encodeURIComponent(q) +
        '&include_adult=false&page=' +
        (pageNum + 1),
    );
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const items = rankSearchRows(
      rows.filter((row) => {
        const t = mediaTypeOf(row);
        return t === 'movie' || t === 'tv';
      }),
      q,
    )
      .map(mapTmdbCard)
      .filter(Boolean);
    const totalPages = Number((data && data.total_pages) || 0);
    return {
      items,
      page: pageNum + 1,
      hasMore: totalPages ? pageNum + 1 < totalPages : items.length >= 12,
    };
  }

  async function searchTmdbFallback(query) {
    const q = String(query || '').trim();
    if (!q) return [];
    try {
      const data = await tmdbJson(
        '/search/multi?query=' + encodeURIComponent(q) + '&include_adult=false&page=1',
      );
      const rows = data && Array.isArray(data.results) ? data.results : [];
      const out = [];
      for (let i = 0; i < rows.length && out.length < 30; i++) {
        const row = rows[i];
        if (!row) continue;
        const mt = String(row.media_type || '').toLowerCase();
        if (mt !== 'movie' && mt !== 'tv') continue;
        const id = Number(row.id);
        if (!id) continue;
        const title = String(row.title || row.name || row.original_title || row.original_name || '').trim();
        if (!title) continue;
        const year = String(row.release_date || row.first_air_date || '').slice(0, 4);
        out.push({
          href: encodeHref(mt, id),
          id: encodeHref(mt, id),
          title: title + (year ? ' (' + year + ')' : ''),
          image: posterUrl(row.poster_path || row.backdrop_path || ''),
          poster: posterUrl(row.poster_path || row.backdrop_path || ''),
          type: mt,
          mediaType: mt,
          year: year || undefined,
        });
      }
      if (out.length) log('searchTmdbFallback n=' + out.length + ' for ' + q);
      return out;
    } catch (e) {
      log('searchTmdbFallback fail: ' + (e && e.message ? e.message : e));
      return [];
    }
  }

  async function searchResults(query, page) {
    const q = String(query == null ? '' : query).trim();
    const pageNum = Number(page || 0);
    log('searchResults q=' + (q || '(home)') + ' page=' + pageNum);
    try {
      if (!q) {
        const home = await loadMorePage(pageNum + 1);
        return home.items.slice(0, 40);
      }
      const result = await searchApi(q, pageNum);
      let items = (result && result.items) || [];
      // Freehost search can flake; TMDB multi-search keeps catalogue usable.
      if (!items.length && pageNum <= 0) {
        items = await searchTmdbFallback(q);
      }
      return items.slice(0, 40);
    } catch (error) {
      log('searchResults error: ' + (error && error.message ? error.message : error));
      try {
        return (await searchTmdbFallback(q)).slice(0, 40);
      } catch (_) {
        return [];
      }
    }
  }

  async function discoveryHome() {
    log('discoveryHome');
    // IMPORTANT: each section's seed items must be page 1 of its feedId.
    // The app always requests nextPage=2 next. Seeding page 3 while paging
    // from 2 causes all-duplicate pages and stops endless scroll.
    const [trending, movies, tv, anime] = await Promise.all([
      loadMorePage(1),
      loadMorePage(1, 'movie'),
      loadMorePage(1, 'tv'),
      loadMorePage(1, 'anime'),
    ]);
    const animeItems = (anime.items || []).slice(0, 20);
    const sections = [];
    if (trending.items && trending.items.length) {
      sections.push({
        id: 'trending',
        title: 'Trending on X-Stream',
        style: 'hero',
        items: trending.items.slice(0, 8),
        viewAll: { mode: 'feed', feedId: 'trending' },
      });
      sections.push({
        id: 'top10',
        title: 'Top 10 Today',
        style: 'top10',
        items: trending.items.slice(0, 10),
        viewAll: { mode: 'feed', feedId: 'trending' },
      });
    }
    if (movies.items && movies.items.length) {
      sections.push({
        id: 'movies',
        title: 'Popular Movies',
        style: 'poster',
        items: movies.items.slice(0, 20),
        viewAll: { mode: 'feed', feedId: 'movies' },
      });
    }
    if (tv.items && tv.items.length) {
      sections.push({
        id: 'tv',
        title: 'Popular TV Shows',
        style: 'poster',
        items: tv.items.slice(0, 20),
        viewAll: { mode: 'feed', feedId: 'tv' },
      });
    }
    if (animeItems.length) {
      sections.push({
        id: 'anime',
        title: 'Anime',
        style: 'poster',
        items: animeItems,
        viewAll: { mode: 'feed', feedId: 'anime' },
      });
    }
    // Endless workhorse: last section, seed = page 1 of catalog feed.
    if (trending.items && trending.items.length) {
      sections.push({
        id: 'catalog',
        title: 'Browse All',
        style: 'poster',
        items: trending.items.slice(0, 20),
        viewAll: { mode: 'feed', feedId: 'catalog' },
      });
    }
    return { sections };
  }

  async function discoveryFeed(feedId, page) {
    const id = String(feedId || 'catalog').toLowerCase();
    const pageNum = Math.max(1, Number(page) || 1);
    log('discoveryFeed id=' + id + ' page=' + pageNum);
    if (id === 'movies') {
      const res = await loadMorePage(pageNum, 'movie');
      return { items: res.items, page: pageNum, hasMore: !!res.hasMore };
    }
    if (id === 'tv') {
      const res = await loadMorePage(pageNum, 'tv');
      return { items: res.items, page: pageNum, hasMore: !!res.hasMore };
    }
    if (id === 'anime') {
      const res = await loadMorePage(pageNum, 'anime');
      return { items: res.items, page: pageNum, hasMore: !!res.hasMore };
    }
    // trending + catalog share the mixed load-more stream (500 pages).
    const res = await loadMorePage(pageNum);
    // Always boolean true while pages remain — app checks hasMore === true strictly.
    return { items: res.items, page: pageNum, hasMore: pageNum < (res.totalPages || 500) };
  }

  /* -------------------- details / episodes -------------------- */

  function parseMovieDetails(html, id) {
    const title =
      cleanText((String(html).match(/<h1[^>]*class="movie-title"[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '') ||
      cleanText((String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '') ||
      'Movie ' + id;
    const description =
      cleanText((String(html).match(/class="movie-overview"[^>]*>([\s\S]*?)<\/(?:div|p)>/i) || [])[1] || '') ||
      cleanText((String(html).match(/name="description"\s+content="([^"]+)"/i) || [])[1] || '') ||
      'No description available.';
    const image =
      (String(html).match(/class="movie-poster"[\s\S]*?<img[^>]+src="([^"]+)"/i) || [])[1] ||
      (String(html).match(/property="og:image"\s+content="([^"]+)"/i) || [])[1] ||
      '';
    const tagline = cleanText((String(html).match(/class="movie-tagline"[^>]*>([\s\S]*?)<\/p>/i) || [])[1] || '');
    const genres = [];
    const genreRe = /class="genre[^"]*"[^>]*>([\s\S]*?)<\//gi;
    let gm;
    while ((gm = genreRe.exec(String(html || '')))) {
      const g = cleanText(gm[1]);
      if (g && genres.indexOf(g) < 0) genres.push(g);
    }
    const rating =
      cleanText((String(html).match(/fa-star[^>]*>\s*([\d.]+)/i) || [])[1] || '') ||
      cleanText((String(html).match(/([\d.]+)\s*\/\s*10/) || [])[1] || '');
    const year =
      cleanText((String(html).match(/(?:release|aired|date)[^<]{0,40}?(\d{4})/i) || [])[1] || '') ||
      cleanText((String(html).match(/\b(19|20)\d{2}\b/) || [])[0] || '');
    return {
      id: encodeHref('movie', id),
      href: encodeHref('movie', id),
      url: SITE + '/movie.php?id=' + id,
      title,
      description: tagline ? tagline + ' — ' + description : description,
      image,
      poster: image,
      genres,
      rating,
      year,
      type: 'movie',
      mediaType: 'movie',
    };
  }

  function parseTvDetails(html, id) {
    const title =
      cleanText((String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '') || 'TV ' + id;
    const description =
      cleanText((String(html).match(/class="movie-overview"[^>]*>([\s\S]*?)<\/(?:div|p)>/i) || [])[1] || '') ||
      cleanText((String(html).match(/name="description"\s+content="([^"]+)"/i) || [])[1] || '') ||
      'No description available.';
    const image =
      (String(html).match(/class="movie-poster"[\s\S]*?<img[^>]+src="([^"]+)"/i) || [])[1] ||
      (String(html).match(/property="og:image"\s+content="([^"]+)"/i) || [])[1] ||
      '';
    const seasons = [];
    const seasonRe = /season\.php\?tv_id=\d+&season=(\d+)/gi;
    let sm;
    const seen = Object.create(null);
    while ((sm = seasonRe.exec(String(html || '')))) {
      const n = Number(sm[1]);
      if (n > 0 && !seen[n]) {
        seen[n] = true;
        seasons.push(n);
      }
    }
    seasons.sort((a, b) => a - b);
    const rating = cleanText((String(html).match(/fa-star[^>]*>\s*([\d.]+)/i) || [])[1] || '');
    const year = cleanText((String(html).match(/\b((?:19|20)\d{2})\b/) || [])[1] || '');
    return {
      id: encodeHref('tv', id),
      href: encodeHref('tv', id),
      url: SITE + '/tv.php?id=' + id,
      title,
      description,
      image,
      poster: image,
      rating,
      year,
      type: 'tv',
      mediaType: 'tv',
      seasons: seasons.length,
      seasonNumbers: seasons,
    };
  }

  async function extractDetails(urlOrId) {
    const parsed = parseHref(urlOrId);
    if (!parsed) {
      // Never surface raw URLs as titles in the app.
      return { title: 'Unknown title', description: 'Unable to resolve this title.' };
    }
    const cacheKey = parsed.type + ':' + parsed.id;
    if (detailsCache[cacheKey]) return detailsCache[cacheKey];
    if (inFlightDetailsMap[cacheKey]) return inFlightDetailsMap[cacheKey];

    const inFlightPromise = (async () => {
      log('extractDetails ' + cacheKey);

      // Prefer TMDB metadata (fast, reliable titles/posters). Site HTML is fallback only.
      try {
        const data = await tmdbJson('/' + parsed.type + '/' + parsed.id + '?append_to_response=external_ids');
        if (data && (data.title || data.name)) {
          const title = cleanText(data.title || data.name);
          const image = posterUrl(data.poster_path, 'w500') || posterUrl(data.backdrop_path, 'w780');
          const seasons = [];
          if (parsed.type === 'tv' && Array.isArray(data.seasons)) {
            data.seasons.forEach((s) => {
              const n = Number(s && s.season_number);
              if (n > 0) seasons.push(n);
            });
          }
          const details = {
            id: encodeHref(parsed.type, parsed.id),
            href: encodeHref(parsed.type, parsed.id),
            url: encodeHref(parsed.type, parsed.id),
            title,
            description: cleanText(data.overview || 'No description available.'),
            image,
            poster: image,
            banner: posterUrl(data.backdrop_path, 'w1280') || image,
            genres: Array.isArray(data.genres)
              ? data.genres.map((g) => g && g.name).filter(Boolean)
              : [],
            rating:
              data.vote_average != null ? String(Number(data.vote_average).toFixed(1)) : '',
            year: String((data.release_date || data.first_air_date || '').slice(0, 4) || ''),
            type: parsed.type,
            mediaType: parsed.type,
            seasons: seasons.length || Number(data.number_of_seasons || 0) || 0,
            seasonNumbers: seasons,
            isMovie: parsed.type === 'movie',
            imdbId: String((data.external_ids && data.external_ids.imdb_id) || data.imdb_id || ''),
          };
          detailsCache[cacheKey] = details;
          return details;
        }
      } catch (error) {
        log('extractDetails tmdb fail: ' + (error && error.message ? error.message : error));
      }

      const path = parsed.type === 'tv' ? '/tv.php?id=' + parsed.id : '/movie.php?id=' + parsed.id;
      const res = await siteRequest(path, { accept: 'text/html,*/*' });
      const details =
        parsed.type === 'tv' ? parseTvDetails(res.body, parsed.id) : parseMovieDetails(res.body, parsed.id);
      // Guard: never let a URL leak into title.
      if (!details.title || /xstream:\/\//i.test(details.title) || /^https?:\/\//i.test(details.title)) {
        details.title = (parsed.type === 'tv' ? 'TV' : 'Movie') + ' ' + parsed.id;
      }
      if (!details.image) {
        // last-resort: any tmdb image on the page
        const img = (String(res.body || '').match(/https:\/\/image\.tmdb\.org\/t\/p\/[^"'\s]+/) || [])[0] || '';
        details.image = img;
        details.poster = img;
      }
      detailsCache[cacheKey] = details;
      return details;
    })();

    inFlightDetailsMap[cacheKey] = inFlightPromise;
    try {
      return await inFlightPromise;
    } finally {
      delete inFlightDetailsMap[cacheKey];
    }
  }

  function parseSeasonEpisodes(html, tvId, season) {
    const out = [];
    const seen = Object.create(null);
    const re =
      /class="episode-item"[^>]*data-episode="(\d+)"[\s\S]*?<img[^>]*src="([^"]*)"[^>]*alt="([^"]*)"/gi;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const ep = Number(m[1]);
      if (!ep || seen[ep]) continue;
      seen[ep] = true;
      const image = String(m[2] || '').trim();
      const title = cleanText(m[3]) || 'Episode ' + ep;
      out.push({
        number: ep,
        season: Number(season),
        title: 'S' + season + 'E' + ep + ' - ' + title,
        href: encodeHref('tv', tvId, season, ep),
        image,
        subAvailable: true,
        dubAvailable: false,
      });
    }
    if (!out.length) {
      const watchRe = /watch\.php\?type=tv&id=(\d+)&season=(\d+)&episode=(\d+)/gi;
      while ((m = watchRe.exec(String(html || '')))) {
        if (String(m[1]) !== String(tvId)) continue;
        if (Number(m[2]) !== Number(season)) continue;
        const ep = Number(m[3]);
        if (!ep || seen[ep]) continue;
        seen[ep] = true;
        out.push({
          number: ep,
          season: Number(season),
          title: 'S' + season + 'E' + ep,
          href: encodeHref('tv', tvId, season, ep),
          subAvailable: true,
          dubAvailable: false,
        });
      }
    }
    out.sort((a, b) => Number(a.number) - Number(b.number));
    return out;
  }

  async function extractEpisodes(seriesId) {
    const parsed = parseHref(seriesId);
    if (!parsed) return [];
    if (parsed.type === 'movie') {
      const details = await extractDetails(encodeHref('movie', parsed.id));
      return [
        {
          number: 1,
          title: details.title || 'Full Movie',
          href: encodeHref('movie', parsed.id),
          image: details.image || details.poster || '',
          isMovie: true,
          mediaType: 'movie',
          subAvailable: true,
          dubAvailable: false,
        },
      ];
    }

    // Fast path: TMDB season JSON (seconds instead of multi-page freehost HTML).
    const details = await extractDetails(encodeHref('tv', parsed.id));
    let seasons = Array.isArray(details.seasonNumbers) ? details.seasonNumbers.slice() : [];
    if (!seasons.length) {
      const show = await tmdbJson('/tv/' + parsed.id);
      if (show && Array.isArray(show.seasons)) {
        seasons = show.seasons
          .map((s) => Number(s && s.season_number))
          .filter((n) => n > 0)
          .sort((a, b) => a - b);
      }
    }
    if (!seasons.length) seasons = [1];

    const episodes = [];
    const CONCURRENCY = 4;
    for (let i = 0; i < seasons.length; i += CONCURRENCY) {
      const chunk = seasons.slice(i, i + CONCURRENCY);
      const pages = await Promise.all(
        chunk.map(async (season) => {
          const cacheKey = parsed.id + ':s' + season;
          if (seasonCache[cacheKey]) return seasonCache[cacheKey];
          const data = await tmdbJson('/tv/' + parsed.id + '/season/' + season);
          const rows = data && Array.isArray(data.episodes) ? data.episodes : [];
          const list = rows
            .map((ep) => {
              const epNum = Number(ep && ep.episode_number);
              if (!epNum) return null;
              const name = cleanText((ep && ep.name) || '') || 'Episode ' + epNum;
              return {
                number: epNum,
                season: Number(season),
                title: 'S' + season + 'E' + epNum + ' - ' + name,
                href: encodeHref('tv', parsed.id, season, epNum),
                image: posterUrl(ep && ep.still_path, 'w300') || details.image || '',
                subAvailable: true,
                dubAvailable: false,
              };
            })
            .filter(Boolean);
          // Fallback to site HTML season page if TMDB empty.
          if (!list.length) {
            try {
              const res = await siteRequest(
                '/season.php?tv_id=' + parsed.id + '&season=' + season,
                { accept: 'text/html,*/*' },
              );
              return parseSeasonEpisodes(res.body, parsed.id, season);
            } catch (_) {
              return [];
            }
          }
          seasonCache[cacheKey] = list;
          return list;
        }),
      );
      pages.forEach((list) => {
        for (let j = 0; j < list.length; j++) episodes.push(list[j]);
      });
    }

    episodes.sort((a, b) => {
      const s = Number(a.season || 1) - Number(b.season || 1);
      if (s !== 0) return s;
      return Number(a.number || 0) - Number(b.number || 0);
    });
    // App episode lists key on `number`. Season-local numbers collide (S1E1 and
    // S2E1 both "1"), which breaks ordering, history, and "play next". Keep
    // season/episode fields and renumber absolutely 1..N across the series.
    for (let i = 0; i < episodes.length; i++) {
      const ep = episodes[i];
      const seasonNum = Number(ep.season || 1) || 1;
      const episodeNum = Number(ep.number || i + 1) || i + 1;
      ep.season = seasonNum;
      ep.seasonNumber = seasonNum;
      ep.episodeNumber = episodeNum;
      ep.number = i + 1;
      if (!ep.title || /^S\d+E\d+$/i.test(String(ep.title))) {
        ep.title = 'S' + seasonNum + 'E' + episodeNum;
      }
    }
    return episodes;
  }

  /* -------------------- streams -------------------- */

  function findDirectStream(text) {
    const body = String(text || '').replace(/\\\//g, '/');
    const match = body.match(/https?:\/\/[^"'\s<>]+\.(?:mp4|m3u8)(?:\?[^"'\s<>]*)?/i);
    return match ? match[0] : '';
  }

  function extractPixeldrainId(text) {
    const body = String(text || '');
    let m = body.match(/pixeldrain\.com\/(?:u|api\/file)\/([A-Za-z0-9]+)/i);
    return m ? m[1] : '';
  }

  function pixeldrainUrl(id) {
    return id ? 'https://pixeldrain.com/api/file/' + id : '';
  }

  function firstBytesLookLikeImage(raw) {
    const s = String(raw || '');
    if (s.length < 3) return false;
    const b0 = s.charCodeAt(0);
    const b1 = s.charCodeAt(1);
    const b2 = s.charCodeAt(2);
    if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff) return true; // JPEG
    if (b0 === 0x89 && b1 === 0x50 && s.charCodeAt(3) === 0x47) return true; // PNG
    if (s.slice(0, 6) === 'GIF87a' || s.slice(0, 6) === 'GIF89a') return true;
    if (s.slice(0, 4) === 'RIFF' && s.slice(8, 12) === 'WEBP') return true;
    if (b0 === 0x42 && b1 === 0x4d) return true; // BMP
    return false;
  }

  function firstBytesLookLikeMedia(raw) {
    const s = String(raw || '');
    if (!s.length) return false;
    if (s.charCodeAt(0) === 0x47) return true; // MPEG-TS
    if (s.indexOf('#EXTM3U') === 0) return true;
    if (s.indexOf('ftyp') >= 0 && s.indexOf('ftyp') < 16) return true; // fMP4
    return false;
  }

  function playlistMediaUris(body) {
    const lines = String(body || '').split(/\r?\n/);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const line = String(lines[i] || '').trim();
      if (!line || line.charAt(0) === '#') continue;
      out.push(line);
    }
    return out;
  }

  /** Total #EXTINF seconds of a media playlist that lists segments, else 0. */
  function mediaPlaylistSeconds(body) {
    const text = String(body || '');
    if (text.indexOf('#EXTM3U') < 0 || !playlistMediaUris(text).length) return 0;
    let total = 0;
    const re = /#EXTINF:\s*([\d.]+)/g;
    let m;
    while ((m = re.exec(text))) total += Number(m[1]) || 0;
    return total;
  }

  function samplePlaylistMediaUris(body, limit) {
    const rows = playlistMediaUris(body);
    const max = Math.max(1, Number(limit) || 1);
    if (rows.length <= max) return rows;
    const indexes = [0, Math.floor((rows.length - 1) / 2), rows.length - 1];
    const out = [];
    const seen = Object.create(null);
    for (let i = 0; i < indexes.length && out.length < max; i++) {
      const row = rows[indexes[i]];
      if (!row || seen[row]) continue;
      seen[row] = true;
      out.push(row);
    }
    return out;
  }

  function playlistPointsAtImageSegments(body) {
    const rows = playlistMediaUris(body);
    for (let i = 0; i < rows.length; i++) {
      if (/\.(jpe?g|png|webp|gif|bmp|html?)($|[?#])/i.test(rows[i])) return true;
    }
    return false;
  }

  async function probeBytes(url, headers) {
    try {
      const res = await externalRequest(url, {
        headers: Object.assign(
          {
            'User-Agent': USER_AGENT,
            Range: 'bytes=0-512',
            Accept: 'video/mp4,video/*,application/vnd.apple.mpegurl,*/*',
          },
          headers || {},
        ),
      });
      if (!res || !(res.ok || res.status === 206 || (res.status >= 200 && res.status < 400))) return false;
      const ct = String(
        (res.headers && (res.headers['content-type'] || res.headers['Content-Type'])) || '',
      ).toLowerCase();
      if (/image\//.test(ct) || /text\/html/.test(ct)) return false;
      if (firstBytesLookLikeImage(res.body) || /<!DOCTYPE|<html|Just a moment/i.test(String(res.body || ''))) {
        return false;
      }
      if (/video\/|mpegurl|octet-stream|mp4|mp2t|application\/x-mpegurl/.test(ct)) return true;
      if (firstBytesLookLikeMedia(res.body)) return true;
      return false;
    } catch (_) {
      return false;
    }
  }

  function qualityHeightFromText(text) {
    const s = String(text || '');
    if (/\b(2160|4k|uhd)\b/i.test(s)) return 2160;
    if (/\b1080\b/i.test(s)) return 1080;
    if (/\b720\b/i.test(s)) return 720;
    if (/\b540\b/i.test(s)) return 540;
    if (/\b480\b/i.test(s)) return 480;
    if (/\b360\b/i.test(s)) return 360;
    return 0;
  }

  // HubCloud "1080p" rips are often huge MKV remuxes. iOS/media_kit frequently
  // fails to start those even though the signed URL is valid (Range 206).
  function containerFromText(text) {
    const s = String(text || '').toLowerCase();
    if (/\.m3u8(\?|$)/i.test(s) || s.indexOf('mpegurl') >= 0) return 'hls';
    if (/\.mkv(\?|$)/i.test(s) || /\bmkv\b/.test(s) || /\bremux\b/.test(s)) return 'mkv';
    if (/\.mp4(\?|$)/i.test(s) || /\bmp4\b/.test(s) || /\bx264\b/.test(s) && !/\bremux\b/.test(s)) {
      return 'mp4';
    }
    if (/\.webm(\?|$)/i.test(s)) return 'webm';
    return '';
  }

  function isLikelyPlayableOnIos(stream) {
    if (!stream || !stream.url) return false;
    const kind = String(stream.kind || '').toLowerCase();
    const container = String(
      stream.container ||
        containerFromText(stream.fileName || stream.label || stream.url) ||
        kind,
    );
    // Hard reject containers iOS/media_kit regularly fails to start.
    if (container === 'mkv' || container === 'webm') return false;
    if (stream.playable === false) return false;
    // Signed HubCloud/R2 remux hosts are almost always MKV even when labeled HD.
    if (/cloudflarestorage|\.r2\.|hubcloud\.|sportverse\.cc/i.test(stream.url)) {
      return container === 'mp4' || kind === 'hls';
    }
    if (kind === 'hls' || container === 'hls') return true;
    if (kind === 'mp4' || container === 'mp4') return true;
    return false;
  }

  /* 1.3.5-beta.3: the dead Vidzee (HTTP 520), MoviesAPI (NXDOMAIN), free-site and
     Videasy (seed 404) resolvers were removed. */

  function lookmovieHeaders() {
    return {
      'User-Agent': USER_AGENT,
      Referer: LOOKMOVIE + '/',
      Origin: LOOKMOVIE,
      Accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,video/*,*/*',
    };
  }

  async function lookmovieRequest(url, options) {
    const opts = options || {};
    const headers = Object.assign(
      {
        'User-Agent': USER_AGENT,
        Accept: opts.accept || 'application/json,text/html,*/*',
        Referer: LOOKMOVIE + '/',
        Origin: LOOKMOVIE,
      },
      opts.headers || {},
    );
    if (opts.xhr) headers['X-Requested-With'] = 'XMLHttpRequest';
    const requestOptions = { headers: headers, accept: headers.Accept };
    if (opts.fresh) {
      requestOptions.fresh = true;
      requestOptions.attempt = opts.attempt || 1;
    }
    return settleWithin(externalRequest(url, requestOptions), opts.timeout || 12000, null);
  }

  function imdbNumFromSlug(slug) {
    const m = String(slug || '').match(/^(\d{5,8})-/);
    return m ? m[1] : '';
  }

  function scoreLookmovieRow(title, year, imdbNum, row) {
    const t = cleanText(row && row.title).toLowerCase();
    const q = cleanText(title).toLowerCase();
    const slugImdb = imdbNumFromSlug(row && row.slug);
    if (imdbNum && slugImdb) return slugImdb === imdbNum ? 5000 : -1;
    // A year or franchise-name prefix is not a media identity.
    if (!q || t !== q || !Number(year) || Number(row && row.year) !== Number(year)) return -1;
    return 1350;
  }

  function lookmovieSlugKey(title, year) {
    const base = cleanText(title)
      .toLowerCase()
      .replace(/['\u2019]/g, '')
      .replace(/&/g, 'and')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return base && year ? base + '-' + year : '';
  }

  /**
   * The JSON search answers at most three rows and often leaves out the exact
   * film (The Dark Knight, Barbie). The HTML search page lists every match; only
   * a slug carrying the same IMDb number, or an exact title-year slug with no
   * IMDb prefix (older entries such as gladiator-2000), is accepted. Ported from
   * yFlix 1.1.3.
   */
  async function findLookmovieHitFromHtml(kind, title, year, imdbNum, options) {
    const section = kind === 'show' ? 'shows' : 'movies';
    const q = cleanText(title);
    if (!q) return null;
    const res = await lookmovieRequest(LOOKMOVIE + '/' + section + '/search/?q=' + encodeURIComponent(q), {
      accept: 'text/html,*/*',
      timeout: 9000,
      fresh: !!(options && options.fresh),
      attempt: options && options.attempt,
    });
    if (!res || !res.body) return null;
    const re = new RegExp('href="/' + section + '/view/([^"/?#]+)"', 'gi');
    const plain = lookmovieSlugKey(q, year);
    let plainHit = null;
    let m;
    while ((m = re.exec(String(res.body)))) {
      const slug = m[1];
      const slugImdb = imdbNumFromSlug(slug);
      if (imdbNum && slugImdb) {
        if (slugImdb === imdbNum) return { slug: slug, viaHtml: true };
        continue; // another work
      }
      if (!slugImdb && plain && slug === plain && !plainHit) plainHit = { slug: slug, viaHtml: true };
    }
    return plainHit;
  }

  async function findLookmovieHit(kind, title, year, imdbNum, options) {
    const queries = [];
    const push = (v) => {
      const s = cleanText(v);
      if (s && queries.indexOf(s) < 0) queries.push(s);
    };
    push(title);
    push(String(title || '').replace(/[:\-–—].*$/, ''));
    if (year) push(cleanText(title) + ' ' + year);

    let best = null;
    let bestScore = -1;
    let ambiguous = false;
    for (let i = 0; i < queries.length; i++) {
      const path =
        kind === 'show'
          ? '/api/v1/shows/do-search/?q='
          : '/api/v1/movies/do-search/?q=';
      const res = await lookmovieRequest(LOOKMOVIE + path + encodeURIComponent(queries[i]), {
        xhr: true,
        timeout: 8000,
        fresh: !!(options && options.fresh),
        attempt: options && options.attempt,
      });
      if (!res || !res.body) continue;
      let rows = [];
      try {
        const json = JSON.parse(res.body);
        rows = (json && json.result) || [];
      } catch (_) {
        rows = [];
      }
      for (let j = 0; j < rows.length; j++) {
        const sc = scoreLookmovieRow(title, year, imdbNum, rows[j]);
        if (sc > bestScore) {
          bestScore = sc;
          best = rows[j];
          ambiguous = false;
        } else if (sc >= 1350 && sc === bestScore && best && rows[j].slug !== best.slug) {
          ambiguous = true;
        }
      }
      if (bestScore >= 5000 && !ambiguous) break;
    }
    if (bestScore >= 5000 && !ambiguous) return best;
    if (!imdbNum && bestScore >= 1350 && !ambiguous) return best;
    // Also when the JSON search is refused (it answered 403 while the HTML pages
    // answered 200 on 2026-12-19); without an IMDb id only an exact title-year
    // slug is accepted.
    const htmlHit = await findLookmovieHitFromHtml(kind, title, year, imdbNum, options);
    if (htmlHit) return htmlHit;
    return bestScore >= 1350 && !ambiguous ? best : null;
  }

  function extractLookmoviePlayHref(html, kind) {
    const re =
      kind === 'movie' ? /href="(\/movies\/play\/[^"]+)"/i : /href="(\/shows\/play\/[^"]+)"/i;
    const m = String(html || '').match(re);
    return m ? m[1] : '';
  }

  function extractLookmovieStorage(html) {
    const text = String(html || '');
    const idMovie = text.match(/id_movie:\s*(\d+)/);
    const hash = text.match(/hash:\s*['"]([^'"]+)['"]/);
    const expires = text.match(/expires:\s*(\d+)/);
    return {
      id_movie: idMovie ? Number(idMovie[1]) : 0,
      hash: hash ? hash[1] : '',
      expires: expires ? expires[1] : '',
    };
  }

  function expandHlsUrls(url) {
    const u = String(url || '');
    if (!u || u.indexOf('http') !== 0) return [];
    const out = [u];
    if (/\/index\.m3u8(\?|$)/i.test(u)) {
      const master = u.replace(/\/index\.m3u8/i, '/master.m3u8');
      if (master !== u) out.push(master);
    } else if (/\/master\.m3u8(\?|$)/i.test(u)) {
      const index = u.replace(/\/master\.m3u8/i, '/index.m3u8');
      if (index !== u) out.unshift(index);
    }
    return out;
  }

  const SUB_LANG_NAMES = {
    english: 'en', arabic: 'ar', french: 'fr', spanish: 'es', italian: 'it', german: 'de',
    portuguese: 'pt', protuguese: 'pt', japanese: 'ja', korean: 'ko', chinese: 'zh', hindi: 'hi',
    turkish: 'tr', russian: 'ru', persian: 'fa', dutch: 'nl', hebrew: 'he', greek: 'el',
    serbian: 'sr', croatian: 'hr', romanian: 'ro', ukrainian: 'uk', bulgarian: 'bg',
    hungarian: 'hu', czech: 'cs', slovak: 'sk', finnish: 'fi', swedish: 'sv', norwegian: 'no',
    danish: 'da', vietnamese: 'vi', thai: 'th', indonesian: 'id', malay: 'ms', bengali: 'bn',
    tamil: 'ta', telugu: 'te', urdu: 'ur', filipino: 'tl', polish: 'pl',
  };

  /**
   * LookMovie's own captions (`json.subtitles` of the access call), mapped the
   * way yFlix 1.1.3 maps them: relative `/storage…` paths resolved against the
   * site, the site's Origin/Referer on every track, at most four tracks per
   * language (one title can list hundreds of near-identical rows), eight
   * unlabelled ones, 250 in total.
   */
  function mapLookmovieSubtitles(rawList) {
    const out = [];
    const seen = Object.create(null);
    const perLang = Object.create(null);
    let undCount = 0;
    const rows = Array.isArray(rawList) ? rawList : [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || typeof row !== 'object') continue;
      const rawFile = String(row.url || row.file || row.src || '').trim();
      const file =
        rawFile.indexOf('//') === 0
          ? 'https:' + rawFile
          : rawFile.indexOf('http') === 0
            ? rawFile
            : rawFile.indexOf('/') === 0
              ? LOOKMOVIE + rawFile
              : '';
      if (!file) continue;
      if (/\/thumbs?\/|sprite|thumbnail/i.test(file)) continue;
      if (seen[file]) continue;
      seen[file] = true;
      const rawLang = cleanText(row.lang || row.language || row.srclang || row.label || '').toLowerCase();
      const baseLang = rawLang.replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
      const lang =
        SUB_LANG_NAMES[rawLang] ||
        SUB_LANG_NAMES[baseLang] ||
        (/^[a-z]{2,3}(?:[-_][a-z0-9]+)*$/i.test(baseLang) ? baseLang.replace(/_/g, '-') : 'und');
      const label = cleanText(row.label || row.language || row.lang || 'Unknown language');
      if (lang === 'und') {
        if (undCount >= 8) continue;
        undCount += 1;
      } else {
        perLang[lang] = (perLang[lang] || 0) + 1;
        if (perLang[lang] > 4) continue;
      }
      if (out.length >= 250) break;
      out.push({
        label: label,
        language: lang,
        lang: lang,
        url: file,
        file: file,
        kind: 'captions',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/vtt,text/plain,application/x-subrip,*/*',
          Origin: LOOKMOVIE,
          Referer: LOOKMOVIE + '/',
        },
      });
    }
    return out;
  }

  function isEnglishTrack(track) {
    const t = track || {};
    const code = String(t.lang || t.language || t.srclang || '').toLowerCase();
    return /^en(?:$|[-_])/.test(code) || code === 'eng' || /\benglish\b/i.test(String(t.label || ''));
  }

  function subtitleSeconds(stamp) {
    const m = String(stamp || '').match(/(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/);
    if (!m) return null;
    return (Number(m[1]) || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
  }

  /** Cue count and last cue end of a WEBVTT/SRT body; null when it is not one. */
  function subtitleCueSpan(text) {
    const body = String(text || '').replace(/^\uFEFF/, '');
    const head = body.slice(0, 400);
    if (/^\s*<(?:!doctype|html|\?xml)/i.test(head) || /^\s*[{[]/.test(head)) return null;
    const lines = body.match(/^[^\n]*-->[^\n]*$/gm) || [];
    let last = 0;
    let cues = 0;
    for (let i = 0; i < lines.length; i++) {
      const end = subtitleSeconds(lines[i].split('-->')[1]);
      if (end == null) continue;
      cues += 1;
      if (end > last) last = end;
    }
    return cues ? { cues: cues, lastCueSec: last } : null;
  }

  /**
   * The app auto-picks the first English track and does not fall back to the
   * next one, so the first English track must load and match the stream's cut.
   * Each English track (at most four, ~50 KB each, fetched together within
   * `budgetMs`) is read once: dead or non-subtitle tracks are dropped, and the
   * one whose last cue ends closest to ~95% of the stream length goes first
   * (The Office S2E1: a 20-min broadcast-cut track was first for a 32-min
   * extended stream). Non-English tracks keep their order after English.
   * When nothing could be checked (timeouts), the original order is kept.
   */
  async function rankEnglishCaptions(tracks, streamSeconds, budgetMs) {
    const list = Array.isArray(tracks) ? tracks.slice() : [];
    const english = list.filter(isEnglishTrack).slice(0, 4);
    const others = list.filter(function (t) { return !isEnglishTrack(t); });
    const rest = list.filter(isEnglishTrack).slice(4);
    if (!english.length) return { tracks: list, english: 0, checked: 0 };
    const checks = await Promise.all(
      english.map(function (track) {
        return settleWithin(
          externalRequest(track.url, { accept: track.headers && track.headers.Accept, headers: track.headers || {} }),
          budgetMs || 3000,
          null,
        ).then(
          function (res) {
            if (!res) return { track: track, state: 'unknown' };
            const status = Number(res.status) || 0;
            if (status && (status < 200 || status >= 300)) return { track: track, state: 'dead', status: status };
            const span = subtitleCueSpan(res.body);
            if (!span || span.cues < 20) return { track: track, state: 'dead', status: status };
            return { track: track, state: 'ok', span: span };
          },
          function () { return { track: track, state: 'unknown' }; },
        );
      }),
    );
    const ok = checks.filter(function (c) { return c.state === 'ok'; });
    const unknown = checks.filter(function (c) { return c.state === 'unknown'; });
    if (!ok.length && !unknown.length) {
      return { tracks: others, english: 0, checked: checks.length, deadEnglish: checks.length };
    }
    const dur = Number(streamSeconds) || 0;
    function distance(c) {
      if (!dur) return 0;
      const ratio = c.span.lastCueSec / dur;
      // Last cue usually ends a few minutes before the credits.
      const miss = Math.abs(ratio - 0.95);
      return ratio >= 0.8 && ratio <= 1.1 ? miss : 10 + miss;
    }
    ok.sort(function (a, b) {
      return distance(a) - distance(b) || b.span.cues - a.span.cues;
    });
    const ordered = ok.map(function (c) { return c.track; }).concat(unknown.map(function (c) { return c.track; }));
    if (dur) {
      ok.forEach(function (c) { c.track.cueSpan = +(c.span.lastCueSec / dur).toFixed(2); });
    }
    return {
      tracks: ordered.concat(rest, others),
      english: ordered.length,
      checked: checks.length,
      deadEnglish: checks.length - ok.length - unknown.length,
      firstInSync: !!(ok.length && dur && distance(ok[0]) < 10),
    };
  }

  function streamsFromLookmovieAccess(json) {
    const streams = (json && json.streams) || {};
    const subtitles = mapLookmovieSubtitles(json && json.subtitles);
    const out = [];
    const keys = Object.keys(streams).sort(function (a, b) {
      const ha = Number(String(a).replace(/\D/g, '')) || 0;
      const hb = Number(String(b).replace(/\D/g, '')) || 0;
      return hb - ha;
    });
    for (let i = 0; i < keys.length; i++) {
      // Free LookMovie accounts return { "720": null, "1080": null } — skip locked qualities.
      const rawUrl = streams[keys[i]];
      if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.indexOf('http') !== 0) continue;
      const height = qualityHeightFromText(keys[i]) || qualityHeightFromText(rawUrl) || 480;
      const label = height >= 360 ? height + 'p' : /p$/i.test(keys[i]) ? keys[i] : keys[i] + 'p';
      const urls = expandHlsUrls(rawUrl);
      for (let u = 0; u < urls.length; u++) {
        out.push({
          url: urls[u],
          kind: 'hls',
          height: height,
          label: u === 0 ? 'X-Stream ' + label + ' HLS' : 'X-Stream ' + label + ' HLS Alt',
          headers: lookmovieHeaders(),
          provider: 'lookmovie',
          container: 'hls',
          playable: true,
          // The site's own captions (1.3.5-beta.3). Before, they were dropped and
          // every play depended on the shared daily-quota subtitle service.
          subtitles: subtitles.slice(),
        });
      }
    }
    return out;
  }

  function pickLookmovieEpisodeId(listPayload, season, episode) {
    const s = Number(season), e = Number(episode);
    if (!Number.isInteger(s) || s < 1 || !Number.isInteger(e) || e < 1) return null;
    // The observed API serializes contiguous numeric keys as arrays (including
    // season zero), otherwise objects. Keys remain season/episode numbers;
    // never reinterpret a missing key as an offset or scan a different season.
    const map = listPayload && listPayload[String(s)];
    const cell = map && typeof map === 'object' && map[String(e)];
    if (!cell || !/^\d+$/.test(String(cell.id_episode || ''))) return null;
    const explicitSeason = cell.season_number == null ? cell.season : cell.season_number;
    const explicitEpisode = cell.episode_number == null ? cell.episode : cell.episode_number;
    if (explicitSeason != null && Number(explicitSeason) !== s) return null;
    if (explicitEpisode != null && Number(explicitEpisode) !== e) return null;
    return cell.id_episode;
  }

  /** The site answers database errors as 200 HTML pages ("SQLSTATE[HY000] …"). */
  function lookmovieErrorPage(body) {
    return /SQLSTATE\[|Resource temporarily unavailable|<title>\s*(?:50\d|Error)\b/i.test(String(body || '').slice(0, 3000));
  }

  async function lookmoviePage(url, options) {
    const res = await lookmovieRequest(url, {
      accept: 'text/html,*/*',
      timeout: 12000,
      fresh: !!(options && options.fresh),
      attempt: options && options.attempt,
    });
    if (!res || !res.body || lookmovieErrorPage(res.body)) {
      if (res && res.body) log('lookmovie error page ' + String(url).slice(0, 80));
      return '';
    }
    return String(res.body);
  }

  async function lookmovieAccess(url, options) {
    const acc = await lookmovieRequest(url, {
      xhr: true,
      timeout: 15000,
      fresh: !!(options && options.fresh),
      attempt: options && options.attempt,
    });
    if (!acc || !acc.body) return null;
    try {
      const json = JSON.parse(acc.body);
      return json && json.success ? json : null;
    } catch (_) {
      return null;
    }
  }

  async function resolveLookmovie(parsed, options) {
    try {
    const details = await extractDetails(
      parsed.type === 'tv' ? encodeHref('tv', parsed.id) : encodeHref('movie', parsed.id),
    );
    const title = details.title || '';
    const year = details.year || '';
    let imdbNum = (String(details.imdbId || '').match(/tt(\d+)/i) || [])[1] || '';
    if (!imdbNum) {
      try {
        const ext = await tmdbJson('/' + parsed.type + '/' + parsed.id + '/external_ids', options);
        const imdb = (ext && ext.imdb_id) || '';
        const m = String(imdb).match(/tt(\d+)/i);
        imdbNum = m ? m[1] : '';
      } catch (_) {}
    }

    const cacheKey = parsed.type + ':' + parsed.id;
    let hit = options && options.fresh ? null : lookmovieHitCache[cacheKey] || null;
    if (!hit) {
      hit = await findLookmovieHit(
        parsed.type === 'tv' ? 'show' : 'movie',
        title,
        year,
        imdbNum,
        options,
      );
      if (hit && !(options && options.fresh)) lookmovieHitCache[cacheKey] = hit;
    }
    if (!hit) {
      log('lookmovie no match for ' + cacheKey + ' ' + title);
      return [];
    }

    if (parsed.type === 'movie') {
      const viewBody = await lookmoviePage(LOOKMOVIE + '/movies/view/' + encodeURIComponent(hit.slug), options);
      const playPath = extractLookmoviePlayHref(viewBody, 'movie');
      if (!playPath) return [];
      const playBody = await lookmoviePage(LOOKMOVIE + playPath, options);
      const st = extractLookmovieStorage(playBody);
      if (!st.id_movie || !st.hash || !st.expires) return [];
      const json = await lookmovieAccess(
        LOOKMOVIE +
          '/api/v1/security/movie-access?id_movie=' +
          st.id_movie +
          '&hash=' +
          encodeURIComponent(st.hash) +
          '&expires=' +
          encodeURIComponent(st.expires),
        options,
      );
      return json ? streamsFromLookmovieAccess(json) : [];
    }

    // TV. The play page carries the show id (needed when the hit came from the
    // HTML search, which has no id) and the access hash.
    const season = parsed.season || 1;
    const episode = parsed.episode || 1;
    const viewBody = await lookmoviePage(LOOKMOVIE + '/shows/view/' + encodeURIComponent(hit.slug), options);
    const playPath = extractLookmoviePlayHref(viewBody, 'show');
    if (!playPath) return [];
    const playBody = await lookmoviePage(LOOKMOVIE + playPath, options);
    const st = extractLookmovieStorage(playBody);
    if (!st.hash || !st.expires) return [];
    const showId = hit.id_show || (playBody.match(/id_show:\s*(\d+)/) || [])[1] || '';
    if (!showId) return [];
    const listRes = await lookmovieRequest(
      LOOKMOVIE + '/api/v2/download/episode/list?id=' + encodeURIComponent(String(showId)),
      { xhr: true, timeout: 10000, fresh: !!(options && options.fresh), attempt: options && options.attempt },
    );
    if (!listRes || !listRes.body) return [];
    let list = {};
    try {
      list = (JSON.parse(listRes.body) || {}).list || {};
    } catch (_) {
      list = {};
    }
    const eid = pickLookmovieEpisodeId(list, season, episode);
    if (!eid) {
      log('lookmovie missing episode ' + season + 'x' + episode);
      return [];
    }
    const json = await lookmovieAccess(
      LOOKMOVIE +
        '/api/v1/security/episode-access?id_episode=' +
        encodeURIComponent(String(eid)) +
        '&hash=' +
        encodeURIComponent(st.hash) +
        '&expires=' +
        encodeURIComponent(st.expires),
      options,
    );
    if (!json) return [];
    const raw = json.streams || {};
    const norm = {};
    Object.keys(raw).forEach(function (k) {
      norm[/p$/i.test(k) ? k : k + 'p'] = raw[k];
    });
    json.streams = norm;
    return streamsFromLookmovieAccess(json);
    } catch (e) {
      log('lookmovie fail: ' + (e && e.message ? e.message : e));
      return [];
    }
  }

  function isKnownFragileVideasyHost(url) {
    // Hosts that frequently serve #EXTM3U masters but 403 segment bodies (CF).
    return /moon\.|ironwallnet|solaratom|winterforest|losangeles\d*\.site|checknews|diskphone|waltersamson|vimeos\.zip|itsdeskmate|playhq\.net|ourmovie\.net|workers\.dev/i.test(
      String(url || ''),
    );
  }

  function isSegmentDeadStream(s) {
    return !!(s && (s.segmentDead || s.playlistDead));
  }

  function isSegmentRiskyStream(s) {
    return !!(s && (s.segmentMimeRisky || s.codecRisky || s.segmentProbeFailed || isSegmentDeadStream(s)));
  }

  function streamHeight(s) {
    return Number(s && s.height) || qualityHeightFromText((s && s.label) || '') || qualityHeightFromText((s && s.url) || '') || 0;
  }

  function streamQualityScore(s) {
    if (!s || !s.url) return -1;
    const h = streamHeight(s);
    const playable = s.playable !== false && isLikelyPlayableOnIos(s) && !isSegmentDeadStream(s);
    // Product goal: default to 720–1080 when available. SD LookMovie must not
    // outrank verified HD Videasy (previous 480-first bug).
    let score = 0;
    if (playable) score += 100000;

    // Height tiers dominate provider bonuses.
    if (h === 1080 && playable) score += 50000;
    else if (h >= 720 && h < 1080 && playable) score += 42000;
    else if (h >= 2160 && playable) score += 38000; // list 4K but prefer 1080 default
    else if (h >= 480 && playable) score += 8000;
    else if (playable) score += Math.min(h, 4000);

    if (s.kind === 'hls' && playable) score += 300;
    if (s.segmentProbeOk && playable && !s.segmentMimeRisky) score += 8000;
    else if (s.segmentProbeOk && playable) score += 2500;

    // Only proven-clean Videasy HD may outrank LookMovie SD.
    if (s.provider === 'videasy' && playable && h >= 720 && s.segmentProbeOk && !s.segmentMimeRisky) {
      score += 12000;
    } else if (s.provider === 'videasy' && playable && h >= 720) {
      score -= 20000; // unprobed / jpeg-labelled HD is not a default
    }

    // LookMovie: real TS. HD first; clean SD is the honest fallback.
    if (s.provider === 'lookmovie' && playable && h >= 720 && s.segmentProbeOk && !s.segmentMimeRisky) {
      score += 14000;
    } else if (s.provider === 'lookmovie' && playable && h >= 720) {
      score += 4000;
    } else if (s.provider === 'lookmovie' && playable && h > 0 && h < 720 && s.segmentProbeOk) {
      score += 2500;
    } else if (s.provider === 'lookmovie' && playable && h > 0 && h < 720) {
      score += 800;
    }

    if (/refligns|tracclime|dancric/i.test(s.url || '') && playable && h >= 720 && !s.segmentMimeRisky) {
      score += 2000;
    }
    if ((s.container === 'mp4' || s.kind === 'mp4') && playable && s.segmentProbeOk) score += 2500;
    if (s.provider && String(s.provider).indexOf('vidzee-pixeldrain') >= 0 && playable && h >= 720 && s.segmentProbeOk) {
      score += 6000;
    }

    if (!playable) score -= 50000;
    if (s.container === 'mkv' || /\bmkv\b/i.test(s.label || '')) score -= 2000;
    // Image / jpeg-TS / HTML segments: never preferred. App media guard rejects them.
    if (s.segmentMimeRisky) score -= 200000;
    if (s.codecRisky) score -= 12000;
    if (s.segmentDead || s.playlistDead) score -= 200000;
    if (s.segmentProbeFailed && !s.segmentProbeOk) score -= 90000;
    if (isKnownFragileVideasyHost(s.url) && !s.segmentProbeOk && !s.segmentMimeRisky) score -= 60000;
    return score;
  }

  /** Prefer clean playable first (incl. LM 480). Never promote image HLS. */
  function orderHdFirst(streams) {
    const list = Array.isArray(streams) ? streams.slice() : [];
    list.sort(function (a, b) {
      return streamQualityScore(b) - streamQualityScore(a);
    });
    const clean = list.filter(function (s) {
      return (
        s &&
        s.url &&
        isLikelyPlayableOnIos(s) &&
        !isSegmentDeadStream(s) &&
        !s.segmentMimeRisky &&
        s.segmentProbeOk === true
      );
    });
    const cleanHd = clean.filter(function (s) {
      const h = streamHeight(s);
      return h >= 720 && h <= 1080;
    });
    const preferred = cleanHd.length ? cleanHd : clean;
    if (!preferred.length) return clean.length ? clean : [];
    const seen = Object.create(null);
    const out = [];
    function push(s) {
      if (!s || !s.url || seen[s.url]) return;
      if (s.segmentMimeRisky || isSegmentDeadStream(s)) return;
      seen[s.url] = true;
      out.push(s);
    }
    preferred.sort(function (a, b) {
      return streamQualityScore(b) - streamQualityScore(a);
    });
    for (let i = 0; i < preferred.length; i++) push(preferred[i]);
    for (let c = 0; c < clean.length; c++) push(clean[c]);
    return out;
  }

  function absoluteFromPlaylist(baseUrl, line) {
    const t = String(line || '').trim();
    if (!t) return '';
    if (/^https?:\/\//i.test(t)) return t;
    if (t.charAt(0) === '/') {
      const origin = String(baseUrl).match(/^(https?:\/\/[^/]+)/i);
      return origin ? origin[1] + t : t;
    }
    const cut = String(baseUrl).lastIndexOf('/');
    return cut >= 0 ? String(baseUrl).slice(0, cut + 1) + t : t;
  }

  function firstMediaUri(body) {
    const lines = String(body || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = String(lines[i] || '').trim();
      if (!line || line.charAt(0) === '#') continue;
      return line;
    }
    return '';
  }

  function hlsAttribute(line, name) {
    const match = String(line || '').match(
      new RegExp(name + '\\s*=\\s*(?:"([^"]*)"|([^,\\s]*))', 'i'),
    );
    return cleanText((match && (match[1] || match[2])) || '');
  }

  function audioLanguageClass(value) {
    const normalized = cleanText(value).toLowerCase().replace(/_/g, '-');
    if (!normalized) return 'unknown';
    if (/^(en|eng|english)(?:-|$)/i.test(normalized)) return 'english';
    if (/^(es|spa|spanish|latino|castellano|espanol|fr|fre|fra|french|de|ger|deu|german|it|ita|italian|pt|por|portuguese|ru|rus|russian|hi|hin|hindi|ja|jpn|japanese|ko|kor|korean)(?:-|$)/i.test(normalized)) {
      return 'foreign';
    }
    if (/^(und|unknown|original|main|default|multi|dual|mixed)(?:-|$)/i.test(normalized)) {
      return 'ambiguous';
    }
    if (/(^|[^a-z])(english|eng(?:lish)?)([^a-z]|$)/i.test(normalized)) return 'english';
    if (/(^|[^a-z])(spanish|latino|castellano|espanol|french|german|italian|portuguese|russian|hindi|japanese|korean)([^a-z]|$)/i.test(normalized)) {
      return 'foreign';
    }
    return 'unknown';
  }

  function playlistAudioTracks(body) {
    const found = [];
    const text = String(body || '');
    const re = /#EXT-X-MEDIA:[^\r\n]*TYPE=AUDIO[^\r\n]*/gi;
    let match;
    while ((match = re.exec(text))) {
      const line = match[0];
      const language = hlsAttribute(line, 'LANGUAGE').toLowerCase();
      const name = hlsAttribute(line, 'NAME');
      const value = language || name.toLowerCase();
      found.push({
        language: language,
        name: name,
        group: hlsAttribute(line, 'GROUP-ID'),
        uri: hlsAttribute(line, 'URI'),
        default: /^YES$/i.test(hlsAttribute(line, 'DEFAULT')),
        kind: audioLanguageClass(value),
      });
    }
    return found;
  }

  function playlistAudioLanguages(body) {
    const found = [];
    const tracks = playlistAudioTracks(body);
    for (let i = 0; i < tracks.length; i++) {
      const value = cleanText(tracks[i].language || tracks[i].name).toLowerCase();
      if (value && found.indexOf(value) < 0) found.push(value);
    }
    return found;
  }

  function sourceAudioEvidence(stream) {
    const s = stream || {};
    const explicit = [
      s.audioLanguage,
      s.audio_language,
      s.audioTrackLanguage,
      s.audio_track_language,
      s.audioLocale,
      s.audio_locale,
      s.audioTrack,
      s.audio_track,
      s.audioLabel,
      s.audio_label,
      s.audioName,
      s.audio_name,
      s.sourceAudio,
      s.source_audio,
      s.fileName,
      s.file_name,
      s.sourceLabel,
      s.source_label,
    ].filter(Boolean).join(' ');
    const direct = audioLanguageClass(explicit);
    if (direct !== 'unknown') return direct;
    if (hasForeignAudioTag(explicit) || hasForeignAudioTag(s.url || '')) return 'foreign';
    return 'unknown';
  }

  function audioEvidenceFromTracks(tracks) {
    const rows = Array.isArray(tracks) ? tracks.filter(Boolean) : [];
    if (!rows.length) return 'unknown';
    const english = rows.filter((track) => track.kind === 'english').length;
    const foreign = rows.filter((track) => track.kind === 'foreign').length;
    const ambiguous = rows.filter((track) => track.kind === 'ambiguous').length;
    if (english === rows.length) return 'english';
    if (foreign === rows.length) return 'foreign';

    // HLS DEFAULT=YES is an explicit rendition choice. Accept a mixed
    // playlist only when exactly one default exists and it is English;
    // a foreign or ambiguous default remains unsafe for a DUB request.
    const defaults = rows.filter((track) => track.default === true);
    if (defaults.length === 1 && defaults[0].kind === 'english') return 'english';
    if (english > 0 || foreign > 0 || ambiguous > 0) return 'ambiguous';
    return 'unknown';
  }

  function markAudioLanguageEvidence(stream, body) {
    const currentTracks = playlistAudioTracks(body);
    const currentLanguages = playlistAudioLanguages(body);
    const tracks = Array.isArray(stream.audioTracks) ? stream.audioTracks.slice() : [];
    const languages = Array.isArray(stream.audioLanguages) ? stream.audioLanguages.slice() : [];
    for (let i = 0; i < currentTracks.length; i++) {
      const current = currentTracks[i];
      const key = [current.language, current.name, current.group, current.uri].join('|');
      let exists = false;
      for (let j = 0; j < tracks.length; j++) {
        const existing = tracks[j] || {};
        if ([existing.language, existing.name, existing.group, existing.uri].join('|') === key) {
          exists = true;
          break;
        }
      }
      if (!exists) tracks.push(current);
    }
    for (let i = 0; i < currentLanguages.length; i++) {
      if (languages.indexOf(currentLanguages[i]) < 0) languages.push(currentLanguages[i]);
    }
    const sourceEvidence = sourceAudioEvidence(stream);
    const prior = sourceEvidence !== 'unknown' ? sourceEvidence : stream.audioLanguageEvidence || 'unknown';
    stream.audioTracks = tracks;
    stream.audioLanguages = languages;

    let evidence = prior;
    if (tracks.length) {
      evidence = audioEvidenceFromTracks(tracks);
    }
    stream.audioLanguageEvidence = evidence;
    stream.audioLanguageVerified = evidence === 'english';
    // Unknown is intentionally not treated as a mismatch here. It is allowed
    // for SUB and is rejected only when a caller explicitly requests DUB.
    stream.audioLanguageMismatch = evidence === 'foreign' || evidence === 'ambiguous';
    if (stream.audioLanguageMismatch) {
      log(
        'softProbe rejected non-English/ambiguous audio (' +
          (languages.join(',') || evidence) +
          ') for ' +
          (stream.label || ''),
      );
    }
  }

  function hasForeignAudioTag(text) {
    return /\b(latino|spanish|castellano|dublado|espanol|french|german|italian|russian|hindi|tamil|telugu|audio[\s_-]*latino|audio[\s_-]*es|_spa\b|_lat\b|_fre\b|_ger\b|_ita\b)\b/i.test(String(text || ''));
  }

  function classifyHlsSegmentResponse(response) {
    const status = Number((response && response.status) || 0);
    const ctype = String(
      (response && response.headers &&
        (response.headers['content-type'] || response.headers['Content-Type'])) ||
        '',
    ).toLowerCase();
    const raw = String((response && response.body) || '');
    const html = ctype.indexOf('text/html') === 0 || /<!DOCTYPE|<html|Just a moment/i.test(raw);
    const image = ctype.indexOf('image/') === 0 || firstBytesLookLikeImage(raw);
    const playlist = /^\s*#EXTM3U/i.test(raw);
    const mediaType =
      /^(video\/|audio\/)/i.test(ctype) ||
      /^(application\/(?:octet-stream|mp2t|mp4|fmp4))/i.test(ctype);
    const mediaBytes = !playlist && firstBytesLookLikeMedia(raw);
    const ok = status >= 200 && status < 300 && !html && !image && !playlist && (mediaType || mediaBytes);
    return {
      status: status,
      ctype: ctype,
      ok: ok,
      dead: status < 200 || status >= 300 || html || image || playlist,
      risky: html || image || playlist || (mediaBytes && !!ctype && !mediaType),
    };
  }

  async function probeHlsSegment(url, headers) {
    if (!url) return { status: 0, ctype: '', ok: false, dead: true, risky: false };
    try {
      const response = await settleWithin(
        externalRequest(url, {
          method: 'GET',
          accept: '*/*',
          headers: Object.assign({}, headers || {}, {
            Range: 'bytes=0-512',
            Accept: 'video/mp2t,video/*,application/octet-stream,*/*',
          }),
        }),
        4500,
        null,
      );
      if (!response) return { status: 0, ctype: '', ok: false, dead: true, risky: false };
      return classifyHlsSegmentResponse(response);
    } catch (_) {
      return { status: 0, ctype: '', ok: false, dead: true, risky: false };
    }
  }

  /**
   * Soft-check spread-out media segments of an HLS playlist.
   * Flags:
   *  - segmentMimeRisky: jpeg/png/html disguised media (black screen)
   *  - segmentDead: 403/401/404 or CF HTML challenge on segment
   *  - playlistDead: master not HLS
   *  - segmentProbeFailed: timeout/network (treat as untrusted for Videasy)
   *  - segmentProbeOk: real media bytes seen
   */
  async function softProbeHlsSegmentRisk(stream, options) {
    if (!stream || !stream.url) return stream;
    if (stream.kind !== 'hls' && stream.container !== 'hls' && !/\.m3u8/i.test(stream.url)) {
      return stream;
    }
    // Pre-flag known-fragile CDNs until proven otherwise.
    if (isKnownFragileVideasyHost(stream.url) && stream.provider === 'videasy') {
      stream.segmentProbeFailed = true;
    }
    try {
      const headers = Object.assign(
        { 'User-Agent': USER_AGENT, Accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,*/*' },
        stream.headers || {},
      );
      const pl = await settleWithin(
        externalRequest(stream.url, { accept: headers.Accept, headers: headers }),
        4500,
        null,
      );
      if (!pl) {
        stream.segmentProbeFailed = true;
        stream.playlistDead = true;
        log('softProbe playlist timeout ' + (stream.label || stream.url));
        return stream;
      }
      const plStatus = Number(pl.status || 0);
      if (plStatus && (plStatus === 401 || plStatus === 403 || plStatus === 404 || plStatus === 410 || plStatus >= 500)) {
        stream.playlistDead = true;
        stream.segmentDead = true;
        log('softProbe playlist HTTP ' + plStatus + ' for ' + (stream.label || ''));
        return stream;
      }
      if (!pl.body || String(pl.body).indexOf('#EXTM3U') < 0) {
        // Cloudflare/HTML masquerading as playlist.
        if (/<!DOCTYPE|<html|Just a moment|cf-browser-verification/i.test(String(pl.body || ''))) {
          stream.playlistDead = true;
          stream.segmentDead = true;
          stream.segmentMimeRisky = true;
          log('softProbe playlist HTML/CF for ' + (stream.label || ''));
        } else {
          stream.playlistDead = true;
        }
        return stream;
      }
      const body = String(pl.body);
      markAudioLanguageEvidence(stream, body);
      if (playlistPointsAtImageSegments(body)) {
        stream.segmentMimeRisky = true;
        stream.segmentDead = true;
        stream.playlistDead = true;
        log('softProbe playlist image segments for ' + (stream.label || ''));
        return stream;
      }
      // Detect HEVC/HDR in master tags if present.
      if (/CODECS="[^"]*(hvc1|hev1|dvh1|dvhe)/i.test(body) || /\b(HDR|DOLBY|DV)\b/i.test(body)) {
        stream.codecRisky = true;
      }
      let probeBody = body;
      let probeBaseUrl = stream.url;
      const nestedUrl = absoluteFromPlaylist(stream.url, firstMediaUri(body));
      // If this is a nested master playlist, follow one level.
      if (nestedUrl && /\.m3u8(\?|$)/i.test(nestedUrl)) {
        const nested = await settleWithin(
          externalRequest(nestedUrl, { accept: headers.Accept, headers: headers }),
          3500,
          null,
        );
        if (nested && nested.body && String(nested.body).indexOf('#EXTM3U') >= 0) {
          const nestedBody = String(nested.body);
          markAudioLanguageEvidence(stream, nestedBody);
          if (playlistPointsAtImageSegments(nestedBody)) {
            stream.segmentMimeRisky = true;
            stream.segmentDead = true;
            stream.playlistDead = true;
            return stream;
          }
          probeBody = nestedBody;
          probeBaseUrl = nestedUrl;
        } else if (nested && Number(nested.status) >= 400) {
          stream.segmentDead = true;
          stream.segmentProbeFailed = true;
          log('softProbe nested playlist HTTP ' + nested.status + ' for ' + (stream.label || ''));
          return stream;
        }
      }

      // Never return an empty playlist: a media playlist must list segments
      // with a duration (a 200 with 0 bytes or no #EXTINF is a dead route).
      const playlistSeconds = mediaPlaylistSeconds(probeBody);
      if (!(playlistSeconds > 0) || probeBody.indexOf('#EXT-X-STREAM-INF') >= 0) {
        stream.segmentProbeFailed = true;
        stream.segmentDead = true;
        stream.playlistDead = true;
        log('softProbe empty or unusable media playlist for ' + (stream.label || stream.url));
        return stream;
      }
      stream.playlistSeconds = playlistSeconds;

      // Retry health checks may use a single segment to limit upstream
      // pressure. The final merged-set probe keeps the full spread sample.
      const sampleLimit = Math.max(1, Number(options && options.sampleLimit) || 3);
      const segmentUris = samplePlaylistMediaUris(probeBody, sampleLimit);
      if (!segmentUris.length) {
        stream.segmentProbeFailed = true;
        stream.segmentDead = true;
        return stream;
      }
      const sampleResults = await Promise.all(
        segmentUris.map(function (uri) {
          return probeHlsSegment(absoluteFromPlaylist(probeBaseUrl, uri), headers);
        }),
      );
      const firstResult = sampleResults[0];
      stream.segmentProbeStatus = firstResult.status;
      stream.segmentProbeCtype = firstResult.ctype;
      stream.segmentProbeSamples = sampleResults.length;
      let failed = null;
      for (let i = 0; i < sampleResults.length; i++) {
        if (!sampleResults[i].ok) {
          failed = sampleResults[i];
          break;
        }
      }
      if (failed) {
        stream.segmentProbeOk = false;
        stream.segmentProbeFailed = true;
        stream.segmentDead = true;
        if (failed.risky) stream.segmentMimeRisky = true;
        log(
          'softProbe rejected sampled segment status=' +
            failed.status +
            ' ct=' +
            failed.ctype +
            ' for ' +
            (stream.label || stream.url),
        );
        return stream;
      }
      stream.segmentProbeOk = true;
      stream.segmentProbeFailed = false;
      stream.segmentDead = false;
      stream.segmentProbeComplete = !(options && options.sampleLimit === 1);
    } catch (e) {
      stream.segmentProbeFailed = true;
      stream.segmentDead = true;
      log('softProbe exception for ' + (stream.label || '') + ': ' + (e && e.message ? e.message : e));
    }
    return stream;
  }

  async function softProbeStreams(streams, options) {
    const list = Array.isArray(streams) ? streams : [];
    const out = list.slice();
    const probeOrder = list
      .map(function (s, idx) {
        return { s: s, idx: idx, h: streamHeight(s) };
      })
      .sort(function (a, b) {
        return b.h - a.h || a.idx - b.idx;
      });
    const jobs = [];
    for (let i = 0; i < probeOrder.length; i++) {
      const s = probeOrder[i].s;
      if (s && s.segmentProbeOk && !isSegmentDeadStream(s) && !s.segmentMimeRisky &&
          (s.kind === 'mp4' || s.segmentProbeComplete === true)) continue;
      const isHls = s && (s.kind === 'hls' || s.container === 'hls' || /\.m3u8/i.test(s.url || ''));
      const isMp4 = s && (s.kind === 'mp4' || s.container === 'mp4');
      if (!s || (!isHls && !isMp4)) continue;
      if (jobs.length >= 16) break;
      jobs.push(probeOrder[i]);
    }
    const CONC = 6;
    for (let i = 0; i < jobs.length; i += CONC) {
      const batch = jobs.slice(i, i + CONC);
      const probed = await Promise.all(
        batch.map(function (job) {
          if (job.s.kind === 'mp4' || job.s.container === 'mp4') {
            return (async function () {
              const ok = await settleWithin(probeBytes(job.s.url, job.s.headers || {}), 4500, false);
              if (ok) {
                job.s.segmentProbeOk = true;
                job.s.segmentDead = false;
              } else {
                job.s.segmentDead = true;
                job.s.segmentProbeFailed = true;
              }
              return job.s;
            })();
          }
          return softProbeHlsSegmentRisk(job.s, options);
        }),
      );
      for (let j = 0; j < batch.length; j++) out[batch[j].idx] = probed[j];
    }
    return out;
  }

  /** Keep only non-image, non-dead routes. Honest empty beats fake HD. */
  function preferReliableStreams(streams) {
    const list = Array.isArray(streams) ? streams.slice() : [];
    if (!list.length) return list;
    const clean = list.filter(function (s) {
      return s && s.url && !isSegmentDeadStream(s) && !s.segmentMimeRisky;
    });
    const proven = clean.filter(function (s) {
      return s.segmentProbeOk === true;
    });
    if (proven.length) return proven;
    return clean;
  }

  function requestedLanguage(lang) {
    return String(lang || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub';
  }

  function annotateAudioLanguage(stream) {
    const s = stream || {};
    if (!s.audioLanguageEvidence) {
      const evidence = sourceAudioEvidence(s);
      s.audioLanguageEvidence = evidence;
      s.audioLanguageVerified = evidence === 'english';
      if (evidence === 'foreign' || evidence === 'ambiguous') s.audioLanguageMismatch = true;
    }
    return s;
  }

  function filterStreamsForLanguage(streams, lang) {
    const list = Array.isArray(streams) ? streams : [];
    const wanted = requestedLanguage(lang);
    return list.filter(function (stream) {
      const s = annotateAudioLanguage(stream);
      if (!s || !s.url) return false;
      if (wanted !== 'dub') return true;
      // DUB is a hard contract. A playable URL without explicit English
      // evidence is not a DUB candidate, even when its captions are English.
      return s.audioLanguageEvidence === 'english' && s.audioLanguageVerified === true;
    });
  }

  function providerState(name) {
    const key = String(name || 'unknown');
    if (!providerHealth[key]) {
      providerHealth[key] = {
        attempts: 0,
        successes: 0,
        failures: 0,
        failureScore: 0,
        consecutiveFailures: 0,
        quarantinedUntil: 0,
      };
    }
    return providerHealth[key];
  }

  function providerIsQuarantined(name) {
    const state = providerState(name);
    if (state.quarantinedUntil && state.quarantinedUntil <= Date.now()) {
      state.quarantinedUntil = 0;
      state.failureScore = Math.max(0, state.failureScore - 1);
    }
    return state.quarantinedUntil > Date.now();
  }

  function recordProviderHealth(name, ok) {
    const state = providerState(name);
    state.attempts += 1;
    if (ok) {
      state.successes += 1;
      state.consecutiveFailures = 0;
      state.failureScore = Math.max(0, state.failureScore - 2);
      state.quarantinedUntil = 0;
      return;
    }
    state.failures += 1;
    state.consecutiveFailures += 1;
    state.failureScore = Math.min(6, state.failureScore + 1);
    if (state.failureScore >= 3 || state.consecutiveFailures >= 3) {
      state.quarantinedUntil = Date.now() + PROVIDER_QUARANTINE_MS;
    }
  }

  function providerResultStreams(result) {
    if (Array.isArray(result)) return result.filter((s) => s && s.url);
    if (result && result.url) return [result];
    return result && Array.isArray(result.streams)
      ? result.streams.filter((s) => s && s.url)
      : [];
  }

  function providerResultWithStreams(result, streams) {
    if (Array.isArray(result)) return streams;
    if (result && result.url) return streams[0] || null;
    return Object.assign({}, result || {}, { streams: streams });
  }

  function hasVerifiedRoute(result) {
    const streams = providerResultStreams(result);
    for (let i = 0; i < streams.length; i++) {
      const s = streams[i];
      if (s && s.url && !s.segmentDead && s.segmentProbeOk !== false) return true;
    }
    return false;
  }

  async function resolveProviderWithRetries(job, parsed, forceFresh) {
    if (providerHalfOpen[job.name]) return job.empty;
    const quarantined = providerIsQuarantined(job.name);
    if (!quarantined) return runProviderAttempts(job, parsed, forceFresh === true, PROVIDER_MAX_ATTEMPTS);
    if (forceFresh !== true) return job.empty;
    // Never share a stream pack between different title IDs. One explicit
    // retry may probe a quarantined provider; other callers remain bounded.
    providerHalfOpen[job.name] = true;
    let pending = null;
    const probeJob = Object.assign({}, job, { resolve: function (ref, options) {
      pending = Promise.resolve().then(function () { return job.resolve(ref, options); });
      return pending;
    } });
    try {
      return await runProviderAttempts(probeJob, parsed, true, 1);
    } finally {
      // A caller timeout does not cancel provider IO. Hold the lease until
      // that IO settles so repeated retries cannot accumulate orphan work.
      const release = function () { delete providerHalfOpen[job.name]; };
      if (pending) pending.then(release, release);
      else release();
    }
  }

  async function runProviderAttempts(job, parsed, forceFresh, maxAttempts) {
    const name = job.name;

    let lastResult = job.empty;
    const startedAt = Date.now();
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      // beta.3: one budget for all attempts. A retry runs only after a fast
      // failure (job.retryWithinMs) and gets what is left of the budget, so a
      // slow provider is never waited out twice.
      if (attempt > 1 && job.retryWithinMs && Date.now() - startedAt > job.retryWithinMs) break;
      if (attempt > 1) await sleep(250 * attempt);
      const budget = job.retryWithinMs ? job.timeout - (Date.now() - startedAt) : job.timeout;
      if (budget < 1500) break;
      let result = job.empty;
      try {
        result = await settleWithin(
          job.resolve(parsed, { fresh: forceFresh || attempt > 1, attempt: attempt }),
          budget,
          job.empty,
        );
      } catch (e) {
        log('provider attempt failed ' + name + ': ' + (e && e.message ? e.message : e));
      }
      const streams = providerResultStreams(result);
      lastResult = result || job.empty;
      if (!streams.length) {
        // Do not score every retry of the same title as a separate provider
        // failure. A single failed resolution is one health event.
        continue;
      }

      // Fully check the best two routes now; reuse their evidence in the final
      // set instead of downloading the same playlists and segments twice.
      const probeCandidates = streams
        .slice()
        .sort((a, b) => streamQualityScore(b) - streamQualityScore(a))
        .slice(0, 2);
      let probed = [];
      try {
        probed = await softProbeStreams(probeCandidates);
      } catch (e) {
        log('provider probe failed ' + name + ': ' + (e && e.message ? e.message : e));
      }
      // Provider health measures real media availability, not whether a
      // caller later requests DUB or SUB. Language eligibility is enforced
      // at extractStreamUrl so one episode is not resolved twice per language.
      const verified = probed.some(function (stream) {
        return stream && stream.segmentProbeOk && !isSegmentDeadStream(stream) && !stream.segmentMimeRisky;
      });
      if (verified || attempt === maxAttempts) {
        recordProviderHealth(name, verified);
        return providerResultWithStreams(result, streams);
      }
    }
    recordProviderHealth(name, false);
    return lastResult;
  }

  function providerHealthSnapshot() {
    const out = {};
    Object.keys(providerHealth).forEach(function (name) {
      const state = providerHealth[name];
      out[name] = {
        attempts: state.attempts,
        successes: state.successes,
        failures: state.failures,
        failureScore: state.failureScore,
        quarantined: state.quarantinedUntil > Date.now(),
      };
    });
    return out;
  }

  function videasyBuildQuery(params) {
    const parts = [];
    Object.keys(params).forEach(function (k) {
      const v = params[k];
      if (v == null || v === '') return;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
    });
    return parts.join('&');
  }

  function mapVideasySubtitles(rawList) {
    const out = [];
    const seen = Object.create(null);
    const rows = Array.isArray(rawList) ? rawList : [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || typeof row !== 'object') continue;
      const file = String(row.url || row.file || row.src || '').trim();
      if (!file || file.indexOf('http') !== 0) continue;
      // Skip thumbnails / sprite sheets mistaken as captions.
      if (/\/thumbs?\/|sprite|thumbnail/i.test(file)) continue;
      if (seen[file]) continue;
      seen[file] = true;
      const lang = cleanText(row.lang || row.language || row.srclang || row.label || 'und') || 'und';
      const label = cleanText(row.label || row.language || row.lang || lang) || lang;
      const normalizedLanguage = String(lang + ' ' + label).toLowerCase();
      if (!/(^|[^a-z])(en|eng|english)([^a-z]|$)/.test(normalizedLanguage)) {
        continue;
      }
      out.push({
        label: label || 'English',
        language: 'en',
        lang: 'en',
        url: file,
        file: file,
        kind: 'captions',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/vtt,text/plain,application/x-subrip,*/*',
          Origin: VIDEASY_PLAYER,
          Referer: VIDEASY_PLAYER + '/',
        },
      });
    }
    return out;
  }

  function mergeVideasySubtitles(into, extra) {
    const seen = Object.create(null);
    const out = [];
    const all = (Array.isArray(into) ? into : []).concat(Array.isArray(extra) ? extra : []);
    for (let i = 0; i < all.length; i++) {
      const s = all[i];
      if (!s || !s.url) continue;
      const key = String(s.url).split('?')[0];
      if (seen[key]) continue;
      seen[key] = true;
      out.push(s);
    }
    return out;
  }

  // Shared subtitle service state for this session. It has a shared daily quota
  // (402 "balance exhausted" from the proxy, 429 "Daily limit … resets at
  // midnight UTC" from its files), so after a quota answer it is not asked
  // again until the next UTC midnight; other failures pause it for 5 minutes.
  let sharedSubsPausedUntil = 0;

  function nextUtcMidnight() {
    const d = new Date();
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 1, 0);
  }

  function pauseSharedSubs(status) {
    const s = Number(status) || 0;
    sharedSubsPausedUntil = s === 402 || s === 429 ? nextUtcMidnight() : Date.now() + 5 * 60 * 1000;
    log('shared subtitles paused (' + (s || 'no answer') + ')');
  }

  /**
   * Last-resort English subtitles via the Synthetiq One proxy (Wyzie keys stay
   * server-side). Silent and fast (beta.3): one 3 s call, and the first track is
   * read before it is offered, because the app auto-picks the first English
   * track and does not try the next one. At most two tracks are read (the
   * service has a shared daily quota); with a known stream length, one whose
   * last cue fits the stream goes first. Any failure returns [] quietly.
   * @param {string|number} tmdbId
   * @param {number|null} season
   * @param {number|null} episode
   * @param {number} [streamSeconds]
   */
  async function fetchSynthetiqSubs(tmdbId, season, episode, streamSeconds) {
    const id = String(tmdbId || '').trim();
    if (!id || Date.now() < sharedSubsPausedUntil) return [];
    try {
      const params = { id: id, language: 'en', format: 'srt' };
      if (season != null && Number(season) > 0) params.season = Number(season);
      if (episode != null && Number(episode) > 0) params.episode = Number(episode);
      const url = SUBS_API + '?' + videasyBuildQuery(params);
      const res = await settleWithin(
        externalRequest(url, {
          accept: 'application/json,*/*',
          headers: { Accept: 'application/json' },
        }),
        3000,
        null,
      );
      if (!res) {
        pauseSharedSubs(0);
        return [];
      }
      if (!res.ok || !res.body) {
        if (Number(res.status) >= 400) pauseSharedSubs(res.status);
        return [];
      }
      let data = null;
      try {
        data = JSON.parse(res.body);
      } catch (_) {
        return [];
      }
      const rows = mapVideasySubtitles((data && data.subtitles) || []).slice(0, 20);
      const dur = Number(streamSeconds) || 0;
      // Read up to two tracks; offer the list from the first that loads and fits.
      let loaded = null;
      for (let i = 0; i < rows.length && i < 2; i++) {
        const check = await settleWithin(
          externalRequest(rows[i].url, { accept: rows[i].headers.Accept, headers: rows[i].headers }),
          2500,
          null,
        );
        const status = Number(check && check.status) || 0;
        if (check && (!status || (status >= 200 && status < 300))) {
          const span = subtitleCueSpan(check.body);
          if (!span || span.cues < 20) continue;
          const ratio = dur ? span.lastCueSec / dur : 1;
          if (ratio >= 0.8 && ratio <= 1.1) return [rows[i]].concat(rows.filter(function (_, j) { return j !== i; }));
          if (!loaded) loaded = rows[i];
          continue;
        }
        if (status === 402 || status === 429) {
          if (loaded) break;
          pauseSharedSubs(status);
          return [];
        }
      }
      return loaded ? [loaded].concat(rows.filter(function (r) { return r !== loaded; })) : [];
    } catch (e) {
      log('subs proxy fail: ' + (e && e.message ? e.message : e));
      return [];
    }
  }

  async function collectStreams(parsed, lang, bypassCache) {
    // Cache one verified media pack per episode. DUB and SUB still remain
    // independent at the public boundary, but do not duplicate upstream
    // provider requests for the same episode.
    const cacheKey =
      parsed.type +
      ':' +
      parsed.id +
      ':' +
      Number(parsed.season || 0) +
      ':' +
      Number(parsed.episode || 0);
    if (bypassCache === true) {
      delete streamCache[cacheKey];
      delete inFlightStreamMap[cacheKey];
    }
    const cached = streamCache[cacheKey];
    if (cached && cached.expiresAt > Date.now()) return cached.pack;
    delete streamCache[cacheKey];
    if (inFlightStreamMap[cacheKey]) return inFlightStreamMap[cacheKey];

    const inFlightPromise = (async () => {
      const results = [];
      let subtitles = [];

      // 1.3.5-beta.3: LookMovie is the only live provider of this module.
      // Vidzee (HTTP 520 on every call), MoviesAPI (domain gone), the free site
      // and its Videasy seed (404) were asked on every play and are removed.
      // LookMovie's movie-access call alone takes 2-10 s, so the job gets 20 s
      // (was 9 s); the embedded backup starts in parallel after 6 s (see the
      // extractStreamUrl wrapper at the end of this file).
      const providerJobs = [
        { name: 'lookmovie', timeout: 20000, retryWithinMs: 8000, empty: [], resolve: resolveLookmovie },
      ];

      const outcomes = await Promise.all(providerJobs.map(function (job) {
        return resolveProviderWithRetries(job, parsed, bypassCache === true).then(
          function (result) { return result; },
          function () { return job.empty; },
        );
      }));

      const lm = outcomes[0];
      if (Array.isArray(lm)) {
        for (let i = 0; i < lm.length; i++) {
          if (lm[i] && lm[i].url) results.push(lm[i]);
        }
      }
      // Keep distinct signed URLs. The same path can carry different expiry
      // tokens, and dropping the query can discard the only fresh route.
      const deduped = [];
      const seen = Object.create(null);
      for (let i = 0; i < results.length; i++) {
        const s = results[i];
        if (!s || !s.url) continue;
        const key = String(s.url) + JSON.stringify(s.headers || {}) + JSON.stringify(s.subtitles || []);
        if (seen[key]) continue;
        seen[key] = true;
        deduped.push(s);
      }

      // Soft-probe HLS risk (403 segments / jpeg-TS / CF) before ranking.
      const probed = await softProbeStreams(deduped);
      const reliable = orderHdFirst(preferReliableStreams(probed));

      const pack = { streams: reliable, subtitles: subtitles };
      if (reliable.length) {
        log(
          'collectStreams qualities=' +
            reliable
              .map(function (s) {
                return (
                  (s.label || '?') +
                  '@' +
                  (s.height || 0) +
                  (s.segmentProbeOk ? '+ok' : '') +
                  (s.segmentDead ? '!dead' : '') +
                  (s.segmentMimeRisky ? '!jpegTS' : '') +
                  (s.segmentProbeFailed ? '!probeFail' : '') +
                  (s.codecRisky ? '!codec' : '')
                );
              })
              .join(',') +
            ' droppedDeadVideasy=' +
            (probed.length - reliable.length) +
            ' subs=' +
            subtitles.length,
        );
        if (inFlightStreamMap[cacheKey] === inFlightPromise) {
          streamCache[cacheKey] = { pack: pack, expiresAt: Date.now() + STREAM_CACHE_TTL_MS };
          const keys = Object.keys(streamCache);
          while (keys.length > 24) delete streamCache[keys.shift()];
        }
      }
      return pack;
    })();

    inFlightStreamMap[cacheKey] = inFlightPromise;
    try {
      return await inFlightPromise;
    } finally {
      if (inFlightStreamMap[cacheKey] === inFlightPromise) {
        delete inFlightStreamMap[cacheKey];
      }
    }
  }

  async function extractStreamUrl(episodeHref, lang, bypassCache) {
    try {
    const parsed = parseHref(episodeHref);
    if (!parsed) {
      log('extractStreamUrl invalid href ' + episodeHref);
      return { streams: [], subtitles: [] };
    }
    // Default TV to S1E1 if episode href only had series id.
    if (parsed.type === 'tv' && (!parsed.season || !parsed.episode)) {
      parsed.season = parsed.season || 1;
      parsed.episode = parsed.episode || 1;
    }
    log(
      'extractStreamUrl ' +
        parsed.type +
        '/' +
        parsed.id +
        (parsed.type === 'tv' ? ' S' + parsed.season + 'E' + parsed.episode : ''),
    );

    const wantedLanguage = requestedLanguage(lang);
    const pack = await collectStreams(parsed, wantedLanguage, bypassCache);
    const streams = (pack && pack.streams) || (Array.isArray(pack) ? pack : []);
    const subtitles = (pack && pack.subtitles) || [];
    if (!streams.length) {
      log('extractStreamUrl no streams');
      return { streams: [], subtitles: [], error: { message: 'X-Stream has no stream for this title.' } };
    }

    // Reliability gate: real media only. Image HLS is never a last-resort default.
    let ordered = orderHdFirst(
      preferReliableStreams(filterStreamsForLanguage(streams.slice(), wantedLanguage)),
    );
    let finalOrder = ordered.filter(function (s) {
      return isLikelyPlayableOnIos(s) && !isSegmentDeadStream(s) && !s.segmentMimeRisky;
    });
    if (!finalOrder.length) {
      log('extractStreamUrl only unplayable/dead/image candidates — refusing set');
      return { streams: [], subtitles: [], error: { message: 'X-Stream has no playable stream for this title.' } };
    }
    finalOrder = orderHdFirst(finalOrder);

    // Always return object-form streams so per-source headers stick.
    const entries = finalOrder.map((s, idx) => {
      const height = streamHeight(s);
      const container =
        s.container || containerFromText(s.fileName || s.label || s.url) || (s.kind === 'hls' ? 'hls' : '');
      const headers = Object.assign({ 'User-Agent': USER_AGENT }, s.headers || {});
      // Pixeldrain needs referer; signed R2 links should stay clean.
      if (/pixeldrain/i.test(s.url) && !headers.Referer) {
        headers.Referer = 'https://pixeldrain.com/';
      }
      if (/lookmovie|dancric|refligns|tracclime/i.test(s.url) && !headers.Referer) {
        headers.Referer = LOOKMOVIE + '/';
        headers.Origin = LOOKMOVIE;
      }
      if (
        /videasy|ironwallnet|solaratom|winterforest|checknews|diskphone|waltersamson|workers\.dev|vimeos\.zip|itsdeskmate|playhq\.net|ourmovie\.net|moon\./i.test(
          s.url,
        ) ||
        s.provider === 'videasy'
      ) {
        headers.Referer = VIDEASY_PLAYER + '/';
        headers.Origin = VIDEASY_PLAYER;
      }
      if (/cloudflarestorage|\.r2\./i.test(s.url) && s.provider !== 'videasy') {
        delete headers.Referer;
        delete headers.Origin;
      }
      const label = s.label || (idx === 0 ? 'Auto' : 'Source ' + (idx + 1));
      return {
        label: label,
        url: s.url,
        height: height || undefined,
        quality: height >= 360 ? height + 'p' : undefined,
        streamType: s.kind === 'hls' || container === 'hls' ? 'hls' : 'mp4',
        headers: headers,
        provider: s.provider || undefined,
        serverKey: s.serverKey || s.provider || 'source-' + (idx + 1),
        subtitles: Array.isArray(s.subtitles) ? s.subtitles.slice() : [],
        segmentProbeOk: !!s.segmentProbeOk,
        audioLanguageEvidence: s.audioLanguageEvidence || 'unknown',
        audioLanguageVerified: s.audioLanguageVerified === true,
        audioLanguages: Array.isArray(s.audioLanguages) ? s.audioLanguages.slice(0, 8) : [],
        preferred: idx === 0,
      };
    });

    const primary = finalOrder[0];
    const primaryHeight =
      Number(primary.height) ||
      qualityHeightFromText(primary.label) ||
      qualityHeightFromText(primary.url) ||
      0;
    const primaryPlayable = isLikelyPlayableOnIos(primary);
    // Captions (beta.3): the source's own tracks first, ranked so the first
    // English track loads and fits this cut. The shared subtitle service is a
    // last resort, asked only when the source has no working English track.
    let mergedSubs = entries[0].subtitles.slice();
    let captionSource = mergedSubs.length ? 'source' : 'none';
    if (mergedSubs.some(isEnglishTrack)) {
      const ranked = await rankEnglishCaptions(mergedSubs, primary.playlistSeconds, 3000);
      mergedSubs = ranked.tracks;
      log('captions source english=' + ranked.english + ' checked=' + ranked.checked +
        ' dead=' + (ranked.deadEnglish || 0) + ' firstInSync=' + !!ranked.firstInSync);
    }
    if (!mergedSubs.some(isEnglishTrack)) {
      const external = await fetchSynthetiqSubs(
        parsed.id,
        parsed.type === 'tv' ? parsed.season || 1 : null,
        parsed.type === 'tv' ? parsed.episode || 1 : null,
        primary.playlistSeconds,
      );
      if (external.length) captionSource = 'shared-service';
      mergedSubs = mergeVideasySubtitles(external, mergedSubs);
    }
    // Cap extreme subtitle lists (some TV eps return 70+ langs) for UI/perf.
    const cappedSubs = Array.isArray(mergedSubs) ? mergedSubs.slice(0, 40) : [];
    // The app prefers a server's own subtitle list over the top-level one.
    entries.forEach(function (entry) {
      if (entry.serverKey === entries[0].serverKey) entry.subtitles = cappedSubs.slice();
    });
    const servers = [];
    const serverKeys = Object.create(null);
    entries.forEach(function (entry) {
      const key = entry.serverKey + JSON.stringify(entry.headers) + JSON.stringify(entry.subtitles);
      if (serverKeys[key]) return;
      serverKeys[key] = true;
      const names = { 'videasy:cdn': 'Videasy CDN', 'videasy:m4uhd': 'Videasy M4UHD',
        lookmovie: 'LookMovie', vidzee: 'Vidzee', 'vidzee-v2': 'Vidzee V2', moviesapi: 'MoviesAPI' };
      servers.push(Object.assign({}, entry, {
        name: names[entry.serverKey] || entry.provider || entry.label,
        lang: wantedLanguage,
        qualities: entries.filter(e => e.serverKey === entry.serverKey && JSON.stringify(e.headers) === JSON.stringify(entry.headers)),
      }));
    });
    // House contract: `streams` is a FLAT label/url pair array (the app and the release gate
    // both read it that way); the rich per-route objects live in `servers` below.
    const flatStreams = [];
    for (let si = 0; si < entries.length; si += 1) {
      const entry = entries[si];
      if (entry && entry.url) flatStreams.push(entry.label || 'Auto', entry.url);
    }
    const out = {
      // House contract: the app's primary path reads a top-level url; without it every
      // resolve looks empty even though the streams array is populated.
      url: primary.url,
      streams: flatStreams,
      servers: servers,
      subtitles: cappedSubs,
      // Provider-specific headers live on each entry, never shared with rivals.
      headers: (primary && primary.headers) || { 'User-Agent': USER_AGENT },
      streamType:
        primary.kind === 'hls' || primary.container === 'hls' ? 'hls' : 'mp4',
      quality: primaryHeight >= 360 ? primaryHeight + 'p' : 'auto',
      defaultQuality: primaryHeight >= 360 ? primaryHeight + 'p' : undefined,
      qualities: entries
        .filter((e) => e.url)
        .map((e) => ({
          label: e.label,
          height: e.height || 0,
          url: e.url,
          headers: e.headers,
          streamType: e.streamType,
        })),
      lang: wantedLanguage,
      source: 'xstream-v1',
      provider: 'lookmovie',
      captionSource: captionSource,
    };

    log(
      'extractStreamUrl primaryPlayable=' +
        primaryPlayable +
        ' best=' +
        (out.quality || 'auto') +
        ' providers=' +
        finalOrder
          .map(function (s) {
            return s.provider;
          })
          .join(',') +
        ' subs=' +
        cappedSubs.length,
    );
    return out;
    } catch (e) {
      log('extractStreamUrl exception: ' + (e && e.message ? e.message : e));
      return { streams: [], subtitles: [] };
    }
  }

  /* -------------------- exports -------------------- */

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;

  // Optional helpers for offline/node tests
  globalThis.__xstream = {
    parseHref,
    encodeHref,
    aesCbcDecryptHex,
    mapTmdbCard,
    parseHtmlCards,
    freshRequestUrl,
    audioLanguageClass,
    playlistAudioTracks,
    audioEvidenceFromTracks,
    playlistMediaUris,
    samplePlaylistMediaUris,
    playlistPointsAtImageSegments,
    classifyHlsSegmentResponse,
    sourceAudioEvidence,
    markAudioLanguageEvidence,
    annotateAudioLanguage,
    filterStreamsForLanguage,
    providerHealthSnapshot,
    fetchSynthetiqSubs,
    rankSearchRows,
    mapLookmovieSubtitles,
    rankEnglishCaptions,
    subtitleCueSpan,
    mediaPlaylistSeconds,
    softProbeHlsSegmentRisk,
    findLookmovieHitFromHtml,
    streamsFromLookmovieAccess,
  };
})();


/* ------------------------------------------------------------------------
 * Backup stream provider (added in 1.3.5-beta.2, updated in 1.3.5-beta.3).
 * The same title is asked of the movy.sx "original audio" servers by its TMDB
 * id when the site's own provider has no validated stream after 6 s (or none
 * at all). The provider code below is the Movy 0.1.0-beta.7 module without its
 * vidrock last-resort provider, isolated: its exports stay in a private object
 * and never replace this module's handlers. Original audio only; a Dub request
 * is never answered with it.
 * ---------------------------------------------------------------------- */
;(function () {
  'use strict';
  var hostResolve = globalThis.extractStreamUrl;
  // Isolated by renaming: the embedded code writes its handlers to a private
  // object, so it can never replace this module's own handlers (some JS
  // engines ignore a shadowed globalThis).
  var backup = (function () {
    var __movyScope = {};
    /**
     * Movy 0.1.0-beta.7 - movies and TV from movy.sx.
     * Catalogue: TMDB (movy.sx uses TMDB ids; db.wecollege.net is the site's own
     * TMDB mirror and is used only when TMDB is unreachable).
     * Streams: the site's "original audio" servers on api.wecollege.net. Every
     * play fetches one short-lived seed, asks servers in small waves, decrypts the
     * answer and probes the stream before returning it.
     * German/French/Hindi/Spanish servers are not used: they are not English dub.
     * beta.7: every probed stream's length is checked against the expected runtime
     * (filler, trailers, wrong cuts and wrong episodes are skipped); dead servers
     * removed and the reliable ones asked first; 1080p is the default quality (4K
     * and Auto stay selectable). Embedded in X-Stream without Movy's vidrock
     * last-resort provider (X-Stream adds no new hosts).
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
        return at >= 0 ? at : 50;
      }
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
      var SEED_COOLDOWN_MS = 120000;
      var metadataCache = {};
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

      function cooldownUntil(response) {
        var value = String(header(response, 'retry-after') || '').trim();
        var delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
        return Date.now() + (isFinite(delay) && delay > 0 ? delay : SEED_COOLDOWN_MS);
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
        var cap = ctx && ctx.catalogue ? 3500 : (stage === 'segment' || stage === 'variant' || stage === 'playlist' ? 6000 : 9000);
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
              var until = cooldownUntil(response);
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
        for (var i = 0; i < urls.length; i += 1) {
          if (!active(ctx)) break;
          var mirror = urls[i].indexOf(TMDB_MIRROR) === 0;
          // The first host gets one retry on a 5xx/network failure; the second is the fallback.
          var res = await (i === 0 ? requestRetry : request)(urls[i], mirror ? apiHeaders() : { Accept: 'application/json' }, ctx, 'metadata');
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
            return res.json;
          }
          last = res.ok ? failure('invalid_json', 'metadata', res.status) : res;
        }
        var error = new Error('Metadata is unavailable.');
        error.result = last;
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
          if (limited) seedRetryAt = Math.max(seedRetryAt, hostRetryAt['api.wecollege.net'] || Date.now() + SEED_COOLDOWN_MS);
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
        return reason ? { ok: false, reason: reason } : { ok: true, seconds: seconds, maxHeight: maxHeight };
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
          menu.push(item);
        }
        add({ label: row.label || 'Auto', height: row.height || 0, url: row.url, streamType: row.streamType });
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
        return {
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
          lengthMinutes: primary.minutes || null,
          diagnostics: ctx ? ctx.diagnostics : [],
        };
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
            ? '/search/multi?query=' + encodeURIComponent(q) + '&include_adult=false&page=' + p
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
          try {
            var data = await tmdb(feed.path + '?page=1', ctx);
            var items = (data.results || []).map(function (r) { return mapItem(r, feed.type); }).filter(Boolean);
            return { id: id, title: feed.title, style: feed.style || 'poster',
              items: feed.style === 'hero' ? items.slice(0, 8) : items };
          } catch (_) { return null; }
        }, ctx);
        return { sections: sections.filter(function (s) { return s && s.items.length; }) };
        }, 12000);
      }

      async function discoveryFeed(feedId, page) {
        var p = Math.max(1, Number(page) || 1);
        var feed = FEEDS[feedId] || FEEDS['movy-trending'];
        return catalogueOperation(async function (ctx) {
          var data = await tmdb(feed.path + '?page=' + p, ctx);
          var items = (data.results || []).map(function (r) { return mapItem(r, feed.type); }).filter(Boolean);
          return { feedId: feedId || 'movy-trending', page: p, items: items, hasMore: items.length >= 18 };
        }, 10000);
      }

      __movyScope.searchResults = searchResults;
      __movyScope.extractDetails = extractDetails;
      __movyScope.extractEpisodes = extractEpisodes;
      __movyScope.extractStreamUrl = extractStreamUrl;
      __movyScope.discoveryHome = discoveryHome;
      __movyScope.discoveryFeed = discoveryFeed;
    })();
    return __movyScope;
  })();

  function toRef(href) { var p = globalThis.__xstream && globalThis.__xstream.parseHref(href); if (!p) return null; if (p.type === 'tv') { p.season = p.season || 1; p.episode = p.episode || 1; } return p; }
  function playable(r) {
    return !!(r && (r.url || (Array.isArray(r.streams) && r.streams.some(function (s) { return s && (typeof s === 'string' || s.url); }))));
  }
  function defaultHeight(r) {
    var m = String((r && (r.defaultQuality || r.quality)) || '').match(/(\d{3,4})p/i);
    if (m) return Number(m[1]);
    var best = 0;
    ((r && r.streams) || []).forEach(function (s) { if (s && typeof s === 'object' && Number(s.height) > best && Number(s.height) <= 1080) best = Number(s.height); });
    return best;
  }
  function hasEnglish(list) {
    return (Array.isArray(list) ? list : []).some(function (t) {
      var code = String((t && (t.lang || t.language || t.srclang)) || '').toLowerCase();
      return /^en(?:$|[-_])/.test(code) || code === 'eng' || /\benglish\b/i.test(String((t && t.label) || ''));
    });
  }
  function labelBackup(alt) {
    alt.source = 'X-Stream backup (movy.sx original audio)';
    (alt.streams || []).forEach(function (s) { if (s && typeof s === 'object') s.title = 'Backup · ' + (s.title || s.label || s.server || 'Original audio'); });
    (alt.servers || []).forEach(function (s) { if (s && typeof s === 'object' && !/^Backup · /.test(String(s.name || ''))) { s.name = 'Backup · ' + (s.name || 'Original audio'); s.label = s.name; } });
    return alt;
  }
  // The app's JS engine has setTimeout but no clearTimeout. Calling it unguarded threw
  // inside finish(), so a found stream was never handed back (60 s timeout in the app).
  function stopTimer(t) { if (typeof clearTimeout === 'function') clearTimeout(t); }
  function withTimeout(promise, ms, fallback) {
    var timer;
    return Promise.race([promise, new Promise(function (resolve) { timer = setTimeout(function () { resolve(fallback); }, ms); })])
      .then(function (v) { stopTimer(timer); return v; }, function () { stopTimer(timer); return fallback; });
  }

  // beta.3 start-up race. The site's own provider (LookMovie) gets up to ~20 s;
  // the backup starts in parallel after 6 s (or at once if the site answers
  // nothing earlier). The first validated answer wins; if the other one lands
  // within 2 s, the higher default quality wins. Everything is bounded at 34 s
  // (the app waits 60 s). Before, the backup only started after the site path
  // had given up (p90 ~20 s in the 2026-12-18 audit).
  var BACKUP_AFTER_MS = 6000;
  var CLOSE_MS = 2000;
  // A first answer without English captions waits this long for the other.
  var NO_CAPTIONS_WAIT_MS = 4000;
  var TOTAL_MS = 34000;

  globalThis.extractStreamUrl = function (href, lang, bypassCache) {
    var want = String(lang || 'sub').toLowerCase();
    var ref = toRef(href);
    var canBackup = !!(ref && want !== 'dub' && !(ref.type === 'tv' && (!ref.season || !ref.episode)));
    var key = ref ? ref.type + ':' + ref.id + (ref.type === 'tv' ? ':' + ref.season + ':' + ref.episode : '') : '';
    var t0 = Date.now();
    var host = { state: 'pending', value: null, error: null, ms: null };
    var alt = { state: 'idle', value: null, ms: null, startedMs: null };
    var timers = [];
    var closing = false;
    var delivering = false;
    var done = false;

    return new Promise(function (resolveOut, rejectOut) {
      function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
      function finish(result, error) {
        if (done) return;
        done = true;
        timers.forEach(stopTimer);
        if (error && !result) return rejectOut(error);
        resolveOut(result);
      }
      function startBackup() {
        if (!canBackup || alt.state !== 'idle' || done) return;
        alt.state = 'pending';
        alt.startedMs = Date.now() - t0;
        Promise.resolve()
          .then(function () { return backup.extractStreamUrl(key, 'sub'); })
          .then(function (value) { alt.value = value; }, function () { alt.value = null; })
          .then(function () { alt.state = 'done'; alt.ms = Date.now() - t0; decide(); });
      }
      function attachOther(winner, other, otherIsBackup) {
        if (other.state !== 'done' || !playable(other.value)) return winner;
        var extra = otherIsBackup ? labelBackup(other.value).servers : other.value.servers;
        if (Array.isArray(extra) && extra.length) {
          // Servers only: the app picks its default from streams/qualities, so
          // the other provider stays a manual choice.
          winner.servers = (Array.isArray(winner.servers) ? winner.servers : []).concat(extra);
        }
        return winner;
      }
      async function deliver(fromBackup) {
        if (delivering || done) return;
        delivering = true;
        var winner = fromBackup ? alt.value : host.value;
        try {
        if (fromBackup) {
          winner = labelBackup(alt.value);
          attachOther(winner, host, false);
          if (!hasEnglish(winner.subtitles)) {
            // The backup's servers carried no English track: last resort.
            var fetchShared = globalThis.__xstream && globalThis.__xstream.fetchSynthetiqSubs;
            var extra = fetchShared ? await withTimeout(fetchShared(ref.id, ref.type === 'tv' ? ref.season : null, ref.type === 'tv' ? ref.episode : null, (Number(winner.lengthMinutes) || 0) * 60), 6000, []) : [];
            if (extra && extra.length) {
              winner.subtitles = extra.concat(winner.subtitles || []);
              (winner.servers || []).forEach(function (s) { if (s && !hasEnglish(s.subtitles)) s.subtitles = extra.concat(s.subtitles || []); });
              winner.captionSource = 'shared-service';
            }
          }
        } else {
          winner = host.value;
          attachOther(winner, alt, true);
        }
        winner.timing = { hostMs: host.ms, backupStartedMs: alt.startedMs, backupMs: alt.ms, totalMs: Date.now() - t0 };
        } catch (_) {}
        finish(winner);
      }
      function decide(final) {
        if (done || delivering) return;
        var hostOk = host.state === 'done' && playable(host.value);
        var altOk = alt.state === 'done' && playable(alt.value);
        if (hostOk && altOk) {
          // Both validated: the one with English captions (the app auto-picks
          // the first English track), then the higher default quality, then
          // the first to answer.
          var he = hasEnglish(host.value.subtitles), ae = hasEnglish(alt.value.subtitles);
          if (he !== ae) return deliver(ae);
          var hh = defaultHeight(host.value), ah = defaultHeight(alt.value);
          return deliver(ah > hh || (ah === hh && alt.ms < host.ms));
        }
        if (hostOk || altOk) {
          var other = hostOk ? alt : host;
          var first = hostOk ? host.value : alt.value;
          // Nothing better to wait for once a 1080p default with English
          // captions is ready; without captions the other gets a little longer.
          var firstHeight = defaultHeight(first);
          var firstEnglish = hasEnglish(first.subtitles);
          if (other.state === 'pending' && !final && (firstHeight < 1080 || !firstEnglish)) {
            if (!closing) { closing = true; later(function () { decide(true); }, firstEnglish ? CLOSE_MS : NO_CAPTIONS_WAIT_MS); }
            return;
          }
          return deliver(altOk);
        }
        if (host.state === 'done') startBackup();
        var settled = host.state === 'done' && (alt.state === 'done' || !canBackup);
        if (settled || final === 'total') {
          if (host.value && typeof host.value === 'object') return finish(host.value);
          if (alt.value && typeof alt.value === 'object') return finish(labelBackup(alt.value));
          return finish(host.error ? null : { streams: [], subtitles: [] }, host.error);
        }
      }

      later(startBackup, BACKUP_AFTER_MS);
      later(function () { decide('total'); }, TOTAL_MS);
      Promise.resolve()
        .then(function () { return hostResolve(href, lang, bypassCache); })
        .then(function (value) {
          if (typeof value === 'string') { try { value = JSON.parse(value); } catch (_) { value = { url: value }; } }
          host.value = value;
        }, function (e) { host.error = e; })
        .then(function () { host.state = 'done'; host.ms = Date.now() - t0; decide(); });
    });
  };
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

  /* ---- shared title matcher (max-modules) ---- */
  function __normTitle(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(the|a|an)\b/g, '').replace(/\s+/g, ' ').trim();
  }
  function __titleMatch(candidate, expected, expectedYear, expectedType) {
    if (!candidate || !expected) return false;
    const cn = __normTitle(candidate.title || candidate.name || '');
    const en = __normTitle(expected);
    if (!cn) return false;
    if (cn !== en) {
      const ct = cn.split(' '); const et = en.split(' ');
      const allExpectedPresent = et.every(function (t) { return ct.indexOf(t) >= 0; });
      if (!allExpectedPresent) {
        const inter = ct.filter(function (t) { return et.indexOf(t) >= 0; }).length;
        const sim = inter / Math.max(et.length, 1);
        if (sim < 0.9) return false;
      }
      // reject candidates with too many extra tokens (different version/season)
      if (ct.length > et.length + 1) return false;
    }
    if (expectedType && candidate.type && String(candidate.type).toLowerCase() !== String(expectedType).toLowerCase()) return false;
    if (expectedYear && candidate.year) {
      const dy = Math.abs(Number(candidate.year) - Number(expectedYear));
      if (dy > 1) return false;
    }
    return true;
  }


  // Wrap searchResults: filter wrong titles, sort exact-first, fill missing posters/year/type.
  if (typeof globalThis.searchResults === 'function') {
    var __origSearchResults = globalThis.searchResults;
    var __tmdbKey = 'e1a8efff4415028c5c266b3fcd50db6e';
    var __tmdbCache = {};
    async function __tmdbPoster(title, year, type) {
      title = String(title || '').trim();
      if (!title) return '';
      var cacheKey = title + '|' + (year || '') + '|' + (type || '');
      if (Object.prototype.hasOwnProperty.call(__tmdbCache, cacheKey)) return __tmdbCache[cacheKey];
      var result = '';
      try {
        var url = 'https://api.themoviedb.org/3/search/multi?api_key=' + __tmdbKey + '&query=' + encodeURIComponent(title) + '&include_adult=false&page=1';
        var res;
        if (typeof fetchv2 === 'function') res = await fetchv2(url, { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' }, 'GET', null);
        else if (typeof fetch === 'function') res = await fetch(url);
        if (res) {
          var text = '';
          if (typeof res.text === 'function') { try { text = await res.text(); } catch (_) {} }
          else if (typeof res.body === 'string') text = res.body;
          var data = null;
          try { data = JSON.parse(text); } catch (_) { try { data = res.json; } catch (__) {} }
          var rows = (data && Array.isArray(data.results)) ? data.results : [];
          var best = null;
          rows.forEach(function (r) {
            if (!r || !r.poster_path) return;
            var rt = String(r.title || r.name || '').trim();
            if (__normTitle(rt) !== __normTitle(title)) return;
            var ry = String(r.release_date || r.first_air_date || '').slice(0, 4);
            if (year && ry && Math.abs(Number(ry) - Number(year)) > 1) return;
            if (!best) best = r;
          });
          if (!best) {
            for (var i = 0; i < rows.length; i += 1) {
              if (rows[i] && rows[i].poster_path) { best = rows[i]; break; }
            }
          }
          if (best && best.poster_path) result = 'https://image.tmdb.org/t/p/w500' + best.poster_path;
        }
      } catch (_) { result = ''; }
      __tmdbCache[cacheKey] = result;
      return result;
    }
    globalThis.searchResults = async function (q) {
      var r = await __origSearchResults.apply(this, arguments);
      if (!Array.isArray(r)) return r;
      if (q) r = r.filter(function (it) { return __titleMatch(it, q); });
      var qNorm = __normTitle(String(q || '').replace(/\s*\(\d{4}\)\s*$/, ''));
      var qYearMatch = String(q || '').match(/\((\d{4})\)/);
      var qYear = qYearMatch ? qYearMatch[1] : '';
      r.sort(function (a, b) {
        var aExact = __normTitle(String((a && (a.title || a.name)) || '').replace(/\s*\(\d{4}\)\s*$/, '')) === qNorm ? 0 : 1;
        var bExact = __normTitle(String((b && (b.title || b.name)) || '').replace(/\s*\(\d{4}\)\s*$/, '')) === qNorm ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        if (qYear) {
          var ay = Math.abs(Number((a && a.year) || 0) - Number(qYear));
          var by = Math.abs(Number((b && b.year) || 0) - Number(qYear));
          if (ay !== by) return ay - by;
        }
        return 0;
      });
      for (var i = 0; i < r.length; i += 1) {
        var it = r[i];
        if (!it) continue;
        if (it.image == null) it.image = '';
        if (it.poster == null) it.poster = '';
        if (it.year == null) it.year = '';
        if (it.type == null) it.type = it.mediaType || 'movie';
        if (it.mediaType == null) it.mediaType = it.type || 'movie';
        if (!it.poster || !it.image) {
          var t = String(it.title || it.name || '').replace(/\s*\(\d{4}\)\s*$/, '').trim();
          var y = it.year || '';
          var ty = it.type || '';
          var p = await __tmdbPoster(t, y, ty);
          if (p) { it.poster = p; it.image = p; }
        }
        if (!it.image && it.poster) it.image = it.poster;
        if (!it.poster && it.image) it.poster = it.image;
      }
      return r;
    };
  }

})();
