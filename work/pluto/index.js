(() => {
  'use strict';
  // Pluto TV Live: official free Pluto TV channel list and stitched HLS
  // playback. The channel catalogue comes from api.pluto.tv (public, no login,
  // no key). Each play builds the channel's stitched master playlist URL and
  // checks that it answers with an active live HLS manifest.
  const API = 'https://api.pluto.tv/v2/channels';
  const STITCH = 'https://cfd-v4-service-channel-stitcher-use1-1.prd.pluto.tv/stitch/hls/channel/';
  const LOGO_BASE = 'https://images.pluto.tv/channels/';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  const STITCH_QUERY = '?advertisingId=&appName=web&appVersion=1.0.0&architecture=&buildVersion=&clientTime=&deviceDNT=0&deviceId=unknown&deviceLat=45.5400&deviceLon=-122.9600&deviceMake=Chrome&deviceModel=web&deviceType=web&deviceVersion=unknown&includeExtendedEvents=false&marketingRegion=US&sid=&userId=';
  const SEARCH_CAP = 120;
  const CACHE_TTL = 10 * 60 * 1000;
  let cache = null;
  let cachedAt = 0;
  let pending = null;

  function cleanText(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }
  function safeImage(value) {
    const v = String(value || '');
    return /^https:\/\/[a-z0-9.-]+\/[\s\S]*$/i.test(v) ? v : '';
  }
  async function text(url, ms) {
    const r = await fetchv2(url, { 'User-Agent': UA, Accept: 'application/json,application/x-mpegURL,*/*' }, 'GET', null, { timeoutMs: ms || 12000 });
    const status = Number(r.status || r.statusCode);
    if (status !== 200) throw new Error('Pluto TV source HTTP ' + status);
    const body = typeof r.body === 'string' ? r.body : typeof r.text === 'function' ? await r.text() : '';
    if (!body) throw new Error('Empty Pluto TV response');
    return body;
  }
  function streamUrlFor(c) {
    // The catalogue URL leaves appName/deviceMake/deviceModel empty and the CDN
    // answers HTTP 400. Build the stitched URL with the web device parameters.
    return STITCH + encodeURIComponent(c.id) + '/master.m3u8' + STITCH_QUERY;
  }
  function parseChannels(body) {
    let arr;
    try { arr = JSON.parse(body); } catch (_) { throw new Error('Pluto TV returned invalid channel data'); }
    if (!Array.isArray(arr)) throw new Error('Pluto TV returned no channels');
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const raw = arr[i];
      if (!raw || !raw._id || !raw.name) continue;
      const logoPath = (raw.colorLogoPNG && raw.colorLogoPNG.path) || (raw.logo && raw.logo.path) || (raw.featuredImage && raw.featuredImage.path) || '';
      const logo = safeImage(logoPath) || safeImage(LOGO_BASE + raw._id + '/colorLogoPNG.png');
      out.push({
        id: String(raw._id),
        name: cleanText(raw.name),
        slug: cleanText(raw.slug),
        category: cleanText(raw.category) || 'General',
        summary: cleanText(raw.summary).slice(0, 400),
        logo: logo,
        url: streamUrlFor({ id: String(raw._id) })
      });
    }
    if (!out.length) throw new Error('Pluto TV returned no usable channels');
    return out;
  }
  async function channels(fresh) {
    if (pending) return pending;
    if (!fresh && cache && Date.now() - cachedAt < CACHE_TTL) return cache;
    pending = text(API, 14000).then(parseChannels).then(list => {
      cache = list;
      cachedAt = Date.now();
      return list;
    });
    try { return await pending; } finally { pending = null; }
  }
  function findChannel(list, id) {
    const key = cleanText(id).replace(/^https:\/\/pluto\.tv\/[a-z]{2}\/live-tv\//i, '').replace(/^\/+/, '');
    return list.find(c => c.id === key || (c.slug && c.slug === key)) || null;
  }
  async function channel(id, fresh) {
    const c = findChannel(await channels(fresh), id);
    if (!c) throw new Error('Unknown Pluto TV channel');
    return c;
  }
  function card(c) {
    return {
      id: c.id,
      title: c.name,
      image: c.logo,
      posterUrl: c.logo,
      description: (c.summary || (c.category + ' live channel on Pluto TV.')) + ' Free Pluto TV channel; availability depends on region.',
      subAvailable: true, dubAvailable: false
    };
  }
  async function liveHome() {
    const list = await channels(false);
    return {
      items: list.map(c => ({
        id: c.id, title: c.name, kind: 'channel', category: c.category,
        language: 'English', imageUrl: c.logo, status: 'unknown'
      }))
    };
  }
  async function searchResults(query) {
    const q = cleanText(query).toLowerCase();
    const list = await channels(false);
    return list.filter(c => !q || c.name.toLowerCase().includes(q) || c.category.toLowerCase().includes(q))
      .slice(0, SEARCH_CAP).map(card);
  }
  async function extractDetails(id) { return card(await channel(id, false)); }
  async function extractEpisodes(id) {
    const c = await channel(id, false);
    return [{ id: c.id, href: c.id, seriesId: c.id, title: c.name, number: 1, episodeNumber: 1, subAvailable: true, dubAvailable: false }];
  }
  async function extractStreamUrl(id, lang) {
    const c = await channel(id, true);
    if (lang === 'dub') throw new Error('Live channels do not expose an alternate dub mode');
    const candidate = streamUrlFor(c);
    const body = await text(candidate, 12000);
    if (!body.trimStart().startsWith('#EXTM3U')) throw new Error('Pluto TV did not return an HLS manifest');
    if (body.includes('#EXT-X-ENDLIST')) throw new Error('Pluto TV channel is not live');
    if (!/#EXT-X-STREAM-INF:|#EXTINF:|#EXT-X-PART:/.test(body)) throw new Error('Pluto TV channel has no active video');
    return { url: candidate, type: 'hls', streamType: 'hls', isLive: true, subtitles: [], headers: {} };
  }
  Object.assign(globalThis, { liveHome, searchResults, extractDetails, extractEpisodes, extractStreamUrl });
})();
