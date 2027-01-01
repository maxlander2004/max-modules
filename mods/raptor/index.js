/**
 * Bingr 1.0.0 - movies and TV from bingr.st.
 */
(function () {
  'use strict';

  var MODULE = 'Raptor';
  var SITE = 'https://7e2a912be9c9-addon5.baby-beamup.club';
  var BASE = 'https://7e2a912be9c9-addon5.baby-beamup.club';
  var SEARCH_API = 'https://api.bingr.st';
  var STREAM_HOST = 'https://api.rousav.tech';
  var TMDB = 'https://api.themoviedb.org/3';
  var TMDB_MIRROR = 'https://db.wecollege.net/3';
  var TMDB_KEY = 'e1a8efff4415028c5c266b3fcd50db6e';
  var IMG = 'https://image.tmdb.org/t/p/';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  var FALLBACK_TOKEN = 'qhj9yDfO4rwbEldbr8ZL-y';

  function log(msg) { try { console.log('[' + MODULE + '] ' + String(msg || '')); } catch (_) {} }
  function clean(v) { return String(v == null ? '' : v).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
  function enc(v) { return encodeURIComponent(String(v == null ? '' : v)); }

  function withTimeout(promise, ms, label) {
    var timer;
    return Promise.race([
      promise,
      new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error(MODULE + ' ' + (label || 'request') + ' timed out')); }, Math.max(1, ms)); })
    ]).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
  }

  async function readText(res) {
    if (!res) return '';
    if (typeof res.body === 'string' && res.body) return res.body;
    if (typeof res.text === 'function') { try { var t = await res.text(); if (typeof t === 'string' && t) return t; } catch (_) {} }
    if (res.body && typeof res.body === 'object') { try { return JSON.stringify(res.body); } catch (_) {} }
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
    return { status: status, ok: status >= 200 && status < 300, text: text, headers: (res && res.headers) || {} };
  }

  function parseJson(res, what) {
    if (!res.ok) throw new Error(MODULE + ': ' + (what || 'API') + ' answered HTTP ' + res.status);
    try { return JSON.parse(res.text); } catch (_) { throw new Error(MODULE + ': ' + (what || 'API') + ' returned invalid JSON'); }
  }

  var H = { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', Origin: SITE, Referer: SITE + '/' };
  var STREAM_H = { 'User-Agent': UA, Accept: '*/*', Origin: SITE, Referer: SITE + '/' };

  var tmdbCache = {};
  var tmdbUrlCache = {};
  async function tmdb(path, timeoutMs) {
    var cached = tmdbCache[path];
    if (cached && cached.expires > Date.now()) return cached.data;
    var sep = path.indexOf('?') >= 0 ? '&' : '?';
    var urls = [
      TMDB + path + sep + 'api_key=' + enc(TMDB_KEY) + '&language=en-US',
      TMDB_MIRROR + path + sep + 'language=en',
    ];
    var lastError = null;
    for (var i = 0; i < urls.length; i += 1) {
      var url = urls[i];
      var res = await request(url, { Accept: 'application/json', 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' }, 'GET', null, timeoutMs || 15000);
      var status = Number(res && res.status) || 0;
      if (!res.ok) {
        lastError = new Error(MODULE + ': TMDB answered HTTP ' + status);
        lastError.status = status;
        lastError.url = url;
        continue;
      }
      var data = null;
      try { data = JSON.parse(res.text); } catch (_) {
        lastError = new Error(MODULE + ': TMDB returned invalid JSON');
        lastError.status = status;
        lastError.url = url;
        continue;
      }
      if (!data || typeof data !== 'object' || data.status_code) {
        lastError = new Error(MODULE + ': TMDB has no such title.');
        lastError.status = status;
        lastError.url = url;
        continue;
      }
      var keys = Object.keys(tmdbCache);
      if (keys.length >= 40) delete tmdbCache[keys[0]];
      tmdbCache[path] = { data: data, expires: Date.now() + 300000 };
      tmdbUrlCache[path] = url;
      return data;
    }
    throw lastError || new Error(MODULE + ': Metadata is unavailable.');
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
    if (!m) m = raw.match(/^(?:https?:\/\/)?(?:www\.)?bingr\.st\/watch\/(movie|tv)\/([1-9][0-9]*)(?:\/([1-9][0-9]*)\/([1-9][0-9]*))?\/?(?:[?#].*)?$/i);
    if (!m) return null;
    var type = m[1].toLowerCase();
    if (type === 'movie' && (m[3] || m[4])) return null;
    return { type: type, id: String(m[2]), season: m[3] ? Number(m[3]) : null, episode: m[4] ? Number(m[4]) : null };
  }

  function mapItem(row, forcedType) {
    if (!row) return null;
    if (row.type === 'movie' || row.type === 'tv') {
      var id = Number(row.id);
      var title = clean(row.title);
      if (!Number.isSafeInteger(id) || id < 1 || !title) return null;
      var year = String(row.year || '').slice(0, 4);
      var poster = row.poster || '';
      var type = row.type;
      return { id: href(type, id), href: href(type, id), title: title + (year ? ' (' + year + ')' : ''), image: poster, poster: poster, backdrop: row.backdrop || '', type: type, mediaType: type, year: year || undefined, rating: row.rating };
    }
    var type2 = String(forcedType || row.media_type || '').toLowerCase();
    if (type2 !== 'movie' && type2 !== 'tv') return null;
    if (row.adult === true) return null;
    var id2 = Number(row.id);
    var title2 = clean(row.title || row.name || row.original_title || row.original_name);
    if (!Number.isSafeInteger(id2) || id2 < 1 || !title2) return null;
    var year2 = String(row.release_date || row.first_air_date || '').slice(0, 4);
    var poster2 = row.poster_path ? IMG + 'w500' + row.poster_path : '';
    return { id: href(type2, id2), href: href(type2, id2), title: title2 + (year2 ? ' (' + year2 + ')' : ''), image: poster2, poster: poster2, backdrop: row.backdrop_path ? IMG + 'w1280' + row.backdrop_path : '', type: type2, mediaType: type2, year: year2 || undefined, tmdbId: id2 };
  }

  async function bingrSearch(query) {
    var q = clean(query);
    if (!q) return [];
    var url = SEARCH_API + '/api/search?q=' + enc(q);
    var res = await request(url, { 'User-Agent': UA, Accept: 'application/json' }, 'GET', null, 15000);
    var data = parseJson(res, 'Bingr search');
    var rows = (data.results || data.items || []).filter(Boolean);
    return rows.map(function (r) { return mapItem(r); }).filter(Boolean).slice(0, 40);
  }

  async function searchResults(query) {
    var q = clean(query);
    if (!q) return [];
    var direct = parseHref(q);
    if (direct) {
      var meta = await tmdb('/' + direct.type + '/' + direct.id, 12000);
      var t = direct.type;
      var id = Number(meta.id);
      var title = clean(meta.title || meta.name);
      if (!Number.isSafeInteger(id) || id < 1 || !title) return [];
      var year = String((meta.release_date || meta.first_air_date || '')).slice(0, 4);
      var poster = meta.poster_path ? IMG + 'w500' + meta.poster_path : '';
      return [{ id: href(t, id), href: href(t, id), title: title + (year ? ' (' + year + ')' : ''), image: poster, poster: poster, type: t, mediaType: t, year: year || undefined }];
    }
    var data = await tmdb('/search/multi?query=' + enc(String(q||'').replace(/\s*\((?:19|20)\d{2}\)\s*$/,'').trim()||q) + '&include_adult=false&page=1', 15000);
    var rows = (data.results || []).filter(function (r) { return r && (r.media_type === 'movie' || r.media_type === 'tv'); });
    var mapped = rows.map(function (r) { return mapItem(r); }).filter(Boolean);
    return mapped.slice(0, 40);
  }

  async function extractDetails(urlOrId) {
    var ref = parseHref(urlOrId);
    if (!ref) return { title: 'Unavailable', description: 'Select an exact TMDB entry.' };
    var meta = await tmdb('/' + ref.type + '/' + ref.id + '?append_to_response=external_ids', 12000);
    var t = ref.type;
    var id = Number(meta.id);
    var title = clean(meta.title || meta.name);
    var item = { title: 'Unavailable', description: '' };
    if (Number.isSafeInteger(id) && id >= 1 && title) {
      var year = String((meta.release_date || meta.first_air_date || '')).slice(0, 4);
      var poster = meta.poster_path ? IMG + 'w500' + meta.poster_path : '';
      item = { id: href(t, id), href: href(t, id), title: title + (year ? ' (' + year + ')' : ''), image: poster, poster: poster, type: t, mediaType: t, year: year || undefined };
    }
    item.description = clean(meta.overview);
    item.synopsis = item.description;
    item.genres = (meta.genres || []).map(function (g) { return g && g.name; }).filter(Boolean);
    item.status = clean(meta.status);
    item.airdate = clean(meta.release_date || meta.first_air_date);
    if (meta.runtime) item.runtime = Number(meta.runtime);
    item.imdbId = (meta.external_ids && meta.external_ids.imdb_id) || meta.imdb_id || '';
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
        var season = await tmdb('/tv/' + ref.id + '/season/' + num, 15000);
        (season.episodes || []).forEach(function (ep) {
          var n = Number(ep && ep.episode_number);
          if (!Number.isSafeInteger(n) || n < 1) return;
          var h = href('tv', ref.id, num, n);
          out.push({ id: h, href: h, season: num, number: n, episodeNumber: n, title: clean(ep.name) || ('S' + num + 'E' + n), description: clean(ep.overview), image: ep.still_path ? IMG + 'w300' + ep.still_path : undefined });
        });
      } catch (e) { log('season ' + num + ': ' + (e && e.message)); }
      if (out.length >= 5000) break;
    }
    return out.sort(function (a, b) { return a.season - b.season || a.number - b.number; });
  }

  // ---- HLS helpers ---------------------------------------------------------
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

  function parseAudioTracks(text, baseUrl) {
    var out = [], seen = {};
    var lines = String(text || '').split(/\r?\n/);
    for (var i = 0; i < lines.length; i += 1) {
      if (lines[i].indexOf('#EXT-X-MEDIA') !== 0) continue;
      var attrs = attributes(lines[i]);
      if (String(attrs.TYPE || '').toUpperCase() !== 'AUDIO') continue;
      var lang = String(attrs.LANGUAGE || '').toLowerCase();
      var name = clean(attrs.NAME || attrs.LANGUAGE || 'Audio');
      var groupId = String(attrs['GROUP-ID'] || attrs.GROUP || 'audio');
      var key = groupId + '|' + lang + '|' + (attrs.URI || '');
      if (seen[key]) continue; seen[key] = true;
      out.push({ name: name, language: lang || 'und', lang: lang || 'und', groupId: groupId, uri: attrs.URI ? joinUrl(baseUrl || '', attrs.URI) : '', default: attrs.DEFAULT === 'YES', autoSelect: attrs.AUTOSELECT === 'YES' });
    }
    return out;
  }

  function parseSubtitles(text, baseUrl) {
    var out = [], seen = {};
    var lines = String(text || '').split(/\r?\n/);
    for (var i = 0; i < lines.length; i += 1) {
      if (lines[i].indexOf('#EXT-X-MEDIA') !== 0) continue;
      var attrs = attributes(lines[i]);
      if (String(attrs.TYPE || '').toUpperCase() !== 'SUBTITLES') continue;
      var lang = String(attrs.LANGUAGE || '').toLowerCase();
      var name = clean(attrs.NAME || attrs.LANGUAGE || 'Subtitle');
      var uri = attrs.URI ? joinUrl(baseUrl, attrs.URI) : '';
      var key = lang + '|' + uri;
      if (seen[key]) continue; seen[key] = true;
      out.push({ url: uri, label: name, language: lang || 'und', lang: lang || 'und', kind: 'subtitles', format: 'vtt', headers: STREAM_H });
    }
    return out;
  }

  function parseMasterVariants(text, baseUrl) {
    var lines = String(text || '').split(/\r?\n/), out = [];
    for (var i = 0; i < lines.length; i += 1) {
      if (lines[i].indexOf('#EXT-X-STREAM-INF') !== 0) continue;
      var attrs = attributes(lines[i]), uri = '';
      for (var j = i + 1; j < lines.length; j += 1) {
        var next = lines[j].trim();
        if (!next) continue;
        if (next.charAt(0) === '#') break;
        uri = next; break;
      }
      if (!uri) continue;
      var size = String(attrs.RESOLUTION || '').split('x');
      var audioGroup = attrs.AUDIO || '';
      out.push({ url: joinUrl(baseUrl, uri), height: Number(size[1]) || 0, width: Number(size[0]) || 0, bandwidth: Number(attrs['AVERAGE-BANDWIDTH'] || attrs.BANDWIDTH) || 0, codecs: attrs.CODECS || '', audioGroup: audioGroup });
    }
    return out;
  }

  // ---- Stream extraction ---------------------------------------------------
  function detectQuality(text) {
    var m = String(text || '').match(/(2160p|1080p|720p|480p|360p)/i);
    if (m) return m[1].toLowerCase();
    m = String(text || '').match(/\/(\d{3,4})p\//i);
    if (m) return m[1] + 'p';
    if (/\b4k\b/i.test(String(text || ''))) return '2160p';
    return '';
  }

  async function expandHls(masterUrl, headers, fallbackQuality) {
    var out = [];
    try {
      var res = await request(masterUrl, headers || {}, 'GET', null, 20000);
      if (res.ok && String(res.text).indexOf('#EXTM3U') >= 0 && String(res.text).indexOf('#EXT-X-STREAM-INF') >= 0) {
        var variants = parseMasterVariants(res.text, masterUrl);
        variants.forEach(function (v) {
          if (!v.url || !v.height) return;
          var label = v.height + 'p';
          out.push({ url: v.url, type: 'hls', streamType: 'hls', quality: label, label: label, height: v.height, width: v.width || undefined, bandwidth: v.bandwidth || undefined, headers: headers || {}, requiresHeaders: true, lang: 'en' });
        });
      }
    } catch (e) { log('expandHls: ' + (e && e.message)); }
    if (!out.length) {
      var q = fallbackQuality || 'Unknown';
      if (!q) q = 'Unknown';
      out.push({ url: masterUrl, type: 'hls', streamType: 'hls', quality: q, label: q, headers: headers || {}, requiresHeaders: Object.keys(headers || {}).length > 0, lang: 'en' });
    }
    return out;
  }

  async function extractStreamUrl(episodeHref) {
    var ref = parseHref(episodeHref);
    if (!ref) return { streams: [], subtitles: [], error: { message: 'Invalid Raptor link.' } };
    if (ref.type === 'tv' && (!ref.season || !ref.episode)) {
      return { streams: [], subtitles: [], error: { message: 'Choose an episode to play.' } };
    }
    var meta = await tmdb('/' + ref.type + '/' + ref.id + '?append_to_response=external_ids', 12000);
    var title = clean(meta.title || meta.name || '');
    var imdb = (meta.external_ids && meta.external_ids.imdb_id) || meta.imdb_id || '';
    if (!imdb) {
      // fall back to tmdb: id which Raptor also accepts
      imdb = 'tmdb:' + ref.id;
    }
    var isTv = ref.type === 'tv';
    var path = isTv ? 'series' : 'movie';
    var id = isTv ? (imdb + ':' + ref.season + ':' + ref.episode) : imdb;
    var apiUrl = BASE + '/stream/' + path + '/' + id + '.json';
    var res = null;
    for (var attempt = 0; attempt < 2; attempt += 1) {
      try {
        res = await request(apiUrl, { 'User-Agent': UA, Accept: 'application/json' }, 'GET', null, 25000);
        if (res.ok) break;
      } catch (e) { log('attempt ' + (attempt + 1) + ': ' + (e && e.message)); }
      if (attempt === 0) await new Promise(function (r) { setTimeout(r, 1000); });
    }
    if (!res || !res.ok) {
      return { streams: [], subtitles: [], error: { message: 'Provider is busy, try again.' } };
    }
    var data = null;
    try { data = JSON.parse(res.text); } catch (_) { return { streams: [], subtitles: [], error: { message: 'Raptor returned invalid JSON.' } }; }
    var rawStreams = (data.streams || []).filter(function (s) { return s && s.url && !s.infoHash; });

    var entries = [];
    var seenQ = {};
    for (var i = 0; i < rawStreams.length; i += 1) {
      var s = rawStreams[i];
      var bh = s.behaviorHints || {};
      var headers = (bh.proxyHeaders && bh.proxyHeaders.request) ? bh.proxyHeaders.request : {};
      if (!headers || typeof headers !== 'object') headers = {};
      var q = detectQuality((s.name || '') + ' ' + (s.title || '') + ' ' + (s.url || ''));
      if (!q) q = 'Quality unknown';
      var url = s.url;
      var isHls = /\.m3u8(\?|$)/i.test(url);
      var size = bh.videoSize ? Number(bh.videoSize) : undefined;
      if (isHls) {
        var expanded = await expandHls(url, headers, q);
        expanded.forEach(function (e) {
          if (seenQ[e.quality]) return;
          seenQ[e.quality] = true;
          if (size && !e.size) e.size = size;
          if (size) { e.size = size; }
          entries.push(e);
        });
      } else {
        if (seenQ[q]) continue;
        seenQ[q] = true;
        var type = /\.mpd(\?|$)/i.test(url) ? 'dash' : 'mp4';
        var st = type;
        var entry = { url: url, type: type, streamType: st, quality: q, label: q, headers: headers, requiresHeaders: Object.keys(headers).length > 0, lang: 'en' };
        if (size) { entry.size = size; entry.videoSize = size; }
        entries.push(entry);
      }
    }

    if (!entries.length) {
      return { streams: [], subtitles: [], error: { message: 'Raptor returned no playable streams.' } };
    }
    entries.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });
    // height for non-hls entries: parse from quality
    entries.forEach(function (e) {
      if (!e.height && e.quality) {
        var m = String(e.quality).match(/(\d{3,4})p/i);
        if (m) e.height = Number(m[1]);
      }
    });
    entries.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });

    var primary = entries[0];
    // Verify the stream is actually reachable; report a clear message when the
    // provider blocks this (cloud) IP instead of returning a dead URL.
    try {
      var probeRes = await fetchv2(primary.url, primary.headers || {}, 'GET', null);
      var probeStatus = Number(probeRes && probeRes.status) || 0;
      if (probeStatus === 401 || probeStatus === 403 || probeStatus === 429 || probeStatus >= 500) {
        return { streams: [], subtitles: [], error: { message: 'Provider is busy, try again.' } };
      }
    } catch (_) {}
    return {
      url: primary.url,
      streams: entries,
      headers: primary.headers || {},
      streamType: primary.streamType || 'hls',
      quality: primary.label || primary.quality,
      defaultQuality: primary.label || primary.quality,
      qualities: entries,
      subtitles: [],
      lang: 'en',
      provider: 'raptor'
    };
  }

  // ---- Discovery -----------------------------------------------------------
  var FEEDS = {
    'bingr-trending': { title: 'Trending this week', path: '/trending/all/week', style: 'hero' },
    'bingr-movies': { title: 'Popular movies', path: '/movie/popular', type: 'movie' },
    'bingr-tv': { title: 'Popular series', path: '/tv/popular', type: 'tv' },
    'bingr-top-movies': { title: 'Top rated movies', path: '/movie/top_rated', type: 'movie' },
    'bingr-top-tv': { title: 'Top rated series', path: '/tv/top_rated', type: 'tv' }
  };

  async function discoveryHome() {
    var ids = Object.keys(FEEDS);
    var sections = await Promise.all(ids.map(async function (id) {
      var feed = FEEDS[id];
      var urlPath = feed.path + '?page=1';
      try {
        var data = await tmdb(urlPath, 10000);
        var actualUrl = tmdbUrlCache[urlPath] || (TMDB + urlPath);
        var items = (data.results || []).map(function (r) { return mapItem(r, feed.type); }).filter(Boolean);
        if (!items.length) return { id: id, title: feed.title, style: feed.style || 'poster', items: [], error: 'no home data', url: actualUrl, status: 200 };
        return { id: id, title: feed.title, style: feed.style || 'poster', items: feed.style === 'hero' ? items.slice(0, 8) : items, url: actualUrl, status: 200 };
      } catch (e) {
        return { id: id, title: feed.title, style: feed.style || 'poster', items: [], error: (e && e.message) || 'Bad answer from provider', url: (e && e.url) || (TMDB + urlPath), status: (e && e.status) || 0 };
      }
    }));
    return { sections: sections };
  }

  async function discoveryFeed(feedId, page) {
    var key = FEEDS[feedId] ? feedId : 'bingr-trending';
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
