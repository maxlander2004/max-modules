(() => {
  'use strict';
  const INDEX = 'https://iptv-org.github.io/iptv/index.m3u';
  const APPROVED = [
  {
    "id": "MSports.pk@SD",
    "title": "M Sports",
    "category": "Sports",
    "language": "Unknown",
    "url": "https://cdn.rabta.stream/M-Sports/index.m3u8",
    "hosts": [
      "cdn.rabta.stream"
    ],
    "imageUrl": "https://msports.pk/wp-content/uploads/2026/02/m-sports-300.png",
    "checkedAt": "2026-10-17T21:42:21Z"
  },
  {
    "id": "ACISportTV.it@SD",
    "title": "ACI Sport TV SD",
    "category": "Sports",
    "language": "Unknown",
    "url": "https://webstream.multistream.it/memfs/e2cb3629-c1a2-495b-b43a-9eb386f04ed8.m3u8",
    "hosts": [
      "webstream.multistream.it"
    ],
    "imageUrl": "https://i.imgur.com/U8cHMOt.png",
    "checkedAt": "2026-10-17T18:49:44+01:00"
  },
  {
    "id": "France24.fr@English",
    "title": "France 24 English",
    "category": "News",
    "language": "English",
    "url": "https://live.france24.com/hls/live/2037218-b/F24_EN_HI_HLS/master_5000.m3u8",
    "hosts": [
      "live.france24.com"
    ],
    "imageUrl": "https://xstreamcp-assets-msp.streamready.in/assets/LIVETV/LIVECHANNEL/LIVETV_LIVETVCHANNEL_FRANCE_24/images/LOGO_HD/image.png",
    "checkedAt": "2026-10-17T18:49:28+01:00"
  },
  {
    "id": "France24.fr@Arabic",
    "title": "France 24 Arabic",
    "category": "News",
    "language": "Arabic",
    "url": "https://live.france24.com/hls/live/2037222-b/F24_AR_HI_HLS/master_5000.m3u8",
    "hosts": [
      "live.france24.com"
    ],
    "imageUrl": "https://xstreamcp-assets-msp.streamready.in/assets/LIVETV/LIVECHANNEL/LIVETV_LIVETVCHANNEL_FRANCE_24/images/LOGO_HD/image.png",
    "checkedAt": "2026-10-17T18:49:28+01:00"
  }
];
  let cache, cachedAt = 0, pending;
  function host(url) {
    const m = String(url).match(/^https:\/\/([a-z0-9.-]+)\/[^\s]*$/i);
    return m ? m[1].toLowerCase() : '';
  }
  function resolve(ref, base) {
    if (/^https:\/\//.test(ref)) return ref;
    if (/^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith('//')) throw new Error('Unsafe media route');
    return ref.startsWith('/') ? base.match(/^https:\/\/[^/]+/)[0] + ref :
      base.split('?')[0].replace(/[^/]+$/, '') + ref;
  }
  function inspectMedia(body, base, hosts) {
    if (!body.trimStart().startsWith('#EXTM3U') || !/#EXTINF:/.test(body) ||
        /#EXT-X-ENDLIST|#EXT-X-PLAYLIST-TYPE:VOD/.test(body)) return false;
    const refs = body.split(/\r?\n/).map(x => x.trim()).filter(x => x && x[0] !== '#');
    for (const m of body.matchAll(/\bURI="([^"]+)"/g)) refs.push(m[1]);
    return refs.length > 0 && refs.every(ref => {
      const url = resolve(ref, base);
      return hosts.includes(host(url)) && !/\.(?:jpg|jpeg|png|webp)(?:[?#]|$)/i.test(url);
    });
  }
  async function text(url, hosts, timeoutMs = 8000, maxBytes = 1048576) {
    if (!hosts.includes(host(url))) throw new Error('Unapproved channel destination');
    const r = await fetchv2(url, {}, 'GET', null, {timeoutMs, maxBytesHint: maxBytes});
    if (Number(r.status || r.statusCode) !== 200 || r.finalUrlKnown === false) {
      throw new Error('Channel request unavailable');
    }
    const finalUrl = r.finalUrl || r.url || url;
    if (!hosts.includes(host(finalUrl))) throw new Error('Unapproved channel redirect');
    const body = typeof r.body === 'string' ? r.body : typeof r.text === 'function' ? await r.text() : '';
    if (!body || body.length > maxBytes) throw new Error('Invalid channel response');
    return {body, url: finalUrl};
  }
  function parse(body) {
    if (!body.trimStart().startsWith('#EXTM3U') || /#EXT-X-/i.test(body)) {
      throw new Error('Expected a channel catalogue');
    }
    const found = new Set();
    let entry;
    for (const raw of body.split(/\r?\n/)) {
      const row = raw.trim();
      if (row.startsWith('#EXTINF:')) {
        const id = (row.match(/\btvg-id="([^"]+)"/) || [])[1];
        entry = APPROVED.find(c => c.id === id);
      } else if (row && row[0] !== '#') {
        // The channel must still be listed. Its approved, tested route is kept
        // even when the list switches to a third-party relay (France 24 English,
        // Nov 2026); every play re-validates the approved route as live media.
        if (entry) found.add(entry.id);
        entry = null;
      }
    }
    return APPROVED.filter(c => found.has(c.id));
  }
  async function channels(fresh) {
    if (pending) return pending;
    if (!fresh && cache && Date.now() - cachedAt < 300000) return cache;
    pending = text(INDEX, ['iptv-org.github.io'], 8000, 4194304).then(r => {
      if (r.url !== INDEX) throw new Error('Unexpected catalogue location');
      cache = parse(r.body); cachedAt = Date.now(); return cache;
    });
    try { return await pending; } finally { pending = null; }
  }
  async function channel(id, fresh) {
    id = String(id || '').replace(/^https:\/\/iptv-org\.github\.io\//, '');
    if (!APPROVED.some(c => c.id === id)) throw new Error('Channel is not active');
    const c = (await channels(fresh)).find(c => c.id === id);
    if (!c) throw new Error('This channel route changed or was removed; check for a source update');
    return c;
  }
  function card(c) {
    return {id: c.id, title: c.title, image: c.imageUrl, posterUrl: c.imageUrl,
      description: 'Public channel. Availability and programming depend on the broadcaster.',
      subAvailable: true, dubAvailable: false};
  }
  async function liveHome() {
    return {items: (await channels(false)).map(c => ({id: c.id, title: c.title,
      imageUrl: c.imageUrl, category: c.category, language: c.language, kind: 'channel', status: 'unknown'}))};
  }
  async function searchResults(query) {
    const q = String(query || '').trim().toLowerCase();
    return (await channels(false)).filter(c => !q || c.title.toLowerCase().includes(q)).map(card);
  }
  async function extractDetails(id) { return card(await channel(id, false)); }
  async function extractEpisodes(id) {
    const c = await channel(id, false);
    return [{id: c.id, href: c.id, seriesId: c.id, title: c.title, number: 1,
      episodeNumber: 1, subAvailable: true, dubAvailable: false}];
  }
  async function extractStreamUrl(id, lang) {
    if (lang === 'dub') throw new Error('Live channels do not expose alternate dub mode');
    const c = await channel(id, true);
    // The native bridge enforces its own request deadline; options are hints only.
    const r = await text(c.url, c.hosts, 6000);
    if (!r.body.trimStart().startsWith('#EXTM3U') || /#EXT-X-ENDLIST/.test(r.body)) {
      throw new Error('Channel did not return a live playlist');
    }
    if (/#EXT-X-STREAM-INF:/.test(r.body)) {
      const allVariants = [...r.body.matchAll(/#EXT-X-STREAM-INF:[^\r\n]*[\r\n]+([^#\s][^\r\n]*)/g)];
      const refs = allVariants.map(v => v[1].trim());
      for (const m of r.body.matchAll(/\bURI="([^"]+)"/g)) refs.push(m[1]);
      if (!refs.every(ref => c.hosts.includes(host(resolve(ref, r.url))))) throw new Error('Unapproved playlist route');
      const variants = allVariants.slice(0, 2);
      let verified = false;
      for (const variant of variants) {
        const ref = variant[1].trim();
        const url = resolve(ref, r.url);
        try {
          const media = await text(url, c.hosts, 4000);
          if (inspectMedia(media.body, media.url, c.hosts)) {
            verified = true; break;
          }
        } catch (_) { /* Check another quality from this approved channel. */ }
      }
      if (!verified) throw new Error('No verified live quality is available');
    } else if (!inspectMedia(r.body, r.url, c.hosts)) {
      throw new Error('Channel has no live media');
    }
    return {url: r.url, type: 'hls', streamType: 'hls', isLive: true, subtitles: [], headers: {}};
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
