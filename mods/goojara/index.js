/**
 * Goojara 1.0.0 - free movies and TV from Goojara (ww1.goojara.to).
 * Search via xmre.php; details/episodes scraped from the title page; streams
 * resolved through Goojara's go.php redirect to Wootly, then Wootly's grabm
 * endpoint, which returns a direct MP4 on a CDN (nebula.to) with a signed URL.
 * The final CDN link expires in about 4 hours; re-call extractStreamUrl for a
 * fresh one. Range/206 could not be verified from the cloud server because the
 * CDN blocks datacenter IPs; it is expected to work on a phone.
 */
(function () {
  'use strict';

  var MODULE = 'Goojara';
  var SITE = 'https://ww1.goojara.to';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
  var SEARCH_Z = 'Mwxxa3Vnaw';
  var SEARCH_X = 'b3716e05ff';
  var SEARCH_COOKIE = 'aGooz=b2orla8fv69k6a7c31knrqkljg';

  function log(msg) { try { console.log('[' + MODULE + '] ' + String(msg || '')); } catch (_) {} }
  function clean(value) { return String(value == null ? '' : value).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
  function enc(value) { return encodeURIComponent(String(value == null ? '' : value)); }
  function absUrl(path) {
    var p = String(path || '').trim();
    if (!p) return '';
    if (/^https?:\/\//i.test(p)) return p;
    if (p.charAt(0) === '/') return SITE + p;
    return SITE + '/' + p;
  }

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
    var finalUrl = (res && (res.finalUrl || res.url)) || url;
    return { status: status, ok: status >= 200 && status < 300, text: text, headers: res && res.headers ? res.headers : {}, finalUrl: finalUrl };
  }

  function blockedOrCf(res, url) {
    if (res.status === 451) return 'Goojara/CDN blocks this network (HTTP 451). Try mobile data or another network.';
    if (res.status === 403) return 'Goojara refused this request (HTTP 403), likely Cloudflare. Try again on mobile data.';
    if (res.status === 0) return 'Goojara did not respond. Check your connection.';
    if (res.status >= 500) return 'Goojara server error (HTTP ' + res.status + '). Try again later.';
    return null;
  }

  async function fetchPage(url) {
    // First fetch with no cookie to obtain the aGooz Set-Cookie.
    var r = await request(url, { 'User-Agent': UA, 'Accept': '*/*', 'Referer': SITE + '/' }, 'GET', null, 15000);
    var msg = blockedOrCf(r, url);
    if (msg) throw new Error(msg);
    var cookie = '';
    var sc = (r.headers && (r.headers['set-cookie'] || r.headers['Set-Cookie'])) || '';
    var m = String(sc).match(/aGooz=([^;]+)/);
    if (m) cookie = 'aGooz=' + m[1];
    var ck = r.text.match(/_3chk\('([^']+)','([^']+)'\)/);
    if (ck) cookie = (cookie ? cookie + '; ' : '') + ck[1] + '=' + ck[2];
    if (!cookie) cookie = SEARCH_COOKIE;
    // Re-fetch with cookie to get the full page (some content needs it).
    var r2 = await request(url, { 'User-Agent': UA, 'Accept': '*/*', 'Referer': SITE + '/', 'Cookie': cookie }, 'GET', null, 15000);
    var msg2 = blockedOrCf(r2, url);
    if (msg2) throw new Error(msg2);
    if (r2.text && r2.text.length > r.text.length) return { html: r2.text, cookie: cookie };
    return { html: r.text, cookie: cookie };
  }

  function parseSearchResults(html) {
    var out = [], seen = {};
    var re = /<li>\s*<a href="([^"]+)">\s*<div class="i[mte]">\s*<strong>([^<]+)<\/strong>\s*\((\d{4})\)/g;
    var m;
    while ((m = re.exec(html))) {
      var href = m[1].trim();
      var title = clean(m[2]) + ' (' + m[3] + ')';
      var id = SITE + (href.charAt(0) === '/' ? href : '/' + href);
      if (seen[id]) continue;
      seen[id] = true;
      out.push({ href: id, title: title });
    }
    return out;
  }

  async function searchResults(query) {
    var q = clean(query);
    if (!q) return [];
    var body = 'z=' + SEARCH_Z + '&x=' + SEARCH_X + '&q=' + enc(q);
    var r = await request(SITE + '/xmre.php', {
      'User-Agent': UA, 'Accept': '*/*', 'Content-Type': 'application/x-www-form-urlencoded',
      'Referer': SITE + '/', 'Cookie': SEARCH_COOKIE
    }, 'POST', body, 15000);
    var msg = blockedOrCf(r, SITE + '/xmre.php');
    if (msg) throw new Error(msg);
    var items = parseSearchResults(r.text);
    // Resolve each to get final title/poster (limit 12).
    var out = [], seen = {};
    var batch = items.slice(0, 12);
    for (var i = 0; i < batch.length; i += 4) {
      var chunk = batch.slice(i, i + 4);
      var res = await Promise.all(chunk.map(async function (it) {
        try {
          var pg = await fetchPage(it.href);
          var html = pg.html;
          // final href: for series keep the series page; for movies use the snfo link if present
          var isSeries = /id="sesh"/.test(html);
          var fm = html.match(/<div class="snfo">\s*<h1>\s*<a href="([^"]+)"/);
          var finalHref = (isSeries || !fm) ? it.href : absUrl(fm[1]);
          // poster
          var pm = html.match(/<div class="imrl">\s*<img[^>]*src="([^"]+)"/);
          var poster = pm ? absUrl(pm[1]) : '';
          // title from marl h1
          var tm = html.match(/<div class="marl"><h1>([^<]+)/);
          var title = tm ? clean(tm[1]) : it.title;
          return { id: finalHref, href: finalHref, title: title, image: poster, poster: poster, type: 'movie', mediaType: 'movie' };
        } catch (e) { return null; }
      }));
      for (var j = 0; j < res.length; j++) {
        var it = res[j];
        if (!it) continue;
        if (seen[it.id]) continue;
        seen[it.id] = true;
        out.push(it);
      }
    }
    return out;
  }

  async function extractDetails(urlOrId) {
    var pg;
    try { pg = await fetchPage(urlOrId); } catch (e) {
      return { title: 'Unavailable', description: 'Could not load this title on Goojara.' };
    }
    var html = pg.html;
    var tm = html.match(/<div class="marl"><h1>([^<]+)/);
    var title = tm ? clean(tm[1]) : 'Unavailable';
    // remove trailing (year)
    title = title.replace(/\s*\(\d{4}\)\s*$/, '').trim();
    var poster = '';
    var pm = html.match(/id="poster"[^>]*>[\s\S]*?<img[^>]*src="([^"]+)"/);
    if (pm) poster = absUrl(pm[1]);
    if (!poster) { var pm2 = html.match(/<img[^>]*id="poster"[^>]*src="([^"]+)"/); if (pm2) poster = absUrl(pm2[1]); }
    var dm = html.match(/<div class="fimm">\s*<p>([\s\S]*?)<\/p>/);
    var desc = dm ? clean(dm[1]) : '';
    var isSeries = /id="sesh"/.test(html);
    var imdb = '';
    var im = html.match(/id="imdb"[^>]*data-ubv="([^"]+)"/);
    if (im) imdb = im[1].split(',')[0];
    return {
      title: title || 'Unavailable',
      description: desc,
      synopsis: desc,
      image: poster,
      poster: poster,
      type: isSeries ? 'tv' : 'movie',
      mediaType: isSeries ? 'tv' : 'movie',
      status: 'Free on Goojara'
    };
  }

  async function extractEpisodes(seriesId) {
    var pg;
    try { pg = await fetchPage(seriesId); } catch (e) { return []; }
    var html = pg.html;
    if (!/id="sesh"/.test(html)) {
      // movie: single "episode"
      return [{ id: seriesId, href: seriesId, number: 1, episodeNumber: 1, title: 'Movie' }];
    }
    // total seasons from buttons
    var seasons = [];
    var btnRe = /<button[^>]*data-season="(\d+)"/g;
    var bm;
    while ((bm = btnRe.exec(html))) seasons.push(parseInt(bm[1], 10));
    var maxSeason = seasons.length ? Math.max.apply(null, seasons) : 1;
    var out = [];
    for (var s = 1; s <= maxSeason; s++) {
      var r;
      try { r = await request(seriesId.split('?')[0] + '?s=' + s, { 'User-Agent': UA, 'Accept': '*/*', 'Referer': SITE + '/' }, 'GET', null, 15000); } catch (e) { continue; }
      if (!r.ok) continue;
      var sehoRe = /<div class="seho">[\s\S]*?<\/div>\s*<\/div>/g;
      var m;
      while ((m = sehoRe.exec(r.text))) {
        var block = m[0];
        var hrefM = block.match(/<h1>\s*<a href="([^"]+)"/);
        var titleM = block.match(/<h1>\s*<a[^>]*>([^<]+)<\/a>/);
        var numM = block.match(/<span class="sea">\s*(\d+)\s*<\/span>/);
        var seasonM = block.match(/<span>Season\s*(\d+)<\/span>/i);
        if (!hrefM) continue;
        var href = absUrl(hrefM[1]);
        var num = numM ? parseInt(numM[1], 10) : (out.length + 1);
        if (!num) continue;
        out.push({
          id: href, href: href,
          season: seasonM ? parseInt(seasonM[1], 10) : s,
          number: num, episodeNumber: num,
          title: titleM ? clean(titleM[1]) : ('Episode ' + num)
        });
      }
    }
    return out.sort(function (a, b) { return a.season - b.season || a.number - b.number; }).slice(0, 500);
  }

  // ---- streams via Wootly ----

  async function wootlyStream(outerUrl) {
    // First fetch the outer Wootly page to get the iframe src.
    var r0 = await request(outerUrl, { 'User-Agent': UA, 'Accept': 'text/html', 'Referer': 'https://www.wootly.ch/' }, 'GET', null, 15000);
    if (!r0.ok) return null;
    var im = r0.text.match(/<iframe[^>]*src="([^"]+)"/);
    if (!im) return null;
    var iframeUrl = absUrl(im[1]);
    // POST qdfx=1 to the iframe url
    var r = await request(iframeUrl, {
      'User-Agent': UA, 'Accept': 'text/html', 'Content-Type': 'application/x-www-form-urlencoded',
      'Referer': 'https://www.wootly.ch/'
    }, 'POST', 'qdfx=1', 15000);
    if (!r.ok) return null;
    var vdM = r.text.match(/var vd="([^"]+)"/);
    var tkM = r.text.match(/tk="([^"]+)"/);
    if (!vdM || !tkM) return null;
    var vd = vdM[1], tk = tkM[1];
    var host = iframeUrl.match(/^https?:\/\/[^/]+/)[0];
    var grabUrl = host + '/grabm?t=' + enc(tk) + '&id=' + enc(vd);
    var r2 = await request(grabUrl, { 'User-Agent': UA, 'Accept': '*/*', 'Referer': iframeUrl }, 'GET', null, 15000);
    if (!r2.ok) return null;
    var videoUrl = r2.text.trim();
    if (!/^https?:\/\//.test(videoUrl)) return null;
    return videoUrl;
  }

  async function extractStreamUrl(episodeHref) {
    var pg;
    try { pg = await fetchPage(episodeHref); } catch (e) {
      var m = String(e && e.message || e);
      if (/451/.test(m)) return { streams: [], subtitles: [], error: { code: 'page', message: 'Goojara page step failed: region block (HTTP 451).' } };
      if (/403/.test(m)) return { streams: [], subtitles: [], error: { code: 'page', message: 'Goojara page step failed: refused (HTTP 403). Try mobile data.' } };
      return { streams: [], subtitles: [], error: { code: 'page', message: 'Goojara page step failed: ' + (m || 'could not load title') } };
    }
    var html = pg.html;
    var cookie = pg.cookie;
    // collect go.php links with labels
    var links = [];
    var re = /<a class=["']bcg["']\s+href=["']([^"']+)["'][^>]*>([^<]*(?:<span>[^<]*<\/span>)?)/g;
    var m;
    while ((m = re.exec(html))) {
      var href = m[1];
      var label = clean(m[2].replace(/<[^>]+>/g, ' '));
      links.push({ href: absUrl(href), label: label || 'Stream' });
    }
    if (!links.length) {
      return { streams: [], subtitles: [], error: { code: 'link_host', message: 'Goojara link host step failed: no stream links found on the page.' } };
    }
    // Try each link; prefer Wootly.
    var videoUrl = '', chosenLabel = '';
    var sawWootly = false;
    for (var i = 0; i < links.length; i++) {
      try {
        var lr = await request(links[i].href, {
          'User-Agent': UA, 'Accept': '*/*', 'Referer': SITE + '/', 'Cookie': cookie
        }, 'GET', null, 15000);
        var iframe = lr.finalUrl || '';
        if (!iframe || iframe === links[i].href) {
          // try Location header
          var loc = lr.headers && (lr.headers['location'] || lr.headers['Location']);
          if (loc) iframe = absUrl(loc);
        }
        if (!iframe || !/wootly/i.test(iframe)) continue;
        sawWootly = true;
        var vu = await wootlyStream(iframe);
        if (vu) { videoUrl = vu; chosenLabel = links[i].label; break; }
      } catch (e) { log('link failed: ' + (e && e.message)); }
    }
    if (!videoUrl) {
      if (!sawWootly) {
        return { streams: [], subtitles: [], error: { code: 'link_host', message: 'Goojara link host step failed: no Wootly host among the page links.' } };
      }
      return { streams: [], subtitles: [], error: { code: 'empty', message: 'Goojara empty stream: Wootly host returned no playable URL.' } };
    }
    var stream = {
      url: videoUrl, type: 'mp4', streamType: 'mp4', quality: chosenLabel || 'Auto', label: chosenLabel || 'Auto',
      headers: {}, requiresHeaders: false, lang: 'en'
    };
    return {
      url: videoUrl,
      streams: [stream],
      headers: {},
      streamType: 'mp4',
      quality: chosenLabel || 'Auto',
      defaultQuality: chosenLabel || 'Auto',
      qualities: [stream],
      subtitles: [],
      lang: 'en',
      provider: 'goojara'
    };
  }

  // ---- discovery ----

  async function discoveryHome() {
    var sections = [];
    var pages = [
      { id: 'recent-movies', title: 'Recently Updated Movies', path: 'watch-movies-recent' },
      { id: 'recent-series', title: 'Recently Updated Series', path: 'watch-series-recent' },
      { id: 'popular-movies', title: 'Popular Movies', path: 'watch-movies-popular' },
      { id: 'popular-series', title: 'Popular Series', path: 'watch-series-popular' }
    ];
    for (var i = 0; i < pages.length; i++) {
      try {
        var r = await request(SITE + '/' + pages[i].path + '?p=1', { 'User-Agent': UA, 'Accept': '*/*', 'Referer': SITE + '/' }, 'GET', null, 15000);
        var msg = blockedOrCf(r, SITE);
        if (msg) throw new Error(msg);
        var items = [];
        var re = /<div class="mxwd">[\s\S]*?<div class="dflex">([\s\S]*?)<\/div>/;
        // parse anchors with mtl spans
        var aRe = /<a href="([^"]+)"[^>]*title="([^"]*)"[^>]*>[\s\S]*?<img[^>]*src="([^"]+)"[^>]*>[\s\S]*?<span class="mtl">([^<]+)<\/span>/g;
        var m;
        while ((m = aRe.exec(r.text))) {
          var href = absUrl(m[1]);
          var poster = absUrl(m[3]);
          var title = clean(m[4]);
          items.push({ id: href, href: href, title: title, image: poster, poster: poster, type: 'movie', mediaType: 'movie' });
        }
        if (items.length) sections.push({ id: pages[i].id, title: pages[i].title, style: 'poster', items: items.slice(0, 20) });
      } catch (e) { log('discoveryHome ' + pages[i].id + ': ' + (e && e.message)); }
    }
    if (!sections.length) throw new Error('Goojara home did not load.');
    return { sections: sections };
  }

  async function discoveryFeed(feedId, page) {
    var p = Math.max(1, Number(page) || 1);
    var path = 'watch-movies-recent';
    // map feedId to path
    var map = { 'recent-movies': 'watch-movies-recent', 'recent-series': 'watch-series-recent', 'popular-movies': 'watch-movies-popular', 'popular-series': 'watch-series-popular' };
    if (map[feedId]) path = map[feedId];
    var items = [];
    try {
      var r = await request(SITE + '/' + path + '?p=' + p, { 'User-Agent': UA, 'Accept': '*/*', 'Referer': SITE + '/' }, 'GET', null, 15000);
      var msg = blockedOrCf(r, SITE);
      if (msg) throw new Error(msg);
      var aRe = /<a href="([^"]+)"[^>]*title="([^"]*)"[^>]*>[\s\S]*?<img[^>]*src="([^"]+)"[^>]*>[\s\S]*?<span class="mtl">([^<]+)<\/span>/g;
      var m;
      while ((m = aRe.exec(r.text))) {
        var href = absUrl(m[1]);
        var poster = absUrl(m[3]);
        var title = clean(m[4]);
        items.push({ id: href, href: href, title: title, image: poster, poster: poster, type: 'movie', mediaType: 'movie' });
      }
    } catch (e) { log('discoveryFeed: ' + (e && e.message)); }
    return { feedId: feedId, page: p, items: items.slice(0, 20), hasMore: items.length >= 20 };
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
