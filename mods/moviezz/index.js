/**
 * Moviezz module - streams from moviezz.pxxl.pro (Stremio addon stream endpoint).
 */
(function () {
  'use strict';

  var MODULE = 'Moviezz';
  var SITE = 'https://moviezz.pxxl.pro';
  var BASE = 'https://moviezz.pxxl.pro';
  var TMDB = 'https://api.themoviedb.org/3';
  var TMDB_KEY = 'e1a8efff4415028c5c266b3fcd50db6e';
  var IMG = 'https://image.tmdb.org/t/p/';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

  function log(msg) { try { console.log('[' + MODULE + '] ' + String(msg || '')); } catch (_) {} }
  function clean(v) { return String(v == null ? '' : v).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
  function normalizeTitle(v) { return clean(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim(); }
  function titleYear(v) { var m = String(v || '').match(/\((\d{4})\)/); return m ? m[1] : ''; }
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
    var res = await withTimeout(call, timeoutMs || 25000, 'request');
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
  async function tmdb(path, timeoutMs) {
    var cached = tmdbCache[path];
    if (cached && cached.expires > Date.now()) return cached.data;
    var sep = path.indexOf('?') >= 0 ? '&' : '?';
    var url = TMDB + path + sep + 'api_key=' + enc(TMDB_KEY) + '&language=en-US';
    var ms = timeoutMs || 15000;
    var res, data, lastErr;
    for (var attempt = 0; attempt < 2; attempt += 1) {
      try {
        res = await request(url, { Accept: 'application/json', 'User-Agent': UA }, 'GET', null, ms);
        data = parseJson(res, 'TMDB');
        if (!data || typeof data !== 'object' || data.status_code) throw new Error(MODULE + ': TMDB has no such title.');
        break;
      } catch (e) {
        lastErr = e;
        if (attempt === 0) await new Promise(function (r) { setTimeout(r, 500); });
      }
    }
    if (!data || typeof data !== 'object' || data.status_code) {
      throw lastErr || new Error(MODULE + ': Cannot reach the server.');
    }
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
    if (!m) return null;
    var type = m[1].toLowerCase();
    if (type === 'movie' && (m[3] || m[4])) return null;
    return { type: type, id: String(m[2]), season: m[3] ? Number(m[3]) : null, episode: m[4] ? Number(m[4]) : null };
  }

  function mapItem(row, forcedType) {
    if (!row) return null;
    var type2 = String(forcedType || row.media_type || '').toLowerCase();
    if (type2 !== 'movie' && type2 !== 'tv') {
      if (row.type === 'movie' || row.type === 'tv') type2 = row.type;
    }
    if (type2 !== 'movie' && type2 !== 'tv') return null;
    if (row.adult === true) return null;
    var id2 = Number(row.id);
    var title2 = clean(row.title || row.name || row.original_title || row.original_name);
    if (!Number.isSafeInteger(id2) || id2 < 1 || !title2) return null;
    var year2 = String(row.release_date || row.first_air_date || '').slice(0, 4);
    var poster2 = row.poster_path ? IMG + 'w500' + row.poster_path : (row.poster || '');
    return { id: href(type2, id2), href: href(type2, id2), title: title2 + (year2 ? ' (' + year2 + ')' : ''), image: poster2, poster: poster2, backdrop: row.backdrop_path ? IMG + 'w1280' + row.backdrop_path : '', type: type2, mediaType: type2, year: year2 || undefined };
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
    var data = await tmdb('/search/multi?query=' + enc(q) + '&include_adult=false&page=1', 15000);
    var rows = (data.results || []).filter(function (r) { return r && (r.media_type === 'movie' || r.media_type === 'tv'); });
    var qNorm = normalizeTitle(q);
    var qYear = titleYear(q);
    var mapped = rows.map(function (r) { return mapItem(r); }).filter(Boolean);
    var exact = mapped.filter(function (it) { return normalizeTitle(it.title.replace(/\s*\(\d{4}\)\s*$/, '')) === qNorm; });
    if (qYear) exact = exact.filter(function (it) { return !it.year || it.year === qYear; });
    if (exact.length) mapped = exact;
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

  function parseSizeBytes(text) {
    var m = String(text || '').match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i);
    if (!m) return undefined;
    var n = Number(m[1]);
    if (!isFinite(n)) return undefined;
    var unit = m[2].toUpperCase();
    var mult = unit === 'TB' ? 1099511627776 : unit === 'GB' ? 1073741824 : unit === 'MB' ? 1048576 : 1024;
    return Math.round(n * mult);
  }

  function detectQuality(text) {
    var s = String(text || '');
    var m = s.match(/(2160p|1080p|720p|480p|360p)/i);
    if (m) return m[1].toLowerCase();
    m = s.match(/\b4k\b/i);
    if (m) return '2160p';
    m = s.match(/(\d{3,4})p/i);
    if (m) return m[1] + 'p';
    return '';
  }

  async function extractStreamUrl(episodeHref) {
    var ref = parseHref(episodeHref);
    if (!ref) return { streams: [], subtitles: [], error: { message: 'Invalid Moviezz link.' } };
    if (ref.type === 'tv' && (!ref.season || !ref.episode)) {
      return { streams: [], subtitles: [], error: { message: 'Choose an episode to play.' } };
    }
    var meta = await tmdb('/' + ref.type + '/' + ref.id + '?append_to_response=external_ids', 12000);
    var title = clean(meta.title || meta.name || '');
    var imdb = (meta.external_ids && meta.external_ids.imdb_id) || meta.imdb_id || '';
    if (!imdb) imdb = 'tmdb:' + ref.id;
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
      return { streams: [], subtitles: [], error: { message: 'Moviezz stream unavailable.' } };
    }
    var data = null;
    try { data = JSON.parse(res.text); } catch (_) { return { streams: [], subtitles: [], error: { message: 'Moviezz returned invalid JSON.' } }; }
    var rawStreams = (data.streams || []).filter(function (s) { return s && s.url; });

    var entries = [];
    var seenQ = {};
    for (var i = 0; i < rawStreams.length; i += 1) {
      var s = rawStreams[i];
      var bh = s.behaviorHints || {};
      var headers = (bh.proxyHeaders && bh.proxyHeaders.request) ? bh.proxyHeaders.request : {};
      if (!headers || typeof headers !== 'object') headers = {};
      if (!headers['User-Agent']) headers['User-Agent'] = UA;
      if (!headers['Referer']) headers['Referer'] = SITE + '/';
      var name = clean((s.name || '') + ' ' + (s.title || '') + ' ' + (s.description || ''));
      var q = detectQuality(name);
      if (!q) q = 'Quality unknown';
      var url = s.url;
      var isHls = /\.m3u8(\?|$)/i.test(url);
      var size = bh.videoSize ? Number(bh.videoSize) : parseSizeBytes(s.description || s.title || s.name || '');
      var type = isHls ? 'hls' : (/\.mpd(\?|$)/i.test(url) ? 'dash' : 'mp4');
      // Refuse junk: a film under 30 MB or an episode under 20 MB is not returned.
      // For direct (non-HLS) files with a known size below the floor, skip it.
      if (!isHls && size && size > 0 && size < 20 * 1024 * 1024) continue;
      var entry = { url: url, type: type, streamType: type, quality: q, label: q, headers: headers, requiresHeaders: Object.keys(headers).length > 0, lang: 'en' };
      if (size) { entry.size = size; entry.videoSize = size; }
      entries.push(entry);
    }

    if (!entries.length) {
      return { streams: [], subtitles: [], error: { message: 'Moviezz returned no playable streams.' } };
    }
    entries.sort(function (a, b) { return (parseInt(String(b.quality)) || 0) - (parseInt(String(a.quality)) || 0); });

    var primary = entries[0];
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
      provider: 'moviezz'
    };
  }

  var FEEDS = {
    'moviezz-trending': { title: 'Trending this week', path: '/trending/all/week', style: 'hero' },
    'moviezz-movies': { title: 'Popular movies', path: '/movie/popular', type: 'movie' },
    'moviezz-tv': { title: 'Popular series', path: '/tv/popular', type: 'tv' },
    'moviezz-top-movies': { title: 'Top rated movies', path: '/movie/top_rated', type: 'movie' },
    'moviezz-top-tv': { title: 'Top rated series', path: '/tv/top_rated', type: 'tv' }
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
    var key = FEEDS[feedId] ? feedId : 'moviezz-trending';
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

// --- internal stream-step retry wrapper (2 retries) ---
(function () {
  try {
    var _orig = globalThis.extractStreamUrl;
    if (typeof _orig !== 'function') return;
    globalThis.extractStreamUrl = async function () {
      var args = arguments;
      var last = null;
      for (var i = 0; i < 3; i++) {
        try {
          var r = await _orig.apply(this, args);
          if (r && !(r && r.error && r.error.message)) return r;
          last = r;
        } catch (e) {
          last = { streams: [], subtitles: [], error: { message: String((e && e.message) || e) } };
        }
        if (i < 2) await new Promise(function (res) { setTimeout(res, 400); });
      }
      return last;
    };
  } catch (e) {}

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

