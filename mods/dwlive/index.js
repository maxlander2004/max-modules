(() => {
  'use strict';
  const CHANNELS = [
    // `known` is the broadcaster's own master playlist seen on dw.com (2026-11-17).
    // It is used only when dw.com's page firewall refuses the request, and is
    // still checked as an active live playlist before it is returned.
    {id: 'en/live-tv/channel-english', title: 'DW English', language: 'English',
      known: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/master.m3u8'},
    {id: 'es/live-tv/channel-spanish', title: 'DW Spanish', language: 'Spanish',
      known: 'https://dwamdstream104.akamaized.net/hls/live/2015530/dwstream104/master.m3u8'},
    {id: 'ar/live-tv/channel-arabic', title: 'DW Arabic', language: 'Arabic',
      known: 'https://dwamdstream103.akamaized.net/hls/live/2015526/dwstream103/master.m3u8'}
  ];
  const LOGO = 'https://www.dw.com/images/icons/favicon-180x180.png';
  function requireChannel(id) {
    const normalized = String(id).replace(/^https:\/\/www\.dw\.com\//, '').replace(/^\//, '');
    const channel = CHANNELS.find(c => c.id === normalized);
    if (!channel) throw new Error('Unknown live channel');
    return channel;
  }
  const HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/x-mpegURL,*/*;q=0.8',
    'Accept-Language': 'en-GB,en;q=0.9'
  };
  const found = {};
  async function text(url) {
    const r = await fetchv2(url, HEADERS, 'GET', null, {timeoutMs: 6000});
    const status = Number(r.status || r.statusCode);
    if (status !== 200) throw new Error('Live source HTTP ' + status);
    const body = typeof r.body === 'string' ? r.body : typeof r.text === 'function' ? await r.text() : '';
    if (!body || body.length > 1048576) throw new Error('Invalid live response');
    return body;
  }
  function mediaUrl(value) {
    // Only the public broadcaster's observed CDN, never an arbitrary page URL.
    if (!/^https:\/\/dwamdstream\d+\.akamaized\.net\/hls\/live\/[a-zA-Z0-9_./-]+\.m3u8$/.test(value)) {
      throw new Error('Unrecognized broadcaster stream');
    }
    return value;
  }
  async function liveHome() {
    return {items: CHANNELS.map(c => ({id: c.id, title: c.title, category: 'News', kind: 'channel',
      imageUrl: LOGO, language: c.language, status: 'unknown'}))};
  }
  function card(c) { return {id: c.id, url: 'https://www.dw.com/' + c.id, title: c.title, posterUrl: LOGO,
    description: c.language + '-language news channel', subAvailable: true, dubAvailable: false}; }
  async function searchResults(query) {
    const q = String(query || '').toLowerCase().trim();
    return CHANNELS.filter(c => !q || (c.title + ' news live').toLowerCase().includes(q)).map(card);
  }
  async function extractDetails(id) {return card(requireChannel(id));}
  async function extractEpisodes(id) {
    const c = requireChannel(id);
    return [{id: c.id, href: c.id, seriesId: c.id, title: c.title,
      number: 1, episodeNumber: 1, subAvailable: true, dubAvailable: false}];
  }
  async function extractStreamUrl(id, lang) {
    const c = requireChannel(id);
    if (lang === 'dub') throw new Error('This channel does not expose a dub mode');
    // Resolve the broadcaster's current source on every play. dw.com's page
    // firewall intermittently answers 403, so retry, then fall back to the last
    // source found this session, then to the channel's known master playlist.
    let url = '';
    for (let attempt = 0; attempt < 3 && !url; attempt++) {
      try {
        const html = await text('https://www.dw.com/' + c.id);
        const match = html.match(/"hlsVideoSrc"\s*:\s*("(?:[^"\\]|\\.)*")/);
        if (match) url = mediaUrl(JSON.parse(match[1]));
      } catch (_) {
        if (attempt < 2) await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
      }
    }
    if (!url) url = found[c.id] || mediaUrl(c.known);
    const master = await text(url);
    if (!master.trimStart().startsWith('#EXTM3U')) throw new Error('Invalid HLS manifest');
    const rows = master.split(/\r?\n/);
    const variants = [];
    for (let i = 0; i < rows.length - 1; i++) {
      if (!rows[i].startsWith('#EXT-X-STREAM-INF:') || !/avc1|hvc1|hev1/.test(rows[i])) continue;
      const height = Number((rows[i].match(/RESOLUTION=\d+x(\d+)/) || [])[1]);
      const candidate = mediaUrl(rows[i + 1].trim());
      if (!variants.some(v => v.height === height)) variants.push({url: candidate, height});
    }
    if (!variants.length) throw new Error('No video renditions returned');
    const playlist = await text(variants[0].url);
    if (!playlist.trimStart().startsWith('#EXTM3U') || !playlist.includes('#EXTINF:') ||
        playlist.includes('#EXT-X-ENDLIST') || /\.(?:jpg|jpeg|png|webp)(?:[?\s]|$)/i.test(playlist)) {
      throw new Error('Source is not an active live video playlist');
    }
    found[c.id] = url;
    // Retain the master so the player gets adaptive quality and native HLS captions.
    return {url, type: 'hls', streamType: 'hls', isLive: true, subtitles: [], headers: {}};
  }
  Object.assign(globalThis, {liveHome, searchResults, extractDetails, extractEpisodes, extractStreamUrl});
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
