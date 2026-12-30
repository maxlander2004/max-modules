/**
 * 1Waves 1.0.0 - movies and TV from 1waves.gd (vidy.st player).
 * Catalogue from TMDB. Playback uses api.wecollege.net (seed + sources) and
 * enc-dec.app (dec-videasy) and returns HLS from moon.goldenkite.top.
 */
(function () {
  'use strict';

  var MODULE = '1Waves';
  var SITE = 'https://1waves.gd';
  var VIDY = 'https://vidy.st';
  var API = 'https://api.wecollege.net';
  var DEC_API = 'https://enc-dec.app/api/dec-videasy';
  var TMDB = 'https://api.themoviedb.org/3';
  var TMDB_KEY = 'e1a8efff4415028c5c266b3fcd50db6e';
  var IMG = 'https://image.tmdb.org/t/p/';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

  function log(msg) { try { console.log('[' + MODULE + '] ' + String(msg || '')); } catch (_) {} }
  function clean(v) { return String(v == null ? '' : v).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
  function enc(v) { return encodeURIComponent(String(v == null ? '' : v)); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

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

  var H = { 'User-Agent': UA, Accept: 'application/json,text/plain,*/*', 'Accept-Language': 'en-US,en;q=0.9', Origin: VIDY, Referer: VIDY + '/' };

  // ---- TMDB catalogue -----------------------------------------------------
  var tmdbCache = {};
  async function tmdb(path, timeoutMs) {
    var cached = tmdbCache[path];
    if (cached && cached.expires > Date.now()) return cached.data;
    var sep = path.indexOf('?') >= 0 ? '&' : '?';
    var url = TMDB + path + sep + 'api_key=' + enc(TMDB_KEY) + '&language=en-US';
    var res = await request(url, { Accept: 'application/json', 'User-Agent': UA }, 'GET', null, timeoutMs || 15000);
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
    if (!m) m = raw.match(/^(?:https?:\/\/)?(?:www\.)?1waves\.gd\/movies\/([1-9][0-9]*)/i);
    if (m && m[0].indexOf('1waves') >= 0) { /* not enough info */ }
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
    return { id: href(type, id), href: href(type, id), title: title + (year ? ' (' + year + ')' : ''), image: poster, poster: poster, backdrop: row.backdrop_path ? IMG + 'w1280' + row.backdrop_path : '', type: type, mediaType: type, year: year || undefined };
  }

  async function searchResults(query) {
    var q = clean(query);
    if (!q) return [];
    var direct = parseHref(q);
    if (direct) {
      var item = mapItem(await tmdb('/' + direct.type + '/' + direct.id, 12000), direct.type);
      return item ? [item] : [];
    }
    var data = await tmdb('/search/multi?query=' + enc(q) + '&include_adult=false&page=1', 15000);
    var rows = (data.results || []).filter(function (r) { return r && (r.media_type === 'movie' || r.media_type === 'tv'); });
    var qn = String(q || '').toLowerCase().replace(/\(\d{4}\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    var exactRows = rows.filter(function (r) { var t = String((r && (r.title || r.name)) || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); return t === qn; });
    var useRows = exactRows.length ? exactRows : rows;
    var yr = (String(q || '').match(/\((\d{4})\)/) || [])[1];
    if (yr) useRows = useRows.filter(function (r) { var y = String((r && (r.release_date || r.first_air_date)) || '').slice(0, 4); return !y || y === yr; });
    return useRows.map(function (r) { return mapItem(r); }).filter(Boolean).slice(0, 40);
  }

  async function extractDetails(urlOrId) {
    var ref = parseHref(urlOrId);
    if (!ref) return { title: 'Unavailable', description: 'Select an exact TMDB entry.' };
    var meta = await tmdb('/' + ref.type + '/' + ref.id + '?append_to_response=external_ids', 12000);
    var item = mapItem(meta, ref.type) || { title: 'Unavailable', description: '' };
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
      out.push({ url: joinUrl(baseUrl, uri), height: Number(size[1]) || 0, width: Number(size[0]) || 0, bandwidth: Number(attrs['AVERAGE-BANDWIDTH'] || attrs.BANDWIDTH) || 0 });
    }
    return out;
  }

  // ---- Stream extraction ---------------------------------------------------
  async function extractStreamUrl(episodeHref) {
    var ref = parseHref(episodeHref);
    if (!ref) return { streams: [], subtitles: [], error: { message: 'Invalid 1Waves link.' } };
    if (ref.type === 'tv' && (!ref.season || !ref.episode)) {
      return { streams: [], subtitles: [], error: { message: 'Choose an episode to play.' } };
    }
    var meta = await tmdb('/' + ref.type + '/' + ref.id + '?append_to_response=external_ids', 12000);
    var title = clean(meta.title || meta.name || '');
    var year = String((meta.release_date || meta.first_air_date || '').slice(0, 4));
    var imdb = (meta.external_ids && meta.external_ids.imdb_id) || meta.imdb_id || '';
    var tmdbId = ref.id;
    var isTv = ref.type === 'tv';
    var season = isTv ? ref.season : 1;
    var episode = isTv ? ref.episode : 1;

    // seed
    var seedRes = await request(API + '/seed?mediaId=' + enc(tmdbId), H, 'GET', null, 15000);
    var seedJson = null;
    try { seedJson = JSON.parse(seedRes.text); } catch (_) { seedJson = null; }
    var seed = (seedJson && seedJson.seed) ? String(seedJson.seed) : '';
    if (!seed) {
      return { streams: [], subtitles: [], error: { message: '1Waves could not obtain a stream seed.' } };
    }

    // sources
    var encTitle = enc(enc(title));
    var mediaType = isTv ? 'tv' : 'movie';
    var srcUrl = API + '/miami/sources?title=' + encTitle + '&mediaType=' + mediaType + '&year=' + enc(year) + '&tmdbId=' + enc(tmdbId) + '&imdbId=' + enc(imdb) + '&enc=2&seed=' + enc(seed);
    if (isTv) srcUrl += '&episodeId=' + enc(episode) + '&seasonId=' + enc(season);
    else srcUrl += '&episodeId=1&seasonId=1';
    var srcRes = await request(srcUrl, H, 'GET', null, 20000);
    if (!srcRes.ok || !srcRes.text) {
      return { streams: [], subtitles: [], error: { message: '1Waves sources request failed (HTTP ' + srcRes.status + ').' } };
    }

    // decrypt via enc-dec.app
    var decRes = await request(DEC_API, { 'Content-Type': 'application/json', 'User-Agent': UA }, 'POST', JSON.stringify({ text: srcRes.text, id: tmdbId, seed: seed }), 20000);
    var decJson = null;
    try { decJson = JSON.parse(decRes.text); } catch (_) { decJson = null; }
    if (!decJson || decJson.status !== 200 || !decJson.result) {
      return { streams: [], subtitles: [], error: { message: '1Waves decrypt failed.' } };
    }
    var sources = (decJson.result.sources || []);
    if (!Array.isArray(sources) || !sources.length) {
      return { streams: [], subtitles: [], error: { message: '1Waves returned no sources.' } };
    }

    var hdrs = { 'User-Agent': UA, Referer: VIDY + '/', Origin: VIDY, Accept: '*/*' };

    var entries = [];
    sources.forEach(function (s) {
      var u = String(s && s.url || '');
      if (!/^https?:\/\//i.test(u)) return;
      var q = String(s.quality || '');
      var h = 0;
      var m = q.match(/(\d{3,4})/);
      if (m) h = Number(m[1]);
      if (!h) {
        var m2 = u.match(/index-s(\d{3,4})p/i);
        if (m2) h = Number(m2[1]);
      }
      var label = h ? h + 'p' : (q || 'Auto');
      entries.push({ url: u, type: 'hls', streamType: 'hls', quality: label, label: label, height: h || undefined, headers: hdrs, requiresHeaders: true, lang: 'en', audioLanguage: 'en' });
    });

    // If a source url is a master playlist, expand qualities from it.
    // Use the first source's url to fetch master and replace entries if it contains variants.
    try {
      var firstUrl = entries.length ? entries[0].url : '';
      if (firstUrl) {
        var mRes = await request(firstUrl, hdrs, 'GET', null, 20000);
        if (mRes.ok && mRes.text.indexOf('#EXT-X-STREAM-INF') >= 0) {
          var variants = parseMasterVariants(mRes.text, firstUrl);
          if (variants.length) {
            var expanded = [];
            variants.forEach(function (v) {
              if (!v.url || !v.height) return;
              var label = v.height + 'p';
              expanded.push({ url: v.url, type: 'hls', streamType: 'hls', quality: label, label: label, height: v.height, bandwidth: v.bandwidth || undefined, headers: hdrs, requiresHeaders: true, lang: 'en', audioLanguage: 'en' });
            });
            if (expanded.length) entries = expanded;
          }
        }
      }
    } catch (e) { log('master expand: ' + (e && e.message)); }

    if (!entries.length) {
      return { streams: [], subtitles: [], error: { message: '1Waves returned no playable URL.' } };
    }
    entries.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });

    var subs = [];
    var captions = (decJson.result.subtitles || decJson.result.subs || []);
    if (Array.isArray(captions)) {
      captions.forEach(function (c) {
        if (!c || !c.url) return;
        subs.push({ url: c.url, label: clean(c.lang || c.language || 'Subtitle'), language: String(c.lang || c.language || 'und').toLowerCase(), lang: String(c.lang || c.language || 'und').toLowerCase(), kind: 'subtitles', format: 'vtt', headers: hdrs });
      });
    }

    var primary = entries[0];
    return {
      url: primary.url,
      streams: entries,
      headers: hdrs,
      streamType: 'hls',
      quality: primary.label,
      defaultQuality: primary.label,
      qualities: entries,
      subtitles: subs,
      lang: 'en',
      audioLanguage: 'en',
      provider: '1waves'
    };
  }

  // ---- Discovery (TMDB lists) ---------------------------------------------
  var FEEDS = {
    'waves-trending': { title: 'Trending this week', path: '/trending/all/week', style: 'hero' },
    'waves-movies': { title: 'Popular movies', path: '/movie/popular', type: 'movie' },
    'waves-tv': { title: 'Popular series', path: '/tv/popular', type: 'tv' },
    'waves-top-movies': { title: 'Top rated movies', path: '/movie/top_rated', type: 'movie' },
    'waves-top-tv': { title: 'Top rated series', path: '/tv/top_rated', type: 'tv' }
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
    var key = FEEDS[feedId] ? feedId : 'waves-trending';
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
