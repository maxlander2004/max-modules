(() => {
  'use strict';

  const MODULE_NAME = 'JustAnime';
  const BASE_URL = 'https://core.justanime.to/api';
  const SITE_URL = 'https://justanime.to';
  const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

  function log(message) {
    try {
      if (typeof debugPrint === 'function') debugPrint('[' + MODULE_NAME + '] ' + String(message || ''));
      else if (typeof console !== 'undefined' && console.log) console.log('[' + MODULE_NAME + '] ' + String(message || ''));
    } catch (_) {}
  }

  function decodeHtml(text) {
    return String(text || '')
      .replace(/&#0?39;|&#x27;|&apos;/g, "'")
      .replace(/&#8217;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .trim();
  }

  // ---------- HTTP bridge ----------

  async function requestJson(url, extraHeaders) {
    const headers = Object.assign({
      'User-Agent': USER_AGENT,
      'Accept': 'application/json, text/plain, */*',
      'Referer': SITE_URL + '/',
      'Origin': SITE_URL,
    }, extraHeaders || {});

    let res = null;
    if (typeof fetchv2 === 'function') {
      res = await fetchv2(url, headers, 'GET', null);
    } else if (typeof fetch === 'function') {
      res = await fetch(url, { headers });
    }

    const status = Number((res && res.status) || 0);
    if (status < 200 || status >= 400) {
      throw new Error(MODULE_NAME + ': request failed (HTTP ' + status + ') for ' + url);
    }

    if (res && typeof res.json === 'function') {
      try {
        const j = await res.json();
        if (j !== null && j !== undefined) return j;
      } catch (_) {}
    }
    if (res && res.json && typeof res.json === 'object') return res.json;

    let text = '';
    if (res && typeof res.text === 'function') { try { text = await res.text(); } catch (_) {} }
    else if (res && typeof res.body === 'string') text = res.body;

    if (text) {
      try { return JSON.parse(text); } catch (_) {}
    }
    throw new Error(MODULE_NAME + ': response from ' + url + ' was not valid JSON');
  }

  // ---------- helpers ----------

  function parseAnimeId(rawInput) {
    let raw = String(rawInput || '').trim();
    if (!raw) return 0;
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      const m = raw.match(/\/(?:anime|watch)\/([0-9]+)/i) || raw.match(/id=([0-9]+)/i);
      if (m) return parseInt(m[1], 10);
    }
    const num = parseInt(raw, 10);
    if (!isNaN(num) && num > 0) return num;
    const parts = raw.split(/[:\/-]/);
    for (const p of parts) {
      const n = parseInt(p, 10);
      if (!isNaN(n) && n > 0) return n;
    }
    return 0;
  }

  function formatTitle(item, fallback) {
    if (!item) return fallback || 'Anime';
    if (typeof item === 'string') return item;
    if (item.title) {
      if (typeof item.title === 'string') return item.title;
      return item.title.english || item.title.romaji || item.title.userPreferred || fallback || 'Anime';
    }
    return item.english || item.romaji || item.userPreferred || fallback || 'Anime';
  }

  function formatCover(item) {
    if (!item) return '';
    if (typeof item.cover === 'string') return item.cover;
    if (typeof item.coverImage === 'string') return item.coverImage;
    if (item.coverImage && typeof item.coverImage === 'object') {
      return item.coverImage.extraLarge || item.coverImage.large || item.coverImage.medium || '';
    }
    if (item.image && typeof item.image === 'string') return item.image;
    return '';
  }

  // ---------- search ----------

  async function searchResults(query) {
    const q = String(query || '').trim();
    let items = [];

    if (q) {
      try {
        const sData = await requestJson(BASE_URL + '/search?query=' + encodeURIComponent(q));
        if (sData && Array.isArray(sData.results)) items = sData.results;
        else if (sData && Array.isArray(sData.data)) items = sData.data;
      } catch (_) {}
      if (!items.length) {
        try {
          const data = await requestJson(BASE_URL + '/search/suggestions?query=' + encodeURIComponent(q));
          if (data && Array.isArray(data.data)) items = data.data;
          else if (Array.isArray(data)) items = data;
        } catch (_) {}
      }
    } else {
      try {
        const homeData = await requestJson(BASE_URL + '/home');
        if (homeData && Array.isArray(homeData.trending)) items = homeData.trending;
        else if (homeData && Array.isArray(homeData.popular)) items = homeData.popular;
      } catch (_) {}
    }

    return items.map((item) => {
      const id = String(item.id || item._id || item.anilistId || '');
      const title = formatTitle(item, 'Anime #' + id);
      const cover = formatCover(item);
      return {
        id: id,
        href: SITE_URL + '/anime/' + id,
        title: title,
        image: cover,
        poster: cover,
        format: item.type || item.format || 'TV',
        year: item.year || item.seasonYear || 0,
        totalEpisodes: item.episodes || item.totalEpisodes || 0,
      };
    }).filter((r) => Boolean(r.id));
  }

  // ---------- details ----------

  async function extractDetails(urlOrId) {
    let id = parseAnimeId(urlOrId);
    if (!id) {
      const searchRes = await searchResults(urlOrId);
      if (searchRes.length > 0) {
        id = parseInt(searchRes[0].id, 10);
      }
    }
    if (!id) throw new Error(MODULE_NAME + ': unable to parse anime ID from ' + urlOrId);

    const res = await requestJson(BASE_URL + '/anime/' + id);
    const anime = (res && res.data) || res || {};

    const title = formatTitle(anime, 'Anime #' + id);
    const cover = formatCover(anime);
    const banner = anime.bannerImage || anime.backdropUrl || cover;
    const desc = anime.description ? decodeHtml(anime.description.replace(/<[^>]*>/g, '')) : 'Watch on JustAnime';

    return {
      id: String(id),
      href: SITE_URL + '/anime/' + id,
      title: title,
      description: desc,
      image: cover,
      poster: cover,
      banner: banner,
      genres: Array.isArray(anime.genres) ? anime.genres : [],
      status: anime.status || 'UNKNOWN',
      year: anime.seasonYear || anime.year || 0,
      totalEpisodes: anime.episodes || anime.totalEpisodes || 0,
    };
  }

  // ---------- episodes ----------

  async function extractEpisodes(urlOrId) {
    let id = parseAnimeId(urlOrId);
    if (!id) {
      const details = await extractDetails(urlOrId);
      id = parseInt(details.id, 10);
    }
    if (!id) throw new Error(MODULE_NAME + ': unable to parse anime ID for episodes from ' + urlOrId);

    // Fetch page 1
    const p1 = await requestJson(BASE_URL + '/anime/' + id + '/episodes?page=1');
    let allEpisodes = (p1 && Array.isArray(p1.episodes)) ? p1.episodes.slice() : [];
    const totalPages = Number((p1 && p1.totalPages) || 1);

    // Fetch remaining pages up to max 15 pages
    if (totalPages > 1) {
      const fetchPages = [];
      for (let p = 2; p <= Math.min(totalPages, 15); p++) {
        fetchPages.push(
          requestJson(BASE_URL + '/anime/' + id + '/episodes?page=' + p)
            .then((data) => (data && Array.isArray(data.episodes) ? data.episodes : []))
            .catch(() => [])
        );
      }
      const pageResults = await Promise.all(fetchPages);
      for (const pageEps of pageResults) {
        allEpisodes = allEpisodes.concat(pageEps);
      }
    }

    if (allEpisodes.length === 0) {
      allEpisodes.push({
        number: 1,
        title: 'Episode 1',
        image: '',
      });
    }

    allEpisodes.sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0));

    return allEpisodes.map((ep) => {
      const epNum = Number(ep.number) || 1;
      const epTitle = ep.title ? decodeHtml(ep.title) : 'Episode ' + epNum;
      return {
        id: id + ':ep:' + epNum,
        href: SITE_URL + '/watch/' + id + '/episode/' + epNum,
        number: epNum,
        title: 'S1E' + epNum + ': ' + epTitle,
        description: ep.description ? decodeHtml(ep.description) : '',
        image: ep.image || '',
        hasSub: true,
        hasDub: true,
      };
    });
  }

  // ---------- extractStreamUrl ----------

  async function extractStreamUrl(episodeHref, lang) {
    const raw = String(episodeHref || '').trim();
    let animeId = 0;
    let epNum = 1;

    if (raw.includes(':ep:')) {
      const parts = raw.split(':ep:');
      animeId = parseInt(parts[0], 10);
      epNum = parseInt(parts[1], 10) || 1;
    } else {
      const m = raw.match(/\/watch\/([0-9]+)[^\/]*\/episode\/([0-9]+)/i) || raw.match(/([0-9]+)[^\/]*\/episode\/([0-9]+)/i);
      if (m) {
        animeId = parseInt(m[1], 10);
        epNum = parseInt(m[2], 10) || 1;
      } else {
        animeId = parseAnimeId(raw);
      }
    }

    if (!animeId) throw new Error(MODULE_NAME + ': unable to parse animeId from ' + episodeHref);

    const targetLang = (String(lang || 'sub').toLowerCase() === 'dub') ? 'dub' : 'sub';
    log('Extracting stream for animeId=' + animeId + ', ep=' + epNum + ', lang=' + targetLang);

    // 1. MegaPlay with the exact requested language (HLS + subtitles)
    try {
      const mpData = await requestJson(BASE_URL + '/watch/' + animeId + '/episode/' + epNum + '/megaplay');
      const langData = mpData[targetLang] || {};
      const sources = Array.isArray(langData.sources) ? langData.sources : [];

      if (sources.length > 0) {
        const bestSource = sources[0];
        if (bestSource && bestSource.url) {
          const subtitles = (langData.subtitles || []).map((sub) => ({
            url: sub.file || sub.url,
            lang: sub.label || 'English',
            label: sub.label || 'English',
            default: Boolean(sub.default),
          }));

          log('MegaPlay stream resolved: ' + bestSource.url);
          return {
            url: bestSource.url,
            quality: bestSource.quality || 'auto',
            headers: {
              'User-Agent': USER_AGENT,
              'Referer': 'https://megaplay.buzz/',
            },
            subtitles: subtitles,
            intro: langData.intro || null,
            outro: langData.outro || null,
          };
        }
      }
    } catch (err) {
      log('MegaPlay exact-language resolver failed: ' + err.message);
    }

    // 2. Try AniNeko resolver (HLS with subtitles)
    try {
      const nkData = await requestJson(BASE_URL + '/watch/' + animeId + '/episode/' + epNum + '/anineko/' + targetLang);
      const sources = nkData && Array.isArray(nkData.sources) ? nkData.sources : [];

      if (sources.length > 0) {
        const bestSource = sources[0];
        if (bestSource && bestSource.url) {
          const subtitles = (nkData.subtitles || []).map((sub) => ({
            url: sub.url,
            lang: sub.lang || 'English',
            label: sub.lang || 'English',
            default: true,
          }));

          log('AniNeko stream resolved: ' + bestSource.url);
          return {
            url: bestSource.url,
            quality: bestSource.quality || 'auto',
            headers: Object.assign({
              'User-Agent': USER_AGENT,
              'Referer': (nkData.headers && nkData.headers.Referer) || 'https://otakuhg.site/',
              'Origin': (nkData.headers && nkData.headers.Origin) || 'https://otakuhg.site',
            }, nkData.headers || {}),
            subtitles: subtitles,
          };
        }
      }
    } catch (err) {
      log('AniNeko resolver failed: ' + err.message);
    }

    // 3. Try AnimeGG resolver (direct verified high-speed MP4)
    try {
      const ggData = await requestJson(BASE_URL + '/watch/' + animeId + '/episode/' + epNum + '/animegg');
      const langData = ggData[targetLang] || ggData.sub || ggData.dub || {};
      const sources = Array.isArray(langData.sources) ? langData.sources : [];

      if (sources.length > 0) {
        const bestSource = sources[sources.length - 1];
        if (bestSource && bestSource.url) {
          log('AnimeGG stream resolved: ' + bestSource.url + ' (' + (bestSource.quality || 'MP4') + ')');
          return {
            url: bestSource.url,
            quality: bestSource.quality || 'auto',
            headers: {
              'User-Agent': USER_AGENT,
              'Referer': 'https://www.animegg.org/',
            },
            subtitles: [],
          };
        }
      }
    } catch (err) {
      log('AnimeGG resolver failed: ' + err.message);
    }

    // 4. Try MegaPlay fallback (any language, as in 1.0.1)
    try {
      const mpData = await requestJson(BASE_URL + '/watch/' + animeId + '/episode/' + epNum + '/megaplay');
      const langData = mpData[targetLang] || mpData.sub || mpData.dub || {};
      const sources = Array.isArray(langData.sources) ? langData.sources : [];

      if (sources.length > 0) {
        const bestSource = sources[0];
        if (bestSource && bestSource.url) {
          const subtitles = (langData.subtitles || []).map((sub) => ({
            url: sub.file || sub.url,
            lang: sub.label || 'English',
            label: sub.label || 'English',
            default: Boolean(sub.default),
          }));

          log('MegaPlay stream resolved: ' + bestSource.url);
          return {
            url: bestSource.url,
            quality: bestSource.quality || 'auto',
            headers: {
              'User-Agent': USER_AGENT,
              'Referer': 'https://megaplay.buzz/',
            },
            subtitles: subtitles,
            intro: langData.intro || null,
            outro: langData.outro || null,
          };
        }
      }
    } catch (err) {
      log('MegaPlay resolver failed: ' + err.message);
    }

    throw new Error(MODULE_NAME + ': no playable streams found for animeId=' + animeId + ', ep=' + epNum);
  }

  // ---------- extractHome (discovery_v1) ----------

  async function extractHome() {
    try {
      const data = await requestJson(BASE_URL + '/home');
      const sections = [];

      function mapSection(title, list) {
        if (!Array.isArray(list) || list.length === 0) return null;
        return {
          title: title,
          items: list.slice(0, 24).map((item) => {
            const id = String(item.id || item._id || item.anilistId || '');
            const name = formatTitle(item, 'Anime #' + id);
            let cover = formatCover(item);
            if (!cover && item && typeof item.bannerImage === 'string') cover = item.bannerImage.replace('/t/p/w1280/', '/t/p/w500/');
            return {
              id: id,
              href: SITE_URL + '/anime/' + id,
              title: name,
              image: cover,
              poster: cover,
              format: item.type || item.format || 'TV',
            };
          }).filter((r) => Boolean(r.id)),
        };
      }

      if (data && data.trending) {
        const s = mapSection('Trending Anime', data.trending);
        if (s) sections.push(s);
      }
      if (data && data.popular) {
        const s = mapSection('Popular Anime', data.popular);
        if (s) sections.push(s);
      }
      if (data && data.recent) {
        const s = mapSection('Recent Episodes', data.recent);
        if (s) sections.push(s);
      }

      if (sections.length > 0) return { sections };
    } catch (_) {}

    const defaultSearch = await searchResults('');
    return {
      sections: [
        {
          title: 'Popular Anime',
          items: defaultSearch.slice(0, 24),
        }
      ]
    };
  }

  // ---------- discovery v1 ----------

  function discoveryEntry(item) {
    const id = String((item && (item.id || item._id || item.anilistId)) || '');
    if (!id) return null;
    const title = formatTitle(item, 'Anime #' + id);
    let cover = formatCover(item);
    const banner = item && typeof item.bannerImage === 'string' ? item.bannerImage : '';
    // /home items carry only bannerImage (TMDB w1280; no poster field) — derive a
    // poster-sized sibling so cards never render with empty images.
    if (!cover && banner) cover = banner.replace('/t/p/w1280/', '/t/p/w500/');
    return {
      id: id,
      href: SITE_URL + '/anime/' + id,
      title: title,
      image: cover,
      poster: cover,
      backdropUrl: banner || undefined,
      format: (item && (item.type || item.format)) || 'TV',
      year: (item && (item.year || item.seasonYear)) || 0,
      totalEpisodes: (item && (item.episodes || item.totalEpisodes)) || 0,
    };
  }

  function discoveryList(list, cap) {
    return (Array.isArray(list) ? list : []).map(discoveryEntry).filter(Boolean).slice(0, cap);
  }

  async function discoveryHome() {
    let home = null;
    try { home = await requestJson(BASE_URL + '/home'); } catch (_) {}
    if (home && typeof home === 'object') {
      const sections = [];
      const featured = discoveryList(home.trending, 8);
      if (featured.length) sections.push({ id: 'featured', title: 'Trending Anime', style: 'hero', items: featured });
      const popular = discoveryList(home.popular, 30);
      if (popular.length) sections.push({ id: 'popular', title: 'Popular Anime', style: 'poster', items: popular, viewAll: { mode: 'feed', feedId: 'popular' } });
      const airing = discoveryList(home.airing, 30);
      if (airing.length) sections.push({ id: 'airing', title: 'Airing Now', style: 'poster', items: airing, viewAll: { mode: 'feed', feedId: 'airing' } });
      const latest = discoveryList(home.latestEpisode, 30);
      if (latest.length) sections.push({ id: 'latest', title: 'Latest Episodes', style: 'poster', items: latest, viewAll: { mode: 'feed', feedId: 'latest' } });
      if (sections.length) return { sections: sections };
    }
    const fallback = await searchResults('');
    const items = fallback.slice(0, 30);
    return { sections: items.length ? [{ id: 'popular', title: 'Popular Anime', style: 'poster', items: items }] : [] };
  }

  // The source exposes no paginated list endpoints (verified 2026-09-22: /anime/*?page= -> {"data":null},
  // /home?page=2 -> empty lists). Feeds therefore expose what the API actually has: one page, hasMore false.
  async function discoveryFeed(feedId, page) {
    const n = Math.max(1, Math.floor(Number(page) || 1));
    if (n > 1) return { items: [], page: n, hasMore: false };
    const want = String(feedId || '').toLowerCase();
    try {
      const home = await requestJson(BASE_URL + '/home');
      const source =
        want === 'airing' ? home && home.airing :
        want === 'latest' ? home && home.latestEpisode :
        (want === 'trending' || want === 'featured') ? home && home.trending :
        home && home.popular;
      return { items: discoveryList(source, 30), page: 1, hasMore: false };
    } catch (_) {
      return { items: [], page: n, hasMore: false };
    }
  }

  // ---------- Exports on globalThis ----------

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.extractHome = extractHome;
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
