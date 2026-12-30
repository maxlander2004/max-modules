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
