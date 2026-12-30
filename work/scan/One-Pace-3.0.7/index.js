(() => {
  'use strict';

  // One Pace (onepace.net) video module.
  //
  // Since the late-2026 site redesign the watch page no longer embeds
  // pixeldrain list URLs. Every episode instead links to onepace.net/go/<slug>
  // redirectors, e.g. /go/romance-dawn-01?lang=en&type=sub&res=1080, which
  // answer 302 -> https://pixeldrain.net/u/<fileId>. The episode catalogue is
  // built from the watch page alone (one request); the /go/ links for the
  // requested language are only resolved at playback time and cached.

  const BASE = 'https://onepace.net';
  const WATCH_URL = BASE + '/en/watch';
  const PIXEL_LIST = 'https://pixeldrain.net/api/list/';
  const PIXEL_FILE = 'https://pixeldrain.net/api/file/';
  // Series artwork: a real episode still served by the source's CDN (never the site favicon).
  const ARTWORK = 'https://pixeldrain.net/api/file/bFMfAycQ/thumbnail';
  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
  const HEADERS = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/json,text/plain,*/*',
    'Referer': BASE + '/',
  };
  const STREAM_HEADERS = {
    'User-Agent': UA,
    'Referer': 'https://pixeldrain.net/',
  };
  // The redesigned watch page is ~5.3 MB of HTML, above the runtime's default
  // 5 MiB text cap, so ask for a larger body allowance.
  const WATCH_MAX_BYTES = 14 * 1024 * 1024;
  const CACHE_MS = 10 * 60 * 1000;
  const RESOLVE_CACHE_MS = 60 * 60 * 1000;
  // /go/ lookups run one at a time: bursts trigger the site's bot check.
  const RESOLVE_CONCURRENCY = 1;
  const NEW_LOOKUPS_PER_CALL = 2;
  const QUALITY_ORDER = ['360p', '480p', '720p', '1080p', '1440p', '2160p', 'Auto'];
  // Language buckets used by the site: plain dub first, then the dub variants.
  const DUB_BUCKETS = ['dub', 'cc', 'dubtitles'];
  const KNOWN_TYPES = { sub: 'sub', dub: 'dub', cc: 'cc', dubtitles: 'dubtitles' };

  const cache = {
    watchHtml: '',
    watchAt: 0,
    lists: {},
    episodes: null,
    episodesAt: 0,
    resolved: {},
    challengedAt: 0,
  };
  function now() { return Date.now ? Date.now() : new Date().getTime(); }

  function errorMessage(error) {
    return String(error && error.message ? error.message : error);
  }

  function textOf(res) {
    if (!res) return Promise.resolve('');
    if (typeof res.text === 'function') return res.text();
    return Promise.resolve(String(res.body || ''));
  }

  function isFailure(res) {
    return !res || res.ok === false || !res.status || res.status >= 400;
  }

  async function getText(url, headers, options) {
    const res = await fetchv2(url, headers || HEADERS, 'GET', null, options || {});
    if (res && res.bodyDropped) {
      throw new Error('One Pace response was too large to load (' + url + ').');
    }
    if (isFailure(res)) {
      throw new Error('Request failed: ' + url + ' (' + (res && res.status ? res.status : (res && res.error) || 'unknown') + ')');
    }
    return await textOf(res);
  }

  async function getJson(url, headers) {
    const res = await fetchv2(url, headers || HEADERS, 'GET', null);
    if (isFailure(res)) {
      throw new Error('Request failed: ' + url + ' (' + (res && res.status ? res.status : 'unknown') + ')');
    }
    if (typeof res.json === 'function') {
      try { return await res.json(); } catch (_) {}
    }
    if (res.json && typeof res.json === 'object') return res.json;
    const body = await textOf(res);
    return JSON.parse(body || '{}');
  }

  function decodeEntities(value) {
    return String(value || '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&quot;/g, '"')
      .replace(/&#x27;|&#039;|&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/&amp;/g, '&');
  }

  function cleanText(value) {
    return decodeEntities(String(value || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
  }

  function headerValue(headers, name) {
    if (!headers || typeof headers !== 'object') return '';
    const wanted = name.toLowerCase();
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === wanted) {
        const v = headers[key];
        return Array.isArray(v) ? String(v[0] || '') : String(v || '');
      }
    }
    return '';
  }

  async function mapLimit(items, limit, mapper) {
    const results = new Array(items.length);
    let next = 0;
    async function worker() {
      while (next < items.length) {
        const index = next++;
        try { results[index] = await mapper(items[index], index); }
        catch (error) { results[index] = { __error: errorMessage(error) }; }
      }
    }
    const workers = [];
    for (let i = 0; i < Math.min(limit, items.length); i++) workers.push(worker());
    await Promise.all(workers);
    return results;
  }

  // ---------------------------------------------------------------------------
  // Legacy helpers (3.0.6 hrefs and pixeldrain list fallback)
  // ---------------------------------------------------------------------------

  function explicitLanguageFrom(value) {
    const text = String(value || '');
    if (/\bDub\b/i.test(text)) return 'dub';
    if (/\bCC\b/i.test(text)) return 'cc';
    if (/\bSub\b/i.test(text)) return 'sub';
    return null;
  }

  function explicitVariantLanguage(variants) {
    for (const key of Object.keys(variants || {})) {
      const variant = variants[key];
      const label = variant && (variant.name || variant.title || variant.label);
      const language = explicitLanguageFrom(label);
      if (language) return language;
    }
    return null;
  }

  async function getList(id) {
    if (cache.lists[id] && now() - cache.lists[id].at < CACHE_MS) return cache.lists[id].value;
    const json = await getJson(PIXEL_LIST + encodeURIComponent(id), {
      'User-Agent': UA,
      'Accept': 'application/json,text/plain,*/*',
      'Referer': WATCH_URL,
    });
    if (!json || json.success === false || !Array.isArray(json.files)) {
      throw new Error('Pixeldrain list failed: ' + id);
    }
    cache.lists[id] = { value: json, at: now() };
    return json;
  }

  // ---------------------------------------------------------------------------
  // Watch page parsing
  // ---------------------------------------------------------------------------

  async function getWatchHtml() {
    if (cache.watchHtml && now() - cache.watchAt < CACHE_MS) return cache.watchHtml;
    const html = await getText(WATCH_URL, HEADERS, { maxBytesHint: WATCH_MAX_BYTES });
    if (html.indexOf('/go/') < 0) {
      throw new Error('The One Pace watch page did not contain any episode links.');
    }
    cache.watchHtml = html;
    cache.watchAt = now();
    return html;
  }

  function parseQuery(query) {
    const out = {};
    for (const part of String(query || '').split('&')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      const key = eq < 0 ? part : part.slice(0, eq);
      const value = eq < 0 ? '' : part.slice(eq + 1);
      try { out[decodeURIComponent(key)] = decodeURIComponent(value); }
      catch (_) { out[key] = value; }
    }
    return out;
  }

  function qualityLabel(res) {
    const n = String(res || '').replace(/p$/i, '');
    return /^\d{3,4}$/.test(n) ? n + 'p' : 'Auto';
  }

  // Collect every /go/<slug>?lang=..&type=..&res=.. link, grouped by slug.
  // Result: { slug: { bucket: { cut: { quality: query } } } }
  function collectGoLinks(html) {
    const bySlug = {};
    const re = /href="\/go\/([A-Za-z0-9._-]+)\?([^"#]+)"/g;
    let m;
    while ((m = re.exec(html)) !== null) {
      const slug = m[1];
      const query = decodeEntities(m[2]);
      const params = parseQuery(query);
      const bucket = KNOWN_TYPES[String(params.type || '').toLowerCase()];
      if (!bucket || !params.res) continue;
      if (params.lang && String(params.lang).toLowerCase() !== 'en') continue;
      const cut = String(params.cut || '');
      const quality = qualityLabel(params.res);
      if (!bySlug[slug]) bySlug[slug] = {};
      if (!bySlug[slug][bucket]) bySlug[slug][bucket] = {};
      if (!bySlug[slug][bucket][cut]) bySlug[slug][bucket][cut] = {};
      if (!bySlug[slug][bucket][cut][quality]) bySlug[slug][bucket][cut][quality] = query;
    }
    return bySlug;
  }

  // Prefer the default cut (no `cut=`); otherwise the first cut listed.
  function pickPrimaryCut(cuts) {
    if (!cuts) return null;
    if (cuts[''] && Object.keys(cuts['']).length) return cuts[''];
    for (const key of Object.keys(cuts)) {
      if (Object.keys(cuts[key]).length) return cuts[key];
    }
    return null;
  }

  function goVariantsFor(linksForSlug) {
    const out = {};
    if (!linksForSlug) return out;
    for (const bucket of Object.keys(linksForSlug)) {
      const qualities = pickPrimaryCut(linksForSlug[bucket]);
      if (!qualities) continue;
      const variants = {};
      for (const q of Object.keys(qualities)) variants[q] = { go: qualities[q] };
      out[bucket] = variants;
    }
    return out;
  }

  // Walk arc (h2) and episode (h3) headings in document order.
  function parseHeadings(html) {
    const arcs = [];
    const re = /<h([23])\b[^>]*>([\s\S]*?)<\/h\1>/g;
    let current = null;
    let m;
    while ((m = re.exec(html)) !== null) {
      const anchor = m[2].match(/<a\b[^>]*href="#([A-Za-z0-9._-]+)"/);
      if (!anchor) continue;
      const slug = anchor[1];
      const text = cleanText(m[2]);
      if (m[1] === '2') {
        current = { slug, name: text || slug, episodes: [] };
        arcs.push(current);
        continue;
      }
      if (!current) continue;
      const numMatch = text.match(/^(\d{1,4}(?:\.\d+)?)\s*:?\s*(.*)$/);
      current.episodes.push({
        slug,
        label: numMatch ? numMatch[1] : '',
        name: numMatch ? numMatch[2].trim() : text,
      });
    }
    return arcs;
  }

  function episodeTitle(arc, ep, arcEpisodeCount) {
    // Single-episode specials repeat the arc name in the episode heading.
    if (arcEpisodeCount === 1 && ep.name &&
        ep.name.toLowerCase().indexOf(arc.name.toLowerCase()) >= 0) return ep.name;
    const head = (arc.name + (ep.label ? ' ' + ep.label : '')).trim();
    return ep.name ? head + ' - ' + ep.name : head;
  }

  function packHref(payload) {
    return 'onepace:' + encodeURIComponent(JSON.stringify(payload));
  }

  // Flag episode variants whose query matches an arc-level link exactly
  // (same type, cut and resolution). Those can be resolved through the arc's
  // pixeldrain list, so one /go/ lookup serves every episode of the arc.
  function markArcVariants(variantsByLanguage, arcVariants) {
    let any = false;
    for (const bucket of Object.keys(variantsByLanguage)) {
      const arcBucket = arcVariants[bucket];
      if (!arcBucket) continue;
      for (const q of Object.keys(variantsByLanguage[bucket])) {
        const v = variantsByLanguage[bucket][q];
        if (arcBucket[q] && arcBucket[q].go === v.go) { v.arc = 1; any = true; }
      }
    }
    return any;
  }

  async function buildEpisodes() {
    if (cache.episodes && now() - cache.episodesAt < CACHE_MS) return cache.episodes;
    const html = await getWatchHtml();
    const links = collectGoLinks(html);
    const arcs = parseHeadings(html);
    if (!arcs.length) throw new Error('No One Pace arcs were found on the watch page.');

    const episodes = [];
    let number = 1;
    for (const arc of arcs) {
      const arcVariants = goVariantsFor(links[arc.slug]);
      arc.episodes.forEach((ep, indexInArc) => {
        let variantsByLanguage = goVariantsFor(links[ep.slug]);
        let arcOnly = false;
        if (!Object.keys(variantsByLanguage).length) {
          // No per-episode links: use the arc-level list links only.
          if (!Object.keys(arcVariants).length) return;
          variantsByLanguage = goVariantsFor(links[arc.slug]);
          arcOnly = true;
        }
        const usesArc = markArcVariants(variantsByLanguage, arcVariants);
        const defaultLanguage = variantsByLanguage.sub ? 'sub'
          : (DUB_BUCKETS.find((b) => variantsByLanguage[b]) || null);
        const title = episodeTitle(arc, ep, arc.episodes.length);
        const payload = {
          v: 2,
          title,
          number,
          slug: ep.slug,
          arc: arc.name,
          defaultLanguage,
          variantsByLanguage,
        };
        if (usesArc) {
          payload.arcSlug = arc.slug;
          payload.arcEpisode = { index: indexInArc + 1, label: ep.label };
        }
        if (arcOnly) payload.arcOnly = 1;
        episodes.push({
          number,
          href: packHref(payload),
          title,
          subAvailable: !!variantsByLanguage.sub,
          dubAvailable: DUB_BUCKETS.some((b) => !!variantsByLanguage[b]),
        });
        number++;
      });
    }

    if (!episodes.length) throw new Error('No playable One Pace episodes were found on the watch page.');
    cache.episodes = episodes;
    cache.episodesAt = now();
    return episodes;
  }

  // ---------------------------------------------------------------------------
  // /go/ link resolution
  // ---------------------------------------------------------------------------

  const CHALLENGE_COOLDOWN_MS = 90 * 1000;
  const BUDGET_MESSAGE = 'Skipped: lookup budget for this request used.';
  const CHALLENGE_MESSAGE = 'One Pace is temporarily rate-limiting link lookups ' +
    '(it asked for a browser check). Please try again in a minute or two.';

  function pixeldrainTarget(text) {
    const value = String(text || '');
    let m = value.match(/pixeldrain\.(?:net|com)\/(?:u|api\/file)\/([A-Za-z0-9]+)/);
    if (m) return { fileId: m[1] };
    m = value.match(/pixeldrain\.(?:net|com)\/(?:l|api\/list)\/([A-Za-z0-9]+)/);
    if (m) return { listId: m[1] };
    return null;
  }

  function targetFromPixeldrainPage(html) {
    const value = String(html || '');
    const og = value.match(/<meta[^>]+property="og:(?:video|url)"[^>]+content="([^"]+)"/i);
    if (og) {
      const t = pixeldrainTarget(og[1]);
      if (t) return t;
    }
    return pixeldrainTarget(value);
  }

  function isChallenge(res, location, body) {
    const where = String(location || '') + ' ' + String(res.finalUrl || '') + ' ' + String(res.url || '');
    if (/\/go\/verify\b/.test(where)) return true;
    if ((res.status === 403 || res.status === 429 || res.status === 503) &&
        /Just a moment|cf_chl_opt|challenge-platform/i.test(String(body || ''))) return true;
    return false;
  }

  // Resolve one /go/ link to { fileId } or { listId }. Works whether or not
  // fetchv2 follows redirects: prefer the 30x Location header, then the
  // final URL, then the pixeldrain landing page HTML. Lookups are cached and,
  // after a site challenge, paused for a cooldown instead of retried.
  async function resolveGo(slug, query, budget) {
    const path = '/go/' + slug + '?' + query;
    const hit = cache.resolved[path];
    if (hit && now() - hit.at < RESOLVE_CACHE_MS) return hit.value;
    if (cache.challengedAt && now() - cache.challengedAt < CHALLENGE_COOLDOWN_MS) {
      throw new Error(CHALLENGE_MESSAGE);
    }
    if (budget) {
      if (budget.left <= 0) throw new Error(BUDGET_MESSAGE);
      budget.left--;
    }
    const url = BASE + path;
    const res = await fetchv2(url, HEADERS, 'GET', null, { followRedirects: false });
    if (!res || (!res.status && res.error)) {
      throw new Error('One Pace link request failed: ' + ((res && res.error) || 'no response'));
    }
    const location = headerValue(res.headers, 'location');
    let target = pixeldrainTarget(location) ||
      pixeldrainTarget(res.finalUrl) ||
      pixeldrainTarget(res.url);
    let body = '';
    if (!target && !res.bodyDropped) {
      try { body = await textOf(res); } catch (_) { body = ''; }
      if (res.status >= 200 && res.status < 300) target = targetFromPixeldrainPage(body);
    }
    if (!target) {
      if (isChallenge(res, location, body)) {
        cache.challengedAt = now();
        throw new Error(CHALLENGE_MESSAGE);
      }
      throw new Error('One Pace link did not lead to a pixeldrain file (' + path + ', status ' + res.status + ').');
    }
    cache.resolved[path] = { value: target, at: now() };
    return target;
  }

  function fileMatchesEpisode(name, arcEpisode) {
    const clean = cleanText(name).replace(/\[[^\]]*\]/g, ' ').replace(/\.[a-z0-9]{2,5}\s*$/i, ' ');
    const wanted = String(arcEpisode.label || arcEpisode.index);
    const number = Number(wanted);
    const re = /(?:^|\s)(\d{1,4}(?:\.\d+)?)(?=\s|$)/g;
    let m;
    let last = null;
    while ((m = re.exec(clean)) !== null) last = m[1];
    // The episode number is the last bare number in "<Arc> NN".
    return last !== null && (last === wanted || Number(last) === number);
  }

  async function fileIdFromList(listId, arcEpisode) {
    const list = await getList(listId);
    const videos = list.files.filter((f) => f && f.id &&
      (/\.(mp4|mkv)$/i.test(String(f.name || '')) || /video/i.test(String(f.mime_type || ''))));
    const matches = videos.filter((f) => fileMatchesEpisode(f.name, arcEpisode));
    if (matches.length === 1) return String(matches[0].id);
    if (!matches.length && videos.length === 1) return String(videos[0].id);
    throw new Error('Episode file not found in pixeldrain list ' + listId + '.');
  }

  async function streamUrlForVariant(variant, payload, budget) {
    if (variant.fileId) return PIXEL_FILE + encodeURIComponent(variant.fileId);
    if (!variant.go) return null;
    let arcError = null;
    if (variant.arc && payload.arcSlug && payload.arcEpisode) {
      try {
        const target = await resolveGo(payload.arcSlug, variant.go, budget);
        const fileId = target.fileId || await fileIdFromList(target.listId, payload.arcEpisode);
        return PIXEL_FILE + encodeURIComponent(fileId);
      } catch (error) {
        arcError = error;
        const msg = errorMessage(error);
        if (payload.arcOnly || msg === CHALLENGE_MESSAGE || msg === BUDGET_MESSAGE) throw error;
      }
    }
    const target = await resolveGo(payload.slug, variant.go, budget);
    if (target.fileId) return PIXEL_FILE + encodeURIComponent(target.fileId);
    if (payload.arcEpisode) {
      return PIXEL_FILE + encodeURIComponent(await fileIdFromList(target.listId, payload.arcEpisode));
    }
    throw arcError || new Error('One Pace link pointed to a list instead of a file.');
  }

  function unpackHref(href) {
    const raw = String(href || '');
    const indexed = raw.match(/^onepace-index:(\d+)$/);
    if (indexed) return { indexNumber: Number(indexed[1]) };
    if (raw.indexOf('onepace:') === 0) {
      try { return JSON.parse(decodeURIComponent(raw.slice('onepace:'.length))); } catch (_) {}
    }
    if (/^[A-Za-z0-9]+$/.test(raw)) {
      return { title: 'One Pace', variants: { Auto: { fileId: raw } } };
    }
    throw new Error('Invalid One Pace episode id.');
  }

  function pickVariants(payload, requested) {
    const byLang = payload.variantsByLanguage || {};
    const legacyVariants = payload.variants || null;
    const legacyLanguage = explicitLanguageFrom(payload.defaultLanguage) ||
      explicitLanguageFrom(payload.language) ||
      explicitVariantLanguage(legacyVariants);
    const firstDub = () => {
      for (const b of DUB_BUCKETS) if (byLang[b]) return byLang[b];
      return null;
    };
    if (requested === 'dub') {
      return firstDub() ||
        (legacyVariants && (legacyLanguage === 'dub' || legacyLanguage === 'cc') ? legacyVariants : null);
    }
    if (requested === 'sub') {
      return byLang.sub || (legacyVariants && legacyLanguage === 'sub' ? legacyVariants : null);
    }
    if (requested === 'cc') {
      return byLang.cc || (legacyVariants && legacyLanguage === 'cc' ? legacyVariants : null);
    }
    return byLang.sub || firstDub() || legacyVariants;
  }

  globalThis.searchResults = async function searchResults(query) {
    const q = cleanText(query).toLowerCase();
    if (q && !/(one\s*pace|one\s*piece|pace|luffy|anime)/i.test(q)) return [];
    return [{
      title: 'One Pace',
      image: ARTWORK,
      id: 'onepace',
      href: 'onepace',
      url: WATCH_URL,
    }];
  };

  globalThis.extractDetails = async function extractDetails(urlOrId) {
    void urlOrId;
    return {
      title: 'One Pace',
      description: 'A streamlined One Piece watch order with sub, dub, and caption variants where available. Streams are resolved from the watch page at playback time.',
      image: ARTWORK,
      author: 'One Pace',
      status: 'Ongoing',
      episodeIndexVersion: 'live-watch-list',
      url: WATCH_URL,
      id: 'onepace',
    };
  };

  globalThis.extractEpisodes = async function extractEpisodes(seriesId) {
    void seriesId;
    // One ordered catalogue across all arcs, with sub/dub/cc variants and
    // quality options merged per episode. Never a fixed placeholder count.
    return await buildEpisodes();
  };

  globalThis.extractStreamUrl = async function extractStreamUrl(episodeHref, lang) {
    let payload = unpackHref(episodeHref);
    if (payload.indexNumber) {
      const episodes = await buildEpisodes();
      const episode = episodes.find((item) => item.number === payload.indexNumber);
      if (!episode) {
        throw new Error('This One Pace episode is not currently listed by the source.');
      }
      payload = unpackHref(episode.href);
    }
    const requested = String(lang || '').toLowerCase().trim();
    const variants = pickVariants(payload, requested);
    if (!variants) {
      throw new Error(requested === 'dub'
        ? 'One Pace has no DUB source for this episode.'
        : 'One Pace has no subtitle source for this episode.');
    }

    const qualities = QUALITY_ORDER.filter((q) => variants[q])
      .concat(Object.keys(variants).filter((q) => QUALITY_ORDER.indexOf(q) < 0));
    // Resolve the best quality first so that, if the site starts rate
    // limiting part-way through, the most useful stream is already known.
    const resolveOrder = qualities.slice().reverse();
    // The site gates /go/ after a few quick lookups, so each call makes at
    // most NEW_LOOKUPS_PER_CALL new ones (best quality first, next quality if
    // that fails). Other qualities are listed when already cached, and arc
    // lists make later episodes of the same arc free.
    const budget = { left: NEW_LOOKUPS_PER_CALL };
    let found = false;
    const resolved = await mapLimit(resolveOrder, RESOLVE_CONCURRENCY, async (q) => {
      if (found) budget.left = 0;
      const url = await streamUrlForVariant(variants[q] || {}, payload, budget);
      if (url) found = true;
      return url;
    });
    const urls = qualities.map((q) => resolved[resolveOrder.indexOf(q)]);

    const streams = [];
    const errors = [];
    qualities.forEach((q, i) => {
      const url = urls[i];
      if (typeof url === 'string' && url) streams.push(q, url);
      else if (url && url.__error && url.__error !== BUDGET_MESSAGE) errors.push(q + ': ' + url.__error);
    });
    if (!streams.length) {
      if (errors.some((e) => e.indexOf(CHALLENGE_MESSAGE) >= 0)) throw new Error(CHALLENGE_MESSAGE);
      throw new Error('No playable stream found for this One Pace episode' +
        (errors.length ? ' (' + errors[0] + ')' : '.'));
    }
    return {
      streams,
      subtitles: [],
      headers: STREAM_HEADERS,
    };
  };
})();
