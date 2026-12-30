/**
 * Plex Free 1.0.0 - free movies and TV from Plex on-demand (watch.plex.tv).
 * An anonymous Plex account token (POST plex.tv/api/v2/users/anonymous) opens
 * the free catalogue: search, metadata, seasons/episodes and the HLS master.
 * Every variant of a clear master is returned with its real resolution and
 * bandwidth (for example 720p, 540p, 480p, 360p). The master needs the token
 * header; the variant playlists and segments on vod-content.plexvideos.com are
 * open. DRM-protected titles (Widevine) cannot play here and say so.
 */
(function () {
  'use strict';

  var MODULE = 'Plex Free';
  var SITE = 'https://watch.plex.tv';
  var PLEX_TV = 'https://plex.tv/api/v2';
  var DISCOVER = 'https://discover.provider.plex.tv';
  var VOD = 'https://vod.provider.plex.tv';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  var PRODUCT = 'Plex Web';
  var VERSION = '4.145.1';

  function log(msg) {
    try { console.log('[' + MODULE + '] ' + String(msg || '')); } catch (_) {}
  }
  function clean(value) {
    return String(value == null ? '' : value).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function enc(value) { return encodeURIComponent(String(value == null ? '' : value)); }
  function qs(obj) {
    return Object.keys(obj).filter(function (k) { return obj[k] !== undefined && obj[k] !== null; })
      .map(function (k) { return enc(k) + '=' + enc(obj[k]); }).join('&');
  }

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

  // ---- anonymous account --------------------------------------------------

  var clientId = '';
  function getClientId() {
    if (clientId) return clientId;
    var hex = '';
    try {
      if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
        var arr = new Uint8Array(16);
        crypto.getRandomValues(arr);
        for (var i = 0; i < arr.length; i += 1) hex += (arr[i] < 16 ? '0' : '') + arr[i].toString(16);
      }
    } catch (_) {}
    if (hex.length !== 32) {
      hex = '';
      for (var j = 0; j < 32; j += 1) hex += Math.floor(Math.random() * 16).toString(16);
    }
    clientId = hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
    return clientId;
  }

  function baseHeaders() {
    return {
      Accept: 'application/json',
      'X-Plex-Client-Identifier': getClientId(),
      'X-Plex-Product': PRODUCT,
      'X-Plex-Version': VERSION,
      'X-Plex-Platform': 'Chrome',
      'X-Plex-Platform-Version': '131.0',
      'X-Plex-Device': 'Linux',
      'X-Plex-Device-Name': 'Chrome',
      'X-Plex-Language': 'en',
      'User-Agent': UA
    };
  }

  var tokenCache = '';
  async function getToken(fresh) {
    if (!fresh && tokenCache) return tokenCache;
    var res = await request(PLEX_TV + '/users/anonymous', baseHeaders(), 'POST', null, 15000);
    if (!res.ok) throw new Error(MODULE + ': Plex did not issue an anonymous token (HTTP ' + res.status + ').');
    var json = null;
    try { json = JSON.parse(res.text); } catch (_) {}
    if (!json || !json.authToken) throw new Error(MODULE + ': Plex returned no anonymous token.');
    tokenCache = String(json.authToken);
    return tokenCache;
  }

  function apiHeaders(token) {
    var h = baseHeaders();
    h['X-Plex-Token'] = token;
    return h;
  }

  async function plexGet(url, timeoutMs) {
    var token = await getToken(false);
    var res = await request(url, apiHeaders(token), 'GET', null, timeoutMs || 15000);
    if (res.status === 401) {
      token = await getToken(true);
      res = await request(url, apiHeaders(token), 'GET', null, timeoutMs || 15000);
    }
    if (res.status === 451) {
      var err = new Error('Plex blocks this title from data-centre or VPN addresses (HTTP 451).');
      err.code = 'blocked_451';
      throw err;
    }
    if (!res.ok) throw new Error(MODULE + ': Plex answered HTTP ' + res.status);
    var json = null;
    try { json = JSON.parse(res.text); } catch (_) { throw new Error(MODULE + ': Plex returned invalid JSON.'); }
    return (json && json.MediaContainer) || {};
  }

  // ---- hrefs and mapping --------------------------------------------------

  function href(type, ratingKey) { return SITE + '/' + (type === 'tv' ? 'show' : 'movie') + '/' + ratingKey; }

  function parseHref(value) {
    var raw = String(value || '').trim();
    var m = raw.match(/^plex:(episode|movie|show|tv):([A-Za-z0-9]+)$/i);
    if (!m) m = raw.match(/^(?:https?:\/\/)?(?:www\.)?watch\.plex\.tv\/(movie|show|tv)\/([A-Za-z0-9]+)(?:\/.*)?$/i);
    if (!m) return null;
    var kind = m[1].toLowerCase();
    var type = kind === 'movie' ? 'movie' : (kind === 'episode' ? 'episode' : 'show');
    return { type: type, id: String(m[2]) };
  }

  function absImage(path) {
    var p = String(path || '');
    if (!p) return '';
    if (/^https?:\/\//i.test(p)) return p;
    if (p.charAt(0) === '/') return DISCOVER + p;
    return '';
  }

  function mapItem(m) {
    if (!m || !m.ratingKey) return null;
    var kind = String(m.type || '').toLowerCase();
    if (kind !== 'movie' && kind !== 'show') return null;
    var type = kind === 'show' ? 'tv' : 'movie';
    var title = clean(m.title);
    if (!title) return null;
    var year = m.year ? String(m.year) : '';
    var poster = absImage(m.thumb) || absImage(m.art);
    return {
      id: href(type, m.ratingKey),
      href: href(type, m.ratingKey),
      title: title + (year ? ' (' + year + ')' : ''),
      image: poster,
      poster: poster,
      backdrop: absImage(m.art) || poster,
      type: type,
      mediaType: type,
      year: year || undefined
    };
  }

  // ---- catalogue ----------------------------------------------------------

  async function searchResults(query) {
    var q = clean(query);
    if (!q) return [];
    var direct = parseHref(q);
    if (direct) {
      try {
        var row = (await plexGet(VOD + '/library/metadata/' + enc(direct.id), 12000)).Metadata;
        var one = row && row[0] ? mapItem(row[0]) : null;
        return one ? [one] : [];
      } catch (_) { return []; }
    }
    var url = DISCOVER + '/library/search?' + qs({
      query: q, searchTypes: 'movies,tv', searchProviders: 'discover,plexAVOD',
      includeMetadata: 1, limit: 50
    });
    var mc = await plexGet(url, 18000);
    var out = [], seen = {};
    (mc.SearchResults || []).forEach(function (section) {
      (section.SearchResult || []).forEach(function (r) {
        var m = r && r.Metadata;
        if (!m || !m.ratingKey || seen[m.ratingKey]) return;
        seen[m.ratingKey] = true;
        var item = mapItem(m);
        if (item) out.push(item);
      });
    });
    return out.slice(0, 40);
  }

  async function extractDetails(urlOrId) {
    var ref = parseHref(urlOrId);
    if (!ref) return { title: 'Unavailable', description: 'Select an exact Plex entry.' };
    var row = (await plexGet(VOD + '/library/metadata/' + enc(ref.id), 15000)).Metadata;
    var m = row && row[0];
    if (!m) return { title: 'Unavailable', description: 'This title is no longer on Plex.' };
    var type = String(m.type) === 'show' ? 'tv' : (String(m.type) === 'episode' ? 'tv' : 'movie');
    var item = mapItem(Object.assign({}, m, { type: type === 'tv' ? 'show' : 'movie' })) ||
      { title: clean(m.title) || 'Unavailable', description: '' };
    if (ref.type === 'episode' || String(m.type) === 'episode') {
      item.title = clean(m.grandparentTitle || m.title) || item.title;
    }
    var desc = clean(m.summary);
    item.description = desc;
    item.synopsis = desc;
    item.genres = (m.Genre || []).map(function (g) { return g && g.tag; }).filter(Boolean);
    item.status = 'Free on Plex';
    item.airdate = clean(m.originallyAvailableAt || '');
    if (m.duration) item.runtime = Math.round(Number(m.duration) / 60000);
    if (m.contentRating) item.rating = clean(m.contentRating);
    if (m.studio) item.studio = clean(m.studio);
    return item;
  }

  async function airdateOf(rk) {
    try {
      var row = (await plexGet(VOD + '/library/metadata/' + enc(rk), 12000)).Metadata;
      return row && row[0] ? clean(row[0].originallyAvailableAt || '') : '';
    } catch (_) { return ''; }
  }

  async function extractEpisodes(seriesId) {
    var ref = parseHref(seriesId);
    if (!ref) return [];
    if (ref.type === 'movie') {
      return [{ id: href('movie', ref.id), href: href('movie', ref.id), number: 1, episodeNumber: 1, title: 'Movie' }];
    }
    var seasons = ((await plexGet(VOD + '/library/metadata/' + enc(ref.id) + '/children?' + qs({ 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 100 }), 15000)).Metadata) || [];
    var out = [];
    var list = seasons.filter(function (s) { return s && String(s.type) === 'season'; }).slice(0, 6);
    for (var i = 0; i < list.length; i += 1) {
      var seasonNo = Number(list[i].index) || (i + 1);
      try {
        var eps = ((await plexGet(VOD + '/library/metadata/' + enc(list[i].ratingKey) + '/children?' + qs({ 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 100 }), 15000)).Metadata) || [];
        eps.forEach(function (ep) {
          if (!ep || !ep.ratingKey) return;
          var n = Number(ep.index) || 0;
          if (!n) return;
          out.push({
            id: href('tv', ep.ratingKey), href: href('tv', ep.ratingKey),
            season: Number(ep.parentIndex) || seasonNo, number: n, episodeNumber: n,
            title: clean(ep.title) || ('Episode ' + n),
            description: clean(ep.summary),
            image: absImage(ep.thumb) || undefined,
            duration: ep.duration ? Math.round(Number(ep.duration) / 60000) : undefined
          });
        });
      } catch (e) { log('season ' + seasonNo + ': ' + (e && e.message)); }
      if (out.length >= 400) break;
    }
    return out.sort(function (a, b) { return a.season - b.season || a.number - b.number; }).slice(0, 500);
  }

  // ---- streams ------------------------------------------------------------

  function attributes(line) {
    var out = {};
    var pattern = /([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g;
    var match;
    while ((match = pattern.exec(line))) out[match[1]] = match[2] == null ? match[3] : match[2];
    return out;
  }

  function parseMaster(text, baseUrl) {
    var lines = String(text || '').split(/\r?\n/), variants = [], subtitles = [];
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      if (line.indexOf('#EXT-X-MEDIA:') === 0 && /TYPE=SUBTITLES/i.test(line)) {
        var ma = attributes(line);
        var uri = String(ma.URI || '');
        var real = '';
        var um = uri.match(/[?&]url=([^&]+)/i);
        if (um) { try { real = decodeURIComponent(um[1]); } catch (_) { real = ''; } }
        if (real && /^https?:\/\//i.test(real)) {
          var lang = String(ma.LANGUAGE || 'en').toLowerCase();
          subtitles.push({ url: real, lang: lang, label: clean(ma.NAME || '') || (lang === 'en' ? 'English' : lang), kind: 'subtitles', format: /\.vtt$/i.test(real) ? 'vtt' : undefined });
        }
        continue;
      }
      if (line.indexOf('#EXT-X-STREAM-INF') !== 0) continue;
      var attrs = attributes(line), next = '';
      for (var j = i + 1; j < lines.length; j += 1) {
        var t = lines[j].trim();
        if (!t) continue;
        if (t.charAt(0) === '#') break;
        next = t;
        break;
      }
      if (!next) continue;
      var size = String(attrs.RESOLUTION || '').split('x');
      var url = next;
      if (!/^https?:\/\//i.test(url)) {
        if (url.indexOf('//') === 0) url = 'https:' + url;
        else if (url.charAt(0) === '/') url = (String(baseUrl).match(/^https?:\/\/[^/]+/) || [''])[0] + url;
        else url = String(baseUrl).replace(/[^/]*$/, '') + url;
      }
      variants.push({
        url: url, height: Number(size[1]) || 0, width: Number(size[0]) || 0,
        bandwidth: Number(attrs['AVERAGE-BANDWIDTH'] || attrs.BANDWIDTH) || 0,
        codecs: attrs.CODECS || ''
      });
    }
    return { variants: variants, subtitles: subtitles };
  }

  async function extractStreamUrl(episodeHref) {
    var ref = parseHref(episodeHref);
    if (!ref) return { streams: [], subtitles: [], error: { message: 'Invalid Plex link.' } };
    var row = (await plexGet(VOD + '/library/metadata/' + enc(ref.id) + '?includeMarkers=1', 15000)).Metadata;
    var item = row && row[0];
    if (!item) return { streams: [], subtitles: [], error: { message: 'This title is no longer on Plex.' } };
    var medias = item.Media || [];
    var clear = medias.filter(function (m) { return m && (m.drm === false || m.drm === 0 || m.drm === undefined) && String(m.protocol) === 'hls' && m.Part && m.Part[0] && m.Part[0].key; });
    if (!clear.length) {
      var onlyDrm = medias.some(function (m) { return m && m.drm; });
      return {
        streams: [], subtitles: [],
        error: {
          code: onlyDrm ? 'drm_protected' : 'no_stream',
          message: onlyDrm
            ? 'This title is DRM-protected (Widevine) on Plex and cannot play in this module. Try another title.'
            : 'Plex lists no playable stream for this title.'
        }
      };
    }
    // Prefer the clear MEDIA rendition that matches the title's best resolution.
    clear.sort(function (a, b) { return (Number(b.videoResolution) || 0) - (Number(a.videoResolution) || 0); });
    var picked = clear[0];
    var key = String(picked.Part[0].key);
    var masterUrl = /^https?:\/\//i.test(key) ? key : VOD + key;
    var token = await getToken(false);
    var hdrs = apiHeaders(token);
    hdrs.Accept = '*/*';
    var res = await request(masterUrl, hdrs, 'GET', null, 15000);
    if (res.status === 401) {
      token = await getToken(true);
      hdrs = apiHeaders(token);
      hdrs.Accept = '*/*';
      res = await request(masterUrl, hdrs, 'GET', null, 15000);
    }
    if (res.status === 451 || (res.status === 404 && /no active order/i.test(res.text))) {
      return { streams: [], subtitles: [], error: { code: 'blocked', message: res.status === 451 ? 'Plex blocks this title from data-centre or VPN addresses (HTTP 451).' : 'This title is a Plex store (rental) title, not free.' } };
    }
    if (!res.ok || res.text.indexOf('#EXTM3U') < 0) {
      return { streams: [], subtitles: [], error: { message: 'Plex stream playlist did not load (HTTP ' + res.status + ').' } };
    }
    var parsed = parseMaster(res.text, masterUrl);
    var entries = [], seen = {};
    parsed.variants.forEach(function (v) {
      if (!v.url || !v.height) return;
      var kbps = v.bandwidth ? Math.round(v.bandwidth / 1000) : 0;
      var label = v.height + 'p' + (kbps ? ' \u00b7 ' + kbps + ' kbps' : '');
      var k = v.height + '|' + v.bandwidth + '|' + v.url;
      if (seen[k]) return;
      seen[k] = true;
      entries.push({
        url: v.url, type: 'hls', streamType: 'hls', quality: label, label: label,
        height: v.height, width: v.width || undefined, bandwidth: v.bandwidth || undefined,
        headers: hdrs, requiresHeaders: true, lang: 'en'
      });
    });
    if (!entries.length) {
      return { streams: [], subtitles: [], error: { message: 'Plex master playlist listed no variants.' } };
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
      subtitles: parsed.subtitles,
      lang: 'en',
      provider: 'plexfree'
    };
  }

  // ---- discovery ----------------------------------------------------------

  var hubKeys = {};

  function hubId(key) {
    return String(key || '').split('/').filter(Boolean).pop() || 'hubs';
  }

  async function hubItems(key, start, size) {
    var mc = await plexGet(VOD + key + '?' + qs({ 'X-Plex-Container-Start': start || 0, 'X-Plex-Container-Size': size || 20 }), 15000);
    var items = (mc.Metadata || []).map(mapItem).filter(Boolean);
    var total = Number(mc.totalSize || mc.size || 0);
    return { items: items, total: total };
  }

  async function discoveryHome() {
    var mc = await plexGet(VOD + '/hubs', 15000);
    var hubs = (mc.Hub || []).filter(function (h) { return h && h.key && String(h.key).indexOf('/hubs/sections/') === 0; }).slice(0, 6);
    var sections = [];
    for (var i = 0; i < hubs.length; i += 1) {
      try {
        var id = hubId(hubs[i].key);
        var data = await hubItems(hubs[i].key, 0, 20);
        if (!data.items.length) continue;
        hubKeys[id] = hubs[i].key;
        sections.push({ id: id, title: clean(hubs[i].title) || id, style: 'poster', items: data.items });
      } catch (e) { log('hub ' + hubs[i].key + ': ' + (e && e.message)); }
    }
    return { sections: sections };
  }

  async function discoveryFeed(feedId, page) {
    var id = String(feedId || '').trim() || 'trending';
    var p = Math.max(1, Number(page) || 1);
    var key = String(id).indexOf('/hubs/') === 0 ? id : (hubKeys[id] || ('/hubs/sections/movies/' + id));
    var start = (p - 1) * 20;
    var data = await hubItems(key, start, 20);
    return { feedId: id, page: p, items: data.items, hasMore: data.items.length >= 20 && (data.total ? start + data.items.length < data.total : true) };
  }

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;
})();
