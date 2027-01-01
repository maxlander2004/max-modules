// Documentary Area (documentaryarea.com) — free documentaries in SD with subtitles.
// The site serves its own MP4 files. A play link is a short-lived token tied to
// the anonymous browsing session the site sets when its player page is opened,
// so the session cookie is returned with the stream for the player and downloads.
// HD is for paying subscribers and is not offered here.
(function () {
  'use strict';

  var SITE = 'https://www.documentaryarea.com';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
  // The site ties each play token to a PHP session. It accepts a session id the
  // client picks, and when several are sent it uses the first. The module picks
  // its own id and sends it on every request, so the site never issues another
  // cookie into the app's shared cookie store and the player and downloader can
  // be given exactly the session the token belongs to.
  function newSessionId() {
    var chars = 'abcdefghijklmnopqrstuvwxyz0123456789', out = 'sq';
    for (var i = 0; i < 24; i++) out += chars.charAt(Math.floor(Math.random() * chars.length));
    return out;
  }
  var SID = newSessionId();
  var PAGE_HEADERS = { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'en-GB,en;q=0.9', Referer: SITE + '/', Cookie: 'PHPSESSID=' + SID };
  var LANGS = { eng: 'en', spa: 'es', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', por: 'pt', ara: 'ar', rus: 'ru', jpn: 'ja', chi: 'zh', zho: 'zh', kor: 'ko', dut: 'nl', nld: 'nl', pol: 'pl', tur: 'tr' };
  var pageCache = Object.create(null);

  function log(m) { try { console.log('[DocumentaryArea] ' + m); } catch (_) {} }

  function decode(s) {
    return String(s == null ? '' : s)
      .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
      .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
      .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  }

  function absolute(u) {
    var s = String(u || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s.replace(/^http:/i, 'https:');
    if (s.indexOf('//') === 0) return 'https:' + s;
    return SITE + (s.charAt(0) === '/' ? '' : '/') + s;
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
    var v = key ? headers[key] : '';
    return Array.isArray(v) ? v.join(', ') : String(v || '');
  }

  async function request(url, extra, opts) {
    var o = opts || {};
    var h = Object.assign({}, PAGE_HEADERS, extra || {});
    try {
      var res = await withTimeout(fetchv2(url, h, 'GET', null, { timeoutMs: o.timeoutMs || 15000, maxBytesHint: o.maxBytes || 2097152 }), (o.timeoutMs || 15000) + 2000);
      if (!res) return null;
      var text = typeof res.body === 'string' ? res.body : '';
      if (!text && typeof res.text === 'function') { try { text = await res.text(); } catch (_) {} }
      return { status: Number(res.status || res.statusCode || 0), text: text || '', headers: res.headers || {}, url: res.finalUrl || res.url || url };
    } catch (e) {
      log('request failed: ' + (e && e.message ? e.message : e));
      return null;
    }
  }

  // ───────────────────────── Listings ─────────────────────────

  function titleFromHref(href) {
    var m = String(href || '').match(/player\.php\?title=([^"&#]+)/);
    return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : '';
  }

  function itemHref(title) {
    return SITE + '/player.php?title=' + encodeURIComponent(title).replace(/%20/g, '+');
  }

  // Main listing cards only: an image card followed by an <h2> title, year and category.
  function parseCards(html) {
    var out = [];
    var seen = Object.create(null);
    var re = /<a[^>]+href="\/player\.php\?title=([^"]+)"[^>]*>\s*<img[^>]+?(?:data-src|src)="([^"]+)"[^>]*>[\s\S]*?<h2>\s*<a[^>]*>([\s\S]*?)<\/a>\s*<\/h2>([\s\S]*?)<div class="comments-space">([\s\S]*?)<\/div>/g;
    var m;
    while ((m = re.exec(html))) {
      var title = decodeURIComponent(m[1].replace(/\+/g, ' '));
      if (!title || seen[title]) continue;
      seen[title] = true;
      var meta = decode(m[4]);
      var year = (meta.match(/\b(19|20)\d{2}\b/) || [])[0];
      var category = decode(meta.replace(/\b(19|20)\d{2}\b/, '')).trim();
      out.push({
        title: decode(m[3]) || title,
        href: itemHref(title),
        image: absolute(m[2]),
        year: year ? Number(year) : undefined,
        category: category || undefined,
        description: decode(m[5]).slice(0, 400)
      });
    }
    return out;
  }

  // The site numbers pages from 0 ("page=0" is the first page).
  function hasNextPage(html, page) {
    return new RegExp('page=' + page + '&').test(html);
  }

  async function listing(path, page) {
    var p = Math.max(1, Number(page) || 1);
    var url = SITE + path + (path.indexOf('?') >= 0 ? '&' : '?') + 'page=' + (p - 1);
    var res = await request(url);
    if (!res || res.status !== 200) throw new Error('Documentary Area listing HTTP ' + (res ? res.status : 0));
    return { items: parseCards(res.text), hasMore: hasNextPage(res.text, p) };
  }

  function card(it) {
    return { title: it.title, href: it.href, image: it.image, year: it.year, type: 'movie', isMovie: true };
  }

  async function searchResults(query, page) {
    var q = String(query || '').trim();
    var path = q ? '/results.php?search=' + encodeURIComponent(q) : '/results-recent.php';
    var res = await listing(path, page);
    var items = res.items;
    if (q) {
      // The site matches descriptions too; put title matches first.
      var nq = q.toLowerCase();
      var rank = function (it) {
        var t = String(it.title).toLowerCase();
        return t === nq ? 0 : t.indexOf(nq) === 0 ? 1 : t.indexOf(nq) >= 0 ? 2 : 3;
      };
      items = items.map(function (it, i) { return { it: it, i: i }; })
        .sort(function (a, b) { return rank(a.it) - rank(b.it) || a.i - b.i; })
        .map(function (x) { return x.it; });
    }
    return items.map(card);
  }

  // ───────────────────────── Details & episodes ─────────────────────────

  function parseTitleRef(input) {
    var s = String(input || '');
    var t = titleFromHref(s);
    if (t) return t;
    var v = s.match(/\/video\/([^/?#]+)\/?/);
    return v ? decodeURIComponent(v[1].replace(/\+/g, ' ')) : '';
  }

  // Opens the player page. Its MP4 token and the session cookie that unlocks it
  // are only valid together, so a fresh page is fetched for every play.
  async function loadPage(title, fresh) {
    var hit = pageCache[title];
    if (!fresh && hit && Date.now() - hit.at < 10 * 60 * 1000) return hit;
    var res = await request(itemHref(title));
    if (!res || res.status !== 200 || !/jwplayer\(/.test(res.text)) {
      throw new Error('Documentary Area page unavailable (HTTP ' + (res ? res.status : 0) + ')');
    }
    var html = res.text;
    var ld = {};
    var j = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    if (j) { try { ld = JSON.parse(j[1]); } catch (_) { ld = {}; } }
    var page = { at: Date.now(), html: html, ld: ld, sid: SID, url: res.url };
    var keys = Object.keys(pageCache);
    if (keys.length > 30) delete pageCache[keys[0]];
    pageCache[title] = page;
    return page;
  }

  function isoDuration(d) {
    var m = String(d || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    if (!m) return '';
    var h = Number(m[1] || 0), mi = Number(m[2] || 0);
    return h ? h + 'h ' + mi + 'm' : mi + 'm';
  }

  async function extractDetails(urlOrId) {
    var title = parseTitleRef(urlOrId);
    if (!title) return { title: '', description: '' };
    var page = await loadPage(title, false);
    var ld = page.ld || {};
    var desc = decode((page.html.match(/<meta name="Description" content="([^"]*)"/) || [])[1] || ld.description || '');
    var poster = 'https://www.documentaryarea.com/iconos/' + encodeURIComponent(title).replace(/%20/g, '%20') + '.jpg';
    return {
      title: decode(title || ld.name),
      description: desc.replace(/\.{3,}$/, '…'),
      image: poster,
      poster: poster,
      banner: absolute(ld.thumbnailUrl || ''),
      duration: isoDuration(ld.duration),
      airdate: ld.uploadDate ? String(ld.uploadDate).slice(0, 10) : '',
      isMovie: true,
      type: 'movie'
    };
  }

  async function extractEpisodes(seriesId) {
    var title = parseTitleRef(seriesId);
    if (!title) return [];
    return [{ number: 1, season: 1, title: title, href: itemHref(title), subAvailable: true, dubAvailable: false, isMovie: true }];
  }

  // ───────────────────────── Stream ─────────────────────────

  function subtitleTracks(html, headers) {
    var out = [];
    var re = /file:\s*"((?:https?:\/\/(?:www\.)?documentaryarea\.com)?\/webvtt\/[^"]+)"\s*,\s*label:\s*"([^"]+)"/g;
    var m;
    while ((m = re.exec(html))) {
      var code = (m[1].match(/\.([a-z]{3})\.(?:srt|vtt)$/i) || [])[1];
      var lang = LANGS[String(code || '').toLowerCase()] || 'und';
      var vurl = absolute(m[1]);
      out.push({ url: vurl, file: vurl, label: decode(m[2]), lang: lang, language: lang, kind: 'subtitles', format: /\.vtt$/i.test(vurl) ? 'vtt' : 'srt', headers: headers });
    }
    out.sort(function (a, b) { return (a.lang === 'en' ? 0 : 1) - (b.lang === 'en' ? 0 : 1); });
    return out;
  }

  async function extractStreamUrl(episodeHref, lang) {
    var wanted = String(lang || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub';
    var empty = { streams: [], subtitles: [], lang: wanted };
    if (wanted === 'dub') return empty; // original-language documentaries only
    var title = parseTitleRef(episodeHref);
    if (!title) return empty;
    var page = await loadPage(title, true);
    // The page lists the files this visitor may play: SD, HD or both.
    var sources = [];
    var sre = /file:\s*"((?:https?:\/\/(?:www\.)?documentaryarea\.com)?\/video(?:HD)?\.php\?playback=[a-f0-9]+)"[^}]*?label\s*:\s*"([^"]+)"/g;
    var sm;
    while ((sm = sre.exec(page.html))) sources.push({ url: absolute(sm[1]), label: /HD/i.test(sm[2]) || /videoHD/.test(sm[1]) ? 'HD' : 'SD' });
    if (!sources.length) { log('no playable file listed for ' + title); return empty; }
    var headers = {
      'User-Agent': UA,
      Referer: SITE + '/video/' + encodeURIComponent(title).replace(/%20/g, '%20') + '/',
      Cookie: 'PHPSESSID=' + page.sid,
      Accept: 'video/mp4,video/*,*/*'
    };
    // Offer only files that really serve video for this session (a file locked to
    // subscribers fails this check and is left out).
    var checks = await Promise.all(sources.map(async function (src) {
      var probe = await request(src.url, Object.assign({}, headers, { Range: 'bytes=0-1023' }), { timeoutMs: 12000, maxBytes: 65536 });
      var ct = probe ? headerValue(probe.headers, 'content-type') : '';
      return probe && (probe.status === 206 || probe.status === 200) && /video\/|octet-stream/i.test(ct) ? src : null;
    }));
    var ok = checks.filter(Boolean);
    if (!ok.length) { log('no file served video for ' + title); return empty; }
    ok.sort(function (a, b) { return (a.label === 'HD' ? 0 : 1) - (b.label === 'HD' ? 0 : 1); });
    var file = ok[0].url;
    var qualities = ok.map(function (src) { return { label: src.label, url: src.url, headers: headers }; });
    var subtitleHeaders = { 'User-Agent': UA, Referer: headers.Referer, Cookie: headers.Cookie };
    var subtitles = subtitleTracks(page.html, subtitleHeaders);
    var server = {
      id: 'server-1',
      name: 'Documentary Area ' + ok[0].label,
      url: file,
      headers: headers,
      cookies: { PHPSESSID: page.sid },
      streamType: 'mp4',
      lang: 'sub',
      qualities: qualities,
      streams: qualities.reduce(function (a, q) { return a.concat([q.label, q.url]); }, []),
      subtitles: subtitles
    };
    return {
      url: file,
      streams: server.streams,
      headers: headers,
      cookies: { PHPSESSID: page.sid },
      streamType: 'mp4',
      quality: ok[0].label,
      defaultQuality: ok[0].label,
      qualities: server.qualities,
      servers: [server],
      subtitles: subtitles,
      lang: 'sub'
    };
  }

  // ───────────────────────── Discovery ─────────────────────────

  var FEEDS = {
    recent: { title: 'Recently Added', path: '/results-recent.php', style: 'hero' },
    popular: { title: 'Most Viewed', path: '/results-mostviewed.php', style: 'poster' },
    history: { title: 'History', path: '/results.php?genre=History', style: 'poster' },
    war: { title: 'War', path: '/results.php?genre=War', style: 'poster' },
    nature: { title: 'Nature', path: '/results.php?genre=Nature', style: 'poster' },
    wildlife: { title: 'Wildlife', path: '/results.php?genre=Wildlife', style: 'poster' },
    space: { title: 'Space', path: '/results.php?genre=Space', style: 'poster' },
    science: { title: 'Science', path: '/results.php?genre=Science', style: 'poster' },
    biographies: { title: 'Biographies', path: '/results.php?genre=Biographies', style: 'poster' },
    ancient: { title: 'Ancient', path: '/results.php?genre=Ancient', style: 'poster' }
  };

  async function discoveryHome() {
    var keys = Object.keys(FEEDS);
    var results = await Promise.all(keys.map(function (k) {
      return listing(FEEDS[k].path, 1).catch(function () { return { items: [] }; });
    }));
    var sections = [];
    keys.forEach(function (k, i) {
      var items = results[i].items.slice(0, 20).map(card);
      if (items.length) sections.push({ id: k, title: FEEDS[k].title, style: FEEDS[k].style, items: items, viewAll: { mode: 'feed', feedId: k } });
    });
    return { sections: sections };
  }

  async function discoveryFeed(feedId, page) {
    var id = FEEDS[String(feedId || '')] ? String(feedId) : 'recent';
    var p = Math.max(1, Number(page) || 1);
    try {
      var res = await listing(FEEDS[id].path, p);
      return { feedId: id, page: p, items: res.items.map(card), hasMore: res.hasMore };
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
