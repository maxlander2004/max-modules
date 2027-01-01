(function () {
  'use strict';

  var MODULE_NAME = 'YASTREAM';
  var BASE_URL = 'https://yastream.tamthai.de';
  var USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
  var PAGE_ACCEPT = 'application/json,text/plain,*/*;q=0.8';
  var HLS_ACCEPT = 'application/vnd.apple.mpegurl,application/x-mpegURL,text/plain,*/*;q=0.8';
  var feedFirstIds = Object.create(null);

  var FEEDS = {
    'kisskh-korean': { type: 'series', id: 'kisskh.Korean', title: 'KissKH Korean' },
    'onetouchtv-korean': { type: 'series', id: 'onetouchtv.Korean', title: 'OneTouchTV Korean' },
    'kisskh-movies': { type: 'movie', id: 'kisskh.Search', title: 'KissKH Movies' }
  };

  function clean(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&quot;/gi, '"')
      .replace(/&#039;|&#x27;/gi, "'")
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function log(message) {
    if (typeof console !== 'undefined' && console.log) {
      console.log('[' + MODULE_NAME + '] ' + String(message));
    }
  }

  function isHttp(value) {
    return /^https?:\/\//i.test(String(value || '').trim());
  }

  function absoluteUrl(value, base) {
    var text = clean(value).replace(/\\\//g, '/');
    if (!text) return '';
    if (/^\/\//.test(text)) return 'https:' + text;
    if (isHttp(text)) return text;
    if (text.charAt(0) === '/') return String(base || BASE_URL).replace(/\/$/, '') + text;
    return String(base || BASE_URL).replace(/\/$/, '') + '/' + text;
  }

  function resolveRelativeUrl(value, base) {
    var text = clean(value).replace(/\\\//g, '/');
    if (!text) return '';
    if (isHttp(text)) return text;
    var baseText = clean(base).split(/[?#]/)[0];
    var schemeMatch = baseText.match(/^([a-z][a-z0-9+.-]*:)/i);
    var scheme = schemeMatch ? schemeMatch[1] : 'https:';
    if (/^\/\//.test(text)) return scheme + text;
    var originMatch = baseText.match(/^([a-z][a-z0-9+.-]*:\/\/[^/]+)/i);
    var origin = originMatch ? originMatch[1] : BASE_URL;
    if (text.charAt(0) === '/') return origin + text;
    var slash = baseText.lastIndexOf('/');
    return (slash >= 0 ? baseText.slice(0, slash + 1) : baseText + '/') + text;
  }

  function asPositiveInt(value, fallback) {
    var number = parseInt(value, 10);
    return isFinite(number) && number > 0 ? number : (fallback || 0);
  }

  function yearOf(value) {
    var text = clean(value);
    var match = text.match(/(?:19|20)\d{2}/);
    return match ? parseInt(match[0], 10) : 0;
  }

  function streamHeaders() {
    return {
      'User-Agent': USER_AGENT,
      Referer: BASE_URL + '/',
      Origin: BASE_URL
    };
  }

  async function readBody(response) {
    if (!response) return '';
    var bodyText = typeof response.body === 'string' ? response.body : null;
    if (bodyText) return bodyText;
    if (response.json && typeof response.json === 'object') {
      try { return JSON.stringify(response.json); } catch (_) {}
    }
    var textValue = null;
    if (typeof response.text === 'function') {
      try {
        var text = await response.text();
        if (typeof text === 'string') {
          textValue = text;
          if (text) return text;
        }
      } catch (_) {}
    }
    if (typeof response.json === 'function') {
      try {
        var json = await response.json();
        return json === null || json === undefined ? '' : JSON.stringify(json);
      } catch (_) {}
    }
    if (bodyText !== null) return bodyText;
    if (textValue !== null) return textValue;
    if (response.body && typeof response.body === 'object') {
      try { return JSON.stringify(response.body); } catch (_) {}
    }
    return '';
  }

  async function requestText(url, extraHeaders) {
    var headers = {
      'User-Agent': USER_AGENT,
      Accept: PAGE_ACCEPT,
      Referer: BASE_URL + '/'
    };
    var extras = extraHeaders || {};
    Object.keys(extras).forEach(function (key) { headers[key] = extras[key]; });
    var response;
    try {
      if (typeof globalThis.fetchv2 === 'function') {
        response = await globalThis.fetchv2(url, headers, 'GET', null);
      } else if (typeof fetch === 'function') {
        response = await fetch(url, { method: 'GET', headers: headers });
      } else {
        throw new Error('fetch bridge unavailable');
      }
    } catch (error) {
      return { ok: false, status: 0, text: '', error: error && error.message ? error.message : 'request failed' };
    }
    var status = Number(response && response.status) || 0;
    return {
      ok: status >= 200 && status < 400,
      status: status,
      text: await readBody(response),
      error: ''
    };
  }

  async function requestJson(url) {
    var response = await requestText(url, { Accept: PAGE_ACCEPT });
    if (!response.ok || !response.text) {
      throw new Error('YASTREAM request failed (' + response.status + ')');
    }
    try {
      return JSON.parse(response.text);
    } catch (_) {
      throw new Error('YASTREAM returned invalid JSON');
    }
  }

  function encodeId(value) {
    return encodeURIComponent(clean(value));
  }

  function makeRoute(kind, type, id) {
    return BASE_URL + '/' + kind + '/' + type + '/' + encodeId(id) + '.json';
  }

  function parseRoute(value) {
    var raw = clean(value);
    var withoutQuery = raw.split('?')[0].split('#')[0];
    var match = withoutQuery.match(/\/(meta|stream|subtitles)\/(movie|series)\/([^/]+?)(?:\.json)?$/i);
    if (match) {
      var decoded = match[3];
      try { decoded = decodeURIComponent(decoded); } catch (_) {}
      return { kind: match[1].toLowerCase(), type: match[2].toLowerCase(), id: decoded };
    }
    if (raw) {
      return { kind: '', type: /^onetouchtv:/i.test(raw) ? 'series' : 'series', id: raw };
    }
    return null;
  }

  function catalogUrl(type, catalogId, query, page) {
    var skip = Math.max(0, (asPositiveInt(page, 1) - 1) * 20);
    var url = BASE_URL + '/catalog/' + type + '/' + encodeURIComponent(catalogId) + '.json?skip=' + skip;
    if (query) url += '&search=' + encodeURIComponent(query);
    return url;
  }

  function rawMetas(payload) {
    return payload && Array.isArray(payload.metas) ? payload.metas : [];
  }

  function mapCard(raw, fallbackType) {
    if (!raw || typeof raw !== 'object') return null;
    var type = clean(raw.type || fallbackType || 'series').toLowerCase();
    if (type !== 'movie' && type !== 'series') type = fallbackType || 'series';
    var id = clean(raw.id);
    var title = clean(raw.name || raw.title);
    if (!id || !title) return null;
    var image = absoluteUrl(raw.poster || raw.image || raw.thumbnail, BASE_URL);
    var backdrop = absoluteUrl(raw.background || raw.backdrop || image, BASE_URL);
    return {
      id: makeRoute('meta', type, id),
      href: makeRoute('meta', type, id),
      url: makeRoute('meta', type, id),
      title: title,
      name: title,
      image: image,
      poster: image,
      thumbnail: image,
      backdrop: backdrop,
      description: clean(raw.description || raw.overview || raw.synopsis),
      year: yearOf(raw.releaseInfo || raw.year || raw.released),
      rating: Number(raw.rating || raw.score || 0) || 0,
      tags: raw.country ? [clean(raw.country)] : [],
      type: type,
      isMovie: type === 'movie',
      subAvailable: true,
      dubAvailable: false
    };
  }

  function dedupeCards(items) {
    var seen = Object.create(null);
    return (items || []).filter(function (item) {
      var key = item && (item.href || item.id);
      if (!key || seen[key]) return false;
      seen[key] = true;
      return true;
    });
  }

  function queryMatches(item, query) {
    var q = clean(query).toLowerCase();
    if (!q) return true;
    var title = clean(item && (item.title || item.name)).toLowerCase();
    if (title.indexOf(q) >= 0) return true;
    var tokens = q.split(/\s+/).filter(Boolean);
    return tokens.every(function (token) { return title.indexOf(token) >= 0; });
  }

  async function fetchCatalog(type, id, query, page) {
    var payload = await requestJson(catalogUrl(type, id, query, page));
    return rawMetas(payload).map(function (raw) { return mapCard(raw, type); }).filter(Boolean);
  }

  async function searchResults(query, page) {
    var q = clean(query);
    if (!q) {
      var home = await discoveryFeed('kisskh-korean', 1);
      return home.items || [];
    }
    var results = [];
    var routes = [
      { type: 'series', id: 'kisskh.Search' },
      { type: 'series', id: 'onetouchtv.Search' },
      { type: 'movie', id: 'kisskh.Search' }
    ];
    for (var i = 0; i < routes.length; i += 1) {
      try {
        var cards = await fetchCatalog(routes[i].type, routes[i].id, q, page || 1);
        results = results.concat(cards.filter(function (item) { return queryMatches(item, q); }));
      } catch (error) {
        log('search route failed: ' + routes[i].id);
      }
    }
    return dedupeCards(results).slice(0, 40);
  }

  async function discoveryHome() {
    var configs = [
      { feedId: 'kisskh-korean', type: 'series', id: 'kisskh.Korean', title: 'KissKH Korean' },
      { feedId: 'onetouchtv-korean', type: 'series', id: 'onetouchtv.Korean', title: 'OneTouchTV Korean' },
      { feedId: 'kisskh-movies', type: 'movie', id: 'kisskh.Search', title: 'KissKH Movies' }
    ];
    var sections = [];
    for (var i = 0; i < configs.length; i += 1) {
      try {
        var items = (await fetchCatalog(configs[i].type, configs[i].id, '', 1)).slice(0, 12);
        if (items.length) sections.push({ id: configs[i].feedId, title: configs[i].title, items: items });
      } catch (error) {
        log('home route failed: ' + configs[i].id);
      }
    }
    return { sections: sections };
  }

  async function discoveryFeed(feedId, page) {
    var config = FEEDS[feedId] || FEEDS['kisskh-korean'];
    var pageNumber = asPositiveInt(page, 1);
    try {
      var items = await fetchCatalog(config.type, config.id, '', pageNumber);
      var first = items.length ? items[0].href : '';
      if (pageNumber > 1 && first && feedFirstIds[feedId] === first) {
        return { feedId: feedId, page: pageNumber, items: [], hasMore: false };
      }
      if (pageNumber === 1) feedFirstIds[feedId] = first;
      return { feedId: feedId, page: pageNumber, items: items, hasMore: items.length >= 20 };
    } catch (error) {
      return { feedId: feedId, page: pageNumber, items: [], hasMore: false, error: String(error && error.message || error) };
    }
  }

  async function fetchMeta(ref) {
    var candidates = [];
    if (ref && ref.kind === 'meta' && ref.type && ref.id) candidates.push(makeRoute('meta', ref.type, ref.id));
    if (ref && ref.id) {
      candidates.push(makeRoute('meta', 'series', ref.id));
      candidates.push(makeRoute('meta', 'movie', ref.id));
    }
    var lastError = null;
    for (var i = 0; i < candidates.length; i += 1) {
      try {
        var payload = await requestJson(candidates[i]);
        if (payload && payload.meta) return { type: candidates[i].indexOf('/movie/') >= 0 ? 'movie' : 'series', meta: payload.meta };
      } catch (error) { lastError = error; }
    }
    throw lastError || new Error('metadata unavailable');
  }

  function mapMeta(meta, type, ref) {
    var title = clean(meta && (meta.name || meta.title)) || 'Unavailable';
    var image = absoluteUrl(meta && (meta.poster || meta.image || meta.thumbnail), BASE_URL);
    var backdrop = absoluteUrl(meta && (meta.background || meta.backdrop || image), BASE_URL);
    var id = clean(meta && meta.id) || clean(ref && ref.id);
    var href = makeRoute('meta', type, id);
    var tags = [];
    if (meta && meta.country) tags.push(clean(meta.country));
    if (meta && Array.isArray(meta.genres)) tags = tags.concat(meta.genres.map(clean).filter(Boolean));
    return {
      id: href,
      href: href,
      url: href,
      title: title,
      name: title,
      image: image,
      poster: image,
      thumbnail: image,
      backdrop: backdrop,
      description: clean(meta && (meta.description || meta.overview || meta.synopsis)),
      year: yearOf(meta && (meta.released || meta.releaseInfo || meta.year)),
      rating: Number(meta && (meta.rating || meta.score || 0)) || 0,
      tags: tags,
      type: type,
      isMovie: type === 'movie',
      subAvailable: true,
      dubAvailable: false
    };
  }

  async function extractDetails(urlOrId) {
    var ref = parseRoute(urlOrId);
    try {
      var loaded = await fetchMeta(ref);
      return mapMeta(loaded.meta, loaded.type, ref);
    } catch (error) {
      return {
        id: clean(urlOrId), href: clean(urlOrId), title: 'Unavailable', name: 'Unavailable',
        image: '', poster: '', backdrop: '', description: '', year: 0, tags: [],
        type: 'series', isMovie: false, subAvailable: true, dubAvailable: false,
        error: String(error && error.message || error)
      };
    }
  }

  function mapEpisode(meta, type, video, index) {
    var rawId = clean(video && video.id) || clean(meta && meta.id);
    if (!rawId) return null;
    var season = asPositiveInt(video && (video.season || video.seasonNumber), type === 'movie' ? 1 : 0);
    var number = asPositiveInt(video && (video.episode || video.number || video.episodeNumber), index + 1);
    var streamHref = makeRoute('stream', type, rawId);
    var poster = absoluteUrl(video && (video.thumbnail || video.poster || video.background), BASE_URL) ||
      absoluteUrl(meta && meta.poster, BASE_URL);
    var baseTitle = clean(video && (video.title || video.name)) || (type === 'movie' ? clean(meta.name) : 'Episode ' + number);
    var displayTitle = type === 'movie' ? baseTitle : 'S' + (season || 1) + 'E' + number + ' - ' + baseTitle;
    return {
      id: streamHref,
      href: streamHref,
      number: number,
      episodeNumber: number,
      season: season || 1,
      seasonNumber: season || 1,
      title: displayTitle,
      name: baseTitle,
      image: poster,
      poster: poster,
      thumbnail: poster,
      description: clean(video && (video.description || video.overview)),
      subAvailable: true,
      dubAvailable: false
    };
  }

  async function extractEpisodes(seriesId) {
    var ref = parseRoute(seriesId);
    try {
      var loaded = await fetchMeta(ref);
      var videos = loaded.meta && Array.isArray(loaded.meta.videos) ? loaded.meta.videos : [];
      if (!videos.length) videos = [{ id: loaded.meta && loaded.meta.id, title: loaded.meta && loaded.meta.name, season: 1, episode: 1 }];
      var seen = Object.create(null);
      var output = videos.map(function (video, index) {
        var episode = mapEpisode(loaded.meta, loaded.type, video, index);
        if (!episode || seen[episode.href]) return null;
        seen[episode.href] = true;
        return episode;
      }).filter(Boolean);
      output.sort(function (a, b) {
        return (a.season - b.season) || (a.number - b.number);
      });
      return output;
    } catch (error) {
      log('extractEpisodes failed');
      return [];
    }
  }

  function languageLabel(code) {
    var text = clean(code).toLowerCase();
    var labels = { eng: 'English', en: 'English', ara: 'Arabic', ar: 'Arabic', khm: 'Khmer', km: 'Khmer', ind: 'Indonesian', id: 'Indonesian', fra: 'French', fr: 'French', spa: 'Spanish', es: 'Spanish', ita: 'Italian', it: 'Italian', msa: 'Malay', may: 'Malay', vie: 'Vietnamese', vie: 'Vietnamese', zho: 'Chinese', zh: 'Chinese', tha: 'Thai', th: 'Thai' };
    return labels[text] || (text ? text.toUpperCase() : 'Subtitle');
  }

  function mapSubtitles(list) {
    if (!Array.isArray(list)) return [];
    return list.map(function (raw) {
      if (!raw || typeof raw !== 'object') return null;
      var url = absoluteUrl(raw.url || raw.file, BASE_URL);
      if (!url) return null;
      var lang = clean(raw.lang || raw.language || 'und');
      return { url: url, file: url, lang: lang, language: lang, label: clean(raw.label) || languageLabel(lang), headers: streamHeaders() };
    }).filter(Boolean);
  }

  function dedupeSubtitles(items) {
    var seen = Object.create(null);
    return (items || []).filter(function (item) {
      var key = item.url + '|' + item.lang;
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });
  }

  function masterVariantUrl(playlist, base) {
    var lines = String(playlist || '').split(/\r?\n/);
    var variants = [];
    for (var i = 0; i < lines.length; i += 1) {
      var line = clean(lines[i]);
      if (line.toUpperCase().indexOf('#EXT-X-STREAM-INF:') !== 0) continue;
      var bandwidthMatch = line.match(/BANDWIDTH=(\d+)/i);
      var bandwidth = bandwidthMatch ? parseInt(bandwidthMatch[1], 10) : 0;
      for (var j = i + 1; j < lines.length; j += 1) {
        var candidate = clean(lines[j]);
        if (!candidate || candidate.charAt(0) === '#') continue;
        var resolved = resolveRelativeUrl(candidate, base);
        if (resolved) variants.push({ url: resolved, bandwidth: bandwidth });
        break;
      }
    }
    variants.sort(function (a, b) { return b.bandwidth - a.bandwidth; });
    return variants.length ? variants[0].url : '';
  }

  async function prepareHlsUrl(url) {
    var response = await requestText(url, { Accept: HLS_ACCEPT });
    if (!response.ok) {
      // Keep an unprobed URL only for transport failures. An explicit HTTP
      // error is a bad candidate and should not win the player race.
      return { url: url, valid: response.status === 0 };
    }
    var body = String(response.text || '').trim();
    if (body.indexOf('#EXTM3U') < 0) return { url: url, valid: true };
    var child = masterVariantUrl(body, url);
    return { url: child || url, valid: true };
  }

  function streamPreference(stream) {
    var url = clean(stream && stream.url).toLowerCase();
    var score = 0;
    // Prefer a directly addressable media playlist. Some older decoders do
    // not follow protocol-relative child playlists in a master manifest.
    if (url.indexOf('/master/') >= 0) score -= 20;
    if (url.indexOf('/child/') >= 0) score += 10;
    if (url.indexOf('.m3u8') >= 0) score += 2;
    return score;
  }

  async function extractStreamUrl(episodeHref, lang) {
    var requested = clean(lang || 'sub').toLowerCase() || 'sub';
    if (requested === 'dub' || requested === 'vf') {
      return { streams: [], subtitles: [], lang: requested, error: { message: 'YASTREAM exposes original-audio streams; no verified dub route is available.' } };
    }
    var ref = parseRoute(episodeHref);
    if (!ref || !ref.id) return { streams: [], subtitles: [], lang: requested, error: { message: 'Invalid YASTREAM episode reference' } };
    var loaded;
    try {
      loaded = await requestJson(ref.kind === 'stream' ? makeRoute('stream', ref.type, ref.id) : makeRoute('stream', ref.type || 'series', ref.id));
    } catch (error) {
      return { streams: [], subtitles: [], lang: requested, error: { message: String(error && error.message || error) } };
    }
    var rawStreams = loaded && Array.isArray(loaded.streams) ? loaded.streams : [];
    var streams = [];
    for (var index = 0; index < rawStreams.length; index += 1) {
      var raw = rawStreams[index];
      var url = absoluteUrl(raw && (raw.url || raw.file || raw.stream), BASE_URL);
      if (!url) continue;
      var type = /\.m3u8(?:$|[?#])/i.test(url) ? 'hls' : (/\.mp4(?:$|[?#])/i.test(url) ? 'mp4' : 'hls');
      var label = clean(raw.name || raw.title || raw.description) || ('Source ' + (index + 1));
      if (type === 'hls') {
        var prepared = await prepareHlsUrl(url);
        if (!prepared.valid) continue;
        url = prepared.url;
      }
      streams.push({ label: label, title: label, url: url, quality: clean(raw.title) || 'Auto', streamType: type, kind: type, headers: streamHeaders() });
    }
    streams.sort(function (a, b) { return streamPreference(b) - streamPreference(a); });
    if (!streams.length) return { streams: [], subtitles: [], lang: requested, error: { message: 'YASTREAM returned no media URL' } };
    var subtitles = [];
    rawStreams.forEach(function (raw) { subtitles = subtitles.concat(mapSubtitles(raw && raw.subtitles)); });
    try {
      var subtitlePayload = await requestJson(makeRoute('subtitles', ref.type || 'series', ref.id));
      subtitles = subtitles.concat(mapSubtitles(subtitlePayload && subtitlePayload.subtitles));
    } catch (_) {}
    var primary = streams[0];
    return {
      url: primary.url,
      stream: primary.url,
      streams: streams,
      headers: primary.headers,
      streamType: primary.streamType,
      quality: primary.quality,
      lang: 'sub',
      audioLanguage: 'original',
      subtitles: dedupeSubtitles(subtitles)
    };
  }

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { searchResults: searchResults, extractDetails: extractDetails, extractEpisodes: extractEpisodes, extractStreamUrl: extractStreamUrl, discoveryHome: discoveryHome, discoveryFeed: discoveryFeed };
  }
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
