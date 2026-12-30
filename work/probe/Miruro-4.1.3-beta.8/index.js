(() => {
  'use strict';

  const MODULE_NAME = 'Miruro';
  const BASE_URL = 'https://www.miruro.cx';
  const ANILIST_URL = 'https://graphql.anilist.co';
  const KITSU_API = 'https://kitsu.io/api/edge';
  // Upstream provider used by Miruro itself (see provider notes below).
  const KAA_BASES = ['https://kaa.al', 'https://kaa.lt', 'https://kaa.to']; // 2026-12-19: kaa.lt/.to 301 to kaa.al (POST search breaks on redirect)
  const KRUSS_ORIGIN = 'https://krussdomi.com';
  const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
  const HLS_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: KRUSS_ORIGIN + '/',
    Origin: KRUSS_ORIGIN,
  };

  const TIMEOUT_MS = 10000;
  const SEARCH_TIMEOUT_MS = 12000;
  const STREAM_TIMEOUT_MS = 9000;

  // Curated fallback featured anime for instant zero-latency discovery
  const FALLBACK_FEATURED = [
    { id: '16498', title: 'Attack on Titan', image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx16498-buvcRTBx4NSm.jpg' },
    { id: '1535', title: 'Death Note', image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1535-kUgkcrfOrkUM.jpg' },
    { id: '101922', title: 'Demon Slayer: Kimetsu no Yaiba', image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx101922-WBsBl0ClmgYL.jpg' },
    { id: '113415', title: 'JUJUTSU KAISEN', image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx113415-LHBAeoZDIsnF.jpg' },
    { id: '21', title: 'ONE PIECE', image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx21-ELSYx3yMPcKM.jpg' },
    { id: '269', title: 'Bleach', image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx269-d2GmRkJbMopq.png' },
    { id: '20', title: 'Naruto', image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx20-dE6UHbFFg1A5.jpg' },
    { id: '11061', title: 'Hunter x Hunter (2011)', image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx11061-y5gsT1hoHuHw.png' },
    { id: '5114', title: 'Fullmetal Alchemist: Brotherhood', image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx5114-1Q1tBbz5n0n0.jpg' },
    { id: '127230', title: 'Chainsaw Man', image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx127230-0eQeZ3QZ5Q3c.jpg' },
    { id: '147105', title: 'Solo Leveling', image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx147105-0E7Z3zYq0e0e.jpg' },
    { id: '137822', title: 'Frieren: Beyond Journey\'s End', image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx137822-4a4b4c4d4e4f.jpg' }
  ];

  // In-flight request deduplication and local memory caches
  const detailsCache = Object.create(null);
  const episodesCache = Object.create(null);
  const kaaShowCache = Object.create(null);

  function log(msg) {
    try {
      console.log('[' + MODULE_NAME + '] ' + String(msg || ''));
    } catch (_) {}
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, Math.max(1, Number(ms) || 0));
    });
  }

  function settleWithin(promise, timeoutMs, fallback) {
    const waitMs = Math.max(1, Number(timeoutMs) || 0);
    return Promise.race([promise, sleep(waitMs).then(() => fallback)]);
  }

  function safeJsonParse(text) {
    if (text !== null && typeof text === 'object') return text;
    try {
      return JSON.parse(String(text == null ? '' : text).trim());
    } catch (_) {
      return null;
    }
  }

  function decodeHtml(value) {
    return String(value || '')
      .replace(/&#0*38;/g, '&')
      .replace(/&amp;/g, '&')
      .replace(/&#0*39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/<[^>]*>/g, '')
      .trim();
  }

  function slugify(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function cleanForCompare(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/\bre[:\s\-_]*zero\b/g, 're zero')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractSeasonNumber(str) {
    const s = cleanForCompare(str)
      .replace(/\bpart\s+(?:\d+(?:st|nd|rd|th)?|[ivx]+)\b/g, '');
    const ordMatch = s.match(/\b(\d+)(?:st|nd|rd|th)\s*season\b/i);
    if (ordMatch) return parseInt(ordMatch[1], 10);
    const sMatch = s.match(/\b(?:season\s*(\d+)|s(\d+))\b/i);
    if (sMatch) return parseInt(sMatch[1] || sMatch[2], 10);
    const romanMatch = s.match(/\b(?:season|part)\s*(iv|iii|ii|i)\b/i) || s.match(/\b(iv|iii|ii)\b/i);
    if (romanMatch) {
      const r = (romanMatch[1] || '').toLowerCase();
      if (r === 'iv') return 4;
      if (r === 'iii') return 3;
      if (r === 'ii') return 2;
      if (r === 'i') return 1;
    }
    if (/\bfinal\s*season\b/i.test(s)) return 4;
    return 1;
  }

  function generateSearchQueries(title, altTitle, synonyms) {
    const list = [];
    const seen = new Set();
    function add(q) {
      if (!q) return;
      const clean = String(q).trim().replace(/\s+/g, ' ');
      if (clean.length < 2) return;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(clean);
      }
    }

    add(title);
    add(altTitle);

    for (const t of [title, altTitle]) {
      if (!t) continue;
      add(t.replace(/\s*-\s*/g, ' ').replace(/^-+|-+$/g, ''));
      const parts = t.split(/\s*[:\-–—|/]\s*/);
      if (parts[0] && parts[0].trim().length >= 3) add(parts[0].trim());

      if (/\bre[:\s\-_]*zero\b/i.test(t)) {
        add('Re:Zero');
        add('rezero');
      }

      const words = t.replace(/[^a-zA-Z0-9\s:]+/g, ' ').trim().split(/\s+/);
      if (words.length >= 3) {
        add(words.slice(0, 2).join(' '));
        add(words.slice(0, 3).join(' '));
      }
    }

    if (Array.isArray(synonyms)) {
      for (const s of synonyms) {
        if (/^[a-zA-Z0-9\s:’'\-]+$/.test(s)) add(s);
      }
    }

    return list;
  }

  function pairScore(target, card) {
    const stripSeason = value => cleanForCompare(value)
      .replace(/\b\d+(?:st|nd|rd|th)\s+season\b/g, '')
      .replace(/\b(?:season|part)\s+(?:\d+(?:st|nd|rd|th)?|[ivx]+)\b/g, '')
      .replace(/\s+/g, ' ').trim();
    const cT = stripSeason(target);
    const cC = stripSeason(card);
    if (!cT || !cC) return 0;

    if (cT === cC) return 1000;

    if (cC.startsWith(cT + ' ') || cT.startsWith(cC + ' ')) {
      const lenRatio = Math.min(cT.length, cC.length) / Math.max(cT.length, cC.length);
      return Math.round(700 * lenRatio);
    }

    const s1 = new Set(cT.split(' ').filter(Boolean));
    const s2 = new Set(cC.split(' ').filter(Boolean));
    let inter = 0;
    for (const w of s1) {
      if (s2.has(w)) inter++;
    }
    const dice = (2 * inter) / (s1.size + s2.size);
    if (dice < 0.4) return 0;
    return Math.round(dice * 500);
  }

  function scoreCard(targetTitle, targetAlt, cardTitle, cardJname) {
    function part(value) {
      const match = cleanForCompare(value).match(/\bpart\s+(\d+(?:st|nd|rd|th)?|[ivx]+)\b/);
      if (!match) return null;
      if (/^\d/.test(match[1])) return parseInt(match[1], 10);
      const roman = {i:1,ii:2,iii:3,iv:4,v:5,vi:6,vii:7,viii:8,ix:9,x:10};
      return roman[match[1]] === undefined ? NaN : roman[match[1]];
    }
    const targetParts = [part(targetTitle), part(targetAlt)].filter(x => x !== null);
    const cardParts = [part(cardTitle), part(cardJname)].filter(x => x !== null);
    if (targetParts.concat(cardParts).some(x => !Number.isSafeInteger(x) || x < 1)) return 0;
    if (targetParts.some(x => x !== targetParts[0]) || cardParts.some(x => x !== cardParts[0])) return 0;
    if ((targetParts[0] ?? 1) !== (cardParts[0] ?? 1)) return 0;
    function explicitSeason(value) {
      const s = cleanForCompare(value);
      return /\bseason\s*(?:\d+|[ivx]+)\b|\b\d+(?:st|nd|rd|th)\s+season\b|\bfinal\s+season\b/.test(s)
        ? extractSeasonNumber(value) : null;
    }
    const targetSeasons = [explicitSeason(targetTitle), explicitSeason(targetAlt)].filter(x => x !== null);
    const cardSeasons = [explicitSeason(cardTitle), explicitSeason(cardJname)].filter(x => x !== null);
    if (targetSeasons.some(x => x !== targetSeasons[0]) || cardSeasons.some(x => x !== cardSeasons[0])) return 0;
    const targetSeason = extractSeasonNumber(targetTitle) !== 1
      ? extractSeasonNumber(targetTitle)
      : extractSeasonNumber(targetAlt);
    const cardSeason = extractSeasonNumber(cardTitle) !== 1
      ? extractSeasonNumber(cardTitle)
      : extractSeasonNumber(cardJname);

    // A similar title is not sufficient evidence for a different season.
    if (targetSeason !== cardSeason) return 0;

    let maxBase = 0;
    const targets = [targetTitle, targetAlt].filter(Boolean);
    const cards = [cardTitle, cardJname].filter(Boolean);

    for (const t of targets) {
      for (const c of cards) {
        const s = pairScore(t, c);
        if (s > maxBase) maxBase = s;
      }
    }

    if (maxBase === 0) return 0;

    let finalScore = maxBase;
    if (targetSeason === cardSeason) finalScore += 200;
    else finalScore -= 400;

    return Math.max(finalScore, 0);
  }

  /* ────────────────────────── HTTP Request Layer ────────────────────────── */

  async function readResponseBody(res) {
    if (!res) return '';
    if (res.json !== undefined && res.json !== null && typeof res.json !== 'function') {
      try {
        return JSON.stringify(res.json);
      } catch (_) {}
    }
    if (typeof res.body === 'string' && res.body.length) return res.body;
    if (typeof res.text === 'function') {
      try {
        const text = await res.text();
        return typeof text === 'string' ? text : '';
      } catch (_) {
        return '';
      }
    }
    return '';
  }

  async function readResponseJson(res, textBody) {
    if (res && res.json !== undefined && res.json !== null && typeof res.json !== 'function') {
      return res.json;
    }
    let json = safeJsonParse(textBody);
    if (json != null) return json;
    if (res && typeof res.json === 'function') {
      try {
        json = await res.json();
        if (json != null) return json;
      } catch (_) {}
    }
    return null;
  }

  async function request(url, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const defaultHeaders = {
      'User-Agent': USER_AGENT,
      Accept: 'application/json,text/html,application/xhtml+xml,*/*',
      'Accept-Language': 'en-US,en;q=0.9',
    };
    const headers = Object.assign(defaultHeaders, options.headers || {});
    const body = options.body == null ? null : options.body;

    try {
      let res;
      if (typeof fetchv2 === 'function') {
        res = await fetchv2(url, headers, method, body, { timeoutMs: TIMEOUT_MS });
      } else if (typeof fetch === 'function') {
        res = await fetch(url, {
          method,
          headers,
          body: method === 'GET' || method === 'HEAD' ? undefined : body,
          redirect: 'follow',
        });
      } else {
        return { ok: false, status: 0, body: '', json: null, headers: {} };
      }

      const status = Number((res && res.status) || 0);
      const textBody = await readResponseBody(res);
      const resHeaders = (res && res.headers) || {};

      return {
        ok: !!(res && (res.ok === true || (status >= 200 && status < 300))),
        status,
        body: textBody,
        json: await readResponseJson(res, textBody),
        headers: resHeaders,
        text: async () => textBody,
      };
    } catch (e) {
      log('Provider request failed');
      return { ok: false, status: 0, body: '', json: null, headers: {}, text: async () => '' };
    }
  }

  /* ────────────────────────── AniList & Kitsu Layer ────────────────────────── */

  async function anilistQuery(query, variables = {}, retries = 0) {
    const res = await request(ANILIST_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Referer: 'https://anilist.co/',
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) {
      if ((res.status === 429 || res.status >= 500) && retries < 2) {
        const h = res.headers || {};
        const retryAfter = Number(h['retry-after'] || h['Retry-After'] || 0);
        await sleep(retryAfter > 0 && retryAfter <= 5 ? retryAfter * 1000 : 1000 * (retries + 1));
        return anilistQuery(query, variables, retries + 1);
      }
      throw new Error('AniList request failed: HTTP ' + res.status);
    }
    const data = res.json || safeJsonParse(res.body);
    if (data && data.errors && data.errors.length) {
      throw new Error('AniList error: ' + data.errors[0].message);
    }
    return data && data.data;
  }

  async function fallbackKitsuSearch(q) {
    const term = String(q || '').trim();
    if (!term) return [];
    const url = `${KITSU_API}/anime?filter[text]=${encodeURIComponent(term)}&page[limit]=20`;
    const res = await settleWithin(request(url), SEARCH_TIMEOUT_MS, null);
    if (!res || !res.ok || !res.json) return [];
    const data = res.json.data || [];
    const cards = data.map((item) => {
      const attr = item.attributes || {};
      const titles = attr.titles || {};
      const enTitle = titles.en || titles.en_us;
      const title = enTitle || attr.canonicalTitle || titles.en_jp || 'Anime';
      const image = attr.posterImage ? attr.posterImage.large || attr.posterImage.original : '';
      const href = `${BASE_URL}/info/kitsu-${item.id}/${slugify(title)}?cb=11`;
      const allTitles = [title, attr.canonicalTitle, titles.en, titles.en_us, titles.en_jp].filter(Boolean);
      const score = Math.max(0, ...allTitles.map(t => pairScore(term, t)));
      return {
        id: href,
        href,
        title,
        image,
        poster: image,
        type: 'video',
        episodes: attr.episodeCount || null,
        rating: attr.averageRating ? String(Math.round(Number(attr.averageRating))) : null,
        year: attr.startDate ? attr.startDate.slice(0, 4) : null,
        _score: score,
      };
    });

    cards.sort((a, b) => b._score - a._score);
    return cards.map(({ _score, ...rest }) => rest);
  }

  function mediaToCard(media) {
    if (!media || !media.id) return null;
    const id = String(media.id);
    const titleObj = media.title || {};
    const title = titleObj.english || titleObj.romaji || titleObj.native || `Anime ${id}`;
    const coverObj = media.coverImage || {};
    const image = coverObj.extraLarge || coverObj.large || media.bannerImage || '';
    const href = `${BASE_URL}/info/${id}/${slugify(title)}?cb=11`;
    return {
      id: href,
      href,
      title,
      image,
      poster: image,
      type: 'video',
      episodes: media.episodes || null,
      rating: media.averageScore ? String(media.averageScore) : null,
      year: media.seasonYear ? String(media.seasonYear) : null,
    };
  }

  function parseIdFromHref(href) {
    const raw = String(href || '').trim();
    const kitsuMatch = raw.match(/(?:info|watch|series|anime)\/kitsu-(\d+)/i) || raw.match(/^miruro\|kitsu-(\d+)/i);
    if (kitsuMatch) return { isKitsu: true, id: Number(kitsuMatch[1]), rawId: `kitsu-${kitsuMatch[1]}` };
    const anilistMatch = raw.match(/(?:info|watch|series|anime)\/(\d+)/i) || raw.match(/^miruro\|(\d+)/i) || (raw.match(/^\d+$/) ? [null, raw] : null);
    if (anilistMatch) return { isKitsu: false, id: Number(anilistMatch[1]), rawId: String(anilistMatch[1]) };
    return { isKitsu: false, id: 0, rawId: '' };
  }

  /* ────────────────────────── Search & Details ────────────────────────── */

  async function searchResults(query, page = 0) {
    const q = String(query || '').trim();
    const pageNum = Math.max(1, Number(page) + 1 || 1);

    const isBrowse = !q;
    const gqlQuery = isBrowse
      ? `query($page:Int,$perPage:Int){Page(page:$page,perPage:$perPage){media(type:ANIME,sort:POPULARITY_DESC,isAdult:false){id format episodes duration title{english romaji native}coverImage{extraLarge large}bannerImage averageScore seasonYear}}}`
      : `query($q:String,$page:Int,$perPage:Int){Page(page:$page,perPage:$perPage){media(type:ANIME,search:$q,sort:SEARCH_MATCH,isAdult:false){id format episodes duration title{english romaji native}coverImage{extraLarge large}bannerImage averageScore seasonYear}}}`;

    const variables = isBrowse ? { page: pageNum, perPage: 24 } : { q, page: pageNum, perPage: 24 };

    try {
      const data = await anilistQuery(gqlQuery, variables);
      const mediaList = data && data.Page && data.Page.media;
      if (Array.isArray(mediaList) && mediaList.length > 0) {
        const results = [];
        const seen = new Set();
        for (const m of mediaList) {
          const card = mediaToCard(m);
          if (card && !seen.has(card.href)) {
            seen.add(card.href);
            if (!isBrowse) {
              const allTitles = [m.title && m.title.english, m.title && m.title.romaji, card.title].filter(Boolean);
              card._score = Math.max(0, ...allTitles.map((t) => pairScore(q, t)));
            }
            results.push(card);
          }
        }
        if (!isBrowse) {
          results.sort((a, b) => (b._score || 0) - (a._score || 0));
          return results.map(({ _score, ...rest }) => rest);
        }
        return results;
      }
    } catch (e) {
      log('AniList search failed, trying Kitsu fallback: ' + (e && e.message ? e.message : String(e)));
    }

    // Fallback if AniList is rate limited or unavailable
    if (q) {
      const fallback = await fallbackKitsuSearch(q);
      if (fallback.length) return fallback;
      return [];
    }

    // Default browse fallback (only reached when !q and AniList fails)
    return FALLBACK_FEATURED.map((f) => ({
      id: `${BASE_URL}/info/${f.id}/${slugify(f.title)}?cb=11`,
      href: `${BASE_URL}/info/${f.id}/${slugify(f.title)}?cb=11`,
      title: f.title,
      image: f.image,
      poster: f.image,
      type: 'video',
      episodes: 24,
      rating: '85',
      year: '2022',
    }));
  }

  async function extractDetails(urlOrId) {
    const parsed = parseIdFromHref(urlOrId);
    if (!parsed.id) throw new Error('Miruro details missing valid id');
    const cacheKey = parsed.rawId;
    if (detailsCache[cacheKey]) return detailsCache[cacheKey];

    if (!parsed.isKitsu) {
      try {
        const gqlQuery = `query($id:Int){Media(id:$id,type:ANIME){id title{english romaji native}synonyms description coverImage{extraLarge large}bannerImage status episodes duration genres averageScore seasonYear format startDate{year}}}`;
        const data = await anilistQuery(gqlQuery, { id: parsed.id });
        const media = data && data.Media;
        if (media) {
          const titleObj = media.title || {};
          const title = titleObj.english || titleObj.romaji || titleObj.native || `AniList ${parsed.id}`;
          const coverObj = media.coverImage || {};
          const image = coverObj.extraLarge || coverObj.large || media.bannerImage || '';

          const details = {
            title,
            description: decodeHtml(media.description || ''),
            image,
            bannerImage: media.bannerImage || image,
            status: media.status || '',
            episodes: media.episodes || null,
            duration: media.duration || null,
            genres: Array.isArray(media.genres) ? media.genres : [],
            rating: media.averageScore || null,
            url: `${BASE_URL}/info/${parsed.id}/${slugify(title)}?cb=11`,
            aliases: titleObj.romaji && titleObj.romaji !== title ? titleObj.romaji : '',
            synonyms: Array.isArray(media.synonyms) ? media.synonyms : [],
            format: media.format || '',
            year: media.seasonYear || (media.startDate && media.startDate.year) || null,
          };

          detailsCache[cacheKey] = details;
          return details;
        }
      } catch (e) {
        log('AniList details error for ' + parsed.id + ': ' + (e && e.message ? e.message : String(e)));
      }
    }

    // Fallback details using Kitsu API or slug title
    const rawUrl = String(urlOrId || '');
    const slugMatch = rawUrl.match(/\/info\/(?:kitsu-)?\d+\/([^?#]+)/i) || rawUrl.match(/info\/([^?#]+)/i);
    const slugTitle = slugMatch ? decodeURIComponent(slugMatch[1]).replace(/[-_+]+/g, ' ').trim() : '';

    try {
      // Kitsu ids are fetched directly; AniList ids go through Kitsu's id mapping
      // (never treat an AniList id as a Kitsu id - that returns a different show).
      const kitsuUrl = parsed.isKitsu
        ? `${KITSU_API}/anime/${parsed.id}`
        : `${KITSU_API}/mappings?filter[externalSite]=anilist/anime&filter[externalId]=${parsed.id}&include=item`;
      const kRes = await settleWithin(request(kitsuUrl), SEARCH_TIMEOUT_MS, null);
      const kJson = kRes && kRes.ok ? (kRes.json || safeJsonParse(kRes.body)) : null;
      const kItem = kJson && (parsed.isKitsu
        ? kJson.data
        : (Array.isArray(kJson.included) ? kJson.included.find(x => x && x.type === 'anime') : null));
      if (kItem && kItem.attributes) {
        const attr = kItem.attributes || {};
        const titles = attr.titles || {};
        const title = titles.en || titles.en_us || attr.canonicalTitle || titles.en_jp || slugTitle;
        const aliases = titles.en_jp && titles.en_jp !== title ? titles.en_jp : (titles.ja_jp || '');
        const image = attr.posterImage ? (attr.posterImage.extraLarge || attr.posterImage.large || attr.posterImage.original) : '';
        const details = {
          title,
          description: decodeHtml(attr.synopsis || attr.description || ''),
          image,
          bannerImage: (attr.coverImage && attr.coverImage.large) || image,
          status: attr.status || '',
          episodes: attr.episodeCount || null,
          duration: attr.episodeLength || null,
          genres: [],
          rating: attr.averageRating ? Math.round(Number(attr.averageRating)) : null,
          url: `${BASE_URL}/info/${parsed.rawId}/${slugify(title)}?cb=11`,
          aliases,
          synonyms: Array.isArray(attr.abbreviatedTitles) ? attr.abbreviatedTitles : [],
          format: ({TV:'TV',movie:'MOVIE',OVA:'OVA',ONA:'ONA',special:'SPECIAL'})[attr.subtype] || '',
          year: attr.startDate ? Number(String(attr.startDate).slice(0, 4)) || null : null,
        };
        detailsCache[cacheKey] = details;
        return details;
      }
    } catch (_) {}

    const fallbackItem = FALLBACK_FEATURED.find((f) => f.id === String(parsed.id)) || {
      id: String(parsed.id),
      title: slugTitle || `Anime ${parsed.id}`,
      image: '',
    };

    const resolvedTitle = slugTitle || fallbackItem.title;

    const details = {
      title: resolvedTitle,
      description: `Watch ${resolvedTitle} online in high quality.`,
      image: fallbackItem.image,
      bannerImage: fallbackItem.image,
      status: 'FINISHED',
      episodes: null,
      duration: 24,
      genres: ['Action', 'Adventure', 'Fantasy'],
      rating: 85,
      url: `${BASE_URL}/info/${parsed.rawId}/${slugify(resolvedTitle)}?cb=11`,
      aliases: '',
      synonyms: [],
    };

    // Not cached: a later call can still recover real metadata.
    return details;
  }

  /* ────────────────────────── KickAssAnime provider (Miruro upstream) ──────────────────────────
   * Miruro's own /api is binary (XOR+gzip) and its anikoto/megaplay provider is
   * AES/HMAC protected, so neither is usable from fetchv2. Miruro also lists the
   * KickAssAnime provider (kaa.lt -> krussdomi.com HLS), which exposes plain JSON
   * and a plain HLS manifest plus WebVTT captions. That is the source used here.
   */

  function kaaFormatType(format) {
    const f = String(format || '').toUpperCase();
    if (f === 'TV' || f === 'TV_SHORT') return 'tv';
    if (f === 'MOVIE') return 'movie';
    if (f === 'OVA') return 'ova';
    if (f === 'ONA') return 'ona';
    if (f === 'SPECIAL') return 'special';
    return '';
  }

  async function kaaRequest(path, options = {}) {
    let last = null;
    for (const base of KAA_BASES) {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await sleep(1200 * attempt);
        const res = await settleWithin(
          request(base + path, Object.assign({}, options, {
            headers: Object.assign({
              Accept: 'application/json',
              Referer: base + '/',
              Origin: base,
            }, options.headers || {}),
          })),
          options.timeoutMs || TIMEOUT_MS,
          null
        );
        last = res;
        if (!res || !res.status) break; // network failure: try the next domain
        const hasBody = !!(res.json || String(res.body || '').trim());
        if (res.ok && hasBody) return res;
        // Empty 200s, 429s and 5xx are transient upstream hiccups: retry.
        if (res.ok || res.status === 429 || res.status >= 500) continue;
        if (res.status === 404) break;
        return res;
      }
    }
    return last;
  }


  async function kaaSearch(query) {
    const res = await kaaRequest('/api/fsearch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: String(query || ''), page: 1 }),
      timeoutMs: SEARCH_TIMEOUT_MS,
    });
    const data = res && (res.json || safeJsonParse(res.body));
    if (!data) return [];
    if (Array.isArray(data.result)) return data.result;
    if (Array.isArray(data)) return data;
    return [];
  }

  function scoreKaaCard(target, card) {
    const cardEn = decodeHtml(card.title_en || '');
    const cardRo = decodeHtml(card.title || '');
    let base = scoreCard(target.title, target.altTitle, cardEn || cardRo, cardRo);
    for (const syn of target.synonyms || []) {
      if (!syn) continue;
      const s = scoreCard(syn, target.altTitle, cardEn || cardRo, cardRo) - 100;
      if (s > base) base = s;
    }
    if (base <= 0) return 0;

    let score = base;
    const wantYear = Number(target.year) || 0;
    const cardYear = Number(card.year) || 0;
    if (wantYear && cardYear) {
      const diff = Math.abs(wantYear - cardYear);
      if (diff === 0) score += 150;
      else if (diff === 1) score += 40;
      else score -= 400;
    }
    const wantType = kaaFormatType(target.format);
    const cardType = String(card.type || '').toLowerCase();
    if (wantType && cardType) {
      if (wantType === cardType) score += 100;
      else if (wantType === 'movie' || cardType === 'movie') score -= 400;
      else score -= 150;
    }
    if (cardType === 'pv') score -= 1000;
    return Math.max(score, 0);
  }

  async function findKaaShow(details) {
    const target = {
      title: details.title || '',
      altTitle: details.aliases || '',
      synonyms: (details.synonyms || []).filter(s => /^[\x20-\x7e’]+$/.test(String(s || ''))).slice(0, 6),
      year: details.year || null,
      format: details.format || '',
    };
    const queries = [];
    const seenQ = new Set();
    function addQ(q) {
      const v = String(q || '').trim();
      if (v.length < 2 || seenQ.has(v.toLowerCase())) return;
      seenQ.add(v.toLowerCase());
      queries.push(v);
    }
    addQ(target.altTitle);
    addQ(target.title);
    generateSearchQueries(target.title, target.altTitle, target.synonyms).forEach(addQ);

    let best = null;
    let bestScore = 0;
    const seen = new Set();
    let tried = 0;
    for (const q of queries) {
      if (bestScore >= 1350 || tried >= 6) break;
      tried++;
      const items = await kaaSearch(q);
      for (const item of items) {
        if (!item || !item.slug || seen.has(item.slug)) continue;
        seen.add(item.slug);
        const locales = Array.isArray(item.locales) ? item.locales : [];
        if (!locales.length) continue;
        const score = scoreKaaCard(target, item);
        if (score > bestScore && score >= 450) {
          bestScore = score;
          best = {
            slug: String(item.slug),
            title: decodeHtml(item.title_en || item.title || ''),
            locales,
            score,
          };
        }
      }
    }
    if (best) log('KAA match ' + best.slug + ' score ' + best.score);
    return best;
  }

  async function fetchKaaEpisodePage(slug, page, lang) {
    const res = await kaaRequest(
      '/api/show/' + encodeURIComponent(slug) + '/episodes?page=' + page + '&lang=' + encodeURIComponent(lang),
      { timeoutMs: TIMEOUT_MS }
    );
    const data = res && (res.json || safeJsonParse(res.body));
    return data && Array.isArray(data.result) ? data : null;
  }

  async function fetchKaaEpisodeRows(slug, lang) {
    const first = await fetchKaaEpisodePage(slug, 1, lang);
    if (!first || !first.result.length) return [];
    const rows = first.result.slice();
    const pages = Array.isArray(first.pages) ? first.pages.length : 1;
    const rest = [];
    for (let p = 2; p <= pages && p <= 40; p++) rest.push(p);
    for (let i = 0; i < rest.length; i += 4) {
      const batch = await Promise.all(rest.slice(i, i + 4).map(p => fetchKaaEpisodePage(slug, p, lang)));
      for (const part of batch) if (part) rows.push.apply(rows, part.result);
    }
    return rows;
  }

  async function fetchKaaEpisodes(show) {
    const locales = show.locales || [];
    const wantSub = locales.indexOf('ja-JP') >= 0;
    const wantDub = locales.indexOf('en-US') >= 0;
    const [subRows, dubRows] = await Promise.all([
      wantSub ? fetchKaaEpisodeRows(show.slug, 'ja-JP') : Promise.resolve([]),
      wantDub ? fetchKaaEpisodeRows(show.slug, 'en-US') : Promise.resolve([]),
    ]);
    const byNum = Object.create(null);
    function absorb(rows, key) {
      for (const row of rows) {
        const num = Number(row && row.episode_number);
        // The app keeps integer episode numbers; fractional recaps (13.5) would
        // be renumbered by index and shift the list, so they are skipped.
        if (!Number.isInteger(num) || num <= 0) continue;
        const slug = String(row.slug || '').trim();
        if (!slug) continue;
        if (!byNum[num]) {
          byNum[num] = { number: num, es: String(row.episode_string || num), title: '', ja: '', en: '' };
        }
        byNum[num][key] = slug;
        if (!byNum[num].title && row.title) byNum[num].title = String(row.title).trim();
      }
    }
    absorb(subRows, 'ja');
    absorb(dubRows, 'en');
    return Object.keys(byNum).map(Number).sort((a, b) => a - b).map(n => byNum[n]);
  }

  function streamTypeForUrl(url, declaredType) {
    const type = String(declaredType || '').toLowerCase();
    const value = String(url || '').toLowerCase();
    if (type.indexOf('hls') >= 0 || type.indexOf('mpegurl') >= 0 || /\.m3u8(?:[?#]|$)/i.test(value)) {
      return 'hls';
    }
    return 'mp4';
  }

  function unescapeAstro(text) {
    return String(text || '')
      .replace(/&quot;/g, '"')
      .replace(/&#0*39;/g, "'")
      .replace(/&#x27;/gi, "'")
      .replace(/&amp;/g, '&')
      .replace(/\\u0026/g, '&')
      .replace(/\\u002F/gi, '/')
      .replace(/\\\//g, '/');
  }

  function normalizeUrl(raw) {
    let v = String(raw || '').trim();
    if (!v) return '';
    v = v.replace(/^https:\/\/\//i, 'https://');
    if (v.startsWith('//')) return 'https:' + v;
    return v;
  }

  function astroScalar(v) {
    return Array.isArray(v) && v.length === 2 && v[0] === 0 ? v[1] : v;
  }

  const ISO3_TO_2 = {eng:'en',jpn:'ja',por:'pt',spa:'es',fre:'fr',fra:'fr',ger:'de',deu:'de',ita:'it',rus:'ru',ara:'ar',
    chi:'zh',zho:'zh',kor:'ko',ind:'id',may:'ms',msa:'ms',tha:'th',vie:'vi',tur:'tr',pol:'pl',hin:'hi'};

  function parsePlayerHtml(html) {
    const text = unescapeAstro(html);
    let manifest = '';
    const m = text.match(/"manifest"\s*:\s*\[\s*0\s*,\s*"([^"]+)"/i) ||
      text.match(/"manifest"\s*:\s*"([^"]+)"/i);
    if (m) manifest = normalizeUrl(m[1]);
    if (!manifest) {
      const loose = text.match(/https?:\/\/[^"'\s<>]+?\.m3u8(?:\?[^"'\s<>]*)?/i);
      if (loose) manifest = normalizeUrl(loose[0]);
    }
    const subtitles = [];
    const seen = new Set();
    const si = text.indexOf('"subtitles"');
    if (si >= 0) {
      const re = /\{[^{}]*\}/g;
      const chunk = text.slice(si, si + 20000);
      let rec;
      while ((rec = re.exec(chunk))) {
        const obj = safeJsonParse(rec[0]);
        if (!obj) continue;
        const src = normalizeUrl(astroScalar(obj.src || obj.file || obj.url));
        if (typeof src !== 'string' || !/^https?:\/\//i.test(src) || seen.has(src)) continue;
        if (!/\.(vtt|srt)(?:[?#]|$)/i.test(src)) continue;
        seen.add(src);
        const rawLang = String(astroScalar(obj.language || obj.srclang || obj.lang) || '').toLowerCase();
        const label = String(astroScalar(obj.name || obj.label) || rawLang || 'Subtitles');
        const code = ISO3_TO_2[rawLang] || (rawLang.length === 2 ? rawLang : (rawLang || 'und'));
        subtitles.push({
          url: src, file: src, label, language: code, lang: code, kind: 'captions',
          format: /\.srt(?:[?#]|$)/i.test(src) ? 'srt' : 'vtt',
          headers: Object.assign({}, HLS_HEADERS),
        });
      }
    }
    // English first so players that pick the first track default sensibly.
    subtitles.sort((a, b) => (a.language === 'en' ? 0 : 1) - (b.language === 'en' ? 0 : 1));
    return { manifest, subtitles };
  }

  function parseMasterQualities(body) {
    const out = [];
    const re = /#EXT-X-STREAM-INF:[^\r\n]*RESOLUTION=\d+x(\d+)/gi;
    let m;
    while ((m = re.exec(String(body || '')))) {
      const h = Number(m[1]);
      if (h && out.indexOf(h) < 0) out.push(h);
    }
    return out.sort((a, b) => b - a);
  }

  function withPlayerLang(src, lang) {
    const ln = lang === 'dub' ? 'en-US' : 'ja-JP';
    const url = String(src || '');
    if (/[?&]ln=/i.test(url)) return url.replace(/([?&]ln=)[^&]*/i, '$1' + ln);
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'ln=' + ln;
  }

  async function resolveKaaPlayer(server, lang) {
    const playerUrl = withPlayerLang(server.src, lang);
    const res = await settleWithin(
      request(playerUrl, {
        headers: {
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          Referer: KAA_BASES[0] + '/',
        },
      }),
      STREAM_TIMEOUT_MS,
      null
    );
    if (!res || !res.ok || !res.body) return null;
    const parsed = parsePlayerHtml(res.body);
    if (!parsed.manifest || streamTypeForUrl(parsed.manifest) !== 'hls') return null;

    const master = await settleWithin(
      request(parsed.manifest, { headers: Object.assign({}, HLS_HEADERS) }),
      STREAM_TIMEOUT_MS,
      null
    );
    if (!master || !master.ok || String(master.body || '').indexOf('#EXTM3U') < 0) return null;
    // Multi-audio masters: make sure the requested language is actually present.
    // (The app's HLS proxy selects the English track for krussdomi dub playback.)
    const audioLangs = [];
    const are = /#EXT-X-MEDIA:[^\r\n]*TYPE=AUDIO[^\r\n]*/gi;
    let am;
    while ((am = are.exec(String(master.body)))) {
      const l = ((am[0].match(/LANGUAGE="([^"]+)"/i) || [])[1] || '').toLowerCase();
      const n = ((am[0].match(/NAME="([^"]+)"/i) || [])[1] || '').toLowerCase();
      if (l || (n && n !== 'default')) audioLangs.push(l + ' ' + n);
    }
    if (audioLangs.length) {
      const want = lang === 'dub' ? /\b(en|eng|english)\b/ : /\b(ja|jp|jpn|japanese)\b/;
      if (!audioLangs.some(x => want.test(x))) return null;
    }
    return {
      url: parsed.manifest,
      subtitles: parsed.subtitles,
      qualities: parseMasterQualities(master.body),
      server: server.name || 'VidStreaming',
    };
  }

  async function fetchKaaServers(slug, epString, epSlug) {
    const path = '/api/show/' + encodeURIComponent(slug) + '/episode/ep-' +
      encodeURIComponent(epString) + '-' + encodeURIComponent(epSlug);
    const res = await kaaRequest(path, { timeoutMs: STREAM_TIMEOUT_MS });
    const data = res && (res.json || safeJsonParse(res.body));
    const servers = data && Array.isArray(data.servers) ? data.servers : [];
    return servers
      .filter(s => s && /^https?:\/\//i.test(String(s.src || '')) && !/[?&]type=dash\b/i.test(String(s.src)));
  }

  async function resolveKaaStream(slug, epString, epSlug, lang) {
    const usable = (await fetchKaaServers(slug, epString, epSlug))
      .sort((a, b) => (/vidstream/i.test(a.name + a.src) ? 0 : 1) - (/vidstream/i.test(b.name + b.src) ? 0 : 1));
    const deadline = Date.now() + 20000;
    const out = [];
    for (const s of usable) {
      if (Date.now() >= deadline) break;
      let r = await resolveKaaPlayer(s, lang);
      if (!r && Date.now() < deadline - STREAM_TIMEOUT_MS) {
        await sleep(800);
        r = await resolveKaaPlayer(s, lang);
      }
      if (r && !out.some(x => x.url === r.url)) out.push(r);
    }
    return out;
  }

  /* ────────────────────────── Episode href helpers ────────────────────────── */

  function parseEpisodeHref(episodeHref) {
    const parts = String(episodeHref || '').split('|');
    if (parts.length < 3 || parts[0] !== 'miruro') return null;
    let epData = null;
    if (parts[3]) {
      try {
        epData = JSON.parse(decodeURIComponent(parts.slice(3).join('|')));
      } catch (_) {}
    }
    return {
      rawId: parts[1] || '0',
      number: Number(parts[2] || 1),
      data: epData && typeof epData === 'object' ? epData : {},
    };
  }

  async function lookupKaaEpisodes(urlOrId) {
    const parsed = parseIdFromHref(urlOrId);
    const cacheKey = parsed.rawId;
    if (kaaShowCache[cacheKey]) return kaaShowCache[cacheKey];
    const details = await extractDetails(urlOrId);
    const show = await findKaaShow(details);
    if (!show) return null;
    const rows = await fetchKaaEpisodes(show);
    if (!rows.length) return null;
    // Some shows list English episodes whose pages carry no players at all.
    // Probe the first and last dub entries; hide Dub only when both are empty.
    const dubRows = rows.filter(r => r.en);
    if (dubRows.length) {
      const probes = dubRows.length > 1 ? [dubRows[0], dubRows[dubRows.length - 1]] : [dubRows[0]];
      let anyPlayers = false;
      for (const row of probes) {
        if ((await fetchKaaServers(show.slug, row.es, row.en)).length) { anyPlayers = true; break; }
      }
      if (!anyPlayers) {
        log('KAA dub listing has no players for ' + show.slug);
        rows.forEach(r => { r.en = ''; });
      }
    }
    const entry = { details, show, rows };
    kaaShowCache[cacheKey] = entry;
    return entry;
  }

  /* ────────────────────────── Extract Episodes ────────────────────────── */

  async function extractEpisodes(urlOrId) {
    const parsed = parseIdFromHref(urlOrId);
    if (!parsed.id) throw new Error('Miruro episodes missing id');
    const cacheKey = parsed.rawId;
    if (episodesCache[cacheKey]) return episodesCache[cacheKey];

    const found = await lookupKaaEpisodes(urlOrId);
    // Empty results are not cached so a later retry can recover.
    if (!found) return [];
    const { details, show, rows } = found;
    const showTitle = details.title || `Anime ${parsed.rawId}`;

    const results = rows.map((row) => {
      const epData = {
        anilistId: parsed.rawId,
        number: row.number,
        kaa: show.slug,
        es: row.es,
        ja: row.ja,
        en: row.en,
        title: row.title || `Episode ${row.number}`,
        subAvailable: !!row.ja,
        dubAvailable: !!row.en,
      };
      return {
        number: row.number,
        title: epData.title,
        image: details.image,
        description: `Episode ${row.number} of ${showTitle}`,
        subAvailable: epData.subAvailable,
        dubAvailable: epData.dubAvailable,
        href: `miruro|${parsed.rawId}|${row.number}|${encodeURIComponent(JSON.stringify(epData))}`,
      };
    });

    episodesCache[cacheKey] = results;
    return results;
  }

  /* ────────────────────────── Stream URL Extraction ────────────────────────── */

  async function extractStreamUrl(episodeHref, lang = 'sub') {
    const ref = parseEpisodeHref(episodeHref);
    if (!ref) throw new Error('Miruro episode href is invalid');
    const requestedLang = String(lang || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub';
    const episodeNumber = ref.number;

    let slug = ref.data.kaa || '';
    let epString = ref.data.es || '';
    let ja = ref.data.ja || '';
    let en = ref.data.en || '';

    // Hrefs from 4.1.3-beta.7 and earlier carry HiAnime ids only; re-resolve them.
    if (!slug || !(ja || en)) {
      const found = await lookupKaaEpisodes(ref.rawId);
      const row = found && found.rows.find(r => r.number === episodeNumber);
      if (!row) throw new Error(`Miruro could not locate episode ${episodeNumber} for ID ${ref.rawId}`);
      slug = found.show.slug;
      epString = row.es;
      ja = row.ja;
      en = row.en;
    }

    const epSlug = requestedLang === 'dub' ? en : ja;
    if (!epSlug) {
      throw new Error(`Miruro ${requestedLang} is not available for episode ${episodeNumber}`);
    }

    const resolved = await resolveKaaStream(slug, epString || String(episodeNumber), epSlug, requestedLang);
    if (!resolved.length) throw new Error(`Miruro stream unavailable for episode ${episodeNumber}`);

    const headers = Object.assign({}, HLS_HEADERS);
    const streams = resolved.map((r, i) => {
      const top = r.qualities[0];
      return {
        label: (resolved.length > 1 ? r.server + ' - ' : '') + 'Auto' + (r.qualities.length ? ' (' + r.qualities.map(h => h + 'p').join('/') + ')' : ''),
        url: r.url,
        file: r.url,
        quality: 'auto',
        height: top || null,
        // Labels only. A string array named `qualities` is read by the app as label/url pairs.
        qualityLabels: r.qualities.map(h => h + 'p'),
        streamType: 'hls',
        kind: 'hls',
        headers,
        server: r.server,
      };
    });
    const primary = resolved[0];

    return {
      streams,
      servers: resolved.map(r => ({
        name: r.server + ' (' + requestedLang + ')',
        url: r.url,
        headers,
        streamType: 'hls',
        subtitles: r.subtitles,
      })),
      url: primary.url,
      headers,
      subtitles: primary.subtitles,
      streamType: 'hls',
      quality: 'auto',
      qualityLabels: primary.qualities.map(h => h + 'p'),
      audio: requestedLang,
    };
  }

  /* ────────────────────────── Discovery Feeds ────────────────────────── */

  async function discoveryHome() {
    const [trending, popular, topRated] = await Promise.all([
      searchResults('', 0),
      searchResults('', 1),
      searchResults('', 2),
    ]);

    const sections = [];
    if (trending.length) {
      sections.push({
        id: 'trending',
        title: 'Trending Anime',
        style: 'hero',
        items: trending.slice(0, 8),
        viewAll: { mode: 'feed', feedId: 'trending' },
      });
    }
    if (popular.length) {
      sections.push({
        id: 'popular',
        title: 'Popular Anime',
        style: 'poster',
        items: popular.slice(0, 24),
        viewAll: { mode: 'feed', feedId: 'popular' },
      });
    }
    if (topRated.length) {
      sections.push({
        id: 'top_rated',
        title: 'Top Rated Anime',
        style: 'poster',
        items: topRated.slice(0, 24),
        viewAll: { mode: 'feed', feedId: 'top_rated' },
      });
    }

    return { sections };
  }

  async function discoveryFeed(feedId, page) {
    const pageNum = Math.max(1, Number(page) || 1);
    const items = await searchResults('', pageNum - 1);
    return {
      items,
      page: pageNum,
      hasMore: items.length > 0 && pageNum < 10,
    };
  }

  /* ────────────────────────── Global Module Exports ────────────────────────── */

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      searchResults,
      extractDetails,
      extractEpisodes,
      extractStreamUrl,
      discoveryHome,
      discoveryFeed,
    };
  }
})();
