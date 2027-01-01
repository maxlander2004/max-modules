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

/* max-modules exact size wrapper (non-destructive)
 * Fills size/videoSize in bytes on stream entries that do not have one.
 * Direct files: Content-Range from a 1-byte range request.
 * HLS media playlists: sum the host's Content-Range/Content-Length for the
 * init map and every segment. HLS master with one video variant also adds its
 * separate audio playlists. Live and adaptive multi-variant masters stay
 * unknown. No estimates.
 */
;(function () {
  'use strict';
  var inner = globalThis.extractStreamUrl;
  if (typeof inner !== 'function' || globalThis.__maxModulesSizeWrapper) return;
  globalThis.__maxModulesSizeWrapper = true;
  var cache = {};
  var TTL = 6 * 3600 * 1000;
  var WORKERS = 60;

  function keyOf(url) {
    var m = String(url || '').match(/^(https:\/\/[^/]+)(\/[^?#]*)/);
    return m ? m[1] + m[2] : String(url || '').split(/[?#]/)[0];
  }
  function isHls(url, obj) {
    var t = String((obj && (obj.streamType || obj.type)) || '').toLowerCase();
    return t === 'hls' || t === 'm3u8' || /\.m3u8(?:[?#]|$)/i.test(String(url || ''));
  }
  function cleanHeaders(h) {
    var out = {};
    if (!h || typeof h !== 'object') return out;
    Object.keys(h).forEach(function (k) {
      if (/^[A-Za-z0-9-]+$/.test(k) && typeof h[k] === 'string' && !/[\r\n]/.test(h[k])) out[k] = h[k];
    });
    return out;
  }
  function header(response, name) {
    var values = response && response.headers;
    if (!values) return '';
    if (typeof values.get === 'function') return values.get(name) || '';
    var key = Object.keys(values).filter(function (k) { return k.toLowerCase() === String(name).toLowerCase(); })[0];
    return key ? String(values[key]) : '';
  }
  function timed(promise, ms, fallback) {
    var timer;
    return Promise.race([Promise.resolve(promise), new Promise(function (resolve) {
      timer = setTimeout(function () { resolve(fallback); }, Math.max(1, ms));
    })]).then(function (v) { clearTimeout(timer); return v; }, function () { clearTimeout(timer); return fallback; });
  }
  function fetchCall(url, hdrs, method, body, opts) {
    if (typeof fetchv2 === 'function') return fetchv2(url, hdrs, method || 'GET', body == null ? null : body, opts || {});
    if (typeof fetch === 'function') return fetch(url, { method: method || 'GET', headers: hdrs, body: body == null ? undefined : body });
    return Promise.reject(new Error('no transport'));
  }
  async function readText(res) {
    if (!res) return '';
    if (typeof res.body === 'string' && res.body) return res.body;
    if (typeof res.text === 'function') {
      try { var t = await res.text(); if (typeof t === 'string') return t; } catch (_) {}
    }
    return '';
  }
  async function getText(url, hdrs, waitMs) {
    var res = await timed(fetchCall(url, hdrs, 'GET', null, { maxBytesHint: 2000000, responseClass: 'text' }), waitMs || 8000, null);
    if (!res || Number(res.status) < 200 || Number(res.status) >= 300) return '';
    return readText(res);
  }
  async function rangeTotal(url, hdrs, waitMs) {
    var rangeHeaders = Object.assign({}, hdrs, { Range: 'bytes=0-0' });
    var res = await timed(fetchCall(url, rangeHeaders, 'GET', null, { maxBytesHint: 2048, responseClass: 'binary' }), waitMs || 6000, null);
    if (!res) return 0;
    var status = Number(res.status) || 0;
    if (status !== 206 && status !== 200) return 0;
    var cr = String(header(res, 'content-range') || '');
    var total = Number((cr.match(/\/(\d+)\s*$/) || [])[1] || 0);
    if (!total && status === 206) total = Number(header(res, 'content-length') || 0) || 0;
    if (!total && status === 200) total = Number(header(res, 'content-length') || 0) || 0;
    return Number.isSafeInteger(total) && total > 0 ? total : 0;
  }
  function resolveUrl(base, rel) {
    rel = String(rel || '').trim();
    if (!rel) return '';
    try { return new URL(rel, base).href; } catch (_) {}
    if (/^https:\/\//i.test(rel)) return rel;
    return '';
  }
  function mediaUrls(text, base) {
    var body = String(text || '');
    if (body.indexOf('#EXT-X-STREAM-INF') >= 0) return [];
    var out = [];
    var map = body.match(/#EXT-X-MAP:URI="([^"]+)"/);
    if (map) { var init = resolveUrl(base, map[1]); if (init) out.push(init); }
    var lines = body.split(/\r?\n/);
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === '#') continue;
      var u = resolveUrl(base, line);
      if (u) out.push(u);
    }
    return out;
  }
  function masterInfo(text, base) {
    var lines = String(text || '').split(/\r?\n/);
    var variants = [], audio = [];
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i].trim();
      if (line.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO/i.test(line)) {
        var a = line.match(/URI="([^"]+)"/);
        var au = a && resolveUrl(base, a[1]);
        if (au) audio.push(au);
      }
      if (line.startsWith('#EXT-X-STREAM-INF')) {
        for (var j = i + 1; j < lines.length; j += 1) {
          var next = lines[j].trim();
          if (!next || next.charAt(0) === '#') continue;
          var vu = resolveUrl(base, next);
          if (vu) variants.push({ url: vu });
          break;
        }
      }
    }
    return { variants: variants, audio: audio };
  }
  function positive(v) {
    var n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  function collect(result) {
    var out = [];
    var seenObj = [];
    function add(e) {
      if (!e || typeof e !== 'object' || Array.isArray(e)) return;
      if (seenObj.indexOf(e) >= 0) return;
      var url = e.url || e.file || e.link || e.src || '';
      if (!/^https?:\/\//i.test(String(url))) return;
      if (!e.headers || (typeof e.headers === 'object' && !Object.keys(e.headers).length)) e.headers = (result && result.headers) || {};
      seenObj.push(e);
      out.push(e);
    }
    if (!result || typeof result !== 'object') return out;
    function list(a) { if (Array.isArray(a)) a.forEach(add); }
    list(result.qualities);
    list(result.streams);
    if (Array.isArray(result.servers)) {
      result.servers.forEach(function (srv) {
        if (!srv || typeof srv !== 'object') return;
        if (Array.isArray(srv.qualities) && srv.qualities.length) list(srv.qualities);
        add(srv);
      });
    }
    // Top-level object as the primary entry.
    if (result.url && out.indexOf(result) < 0) add(result);
    return out;
  }

  async function decorate(result) {
    if (!result || typeof result !== 'object') return result;
    var entries = collect(result);
    if (!entries.length) return result;
    var deadline = Date.now() + 20000;
    var groups = {}; // key -> { objs, urls, expected, done, sum, bad, direct, hint }
    var keys = [];
    entries.forEach(function (e) {
      var url = String(e.url || e.file || e.link || e.src || '');
      if (!url) return;
      if (positive(e.size) || positive(e.videoSize)) return;
      var key = keyOf(url);
      if (!groups[key]) {
        groups[key] = { objs: [], urls: [], expected: 0, done: 0, sum: 0, bad: false, hint: e, url: url };
        keys.push(key);
      }
      groups[key].objs.push(e);
    });
    if (!keys.length) return result;
    var tasks = [];
    // Resolve playlists and cache hits first.
    await Promise.all(keys.map(async function (key) {
      var g = groups[key];
      var hit = cache[key];
      if (hit && hit.expires > Date.now()) {
        g.sum = hit.bytes; g.expected = 1; g.done = 1;
        return;
      }
      var hdrs = cleanHeaders(g.hint.headers || (result && result.headers) || {});
      if (!isHls(g.url, g.hint)) {
        g.direct = true;
        var headRes = await timed(fetchCall(g.url, hdrs, 'HEAD', null, { maxBytesHint: 2048, responseClass: 'binary' }), Math.min(8000, deadline - Date.now()), null);
        var headSize = 0;
        if (headRes && Number(headRes.status) >= 200 && Number(headRes.status) < 300) {
          headSize = Number(header(headRes, 'content-length') || 0) || 0;
        }
        if (headSize > 0) { g.sum = headSize; g.expected = 1; g.done = 1; return; }
        var one = await rangeTotal(g.url, hdrs, Math.min(5000, deadline - Date.now()));
        if (one > 0) { g.sum = one; g.expected = 1; g.done = 1; }
        else g.bad = true;
        return;
      }
      var text = await getText(g.url, hdrs, Math.min(8000, deadline - Date.now()));
      if (text.indexOf('#EXTM3U') < 0) { g.bad = true; return; }
      if (text.indexOf('#EXT-X-STREAM-INF') >= 0) {
        var info = masterInfo(text, g.url);
        if (info.variants.length !== 1) { g.bad = true; return; }
        var vText = await getText(info.variants[0].url, hdrs, Math.min(8000, deadline - Date.now()));
        if (vText.indexOf('#EXTM3U') < 0 || vText.indexOf('#EXT-X-STREAM-INF') >= 0) { g.bad = true; return; }
        var urls = mediaUrls(vText, info.variants[0].url);
        for (var ai = 0; ai < info.audio.length; ai += 1) {
          var aText = await getText(info.audio[ai], hdrs, Math.min(8000, deadline - Date.now()));
          if (aText.indexOf('#EXTM3U') < 0) { g.bad = true; return; }
          urls = urls.concat(mediaUrls(aText, info.audio[ai]));
        }
        if (!urls.length) { g.bad = true; return; }
        g.urls = urls;
      } else {
        if (text.indexOf('#EXT-X-ENDLIST') < 0) { g.bad = true; return; } // live: no single total size
        var media = mediaUrls(text, g.url);
        if (!media.length) { g.bad = true; return; }
        g.urls = media;
      }
      g.expected = g.urls.length;
      for (var i = 0; i < g.urls.length; i += 1) tasks.push({ key: key, url: g.urls[i], hdrs: hdrs });
    }));
    if (tasks.length) {
      var next = 0;
      async function worker() {
        while (next < tasks.length && Date.now() < deadline) {
          var task = tasks[next++];
          var bytes = await rangeTotal(task.url, task.hdrs, Math.min(5000, deadline - Date.now()));
          var tg = groups[task.key];
          if (bytes > 0) { tg.sum += bytes; tg.done += 1; }
          else tg.bad = true;
        }
      }
      var workers = [];
      for (var w = 0; w < WORKERS; w += 1) workers.push(worker());
      await Promise.all(workers);
    }
    keys.forEach(function (key) {
      var g = groups[key];
      if (g.bad || !g.expected || g.done !== g.expected || !(g.sum >= 10 * 1024 * 1024)) return;
      cache[key] = { bytes: g.sum, expires: Date.now() + TTL };
      g.objs.forEach(function (e) { e.size = g.sum; e.videoSize = g.sum; });
    });
    if (!result.quality) result.quality = (entries[0] && (entries[0].quality || entries[0].label)) || 'Auto';
    if (!result.defaultQuality) result.defaultQuality = result.quality;
    // Copy the primary URL size to the top-level result fields.
    var topKey = keyOf(result.url || '');
    var topHit = cache[topKey];
    if (topHit && topHit.expires > Date.now()) {
      result.size = topHit.bytes;
      result.videoSize = topHit.bytes;
    }
    return result;
  }

  globalThis.extractStreamUrl = async function () {
    var out = await inner.apply(this, arguments);
    if (typeof out === 'string') {
      try { return JSON.stringify(await decorate(JSON.parse(out))); } catch (_) { return out; }
    }
    try { return await decorate(out); } catch (_) { return out; }
  };
})();
