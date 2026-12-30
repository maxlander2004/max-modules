(function () {
  'use strict';

  var MODULE = 'FibWatch';
  var TMDB_KEY = '439c478a771f35c05022f9feabcca01c';
  var TMDB_BASE = 'https://api.themoviedb.org/3';
  var TMDB_IMG = 'https://image.tmdb.org/t/p/w500';
  var DEFAULT_BASE = 'https://fibwatch.art';
  var DOMAIN_LIST = 'https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  var COOKIE = 'pop_up_18=yes';

  function log(msg) { try { console.log('[' + MODULE + '] ' + String(msg || '')); } catch (_) {} }
  function clean(v) { return String(v == null ? '' : v).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
  function enc(v) { return encodeURIComponent(String(v == null ? '' : v)); }
  function absUrl(base, v) {
    var p = String(v || '').trim();
    if (!p) return '';
    if (/^https?:\/\//i.test(p)) return p;
    try { return new URL(p, base).href; } catch (_) { return p; }
  }
  function normalize(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

  function withTimeout(p, ms, label) {
    var timer;
    return Promise.race([
      p,
      new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error(MODULE + ' ' + (label || 'request') + ' timed out')); }, Math.max(1, ms)); })
    ]).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
  }

  async function readText(res) {
    if (!res) return '';
    if (typeof res.body === 'string' && res.body) return res.body;
    if (typeof res.text === 'function') { try { var t = await res.text(); if (typeof t === 'string' && t) return t; } catch (_) {} }
    return '';
  }

  async function request(url, headers, method, body, timeoutMs) {
    var h = {};
    if (headers && typeof headers === 'object') { for (var k in headers) { if (Object.prototype.hasOwnProperty.call(headers, k)) h[k] = headers[k]; } }
    var existingCookie = h['Cookie'] || h['cookie'];
    if (existingCookie) {
      if (String(existingCookie).indexOf(COOKIE) === -1) h['Cookie'] = String(existingCookie) + '; ' + COOKIE;
    } else {
      h['Cookie'] = COOKIE;
    }
    headers = h;
    var call;
    if (typeof fetchv2 === 'function') call = fetchv2(url, headers || {}, method || 'GET', body == null ? null : body);
    else if (typeof fetch === 'function') call = fetch(url, { method: method || 'GET', headers: headers || {}, body: body == null ? undefined : body });
    else throw new Error(MODULE + ': no HTTP transport');
    var res = await withTimeout(call, timeoutMs || 20000, 'request');
    var text = await readText(res);
    var status = Number(res && res.status) || 0;
    var finalUrl = (res && (res.finalUrl || res.url)) || url;
    return { status: status, ok: status >= 200 && status < 300, text: text, headers: res && res.headers ? res.headers : {}, finalUrl: finalUrl };
  }

  function isCfChallenge(res) {
    if (!res) return false;
    if (res.status === 403) return true;
    var t = String(res.text || '').toLowerCase();
    if (t.indexOf('just a moment') !== -1) return true;
    if (t.indexOf('cf-chl') !== -1) return true;
    if (t.indexOf('cf_chl') !== -1) return true;
    if (t.indexOf('challenge-platform') !== -1) return true;
    if (t.indexOf('cf-browser-verification') !== -1) return true;
    return false;
  }

  function cfMessage() {
    return 'FibWatch is checking this connection. Try again on mobile data.';
  }

  function blockedOrCf(res, url) {
    if (!res) return MODULE + ' did not respond.';
    if (isCfChallenge(res)) return cfMessage();
    if (res.status === 451) return 'FibWatch does not offer this title in your region (HTTP 451).';
    if (res.status === 0) return 'FibWatch did not respond. Check your connection.';
    if (res.status >= 500) return 'FibWatch server error (HTTP ' + res.status + '). Try again later.';
    if (!res.ok) return 'FibWatch request failed (HTTP ' + res.status + ').';
    return null;
  }

  async function getBase() {
    try {
      var r = await request(DOMAIN_LIST, { 'User-Agent': UA }, 'GET', null, 15000);
      if (r.ok) {
        var data = JSON.parse(r.text || '{}');
        if (data && data.fibwatch) return String(data.fibwatch).replace(/\/+$/, '');
      }
    } catch (_) {}
    return DEFAULT_BASE;
  }

  async function tmdbSearch(query) {
    var url = TMDB_BASE + '/search/multi?api_key=' + TMDB_KEY + '&query=' + enc(query) + '&language=en-US&page=1';
    var r = await request(url, { 'User-Agent': UA, 'Accept': 'application/json' }, 'GET', null, 15000);
    if (!r.ok) throw new Error(MODULE + ' TMDB search failed (HTTP ' + r.status + ').');
    var data = JSON.parse(r.text || '{}');
    return Array.isArray(data.results) ? data.results : [];
  }

  async function tmdbDetails(id, type) {
    var t = type === 'tv' ? 'tv' : 'movie';
    var url = TMDB_BASE + '/' + t + '/' + id + '?api_key=' + TMDB_KEY + '&language=en-US';
    var r = await request(url, { 'User-Agent': UA, 'Accept': 'application/json' }, 'GET', null, 15000);
    if (!r.ok) throw new Error(MODULE + ' TMDB details failed (HTTP ' + r.status + ').');
    return JSON.parse(r.text || '{}');
  }

  async function fibwatchSearch(base, title) {
    var url = base + '/search?keyword=' + enc(title) + '&page_id=1';
    var r = await request(url, { 'User-Agent': UA, 'Accept': 'text/html', 'Referer': base + '/', 'Cookie': COOKIE }, 'GET', null, 20000);
    var msg = blockedOrCf(r, url);
    if (msg) throw new Error(msg);
    var out = [];
    var re = /<div class="video-thumb">[\s\S]*?<\/div>/g;
    var blocks = r.text.match(re) || [];
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      var am = b.match(/<a[^>]*href="([^"]+)"/);
      var imgm = b.match(/<img[^>]*src="([^"]+)"/);
      var altm = b.match(/<img[^>]*alt="([^"]*)"/);
      var pm = b.match(/<p class="hptag">([^<]*)<\/p>/);
      var name = pm ? clean(pm[1]) : (altm ? clean(altm[1]) : '');
      if (am && name) {
        out.push({ url: absUrl(base, am[1]), title: name, image: absUrl(base, imgm ? imgm[1] : '') });
      }
    }
    return out;
  }

  function bestMatch(results, title, year) {
    var target = normalize(title);
    var best = null, bestScore = 0;
    for (var i = 0; i < results.length; i++) {
      var item = results[i];
      var cand = normalize(item.title);
      var score = cand === target ? 2 : (cand.indexOf(target) !== -1 || target.indexOf(cand) !== -1 ? 1 : 0);
      var y = Number((item.title.match(/\b(19|20)\d{2}\b/) || [])[0]);
      if (year && y) score += y === year ? 0.3 : -0.2;
      if (score > bestScore) { best = item; bestScore = score; }
    }
    return bestScore >= 1 ? best : null;
  }

  function findVideoId(html) {
    var m = html.match(/id=["']video-id["'][^>]*value=["']([^"']+)["']/i);
    if (m) return m[1];
    m = html.match(/<input[^>]*id=["']video-id["'][^>]*value=["']([^"']+)["']/i);
    if (m) return m[1];
    m = html.match(/value=["']([^"']+)["'][^>]*id=["']video-id["']/i);
    if (m) return m[1];
    return '';
  }

  async function extractPageStreams(base, pageUrl) {
    var r = await request(pageUrl, { 'User-Agent': UA, 'Accept': 'text/html', 'Referer': base + '/', 'Cookie': COOKIE }, 'GET', null, 20000);
    var msg = blockedOrCf(r, pageUrl);
    if (msg) throw new Error(msg);
    var html = r.text;
    var videoId = findVideoId(html);
    var out = [];
    var pageTitle = '';
    var ogm = html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i);
    if (ogm) pageTitle = clean(ogm[1]);

    if (!videoId) {
      var vm = html.match(/var\s+VIDEO_URL\s*=\s*["']([^"']+)["']/i);
      if (vm) {
        var u = absUrl(base, vm[1]);
        if (/^https?:/i.test(u)) out.push({ url: u, quality: 'Auto', label: pageTitle || 'Auto', title: pageTitle });
      }
      return out;
    }

    var ajaxUrl = base + '/ajax/resolution_switcher.php?video_id=' + enc(videoId);
    var ar = await request(ajaxUrl, { 'User-Agent': UA, 'Accept': '*/*', 'Referer': pageUrl, 'X-Requested-With': 'XMLHttpRequest', 'Cookie': COOKIE }, 'GET', null, 20000);
    var amsg = blockedOrCf(ar, ajaxUrl);
    if (amsg) throw new Error(amsg);
    var text = ar.text || '';
    var push = function (url, label) {
      var au = absUrl(base, url);
      if (!/^https?:/i.test(au)) return;
      if (out.some(function (s) { return s.url === au; })) return;
      var q = (label || au).match(/(2160p|1080p|720p|480p|360p|4k)/i);
      out.push({ url: au, quality: q ? q[0] : 'Auto', label: label || (pageTitle || 'Auto'), title: pageTitle || 'Auto' });
    };
    try {
      var json = JSON.parse(text);
      var walk = function (obj) {
        if (!obj) return;
        if (typeof obj === 'string' && /^(https?:)?\/\//i.test(obj) && /\.(m3u8|mp4|mkv)(\?|$)/i.test(obj)) push(obj);
        else if (Array.isArray(obj)) obj.forEach(walk);
        else if (typeof obj === 'object') Object.keys(obj).forEach(function (k) { walk(obj[k]); });
      };
      walk(json);
    } catch (_) {
      var re = /(?:https?:)?\\?\/\\?\/?["']?([^"'\s<>]+?\.(?:m3u8|mp4|mkv)(?:\?[^"'\s<>]*)?)/gi;
      var m;
      while ((m = re.exec(text))) push(m[1].replace(/\\\//g, '/'));
    }
    return out;
  }

  async function episodePage(base, seriesUrl, season, episode) {
    var r = await request(seriesUrl, { 'User-Agent': UA, 'Accept': 'text/html', 'Referer': base + '/', 'Cookie': COOKIE }, 'GET', null, 20000);
    var msg = blockedOrCf(r, seriesUrl);
    if (msg) throw new Error(msg);
    var videoId = findVideoId(r.text);
    if (!videoId) return null;
    var ajaxUrl = base + '/ajax/episodes.php?video_id=' + enc(videoId);
    var ar = await request(ajaxUrl, { 'User-Agent': UA, 'Accept': '*/*', 'Referer': seriesUrl, 'Cookie': COOKIE, 'X-Requested-With': 'XMLHttpRequest' }, 'GET', null, 20000);
    var amsg = blockedOrCf(ar, ajaxUrl);
    if (amsg) throw new Error(amsg);
    var body = ar.text || '';
    var data = null;
    try { data = JSON.parse(body); } catch (_) { data = null; }
    var items = data && (data.episodes || data.data || data.items);
    var epText = 's' + String(season).padStart(2, '0') + 'e' + String(episode).padStart(2, '0');
    if (Array.isArray(items)) {
      var found = items.find(function (item) {
        var t = ((item.display || '') + ' ' + (item.title || '')).toLowerCase();
        var mm = t.match(/s\s*(\d{1,2})\s*e\s*(\d{1,3})/i);
        if (mm) return Number(mm[1]) === Number(season) && Number(mm[2]) === Number(episode);
        var sm = t.match(/\bseason\s*(\d+)\b/i);
        var em = t.match(/\bepisode\s*(\d+)\b/i);
        return Number(sm && sm[1]) === Number(season) && Number(em && em[1]) === Number(episode);
      });
      if (found && found.url) return absUrl(base, found.url);
    }
    // fallback: parse html links
    var href = null;
    var re = /<a[^>]*href="([^"]+)"[^>]*>/gi;
    var m;
    while ((m = re.exec(body))) {
      // check surrounding text via crude: use the whole body slice
    }
    // simpler: search for an anchor whose text contains sXXeYY
    var anchorRe = /<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    var am;
    while ((am = anchorRe.exec(body))) {
      var txt = clean(am[2]).toLowerCase();
      var mm2 = txt.match(/s\s*(\d{1,2})\s*e\s*(\d{1,3})/i);
      var sm2 = txt.match(/\bseason\s*(\d+)\b/i);
      var em2 = txt.match(/\bepisode\s*(\d+)\b/i);
      if ((mm2 && Number(mm2[1]) === Number(season) && Number(mm2[2]) === Number(episode)) ||
          (Number(sm2 && sm2[1]) === Number(season) && Number(em2 && em2[1]) === Number(episode))) {
        href = am[1]; break;
      }
    }
    return href ? absUrl(base, href) : null;
  }

  function parseMarker(s) {
    // tmdb:<id>:<type>[:season:episode]
    var parts = String(s || '').split(':');
    if (parts[0] !== 'tmdb') return null;
    var id = parts[1];
    var type = parts[2] || 'movie';
    var season = parts[3] ? Number(parts[3]) : null;
    var episode = parts[4] ? Number(parts[4]) : null;
    return { id: id, type: type, season: season, episode: episode };
  }

  async function fibwatchPageUrl(base, title, year) {
    var variants = [title, String(title || '').replace(/:/g, ' '), String(title || '').replace(/[^a-zA-Z0-9 ]/g, ' ')];
    var seen = {};
    for (var i = 0; i < variants.length; i++) {
      var v = clean(variants[i]);
      if (!v || seen[v]) continue;
      seen[v] = true;
      try {
        var results = await fibwatchSearch(base, v);
        var match = bestMatch(results, title, year);
        if (match) return match.url;
      } catch (e) { log('fibwatchPageUrl: ' + (e && e.message)); }
    }
    return null;
  }

  // ---- Vesper API ----

  async function searchResults(query) {
    var q = clean(query);
    if (!q) return [];
    var tmdbResults = [];
    try {
      var r = await tmdbSearch(q);
      for (var i = 0; i < r.length && tmdbResults.length < 15; i++) {
        var it = r[i];
        if (it.media_type !== 'movie' && it.media_type !== 'tv') continue;
        var title = it.title || it.name || '';
        if (!title) continue;
        var year = '';
        var d = it.release_date || it.first_air_date || '';
        if (d) year = d.slice(0, 4);
        var poster = it.poster_path ? (TMDB_IMG + it.poster_path) : '';
        tmdbResults.push({
          id: 'tmdb:' + it.id + ':' + it.media_type,
          href: 'tmdb:' + it.id + ':' + it.media_type,
          title: title + (year ? ' (' + year + ')' : ''),
          image: poster,
          poster: poster,
          type: it.media_type === 'tv' ? 'tv' : 'movie',
          mediaType: it.media_type === 'tv' ? 'tv' : 'movie'
        });
      }
    } catch (e) { log('searchResults tmdb: ' + (e && e.message)); }
    return tmdbResults;
  }

  async function extractDetails(urlOrId) {
    var m = parseMarker(urlOrId);
    if (!m) return { title: 'Unavailable', description: 'Could not load this title.' };
    try {
      var data = await tmdbDetails(m.id, m.type);
      var title = (m.type === 'tv' ? data.name : data.title) || 'Unavailable';
      var desc = data.overview || '';
      var poster = data.poster_path ? (TMDB_IMG + data.poster_path) : '';
      return {
        title: title,
        description: desc,
        synopsis: desc,
        image: poster,
        poster: poster,
        type: m.type === 'tv' ? 'tv' : 'movie',
        mediaType: m.type === 'tv' ? 'tv' : 'movie',
        status: 'Free on FibWatch',
        releaseDate: (m.type === 'tv' ? data.first_air_date : data.release_date) || ''
      };
    } catch (e) {
      return { title: 'Unavailable', description: 'Could not load this title on FibWatch.' };
    }
  }

  async function extractEpisodes(seriesId) {
    var m = parseMarker(seriesId);
    if (!m) return [];
    if (m.type !== 'tv') {
      return [{ id: seriesId, href: seriesId, number: 1, episodeNumber: 1, title: 'Movie', season: 1 }];
    }
    var base = await getBase();
    var data;
    try { data = await tmdbDetails(m.id, 'tv'); } catch (_) { return []; }
    var title = data.name || '';
    var year = (data.first_air_date || '').slice(0, 4);
    var numSeasons = (data.number_of_seasons) || 1;
    var out = [];
    var pageUrl = null;
    try { pageUrl = await fibwatchPageUrl(base, title, year); } catch (e) { log('fibwatchPageUrl: ' + (e && e.message)); }
    if (pageUrl) {
      for (var s = 1; s <= Math.min(numSeasons, 20); s++) {
        // fetch episodes.php via video_id from series page
        try {
          var r = await request(pageUrl, { 'User-Agent': UA, 'Accept': 'text/html', 'Referer': base + '/', 'Cookie': COOKIE }, 'GET', null, 20000);
          if (isCfChallenge(r)) break;
          var vid = findVideoId(r.text);
          if (!vid) break;
          var ar = await request(base + '/ajax/episodes.php?video_id=' + enc(vid), { 'User-Agent': UA, 'Accept': '*/*', 'Referer': pageUrl, 'Cookie': COOKIE, 'X-Requested-With': 'XMLHttpRequest' }, 'GET', null, 20000);
          if (isCfChallenge(ar)) break;
          var body = ar.text || '';
          var j = null;
          try { j = JSON.parse(body); } catch (_) { j = null; }
          var items = j && (j.episodes || j.data || j.items);
          if (Array.isArray(items)) {
            for (var i = 0; i < items.length; i++) {
              var it = items[i];
              var txt = ((it.display || '') + ' ' + (it.title || '')).toLowerCase();
              var mm = txt.match(/s\s*(\d{1,2})\s*e\s*(\d{1,3})/i);
              var sm = txt.match(/\bseason\s*(\d+)\b/i);
              var em = txt.match(/\bepisode\s*(\d+)\b/i);
              var season = mm ? Number(mm[1]) : (sm ? Number(sm[1]) : s);
              var episode = mm ? Number(mm[2]) : (em ? Number(em[1]) : (i + 1));
              if (!season || !episode) continue;
              if (season !== s) continue;
              if (out.some(function (x) { return x.season === season && x.number === episode; })) continue;
              out.push({
                id: 'tmdb:' + m.id + ':tv:' + season + ':' + episode,
                href: 'tmdb:' + m.id + ':tv:' + season + ':' + episode,
                season: season,
                number: episode,
                episodeNumber: episode,
                title: clean(it.title || it.display || ('Episode ' + episode))
              });
            }
          } else {
            // parse anchors
            var anchorRe = /<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
            var am;
            while ((am = anchorRe.exec(body))) {
              var txt2 = clean(am[2]).toLowerCase();
              var mm2 = txt2.match(/s\s*(\d{1,2})\s*e\s*(\d{1,3})/i);
              var sm2 = txt2.match(/\bseason\s*(\d+)\b/i);
              var em2 = txt2.match(/\bepisode\s*(\d+)\b/i);
              var season2 = mm2 ? Number(mm2[1]) : (sm2 ? Number(sm2[1]) : null);
              var episode2 = mm2 ? Number(mm2[2]) : (em2 ? Number(em2[1]) : null);
              if (!season2 || !episode2) continue;
              if (season2 !== s) continue;
              if (out.some(function (x) { return x.season === season2 && x.number === episode2; })) continue;
              out.push({
                id: 'tmdb:' + m.id + ':tv:' + season2 + ':' + episode2,
                href: 'tmdb:' + m.id + ':tv:' + season2 + ':' + episode2,
                season: season2,
                number: episode2,
                episodeNumber: episode2,
                title: clean(am[2]) || ('Episode ' + episode2)
              });
            }
          }
        } catch (e) { log('extractEpisodes s' + s + ': ' + (e && e.message)); }
      }
    }
    if (!out.length) {
      // fallback: single episode
      out.push({ id: seriesId, href: seriesId, number: 1, episodeNumber: 1, title: 'Episode 1', season: 1 });
    }
    return out.sort(function (a, b) { return a.season - b.season || a.number - b.number; }).slice(0, 500);
  }

  async function extractStreamUrl(episodeHref) {
    var m = parseMarker(episodeHref);
    if (!m) return { streams: [], subtitles: [], error: { message: 'Invalid title reference.' } };
    var base = await getBase();
    var data;
    try { data = await tmdbDetails(m.id, m.type); } catch (e) {
      return { streams: [], subtitles: [], error: { message: 'Could not load title details.' } };
    }
    var title = (m.type === 'tv' ? data.name : data.title) || '';
    var year = (m.type === 'tv' ? data.first_air_date : data.release_date || '').slice(0, 4);
    var pageUrl = null;
    try { pageUrl = await fibwatchPageUrl(base, title, year); } catch (e) {
      var msg = String(e && e.message || e);
      if (/checking this connection/i.test(msg) || /403/.test(msg)) return { streams: [], subtitles: [], error: { code: 'forbidden', message: cfMessage() } };
      return { streams: [], subtitles: [], error: { message: 'Could not find this title on FibWatch.' } };
    }
    if (!pageUrl) return { streams: [], subtitles: [], error: { message: 'Could not find this title on FibWatch.' } };

    var targetPage = pageUrl;
    if (m.type === 'tv' && m.season && m.episode) {
      try {
        var epUrl = await episodePage(base, pageUrl, m.season, m.episode);
        if (epUrl) targetPage = epUrl;
      } catch (e) {
        var msg2 = String(e && e.message || e);
        if (/checking this connection/i.test(msg2) || /403/.test(msg2)) return { streams: [], subtitles: [], error: { code: 'forbidden', message: cfMessage() } };
      }
    }

    var streamsArr = [];
    try {
      streamsArr = await extractPageStreams(base, targetPage);
    } catch (e) {
      var msg3 = String(e && e.message || e);
      if (/checking this connection/i.test(msg3) || /403/.test(msg3)) return { streams: [], subtitles: [], error: { code: 'forbidden', message: cfMessage() } };
      return { streams: [], subtitles: [], error: { message: 'No playable stream found on FibWatch for this title.' } };
    }

    if (!streamsArr.length) {
      return { streams: [], subtitles: [], error: { code: 'no_stream', message: 'No playable stream found on FibWatch for this title.' } };
    }

    var streams = streamsArr.map(function (s) {
      var type = /\.m3u8(\?|$)/i.test(s.url) ? 'm3u8' : 'mp4';
      return {
        url: s.url,
        type: type,
        streamType: type,
        quality: s.quality || 'Auto',
        label: s.label || s.quality || 'Auto',
        headers: { 'Referer': targetPage, 'User-Agent': UA, 'Cookie': COOKIE },
        requiresHeaders: true,
        lang: 'en'
      };
    });

    return {
      url: streams[0].url,
      streams: streams,
      headers: { 'Referer': targetPage, 'User-Agent': UA, 'Cookie': COOKIE },
      streamType: streams[0].type,
      quality: streams[0].quality,
      defaultQuality: streams[0].quality,
      qualities: streams,
      subtitles: [],
      lang: 'en',
      provider: 'fibwatch'
    };
  }

  async function discoveryHome() {
    var sections = [];
    try {
      var r = await request(TMDB_BASE + '/trending/all/day?api_key=' + TMDB_KEY + '&language=en-US', { 'User-Agent': UA, 'Accept': 'application/json' }, 'GET', null, 15000);
      if (r.ok) {
        var data = JSON.parse(r.text || '{}');
        var items = (data.results || []).slice(0, 20).map(function (it) {
          var title = it.title || it.name || '';
          var year = (it.release_date || it.first_air_date || '').slice(0, 4);
          return {
            id: 'tmdb:' + it.id + ':' + (it.media_type === 'tv' ? 'tv' : 'movie'),
            href: 'tmdb:' + it.id + ':' + (it.media_type === 'tv' ? 'tv' : 'movie'),
            title: title + (year ? ' (' + year + ')' : ''),
            image: it.poster_path ? (TMDB_IMG + it.poster_path) : '',
            poster: it.poster_path ? (TMDB_IMG + it.poster_path) : '',
            type: it.media_type === 'tv' ? 'tv' : 'movie',
            mediaType: it.media_type === 'tv' ? 'tv' : 'movie'
          };
        });
        if (items.length) sections.push({ id: 'trending', title: 'Trending', style: 'poster', items: items });
      }
    } catch (e) { log('discoveryHome: ' + (e && e.message)); }
    if (!sections.length) throw new Error('FibWatch home did not load.');
    return { sections: sections };
  }

  async function discoveryFeed(feedId, page) {
    var p = Math.max(1, Number(page) || 1);
    var items = [];
    try {
      var r = await request(TMDB_BASE + '/trending/all/day?api_key=' + TMDB_KEY + '&language=en-US&page=' + p, { 'User-Agent': UA, 'Accept': 'application/json' }, 'GET', null, 15000);
      if (r.ok) {
        var data = JSON.parse(r.text || '{}');
        items = (data.results || []).map(function (it) {
          var title = it.title || it.name || '';
          var year = (it.release_date || it.first_air_date || '').slice(0, 4);
          return {
            id: 'tmdb:' + it.id + ':' + (it.media_type === 'tv' ? 'tv' : 'movie'),
            href: 'tmdb:' + it.id + ':' + (it.media_type === 'tv' ? 'tv' : 'movie'),
            title: title + (year ? ' (' + year + ')' : ''),
            image: it.poster_path ? (TMDB_IMG + it.poster_path) : '',
            poster: it.poster_path ? (TMDB_IMG + it.poster_path) : '',
            type: it.media_type === 'tv' ? 'tv' : 'movie',
            mediaType: it.media_type === 'tv' ? 'tv' : 'movie'
          };
        });
      }
    } catch (e) { log('discoveryFeed: ' + (e && e.message)); }
    return { feedId: feedId || 'trending', page: p, items: items.slice(0, 20), hasMore: items.length >= 20 };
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