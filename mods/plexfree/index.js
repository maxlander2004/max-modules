/**
 * Plex Free 1.0.0 - free movies and TV from Plex on-demand (watch.plex.tv).
 * An anonymous Plex account token (POST plex.tv/api/v2/users/anonymous) opens
 * the free catalogue: search, metadata, seasons/episodes and the HLS master.
 * Every variant of a clear master is returned with its real resolution and
 * bandwidth (for example 720p, 540p, 480p, 360p). The master needs the token
 * header; the variant playlists and segments on vod-content.plexvideos.com are
 * open. DRM-protected titles (Widevine) cannot play here and say so.
 *
 * Token policy: a fresh anonymous token is minted for every top-level call
 * (searchResults, extractDetails, extractEpisodes, extractStreamUrl,
 * discoveryHome, discoveryFeed). Nothing is cached between calls, and any
 * 401/403 on a request triggers one re-mint and retry. The master URL also
 * carries the token as a query parameter so playback survives even when the
 * host drops custom headers.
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

  // ---- anonymous account (fresh per call) ---------------------------------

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

  var currentToken = '';
  async function mintToken() {
    var res = await request(PLEX_TV + '/users/anonymous', baseHeaders(), 'POST', null, 15000);
    if (res.status === 451) {
      var e = new Error('Plex blocks this network (HTTP 451). Try mobile data or another network.');
      e.code = 'blocked_451';
      throw e;
    }
    if (!res.ok) throw new Error(MODULE + ': Plex did not issue an anonymous token (HTTP ' + res.status + ').');
    var json = null;
    try { json = JSON.parse(res.text); } catch (_) {}
    if (!json || !json.authToken) throw new Error(MODULE + ': Plex returned no anonymous token.');
    currentToken = String(json.authToken);
    return currentToken;
  }

  function apiHeaders(token) {
    var h = baseHeaders();
    h['X-Plex-Token'] = token || currentToken;
    return h;
  }

  function blockedError() {
    var e = new Error('Plex does not offer this here (HTTP 451). Try mobile data or another network.');
    e.code = 'blocked_451';
    return e;
  }

  async function plexGet(url, timeoutMs) {
    if (!currentToken) await mintToken();
    var token = currentToken;
    var res = await request(url, apiHeaders(token), 'GET', null, timeoutMs || 15000);
    if (res.status === 401 || res.status === 403) {
      try { await mintToken(); } catch (_) {}
      token = currentToken;
      res = await request(url, apiHeaders(token), 'GET', null, timeoutMs || 15000);
    }
    if (res.status === 451) throw blockedError();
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

  // ---- helpers ------------------------------------------------------------

  async function fetchChildren(ratingKey) {
    var out = [], start = 0, size = 200;
    while (true) {
      var mc = await plexGet(VOD + '/library/metadata/' + enc(ratingKey) + '/children?' + qs({ 'X-Plex-Container-Start': start, 'X-Plex-Container-Size': size }), 15000);
      var meta = (mc && mc.Metadata) || [];
      out = out.concat(meta);
      var total = Number((mc && (mc.totalSize || mc.size)) || 0);
      start += meta.length;
      if (!meta.length || (total && start >= total) || meta.length < size) break;
      if (out.length >= 2000) break;
    }
    return out;
  }

  // ---- catalogue ----------------------------------------------------------

  async function searchResults(query) {
    await mintToken();
    var q = clean(query);
    var direct = parseHref(q);
    if (direct) {
      try {
        var row = (await plexGet(VOD + '/library/metadata/' + enc(direct.id), 12000)).Metadata;
        var one = row && row[0] ? mapItem(row[0]) : null;
        return one ? [one] : [];
      } catch (e) {
        if (e && e.code === 'blocked_451') throw e;
        return [];
      }
    }
    if (!q) return [];
    var url = DISCOVER + '/library/search?' + qs({
      query: q, searchTypes: 'movies,tv', searchProviders: 'discover',
      includeMetadata: 1, limit: 50
    });
    var mc = await plexGet(url, 18000);
    var candidates = [];
    (mc.SearchResults || []).forEach(function (section) {
      (section.SearchResult || []).forEach(function (r) {
        var m = r && r.Metadata;
        if (!m || !m.ratingKey) return;
        if (candidates.some(function (c) { return c.ratingKey === m.ratingKey; })) return;
        candidates.push(m);
      });
    });
    // Rank exact / prefix / contains matches first.
    var norm = function (s) { return clean(s).toLowerCase().replace(/[^a-z0-9]/g, ''); };
    var qn = norm(q);
    function score(m) {
      var t = norm(m.title);
      if (t === qn) return 0;
      if (t.indexOf(qn) === 0) return 1;
      if (t.indexOf(qn) >= 0) return 2;
      return 3;
    }
    candidates.sort(function (a, b) { return score(a) - score(b); });

    var out = [], seen = {}, checked = 0;
    for (var i = 0; i < candidates.length && out.length < 20 && checked < 30; i += 10) {
      var batch = candidates.slice(i, i + 10);
      var results = await Promise.all(batch.map(async function (m) {
        checked += 1;
        try {
          var r = await plexGet(VOD + '/library/metadata/' + enc(m.ratingKey), 12000);
          var row = r && r.Metadata && r.Metadata[0];
          if (!row) return null;
          return mapItem(row);
        } catch (e) {
          if (e && e.code === 'blocked_451') throw e;
          return null;
        }
      }));
      for (var j = 0; j < results.length; j += 1) {
        var item = results[j];
        if (!item) continue;
        if (seen[item.id]) continue;
        seen[item.id] = true;
        out.push(item);
      }
    }
    return out;
  }

  async function extractDetails(urlOrId) {
    await mintToken();
    var ref = parseHref(urlOrId);
    if (!ref) return { title: 'Unavailable', description: 'Select an exact Plex entry.' };
    var row, m;
    try {
      row = (await plexGet(VOD + '/library/metadata/' + enc(ref.id), 15000)).Metadata;
      m = row && row[0];
    } catch (e) {
      if (e && e.code === 'blocked_451') return { title: 'Unavailable', description: 'Plex does not offer this title in your region (HTTP 451).' };
      return { title: 'Unavailable', description: 'This title is no longer on Plex.' };
    }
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
    await mintToken();
    var ref = parseHref(seriesId);
    if (!ref) return [];
    if (ref.type === 'movie') {
      return [{ id: href('movie', ref.id), href: href('movie', ref.id), number: 1, episodeNumber: 1, title: 'Movie' }];
    }
    var children = [];
    try { children = await fetchChildren(ref.id); } catch (e) {
      if (e && e.code === 'blocked_451') throw e;
      return [];
    }
    var seasons = children.filter(function (s) { return s && String(s.type) === 'season'; });
    var out = [];
    if (!seasons.length) {
      // Some shows list episodes directly under the show.
      children.filter(function (e) { return e && String(e.type) === 'episode'; }).forEach(function (ep) {
        var n = Number(ep.index);
        if (!n && n !== 0) return;
        if (n === 0) return;
        out.push({
          id: href('tv', ep.ratingKey), href: href('tv', ep.ratingKey),
          season: 1, number: n, episodeNumber: n,
          title: clean(ep.title) || ('Episode ' + n),
          description: clean(ep.summary),
          image: absImage(ep.thumb) || undefined,
          duration: ep.duration ? Math.round(Number(ep.duration) / 60000) : undefined
        });
      });
      return out.sort(function (a, b) { return a.season - b.season || a.number - b.number; }).slice(0, 500);
    }
    seasons.sort(function (a, b) { return (Number(a.index) || 0) - (Number(b.index) || 0); });
    for (var i = 0; i < seasons.length; i += 1) {
      var seasonNo = Number(seasons[i].index) || (i + 1);
      var eps = [];
      try { eps = await fetchChildren(seasons[i].ratingKey); } catch (e) {
        if (e && e.code === 'blocked_451') throw e;
        log('season ' + seasonNo + ': ' + (e && e.message));
        continue;
      }
      eps.forEach(function (ep) {
        if (!ep || !ep.ratingKey) return;
        if (String(ep.type) !== 'episode') return;
        var n = Number(ep.index);
        if (!n && n !== 0) return;
        if (n === 0) return;
        out.push({
          id: href('tv', ep.ratingKey), href: href('tv', ep.ratingKey),
          season: Number(ep.parentIndex) || seasonNo, number: n, episodeNumber: n,
          title: clean(ep.title) || ('Episode ' + n),
          description: clean(ep.summary),
          image: absImage(ep.thumb) || undefined,
          duration: ep.duration ? Math.round(Number(ep.duration) / 60000) : undefined
        });
      });
      if (out.length >= 500) break;
    }
    return out.sort(function (a, b) { return a.season - b.season || a.number - b.number; }).slice(0, 500);
  }

  // ---- streams ------------------------------------------------------------

  function attributes(line) {
    var out = {};
    var pattern = /([A-Z0-9-]+)=(?:\"([^\"]*)\"|([^,]*))/g;
    var match;
    while ((match = pattern.exec(line))) out[match[1]] = match[2] == null ? match[3] : match[2];
    return out;
  }

  function parseMaster(text, baseUrl) {
    var lines = String(text || '').split(/\r?\n/), variants = [], subtitles = [], audio = [];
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
          subtitles.push({ url: real, lang: lang, label: clean(ma.NAME || '') || (lang === 'en' ? 'English' : lang), kind: 'subtitles', format: /\\.vtt$/i.test(real) ? 'vtt' : undefined });
        }
        continue;
      }
      if (line.indexOf('#EXT-X-MEDIA:') === 0 && /TYPE=AUDIO/i.test(line)) {
        var aa = attributes(line);
        var auri = String(aa.URI || '');
        if (auri && /^https?:\/\//i.test(auri)) {
          audio.push({ uri: auri, group: String(aa['GROUP-ID'] || ''), lang: String(aa.LANGUAGE || 'en'), name: clean(aa.NAME || ''), isDefault: String(aa.DEFAULT || '').toUpperCase() === 'YES' });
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
        codecs: attrs.CODECS || '',
        audioGroup: attrs.AUDIO || ''
      });
    }
    return { variants: variants, subtitles: subtitles, audio: audio };
  }

  function bestAudioForGroup(audioList, group) {
    var list = audioList.filter(function (a) { return !group || a.group === group; });
    if (!list.length) list = audioList;
    if (!list.length) return '';
    // Prefer DEFAULT=YES, then first.
    var def = list.filter(function (a) { return a.isDefault; });
    if (def.length) return def[0].uri;
    return list[0].uri;
  }

  async function extractStreamUrl(episodeHref) {
    await mintToken();
    var ref = parseHref(episodeHref);
    if (!ref) return { streams: [], subtitles: [], error: { message: 'Invalid Plex link.' } };
    var row, item;
    try {
      row = (await plexGet(VOD + '/library/metadata/' + enc(ref.id) + '?includeMarkers=1', 15000)).Metadata;
      item = row && row[0];
    } catch (e) {
      if (e && e.code === 'blocked_451') return { streams: [], subtitles: [], error: { code: 'blocked_451', message: 'Plex does not offer this title in your region (HTTP 451).' } };
      return { streams: [], subtitles: [], error: { message: 'This title is no longer on Plex.' } };
    }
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
            ? 'DRM-protected on Plex (Widevine). It cannot play here.'
            : 'No playable stream on Plex for this title.'
        }
      };
    }
    clear.sort(function (a, b) { return (Number(b.videoResolution) || 0) - (Number(a.videoResolution) || 0); });
    var picked = clear[0];
    var key = String(picked.Part[0].key);
    var masterUrl = /^https?:\/\//i.test(key) ? key : VOD + key;
    // Fetch master with token; retry on 401/403 with a fresh token.
    var token = currentToken;
    var hdrs = apiHeaders(token);
    hdrs.Accept = '*/*';
    var res = await request(masterUrl, hdrs, 'GET', null, 15000);
    if (res.status === 401 || res.status === 403) {
      try { await mintToken(); } catch (_) {}
      token = currentToken;
      hdrs = apiHeaders(token);
      hdrs.Accept = '*/*';
      res = await request(masterUrl, hdrs, 'GET', null, 15000);
    }
    if (res.status === 451) {
      return { streams: [], subtitles: [], error: { code: 'blocked_451', message: 'Plex does not offer this title in your region (HTTP 451).' } };
    }
    if (res.status === 404 && /no active order/i.test(res.text)) {
      return { streams: [], subtitles: [], error: { code: 'store_rental', message: 'This is a Plex rental, not a free title.' } };
    }
    if (!res.ok || res.text.indexOf('#EXTM3U') < 0) {
      return { streams: [], subtitles: [], error: { message: 'Plex stream playlist did not load (HTTP ' + res.status + ').' } };
    }
    var parsed = parseMaster(res.text, masterUrl);
    // Dedupe variants by height, keeping the highest bandwidth rendition for
    // each quality, so one entry per real quality remains (no 'Auto' entry).
    var byHeight = {};
    parsed.variants.forEach(function (v) {
      if (!v.url || !v.height) return;
      var prev = byHeight[v.height];
      if (!prev || (v.bandwidth || 0) > (prev.bandwidth || 0)) byHeight[v.height] = v;
    });
    var entries = [];
    Object.keys(byHeight).forEach(function (h) {
      var v = byHeight[h];
      var label = v.height + 'p';
      var audioUrl = bestAudioForGroup(parsed.audio, v.audioGroup);
      entries.push({
        url: v.url, type: 'hls', streamType: 'hls', quality: label, label: label,
        height: v.height, width: v.width || undefined, bandwidth: v.bandwidth || undefined,
        headers: {}, requiresHeaders: false, lang: 'en',
        audioUrl: audioUrl || undefined, videoOnly: true
      });
    });
    if (!entries.length) {
      return { streams: [], subtitles: [], error: { message: 'Plex master playlist listed no variants.' } };
    }
    entries.sort(function (a, b) { return (b.height || 0) - (a.height || 0) || (b.bandwidth || 0) - (a.bandwidth || 0); });
    // Master URL carries the token as a query param for robustness.
    var masterWithToken = masterUrl + (masterUrl.indexOf('?') >= 0 ? '&' : '?') + 'X-Plex-Token=' + enc(token);
    var ladder = entries.map(function (e) { return { label: e.label, height: e.height, width: e.width, bandwidth: e.bandwidth, url: e.url, videoOnly: true, audioUrl: e.audioUrl }; });
    var best = entries[0];
    return {
      url: entries[0].url,
      streams: entries,
      headers: {},
      streamType: 'hls',
      quality: entries[0].label,
      defaultQuality: entries[0].label,
      qualities: entries,
      variants: ladder,
      bestVariant: best.label,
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
    var items = (mc.Metadata || []).map(mapItem).filter(Boolean).slice(0, size || 20);
    var total = Number(mc.totalSize || mc.size || 0);
    return { items: items, total: total };
  }

  async function discoveryHome() {
    await mintToken();
    var mc = await plexGet(VOD + '/hubs', 15000);
    var hubs = (mc.Hub || []).filter(function (h) { return h && h.key && String(h.key).indexOf('/hubs/sections/') === 0; }).slice(0, 6);
    var sections = [], blocked = 0;
    for (var i = 0; i < hubs.length; i += 1) {
      try {
        var id = hubId(hubs[i].key);
        var data = await hubItems(hubs[i].key, 0, 20);
        if (!data.items.length) continue;
        hubKeys[id] = hubs[i].key;
        sections.push({ id: id, title: clean(hubs[i].title) || id, style: 'poster', items: data.items });
      } catch (e) {
        if (e && e.code === 'blocked_451') blocked += 1;
        log('hub ' + hubs[i].key + ': ' + (e && e.message));
      }
    }
    if (!sections.length && blocked > 0) throw blockedError();
    return { sections: sections };
  }

  async function discoveryFeed(feedId, page) {
    await mintToken();
    var id = String(feedId || '').trim() || 'trending';
    var p = Math.max(1, Number(page) || 1);
    var key = String(id).indexOf('/hubs/') === 0 ? id : (hubKeys[id] || ('/hubs/sections/movies/' + id));
    var start = (p - 1) * 20;
    try {
      var data = await hubItems(key, start, 20);
      return { feedId: id, page: p, items: data.items, hasMore: data.items.length >= 20 && (data.total ? start + data.items.length < data.total : true) };
    } catch (e) {
      if (e && e.code === 'blocked_451') throw e;
      return { feedId: id, page: p, items: [], hasMore: false };
    }
  }

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;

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
