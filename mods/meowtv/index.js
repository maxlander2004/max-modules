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

  var ticketCache = { ticket: '', expires: 0 };
  var decryptCache = {};
  async function getTicket() {
    if (ticketCache.ticket && ticketCache.expires > Date.now()) return ticketCache.ticket;
    var h = { 'User-Agent': UA, Origin: SITE, Referer: SITE + '/', Accept: 'application/json' };
    var res = await request(STREAM_API + '/streams/ticket', h, 'POST', '{}', 10000);
    var json = parseJson(res, 'MeowTV ticket');
    if (!json || !json.ticket) throw new Error(MODULE + ': no stream ticket was issued.');
    ticketCache.ticket = String(json.ticket);
    ticketCache.expires = Date.now() + 45000;
    return ticketCache.ticket;
  }

  async function decrypt(payload) {
    var key = String(payload && (payload.ticket || payload.id || '')).slice(0, 64) + ':' + String((payload && payload.url) || '').slice(0, 64);
    if (decryptCache[key] && decryptCache[key].expires > Date.now()) return decryptCache[key].data;
    var body = JSON.stringify({ data: payload });
    var headers = { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA };
    var last = '';
    for (var attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) await sleep(500);
      try {
        var res = await request(DEC_API, headers, 'POST', body, 10000);
        if (res.status !== 200) { last = 'HTTP ' + res.status; continue; }
        var json = null;
        try { json = JSON.parse(res.text); } catch (_) { last = 'invalid JSON'; continue; }
        if (json && json.status === 200 && json.result && json.result.url) {
          decryptCache[key] = { data: json.result, expires: Date.now() + 30000 };
          return json.result;
        }
        last = (json && (json.error || json.message)) || 'empty result';
      } catch (e) { last = e && e.message; }
    }
    throw new Error(MODULE + ': decrypt service did not answer (' + last + '). Try again in a moment.');
  }

  function heightFromUrl(url) {
    var m = String(url || '').match(/\/(\d{3,4})p?\//) || String(url || '').match(/[_-](\d{3,4})p?\./);
    var h = m ? Number(m[1]) : 0;
    return h >= 144 && h <= 4320 ? h : 0;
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
    var ticket = await getTicket();
    var res = await request(STREAM_API + '/streams/' + path + '?s=english',
      { 'User-Agent': UA, Origin: SITE, Referer: SITE + '/', Accept: 'application/json', 'X-Stream-Ticket': ticket }, 'GET', null, 10000);
    if (res.status !== 200) {
      return { streams: [], subtitles: [], error: { message: 'MeowTV has no stream for this title.' } };
    }
    var payload;
    try { payload = JSON.parse(res.text); } catch (_) { payload = res.text; }
    var result = await decrypt(payload);
    var url = String(result.url || '');
    if (!/^https?:\/\//i.test(url)) return { streams: [], subtitles: [], error: { message: 'MeowTV returned no playable URL.' } };
    var hdrs = { 'User-Agent': UA, Referer: SITE + '/', Origin: SITE, Accept: '*/*' };
    var entries = [];
    var pl = await request(url, hdrs, 'GET', null, 15000).catch(function () { return { ok: false, status: 0, text: '' }; });
    if (pl.ok && pl.text.indexOf('#EXTM3U') >= 0) {
      var variants = parseMaster(pl.text, url);
      variants.forEach(function (v, i) {
        if (!v.url || !v.height) return;
        var label = v.height + 'p';
        entries.push({ url: v.url, type: 'hls', streamType: 'hls', quality: label, label: label, height: v.height, bandwidth: v.bandwidth || undefined, headers: hdrs, requiresHeaders: true, lang: 'en' });
      });
    }
    if (!entries.length) {
      // Single-rendition media playlist (the usual MeowTV answer): the height is in the path (/720/).
      var h = heightFromUrl(url);
      var label = h ? h + 'p' : 'Auto';
      entries.push({ url: url, type: 'hls', streamType: 'hls', quality: label, label: label, height: h || undefined, headers: hdrs, requiresHeaders: true, lang: 'en', singleQuality: true });
    }
    entries.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });
    var primary = entries[0];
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
      audioLanguage: String(result.language || 'English').toLowerCase() === 'english' ? 'en' : undefined,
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
    }
    return { rank: rank, yearRank: yearRank };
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
      return { item: item, index: index, rank: r.rank, yearRank: r.yearRank };
    });
    list.sort(function (a, b) {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.yearRank !== b.yearRank) return a.yearRank - b.yearRank;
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
