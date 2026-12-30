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


  // Wrap searchResults so wrong titles are filtered out (shared matcher).
  if (typeof globalThis.searchResults === 'function') {
    var __origSearchResults = globalThis.searchResults;
    globalThis.searchResults = async function (q) {
      var r = await __origSearchResults.apply(this, arguments);
      if (q && Array.isArray(r)) r = r.filter(function (it) { return __titleMatch(it, q); });
      return r;
    };
  }
})();
