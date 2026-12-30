// AnimeWorld (animeworld.ac) — Italian anime. SUB ITA (Japanese audio, Italian
// subtitles) and ITA (Italian dub) are separate entries on the site; the module
// pairs them so one series offers both, and never substitutes one for the other.
// Episodes play as MP4 files from the site's own server.
(function () {
  'use strict';

  var SITE = 'https://www.animeworld.ac';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
  var HEADERS = { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/json,*/*;q=0.8', 'Accept-Language': 'it-IT,it;q=0.9,en;q=0.6', Referer: SITE + '/' };
  var pageCache = Object.create(null);

  function log(m) { try { console.log('[AnimeWorld] ' + m); } catch (_) {} }

  function decode(s) {
    return String(s == null ? '' : s)
      .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
      .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
      .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); })
      .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  }

  function withTimeout(p, ms) {
    var t;
    return Promise.race([p, new Promise(function (r) { t = setTimeout(function () { r(null); }, ms); })])
      .then(function (v) { try { clearTimeout(t); } catch (_) {} return v; });
  }

  function headerValue(headers, name) {
    if (!headers) return '';
    if (typeof headers.get === 'function') return headers.get(name) || '';
    var key = Object.keys(headers).filter(function (k) { return k.toLowerCase() === name; })[0];
    return key ? String(headers[key] || '') : '';
  }

  async function request(url, extra, opts) {
    var o = opts || {};
    try {
      var res = await withTimeout(fetchv2(url, Object.assign({}, HEADERS, extra || {}), 'GET', null,
        { timeoutMs: o.timeoutMs || 15000, maxBytesHint: o.maxBytes || 3145728 }), (o.timeoutMs || 15000) + 2000);
      if (!res) return null;
      var text = typeof res.body === 'string' ? res.body : '';
      if (!text && typeof res.text === 'function') { try { text = await res.text(); } catch (_) {} }
      var json;
      if (!text && o.json) {
        if (typeof res.json === 'function') { try { json = await res.json(); } catch (_) {} }
        else if (res.json && typeof res.json === 'object') json = res.json;
      }
      if (o.json && json === undefined && text) { try { json = JSON.parse(text); } catch (_) {} }
      return { status: Number(res.status || res.statusCode || 0), text: text || '', json: json, headers: res.headers || {} };
    } catch (e) {
      log('request failed: ' + (e && e.message ? e.message : e));
      return null;
    }
  }

  // ───────────────────────── Listings & pairing ─────────────────────────

  function baseTitle(t) {
    return String(t || '').replace(/\s*\(ITA\)\s*$/i, '').trim();
  }

  function slugOf(href) {
    var m = String(href || '').match(/\/play\/([^/?#"]+)/);
    return m ? m[1] : '';
  }

  // Cards: <a href="/play/slug" class="poster"><img src=...> [DUB badge] ... <a class="name" data-jtitle=...>
  function parseCards(html) {
    var out = [];
    var re = /<a href="\/play\/([^"]+)" class="poster"[^>]*>\s*<img[^>]+src="([^"]+)"[^>]*alt="([^"]*)"[^>]*\/?>([\s\S]*?)<\/a>\s*<a href="\/play\/[^"]+"[^>]*class="name"[^>]*>([\s\S]*?)<\/a>/g;
    var m;
    while ((m = re.exec(html))) {
      var title = decode(m[5]) || decode(m[3]);
      out.push({ slug: m[1], image: m[2], title: title, dub: /class="dub"/.test(m[4]) || /\(ITA\)\s*$/i.test(title) });
    }
    return out;
  }

  // One card per series: the SUB ITA entry and the ITA dub entry are paired by title.
  function pairCards(cards) {
    var groups = [];
    var byKey = Object.create(null);
    cards.forEach(function (c) {
      var key = baseTitle(c.title).toLowerCase();
      var g = byKey[key];
      if (!g) { g = byKey[key] = { title: baseTitle(c.title), image: c.image, sub: '', dub: '' }; groups.push(g); }
      if (c.dub) { if (!g.dub) g.dub = c.slug; }
      else if (!g.sub) { g.sub = c.slug; g.image = c.image || g.image; }
    });
    return groups;
  }

  function seriesHref(g) {
    return 'animeworld:' + (g.sub || '') + '|' + (g.dub || '');
  }

  function parseSeriesRef(value) {
    var s = String(value || '');
    var m = s.match(/animeworld:([^|\s]*)\|([^|\s]*)/);
    if (m) return { sub: m[1], dub: m[2] };
    var slug = slugOf(s);
    if (!slug) return null;
    return /-ita\./.test(slug) ? { sub: '', dub: slug } : { sub: slug, dub: '' };
  }

  function card(g) {
    return { title: g.title, href: seriesHref(g), image: g.image };
  }

  async function listing(path, page) {
    var p = Math.max(1, Number(page) || 1);
    var url = SITE + path + (p > 1 ? (path.indexOf('?') >= 0 ? '&' : '?') + 'page=' + p : '');
    var res = await request(url);
    if (!res || res.status !== 200) throw new Error('AnimeWorld listing HTTP ' + (res ? res.status : 0));
    return { cards: parseCards(res.text), hasMore: new RegExp('page=' + (p + 1) + '\\b').test(res.text) };
  }

  function rankFor(title, terms) {
    var t = String(title).toLowerCase();
    var best = 9;
    terms.forEach(function (q) {
      var r = t === q ? 0 : t.indexOf(q) === 0 ? (/\d\s*$/.test(t.slice(q.length)) ? 2 : 1) : t.indexOf(q) >= 0 ? 3 : 9;
      if (r < best) best = r;
    });
    return best;
  }

  // AnimeWorld indexes Japanese/Italian titles. For English names (e.g.
  // "Attack on Titan") ask AniList for the romaji title and search again.
  async function anilistTitles(query) {
    try {
      var body = JSON.stringify({ query: 'query($s:String){Page(perPage:3){media(search:$s,type:ANIME){title{romaji english}}}}', variables: { s: query } });
      var res = await withTimeout(fetchv2('https://graphql.anilist.co', { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA }, 'POST', body, { timeoutMs: 8000 }), 9000);
      if (!res) return [];
      var data = res.json && typeof res.json === 'object' ? res.json : null;
      if (!data) {
        var text = typeof res.body === 'string' ? res.body : (typeof res.text === 'function' ? await res.text() : '');
        if (!text && typeof res.json === 'function') data = await res.json(); else data = JSON.parse(text || '{}');
      }
      var media = (((data || {}).data || {}).Page || {}).media || [];
      var out = [];
      media.forEach(function (m) { if (m && m.title && m.title.romaji && out.indexOf(m.title.romaji) < 0) out.push(m.title.romaji); });
      return out.slice(0, 2);
    } catch (_) { return []; }
  }

  // The site names sequels "Title 2", not "Title Season 2".
  function siteName(q) {
    return String(q)
      .replace(/\s*\b(?:season|stagione)\s+1\b/i, '')
      .replace(/\s*\b(?:season|stagione)\s+(\d+)\b/i, ' $1')
      .replace(/\s*\b(\d+)(?:st|nd|rd|th)\s+season\b/i, ' $1')
      .trim();
  }

  async function searchResults(query, page) {
    var q = String(query || '').trim();
    var res = await listing(q ? '/search?keyword=' + encodeURIComponent(q) : '/updated', page);
    var groups = pairCards(res.cards);
    if (!q) return groups.map(card);
    var terms = [q.toLowerCase()];
    var matched = groups.some(function (g) { return rankFor(g.title, terms) <= 3; });
    var renamed = siteName(q);
    if (!matched && renamed && renamed.toLowerCase() !== q.toLowerCase()) {
      var again = await listing('/search?keyword=' + encodeURIComponent(renamed), page).catch(function () { return { cards: [] }; });
      var found = pairCards(again.cards);
      terms.push(renamed.toLowerCase());
      if (found.length) {
        groups = found;
        matched = groups.some(function (g) { return rankFor(g.title, terms) <= 3; });
      }
    }
    if ((!groups.length || !matched) && (Number(page) || 1) === 1) {
      var alts = await anilistTitles(q);
      for (var i = 0; i < alts.length; i++) {
        alts[i] = siteName(alts[i]);
        var more = await listing('/search?keyword=' + encodeURIComponent(alts[i]), 1).catch(function () { return { cards: [] }; });
        var extra = pairCards(more.cards);
        terms.push(alts[i].toLowerCase());
        var seen = Object.create(null);
        groups.forEach(function (g) { seen[g.title.toLowerCase()] = true; });
        groups = extra.filter(function (g) { return !seen[g.title.toLowerCase()]; }).concat(groups);
      }
    }
    groups = groups.map(function (g, i) { return { g: g, i: i, r: rankFor(g.title, terms) }; })
      .sort(function (a, b) { return a.r - b.r || a.i - b.i; })
      .map(function (x) { return x.g; });
    return groups.map(card);
  }

  // ───────────────────────── Series pages ─────────────────────────

  async function loadPlayPage(slug) {
    var hit = pageCache[slug];
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit;
    var res = await request(SITE + '/play/' + slug);
    if (!res || res.status !== 200 || !/class="episode"/.test(res.text)) throw new Error('AnimeWorld page unavailable (HTTP ' + (res ? res.status : 0) + ')');
    var html = res.text;
    var title = decode((html.match(/<h2 class="title"[^>]*>([\s\S]*?)<\/h2>/) || [])[1] || (html.match(/data-jtitle="([^"]+)"/) || [])[1] || '');
    var info = function (label) {
      var m = html.match(new RegExp('<dt>' + label + ':</dt>\\s*<dd>([\\s\\S]*?)</dd>'));
      return m ? m[1] : '';
    };
    // Episodes from the first server block only (the page repeats lists per server).
    var block = (html.match(/<div class="server active"[\s\S]*?(?=<div class="server |<\/div>\s*<\/div>\s*<\/div>\s*<div class="widget)/) || [html])[0];
    var eps = [];
    var seen = Object.create(null);
    var re = /<a[^>]*data-id="([A-Za-z0-9_-]+)"[^>]*data-num="([^"]+)"/g;
    var m;
    while ((m = re.exec(block))) {
      if (seen[m[1]]) continue;
      seen[m[1]] = true;
      eps.push({ id: m[1], num: m[2] });
    }
    // Matched by position, not by alt text: the page writes apostrophes as &#x27;.
    var poster = (html.match(/id="thumbnail-watch"[^>]*>\s*<img[^>]+src="([^"]+)"/) || [])[1] || '';
    var page = {
      at: Date.now(),
      title: title,
      description: decode((html.match(/<div class="desc">([\s\S]*?)<\/div>/) || [])[1] || ''),
      poster: poster,
      genres: (info('Genere').match(/>[^<]+<\/a>/g) || []).map(function (g) { return decode(g.replace(/^>/, '')); }).filter(Boolean),
      status: decode(info('Stato')),
      released: decode(info('Data di Uscita')),
      episodes: eps
    };
    var keys = Object.keys(pageCache);
    if (keys.length > 30) delete pageCache[keys[0]];
    pageCache[slug] = page;
    return page;
  }

  async function extractDetails(urlOrId) {
    var ref = parseSeriesRef(urlOrId);
    if (!ref) return { title: '', description: '' };
    var page = await loadPlayPage(ref.sub || ref.dub);
    var langs = [];
    if (ref.sub) langs.push('SUB ITA');
    if (ref.dub) langs.push('ITA');
    return {
      title: baseTitle(page.title),
      description: page.description || [page.status, page.released, langs.join(' / ')].filter(Boolean).join(' · '),
      image: page.poster,
      poster: page.poster,
      genres: page.genres,
      status: page.status,
      airdate: page.released,
      languages: langs
    };
  }

  // The episode number(s) a file covers. One file may hold two episodes ("29-30").
  function numbersFor(n) {
    var s = String(n).trim();
    if (/^\d+$/.test(s)) return [Number(s)];
    var m = s.match(/^(\d+)\s*-\s*(\d+)$/);
    var a = m ? Number(m[1]) : 0;
    var b = m ? Number(m[2]) : 0;
    if (!m || b <= a || b - a > 3) return [];
    var out = [];
    for (var v = a; v <= b; v++) out.push(v);
    return out;
  }

  async function extractEpisodes(seriesId) {
    var ref = parseSeriesRef(seriesId);
    if (!ref) return [];
    var pages = await Promise.all([
      ref.sub ? loadPlayPage(ref.sub).catch(function () { return null; }) : null,
      ref.dub ? loadPlayPage(ref.dub).catch(function () { return null; }) : null
    ]);
    var byNum = Object.create(null);
    var order = [];
    function put(n, kind, id, double) {
      if (!byNum[n]) { byNum[n] = { n: n, sub: '', dub: '', double: '' }; order.push(n); }
      if (byNum[n][kind]) return;
      byNum[n][kind] = id;
      if (double) byNum[n].double = double;
    }
    function add(list, kind) {
      // Single files first, then double files under each number they cover,
      // then anything unnumbered by its list position.
      (list || []).forEach(function (e) {
        var ns = numbersFor(e.num);
        if (ns.length === 1) put(ns[0], kind, e.id);
      });
      (list || []).forEach(function (e) {
        var ns = numbersFor(e.num);
        if (ns.length > 1) ns.forEach(function (n) { put(n, kind, e.id, ns[0] + '-' + ns[ns.length - 1]); });
      });
      (list || []).forEach(function (e, i) {
        if (!numbersFor(e.num).length) put(i + 1, kind, e.id);
      });
    }
    add(pages[0] && pages[0].episodes, 'sub');
    add(pages[1] && pages[1].episodes, 'dub');
    order.sort(function (a, b) { return a - b; });
    return order.map(function (n) {
      var e = byNum[n];
      return {
        number: n,
        title: 'Episodio ' + n + (e.double ? ' (doppio ' + e.double + ')' : ''),
        href: 'animeworld-ep:' + (e.sub || '') + ':' + (e.dub || '') + ':' + n,
        subAvailable: !!e.sub,
        dubAvailable: !!e.dub
      };
    });
  }

  // ───────────────────────── Streams ─────────────────────────

  async function grabberFor(id) {
    for (var alt = 0; alt <= 1; alt++) {
      var res = await request(SITE + '/api/episode/info?id=' + encodeURIComponent(id) + '&alt=' + alt,
        { Accept: 'application/json, text/javascript, */*; q=0.01', 'X-Requested-With': 'XMLHttpRequest' },
        { json: true, timeoutMs: 12000, maxBytes: 65536 });
      var url = res && res.json && res.json.grabber;
      if (url && /^https:\/\/[a-z0-9.-]+\//i.test(url) && /\.mp4(?:[?#]|$)/i.test(url)) return url;
    }
    return '';
  }

  async function extractStreamUrl(episodeHref, lang) {
    var m = String(episodeHref || '').match(/animeworld-ep:([A-Za-z0-9_-]*):([A-Za-z0-9_-]*):(\d+)/);
    var wanted = String(lang || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub';
    var empty = { streams: [], subtitles: [], lang: wanted };
    if (!m) return empty;
    // Never substitute: SUB ITA requests use the SUB ITA episode, ITA the dub.
    var id = wanted === 'dub' ? m[2] : m[1];
    if (!id) return empty;
    var url = await grabberFor(id);
    if (!url) { log('no file for episode ' + id); return empty; }
    var headers = { 'User-Agent': UA, Referer: SITE + '/', Accept: 'video/mp4,video/*,*/*' };
    var probe = await request(url, Object.assign({}, headers, { Range: 'bytes=0-1023' }), { timeoutMs: 12000, maxBytes: 65536 });
    var ct = probe ? headerValue(probe.headers, 'content-type') : '';
    if (!probe || (probe.status !== 206 && probe.status !== 200) || !/video\/|octet-stream/i.test(ct)) {
      log('file check failed for ' + id + ' (HTTP ' + (probe ? probe.status : 0) + ' ' + ct + ')');
      return empty;
    }
    var label = wanted === 'dub' ? 'ITA' : 'SUB ITA';
    var server = { id: 'server-1', name: 'AnimeWorld ' + label, url: url, headers: headers, streamType: 'mp4', lang: wanted,
      qualities: [{ label: 'Auto', url: url, headers: headers }], streams: ['Auto', url], subtitles: [] };
    return {
      url: url,
      streams: ['Auto', url],
      headers: headers,
      streamType: 'mp4',
      qualities: server.qualities,
      servers: [server],
      subtitles: [],
      lang: wanted,
      audioLanguage: wanted === 'dub' ? 'it' : 'ja',
      // SUB ITA subtitles are burned into the video.
      hardsubLanguage: wanted === 'dub' ? undefined : 'it'
    };
  }

  // ───────────────────────── Discovery ─────────────────────────

  var FEEDS = {
    updated: { title: 'Ultimi episodi', path: '/updated', style: 'hero' },
    ongoing: { title: 'In corso', path: '/ongoing', style: 'poster' },
    newest: { title: 'Nuovi anime', path: '/newest', style: 'poster' },
    dubbed: { title: 'Doppiati in italiano', path: '/filter?language=it', style: 'poster' }
  };

  async function discoveryHome() {
    var keys = Object.keys(FEEDS);
    var results = await Promise.all(keys.map(function (k) {
      return listing(FEEDS[k].path, 1).catch(function () { return { cards: [] }; });
    }));
    var sections = [];
    keys.forEach(function (k, i) {
      var items = pairCards(results[i].cards).slice(0, 24).map(card);
      if (items.length) sections.push({ id: k, title: FEEDS[k].title, style: FEEDS[k].style, items: items, viewAll: { mode: 'feed', feedId: k } });
    });
    return { sections: sections };
  }

  async function discoveryFeed(feedId, page) {
    var id = FEEDS[String(feedId || '')] ? String(feedId) : 'updated';
    var p = Math.max(1, Number(page) || 1);
    try {
      var res = await listing(FEEDS[id].path, p);
      return { feedId: id, page: p, items: pairCards(res.cards).map(card), hasMore: res.hasMore };
    } catch (e) {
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
