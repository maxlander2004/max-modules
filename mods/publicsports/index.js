(() => {
  'use strict';
  const INDEX = 'https://iptv-org.github.io/iptv/categories/sports.m3u';
  const CHANNELS = [
    {id: 'FIFAPlusWomen.uk@English', title: 'FIFA+ Women'},
    {id: 'FUELTV.pt@EMEA', title: 'FUEL TV'},
    {id: 'RedBullTV.at@UK', title: 'Red Bull TV UK'},
    {id: 'WorldofFreesports.de@SD', title: 'World of Freesports'},
    {id: 'SportsGrid.us@SD', title: 'SportsGrid'},
  ];
  let cache = null;
  let cachedAt = 0;
  let pending = null;
  function safeUrl(value) {
    // Public broadcast CDNs only. No account links, redirect services or LAN URLs.
    return /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:amagi\.tv|wurl\.com|mediatailor\.[a-z0-9-]+\.amazonaws\.com)\/[^\s]*$/i.test(value);
  }
  async function text(url) {
    // Native no-redirect mode is a headers-only probe. Use the existing body
    // transport and validate its reported destination before accepting media.
    const r = await fetchv2(url, {}, 'GET', null, {timeoutMs: 8000, maxBytesHint: 1048576});
    if (Number(r.status || r.statusCode) !== 200) throw new Error('Public sports source is unavailable');
    if (r.finalUrlKnown === false) throw new Error('Public sports destination could not be verified');
    const finalUrl = r.finalUrl || r.url || url;
    if (url === INDEX ? finalUrl !== INDEX : !safeUrl(finalUrl)) throw new Error('Unexpected public sports destination');
    const body = typeof r.body === 'string' ? r.body : typeof r.text === 'function' ? await r.text() : '';
    if (!body || body.length > 1048576) throw new Error('Invalid public sports response');
    return {body, url: finalUrl};
  }
  function parse(body) {
    if (!body.trimStart().startsWith('#EXTM3U') || /#EXT-X-/i.test(body)) throw new Error('Expected a channel playlist');
    const found = {};
    let entry = null;
    for (const raw of body.split(/\r?\n/)) {
      const row = raw.trim();
      if (row.startsWith('#EXTINF:')) {
        const id = (row.match(/\btvg-id="([^"]+)"/) || [])[1];
        entry = CHANNELS.find(c => c.id === id) || null;
        if (entry) {
          const image = (row.match(/\btvg-logo="([^"]+)"/) || [])[1] || '';
          entry = Object.assign({}, entry, {imageUrl: /^https:\/\/[^\s]+$/.test(image) ? image : ''});
        }
      } else if (row && row[0] !== '#') {
        if (entry && !found[entry.id] && safeUrl(row)) found[entry.id] = Object.assign({}, entry, {url: row});
        entry = null;
      }
    }
    const result = CHANNELS.map(c => found[c.id]).filter(Boolean);
    if (!result.length) throw new Error('No supported public sports channels available');
    return result;
  }
  async function channels(fresh) {
    if (pending) return pending;
    if (!fresh && cache && Date.now() - cachedAt < 300000) return cache;
    pending = text(INDEX).then(result => parse(result.body)).then(items => {
      cache = items;
      cachedAt = Date.now();
      return items;
    });
    try { return await pending; } finally { pending = null; }
  }
  async function channel(id, fresh) {
    // The generic details route resolves relative channel IDs against baseUrl.
    id = String(id || '').replace(/^https:\/\/iptv-org\.github\.io\//, '');
    if (!CHANNELS.some(c => c.id === id)) throw new Error('Unknown public sports channel');
    const result = (await channels(fresh)).find(c => c.id === id);
    if (!result) throw new Error('This public sports channel is currently unavailable');
    return result;
  }
  function card(c) {
    return {id: c.id, title: c.title, image: c.imageUrl, posterUrl: c.imageUrl,
      description: 'Public sports channel. Broadcasts may include replays and studio coverage.',
      subAvailable: true, dubAvailable: false};
  }
  async function liveHome() {
    return {items: (await channels(false)).map(c => ({id: c.id, title: c.title,
      category: 'Sports', kind: 'channel', imageUrl: c.imageUrl, language: 'English', status: 'unknown'}))};
  }
  async function searchResults(query) {
    const q = String(query || '').trim().toLowerCase();
    return (await channels(false)).filter(c => !q || c.title.toLowerCase().includes(q)).map(card);
  }
  async function extractDetails(id) { return card(await channel(id, false)); }
  async function extractEpisodes(id) {
    const c = await channel(id, false);
    return [{id: c.id, href: c.id, seriesId: c.id, title: c.title,
      number: 1, episodeNumber: 1, subAvailable: true, dubAvailable: false}];
  }
  async function extractStreamUrl(id, lang) {
    if (lang === 'dub') throw new Error('Live channels do not expose an alternate dub mode');
    const c = await channel(id, true);
    const result = await text(c.url);
    const playlist = result.body;
    if (!playlist.trimStart().startsWith('#EXTM3U') || playlist.includes('#EXT-X-ENDLIST') ||
        !/#EXT-X-STREAM-INF:|#EXTINF:|#EXT-X-PART:/.test(playlist)) {
      throw new Error('Public sports channel did not return an active HLS playlist');
    }
    // Preserve the master: native adaptive playback chooses a sustainable rendition.
    return {url: result.url, type: 'hls', streamType: 'hls', isLive: true, subtitles: [], headers: {}};
  }
  Object.assign(globalThis, {liveHome, searchResults, extractDetails, extractEpisodes, extractStreamUrl});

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
