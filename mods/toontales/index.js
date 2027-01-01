/*
 * ToonTales 4.0 - toontales.net was rebuilt as a static site (Dec 2026). Its public video
 * sitemap lists every cartoon with title, artwork, characters and MP4, so one request powers
 * search, home and episode lists.
 */
(function () {
  'use strict';

  const BASE = 'https://www.toontales.net';
  const INDEX_URL = BASE + '/yoast-video-sitemap.xml';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  const HEADERS = { 'User-Agent': UA, 'Referer': BASE + '/', 'Origin': BASE };
  const SERIES = ['Looney Tunes', 'Merrie Melodies', 'Tom and Jerry', 'The Pink Panther', 'Disney', 'Popeye the Sailor'];
  const INDEX_TTL_MS = 30 * 60 * 1000;

  let indexCache = null, indexAt = 0, indexPending = null;

  async function getText(url, timeoutMs) {
    const res = await fetchv2(url, { 'User-Agent': UA, 'Accept': '*/*' }, 'GET', null,
      { followRedirects: true, timeoutMs: timeoutMs, maxBytesHint: 5000000 });
    if (!res || Number(res.status) !== 200) throw new Error('ToonTales returned HTTP ' + ((res && res.status) || 'error') + '.');
    if (typeof res.text === 'function') return String(await res.text() || '');
    return String(res.body || '');
  }

  function decode(value) {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    return String(value || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, n) => named[n])
      .replace(/\s+/g, ' ').trim();
  }

  function normalize(value) {
    return String(value || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/['\u2018\u2019]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ')
      .replace(/^the /, '').trim();
  }

  const slug = value => normalize(value).replace(/ /g, '-');

  function parseIndex(xml) {
    const rows = [];
    const blocks = String(xml || '').split('<url>');
    for (let i = 1; i < blocks.length; i++) {
      const b = blocks[i];
      const pick = tag => decode((b.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>')) || [])[1]);
      const href = pick('loc'), title = pick('video:title'), video = pick('video:content_loc');
      if (!title || !/\/short\/[^/]+\/?$/.test(href) || !/^https:\/\//.test(video)) continue;
      const tags = (b.match(/<video:tag>[\s\S]*?<\/video:tag>/g) || []).map(t => decode(t.replace(/<\/?video:tag>/g, '')));
      rows.push({
        href, title, video, image: pick('video:thumbnail_loc'), description: pick('video:description'),
        seconds: Number(pick('video:duration')) || 0, views: Number(pick('video:view_count')) || 0,
        date: pick('video:publication_date'), tags,
        series: tags.find(t => SERIES.indexOf(t) >= 0) || ''
      });
    }
    return rows;
  }

  function buildIndex(rows) {
    const byHref = Object.create(null), groups = Object.create(null), list = [];
    rows.forEach(r => {
      byHref[r.href.replace(/\/$/, '')] = r;
      r.tags.forEach(tag => {
        const kind = SERIES.indexOf(tag) >= 0 ? 'series' : 'characters';
        const key = kind + '/' + slug(tag);
        if (!groups[key]) { groups[key] = { key, kind, name: tag, rows: [] }; list.push(groups[key]); }
        groups[key].rows.push(r);
      });
    });
    return { rows, byHref, groups, list };
  }

  async function getIndex() {
    if (indexCache && Date.now() - indexAt < INDEX_TTL_MS) return indexCache;
    if (!indexPending) {
      indexPending = getText(INDEX_URL, 25000).then(xml => {
        const rows = parseIndex(xml);
        if (!rows.length) throw new Error('ToonTales catalogue is unavailable right now.');
        indexCache = buildIndex(rows); indexAt = Date.now();
        return indexCache;
      });
    }
    try { return await indexPending; }
    catch (e) { if (indexCache) return indexCache; throw e; }
    finally { indexPending = null; }
  }

  const byViews = rows => rows.slice().sort((a, b) => b.views - a.views);

  function shortCard(r) {
    return { id: r.href, href: r.href, title: r.title, image: r.image, poster: r.image, description: r.description, type: 'Short' };
  }

  function groupCard(g) {
    const art = byViews(g.rows)[0].image;
    const what = g.kind === 'series' ? 'cartoons' : 'cartoons with ' + g.name;
    const href = BASE + '/' + g.key + '/';
    return { id: href, href, title: g.name, image: art, poster: art, description: g.rows.length + ' ' + what + '.', type: 'TV' };
  }

  function findGroup(index, href) {
    const m = String(href || '').match(/\/(series|characters)\/([^/?#]+)/);
    return m ? index.groups[m[1] + '/' + m[2]] || null : null;
  }

  function findShort(index, href) {
    const m = String(href || '').match(/\/short\/([^/?#]+)/);
    return m ? index.byHref[BASE + '/short/' + m[1]] || null : null;
  }

  async function searchResults(query) {
    const index = await getIndex();
    const q = normalize(query);
    if (!q) {
      return index.list.filter(g => g.kind === 'series').map(groupCard).concat(byViews(index.rows).slice(0, 24).map(shortCard));
    }
    const words = q.split(' ');
    const score = name => {
      const n = normalize(name);
      if (n === q) return 0;
      if (n.indexOf(q + ' ') === 0) return 1;
      if ((' ' + n + ' ').indexOf(' ' + q + ' ') >= 0) return 2;
      if (words.every(w => n.indexOf(w) >= 0)) return 3;
      return 9;
    };
    const rank = (items, name) => items.map((x, i) => ({ x, i, s: score(name(x)) })).filter(x => x.s < 9)
      .sort((a, b) => a.s - b.s || a.i - b.i);
    const groups = rank(index.list, g => g.name).sort((a, b) => a.s - b.s || (a.x.kind === 'series' ? -1 : 1) - (b.x.kind === 'series' ? -1 : 1));
    const shorts = rank(byViews(index.rows), r => r.title);
    const exact = shorts.filter(x => x.s === 0);
    const out = groups.filter(x => x.s === 0).map(x => groupCard(x.x))
      .concat(exact.map(x => shortCard(x.x)), groups.filter(x => x.s > 0).map(x => groupCard(x.x)),
        shorts.filter(x => x.s > 0).map(x => shortCard(x.x)));
    return out.slice(0, 40);
  }

  async function extractDetails(href) {
    const index = await getIndex();
    const group = findGroup(index, href);
    if (group) {
      const card = groupCard(group);
      return Object.assign(card, { genres: ['Cartoon'], episodesCount: group.rows.length });
    }
    const row = findShort(index, href);
    if (!row) throw new Error('This cartoon is no longer on ToonTales.');
    return Object.assign(shortCard(row), { genres: ['Cartoon'].concat(row.series ? [row.series] : []), episodesCount: 1 });
  }

  async function extractEpisodes(href) {
    const index = await getIndex();
    const group = findGroup(index, href);
    const single = group ? null : findShort(index, href);
    const rows = group ? group.rows : single ? [single] : [];
    return rows.map((r, i) => ({
      number: i + 1, title: r.title, name: r.title, href: r.href, image: r.image, thumbnail: r.image,
      description: r.description, duration: r.seconds
    }));
  }

  async function extractStreamUrl(href) {
    const row = findShort(await getIndex(), href);
    if (!row) return { streams: [], subtitles: [], error: { code: 'not_found', message: 'This cartoon is no longer on ToonTales.' } };
    return {
      url: row.video, headers: HEADERS, streamType: 'mp4', kind: 'mp4', quality: 'Original',
      streams: ['Original', row.video], subtitles: []
    };
  }

  async function discoveryHome() {
    const index = await getIndex();
    const cards = rows => rows.slice(0, 24).map(shortCard);
    const feed = id => ({ mode: 'feed', feedId: id });
    const series = SERIES.map(name => index.groups['series/' + slug(name)]).filter(Boolean);
    const characters = index.list.filter(g => g.kind === 'characters').sort((a, b) => b.rows.length - a.rows.length);
    const sections = [
      { id: 'popular', title: 'Most Watched', style: 'hero', items: cards(byViews(index.rows)).slice(0, 8) },
      { id: 'series', title: 'Shows', style: 'poster', items: series.map(groupCard) },
      { id: 'characters', title: 'Characters', style: 'poster', items: characters.slice(0, 24).map(groupCard) }
    ];
    series.forEach(g => sections.push({ id: g.key, title: g.name, style: 'poster', items: cards(byViews(g.rows)), viewAll: feed(g.key) }));
    return { sections: sections.filter(s => s.items.length) };
  }

  async function discoveryFeed(feedId, page) {
    const index = await getIndex();
    const group = index.groups[String(feedId || '')];
    const rows = byViews(group ? group.rows : index.rows);
    const p = Math.max(1, Number(page) || 1), size = 30;
    return { items: rows.slice((p - 1) * size, p * size).map(shortCard), page: p, hasMore: p * size < rows.length };
  }

  Object.assign(globalThis, { searchResults, extractDetails, extractEpisodes, extractStreamUrl, discoveryHome, discoveryFeed });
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
