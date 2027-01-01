const MODULE_NAME = 'AnimeHeavenV301';
const BASE_URL = 'https://animeheaven.me';
const SEARCH_ENDPOINT = BASE_URL + '/fastsearch.php?xhr=1&s=';
const GATE_ENDPOINT = BASE_URL + '/gate.php';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

function log(message) {
  try {
    console.log('[' + MODULE_NAME + '] ' + String(message || ''));
  } catch (_) {}
}

function decodeHtml(text) {
  return String(text || '')
    .replace(/&#039;|&#39;/g, "'")
    .replace(/&#8217;/g, "'")
    .replace(/&#8211;/g, '-')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(text) {
  return decodeHtml(String(text || '').replace(/<[^>]+>/g, ' '));
}

function normalizeTitle(value) {
  return decodeHtml(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function rankSearchResult(item, query) {
  const title = normalizeTitle(item && item.title);
  const term = normalizeTitle(query);
  if (!term) return 50;
  if (title === term) return 0;
  if (title.startsWith(term + ' ')) return 10;
  if (title.includes(term)) return 20;
  return 50;
}

function toAbsoluteUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  if (raw.startsWith('//')) return 'https:' + raw;
  if (raw.startsWith('/')) return BASE_URL + raw;
  return BASE_URL + '/' + raw;
}

function safeJsonParse(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}

async function request(url, options) {
  const cfg = options || {};
  const limit = Number.isFinite(cfg.timeoutMs) ? Math.min(10000, cfg.timeoutMs) : 10000;
  if (limit <= 0) return { ok: false, status: 0, body: '', json: null, timedOut: true };
  if (typeof setTimeout !== 'function') return performRequest(url, cfg);
  let timer;
  try {
    return await Promise.race([
      performRequest(url, cfg),
      new Promise(resolve => {
        timer = setTimeout(() => resolve({ ok: false, status: 0, body: '', json: null, timedOut: true }), limit);
      }),
    ]);
  } finally {
    if (typeof clearTimeout === 'function') clearTimeout(timer);
  }
}

async function performRequest(url, options) {
  const cfg = options || {};
  const method = cfg.method || 'GET';
  const headers = {
    'User-Agent': USER_AGENT,
    'Accept': '*/*',
    'Referer': BASE_URL + '/',
    ...(cfg.headers || {}),
  };
  const body = cfg.body == null ? null : cfg.body;

  try {
    if (typeof fetchv2 === 'function') {
      const res = await fetchv2(url, headers, method, body, { timeoutMs: 10000 });
      const status = Number((res && res.status) || 0);

      let textBody = '';
      if (res && typeof res.text === 'function') {
        try {
          textBody = await res.text();
        } catch (_) {
          textBody = '';
        }
      } else if (res && typeof res.body === 'string') {
        textBody = res.body;
      }

      let jsonBody = null;
      if (!textBody && res && typeof res.json === 'function') {
        try {
          jsonBody = await res.json();
          textBody = JSON.stringify(jsonBody);
        } catch (_) {
          jsonBody = null;
        }
      }

      return {
        ok: !!(res && (res.ok === true || (status >= 200 && status < 300))),
        status,
        body: textBody,
        json: jsonBody || safeJsonParse(textBody),
        headers: (res && res.headers) || {},
        contentType: (res && res.contentType) || ((res && res.headers && (res.headers['content-type'] || res.headers['Content-Type'])) || ''),
        bodyDropped: !!(res && res.bodyDropped === true),
      };
    }

    if (typeof fetch === 'function') {
      const res = await fetch(url, { method, headers, body });
      const textBody = await res.text();
      return {
        ok: !!res.ok,
        status: Number(res.status || 0),
        body: textBody,
        json: safeJsonParse(textBody),
        headers: Object.fromEntries(res.headers.entries()),
        contentType: res.headers.get('content-type') || '',
        bodyDropped: false,
      };
    }

    return { ok: false, status: 0, body: '', json: null };
  } catch (error) {
    log('request error: ' + (error && error.message ? error.message : String(error)));
    return { ok: false, status: 0, body: '', json: null };
  }
}

function stripHtmlComments(html) {
  return String(html || '').replace(/<!--[\s\S]*?(?:-->|$)/g, '');
}

function attribute(attributes, name) {
  const match = String(attributes || '').match(new RegExp('(?:^|\\s)' + name + '\\s*=\\s*["\x27]([^"\x27]*)["\x27]', 'i'));
  return match ? decodeHtml(match[1]) : '';
}

function extractPosterUrl(html) {
  const clean = stripHtmlComments(html);
  const images = Array.from(clean.matchAll(/<img\b([^>]*)>/gi));
  for (const match of images) {
    if (attribute(match[1], 'class').split(/\s+/).includes('posterimg')) {
      const src = attribute(match[1], 'src') || attribute(match[1], 'data-src');
      if (src) return toAbsoluteUrl(src);
    }
  }
  for (const match of clean.matchAll(/<meta\b([^>]*)>/gi)) {
    if (attribute(match[1], 'property').toLowerCase() === 'og:image') {
      const src = attribute(match[1], 'content');
      if (src) return toAbsoluteUrl(src);
    }
  }
  for (const match of clean.matchAll(/<link\b([^>]*)>/gi)) {
    if (attribute(match[1], 'rel') === 'preload' && attribute(match[1], 'as') === 'image') {
      const src = attribute(match[1], 'href');
      if (src) return toAbsoluteUrl(src);
    }
  }
  for (const match of images) {
    if (attribute(match[1], 'class').split(/\s+/).includes('coverimg')) {
      const src = attribute(match[1], 'src');
      if (src) return toAbsoluteUrl(src);
    }
  }
  return '';
}

function parseSearchItems(html) {
  const out = [];
  const seen = new Set();
  const cardPattern = /<a class='ac' href='([^']+)'>[\s\S]*?<img class='coverimg' src='([^']+)'[^>]*>[\s\S]*?<div class='fastname'>([\s\S]*?)<\/div>[\s\S]*?<\/a>/gi;

  let match;
  while ((match = cardPattern.exec(html)) !== null) {
    const href = toAbsoluteUrl(match[1]);
    if (!href || seen.has(href)) continue;

    const image = toAbsoluteUrl(match[2]);
    const title = stripTags(match[3]);
    if (!title) continue;

    out.push({ href, image, title });
    seen.add(href);

    if (out.length >= 30) break;
  }

  // The site now uses the same `similarimg` cards for its full search page as
  // it does for related titles. Keep the older fast-search parser above, then
  // accept this current shape as a fallback.
  const similarPattern = /<a\s+href=['\"]([^'\"]*anime\.php\?[^'\"]+)['\"][^>]*>\s*<img[^>]*class=['\"][^'\"]*coverimg[^'\"]*['\"][^>]*src=['\"]([^'\"]+)['\"][^>]*alt=['\"]([^'\"]+)['\"][^>]*>/gi;
  while ((match = similarPattern.exec(html)) !== null) {
    const href = toAbsoluteUrl(match[1]);
    const title = stripTags(match[3]);
    if (!href || !title || seen.has(href)) continue;
    seen.add(href);
    out.push({ href, image: toAbsoluteUrl(match[2]), title });
    if (out.length >= 30) break;
  }
  return out;
}


function parseHomeItems(html) {
  const out = [];
  const seen = new Set();
  // The three carousel banners are decorative. The actual browse catalogue is
  // rendered as hundreds of `coverimg` chart cards, with attribute order that
  // can change between deploys. Parse the link and image separately rather
  // than depending on one exact HTML shape.
  const pattern = /<a\b[^>]*href=['"]([^'"]*anime\.php\?[^'"]+)['"][^>]*>\s*<img\b([^>]*)>/gi;
  let match;
  while ((match = pattern.exec(String(html || ''))) !== null) {
    const href = toAbsoluteUrl(match[1]);
    const attributes = String(match[2] || '');
    if (!/\b(?:coverimg|bannerimg)\b/i.test(attributes) || !href || seen.has(href)) continue;
    const srcMatch = attributes.match(/\b(?:src|data-src|data-original)=['"]([^'"]+)['"]/i);
    const altMatch = attributes.match(/\balt=['"]([^'"]+)['"]/i);
    const title = stripTags(altMatch ? altMatch[1] : '');
    if (!srcMatch || !title) continue;
    seen.add(href);
    out.push({
      href,
      image: toAbsoluteUrl(srcMatch[1]),
      title,
    });
    if (out.length >= 360) break;
  }
  return out;
}

function extractToken(episodeHref) {
  const raw = String(episodeHref || '').trim();
  if (!raw) return '';

  const queryMatch = raw.match(/[?&](?:id|key)=([a-f0-9]{16,64})(?:[&#]|$)/i);
  if (queryMatch) return queryMatch[1];

  const cookieMatch = raw.match(/^([a-f0-9]{16,64})$/i);
  if (cookieMatch) return cookieMatch[1];

  return '';
}

function looksLikeBlockPage(body) {
  const s = String(body || '');
  if (!s) return false;
  if (/just a moment|attention required|cf-browser-verification|checking your browser/i.test(s)) return true;
  if (/<title>[^<]*(access denied|blocked|login|sign in)[^<]*<\/title>/i.test(s)) return true;
  if (/cloudflare|cdn-cgi\/challenge/i.test(s) && s.length < 4000) return true;
  return false;
}

function isValidEpisodeToken(token) {
  return /^[a-f0-9]{16,64}$/i.test(String(token || '').trim());
}

function parseEpisodeRows(html, image) {
  const rows = [];
  const seenByNumber = new Set();
  const seenByKey = new Set();
  let skippedNonNumeric = 0;

  // Current site markup (as of 2026-08):
  //   <a class='c' onmouseover='gateh("TOKEN")' onclick='gatea("TOKEN")'
  //      id ="TOKEN" href= 'gate.php' ...>
  //     <div class='trackep0 watch bc2'><div class='trackep watchb bc'>
  //       <div class='watch1 bc c'>Episode</div>
  //       <div  class=' watch2 bc '>12</div>
  //       <div class='watch1 bc c'>611 d ago</div>
  //     </div></div></a>
  // Attribute whitespace varies between deploys (`id ="..."`, `href= '...'`),
  // so parse each anchor's attributes and body separately instead of matching
  // one exact HTML shape. Only anchors carrying a valid hex episode token and
  // a numeric `watch2 bc` label are accepted; navigation links, related-show
  // cards, and malformed IDs are rejected.
  const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  const idPattern = /\bid\s*=\s*["']([a-f0-9]{16,64})["']/i;
  const numberPattern = /\bclass\s*=\s*["'][^"']*\bwatch2\b[^"']*["'][^>]*>\s*([0-9]+(?:\.[0-9]+)?)\s*</i;

  let match;
  while ((match = anchorPattern.exec(String(html || ''))) !== null) {
    const attributes = String(match[1] || '');
    const inner = String(match[2] || '');

    const idMatch = attributes.match(idPattern);
    if (!idMatch) continue;
    const token = String(idMatch[1] || '').trim();
    if (!isValidEpisodeToken(token)) continue;

    const numberMatch = inner.match(numberPattern);
    if (!numberMatch) continue;
    const label = numberMatch[1];
    const number = Number(label);
    if (!Number.isFinite(number) || number <= 0) {
      skippedNonNumeric++;
      continue;
    }

    // Reject duplicate episodes: the site lists newest first, so the first
    // occurrence of a number carries the current token for that episode.
    if (seenByNumber.has(number)) continue;
    const key = token + '::' + number;
    if (seenByKey.has(key)) continue;
    seenByNumber.add(number);
    seenByKey.add(key);

    rows.push({
      href: token,
      number,
      subAvailable: true,
      dubAvailable: false,
      image: image || undefined,
    });
  }

  if (skippedNonNumeric > 0) {
    log('parseEpisodeRows: skipped ' + skippedNonNumeric + ' non-numeric episode labels');
  }

  rows.sort((a, b) => a.number - b.number);
  return rows;
}

function extractDeclaredEpisodeCount(html) {
  const match = String(html || '').match(/Episodes:\s*<div class='inline c2'>([^<]+)<\/div>/i);
  if (!match) return null;
  const numMatch = String(match[1] || '').match(/(\d+)/);
  if (!numMatch) return null;
  const count = Number(numMatch[1]);
  return Number.isFinite(count) && count > 0 ? count : null;
}

function analyzeEpisodeRows(rows) {
  const numbers = Array.isArray(rows)
    ? rows.map(row => Number(row && row.number)).filter(Number.isFinite).filter(n => n > 0)
    : [];
  if (numbers.length === 0) {
    return {
      count: 0,
      first: null,
      last: null,
      largestJump: 0,
      firstLargeJump: null,
      coverage: 1,
    };
  }

  const uniqueSorted = Array.from(new Set(numbers)).sort((a, b) => a - b);
  let largestJump = 0;
  let firstLargeJump = null;

  for (let i = 1; i < uniqueSorted.length; i++) {
    const gap = uniqueSorted[i] - uniqueSorted[i - 1];
    if (gap > 1) {
      const missing = gap - 1;
      if (missing > largestJump) largestJump = missing;
      if (!firstLargeJump) {
        firstLargeJump = {
          from: uniqueSorted[i - 1],
          to: uniqueSorted[i],
          missing,
        };
      }
    }
  }

  const first = uniqueSorted[0];
  const last = uniqueSorted[uniqueSorted.length - 1];
  const span = (last - first) + 1;
  return {
    count: uniqueSorted.length,
    first,
    last,
    largestJump,
    firstLargeJump,
    coverage: span > 0 ? uniqueSorted.length / span : 1,
  };
}

function collectStreamCandidates(html) {
  // Retired sources can remain in HTML comments and point to the site's logo clip.
  html = stripHtmlComments(html);
  const videoPattern = /<video\b([^>]*)>[\s\S]*?<\/video\s*>/gi;
  let videoMatch;
  let playerHtml = '';
  while ((videoMatch = videoPattern.exec(html)) !== null) {
    if (!playerHtml || attribute(videoMatch[1], 'id') === 'vid') playerHtml = videoMatch[0];
    if (attribute(videoMatch[1], 'id') === 'vid') break;
  }
  if (playerHtml) html = playerHtml;
  const out = [];
  const seen = new Set();
  function add(value) {
    const url = decodeHtml(value || '').replace(/&amp;/g, '&').trim();
    if (!url || seen.has(url)) return;
    if (!/^https?:\/\//i.test(url)) return;
    if (!/(\.mp4|\.m3u8)(\?|$)/i.test(url)) return;
    if (/animeheaven\.me\/(?:gate|anime|err)\.php/i.test(url)) return;
    seen.add(url);
    out.push(url);
  }

  const sourcePattern = /<source\s+[^>]*src=['"]([^'"]+)['"][^>]*>/gi;
  let match;
  while ((match = sourcePattern.exec(String(html || ''))) !== null) {
    add(match[1]);
  }

  // Explicit player sources take precedence over duplicate download links.
  if (out.length) return out;

  const urlPattern = /https?:\/\/[^"'\s<>]+(?:\.mp4|\.m3u8)[^"'\s<>]*/gi;
  while ((match = urlPattern.exec(String(html || ''))) !== null) {
    add(match[0]);
  }

  return out;
}

async function probeStreamUrl(url, remainingMs) {
  const res = await request(url, {
    timeoutMs: remainingMs,
    headers: {
      'User-Agent': USER_AGENT,
      'Accept': 'video/mp4,application/vnd.apple.mpegurl,application/x-mpegURL,*/*',
      'Referer': BASE_URL + '/',
      'Origin': BASE_URL,
      'Range': 'bytes=0-1',
    },
  });
  if (!res || (res.status !== 200 && res.status !== 206)) return false;
  const contentType = String(res.contentType || '').toLowerCase();
  if (contentType.includes('text/html')) return false;
  if (contentType.includes('image/')) return false;
  if (contentType.includes('video/') || contentType.includes('mpegurl') || contentType.includes('octet-stream')) return true;
  const body = String(res.body || '').trim().slice(0, 128).toLowerCase();
  if (!body) return false;
  return body.startsWith('#extm3u');
}

async function pickBestStreamUrl(html) {
  const candidates = await verifiedStreamCandidates(html);
  return candidates[0] || '';
}

async function verifiedStreamCandidates(html, operationDeadline) {
  const candidates = collectStreamCandidates(html);
  const result = [];
  const deadline = Math.min(Date.now() + 20000, operationDeadline || Infinity);
  for (const candidate of candidates) {
    if (Date.now() >= deadline) break;
    if (await probeStreamUrl(candidate, deadline - Date.now())) result.push(candidate);
  }
  return result;
}

async function searchResults(query) {
  const term = String(query || '').trim();
  if (!term) {
    const home = await request(BASE_URL + '/');
    if (!home.ok || !home.body) return [];
    return parseHomeItems(home.body);
  }

  const res = await request(SEARCH_ENDPOINT + encodeURIComponent(term));
  let items = res.ok && res.body ? parseSearchItems(res.body) : [];
  // Fast search is intentionally preferred, but it is not the site's stable
  // public card format. Fall back to the full results page when it changes.
  if (!items.length) {
    const full = await request(BASE_URL + '/search.php?s=' + encodeURIComponent(term));
    if (full.ok && full.body) items = parseSearchItems(full.body);
  }

  return items
    .sort((a, b) => {
      const rankDelta = rankSearchResult(a, term) - rankSearchResult(b, term);
      if (rankDelta !== 0) return rankDelta;
      return String(a.title || '').localeCompare(String(b.title || ''));
    });
}

async function extractDetails(urlOrId) {
  const target = toAbsoluteUrl(urlOrId);
  if (!target) {
    return {
      title: 'Unknown',
      description: 'No description available.',
    };
  }

  const res = await request(target);
  if (!res.ok || !res.body) {
    throw new Error('AnimeHeaven: details request failed for ' + target
      + ' (HTTP ' + (res.status || 'no response') + ')');
  }
  if (looksLikeBlockPage(res.body)) {
    throw new Error('AnimeHeaven: details page returned a block or challenge page for ' + target);
  }
  const html = res.body;

  const titleBlock = html.match(/<div class='infotitle c'>([\s\S]*?)<\/div>/i);
  const titleTag = html.match(/<title>([^<]+)<\/title>/i);
  const descriptionBlock = html.match(/<div class='infodes c'>([\s\S]*?)<\/div>/i);
  const yearBlock = html.match(/Year:\s*<div class='inline c2'>([^<]+)<\/div>/i);

  const title = stripTags((titleBlock && titleBlock[1]) || (titleTag && titleTag[1]) || 'Unknown');
  const description = stripTags((descriptionBlock && descriptionBlock[1]) || 'No description available.');
  const airdate = stripTags((yearBlock && yearBlock[1]) || 'Unknown');
  const image = extractPosterUrl(html);

  return {
    title,
    description,
    aliases: title,
    airdate,
    image,
  };
}

async function extractEpisodes(seriesId) {
  const target = toAbsoluteUrl(seriesId);
  if (!target) {
    throw new Error('AnimeHeaven: no series URL provided to extractEpisodes');
  }

  const res = await request(target);
  if (!res.ok || !res.body) {
    throw new Error('AnimeHeaven: series page request failed for ' + target
      + ' (HTTP ' + (res.status || 'no response') + ')');
  }
  if (looksLikeBlockPage(res.body)) {
    throw new Error('AnimeHeaven: series page returned a block or challenge page for ' + target);
  }

  const rows = parseEpisodeRows(res.body, extractPosterUrl(res.body));
  const declaredEpisodeCount = extractDeclaredEpisodeCount(res.body);
  const analysis = analyzeEpisodeRows(rows);

  // AnimeHeaven sometimes exposes only a partial chunk of very long-running
  // shows (for example 1-130 and 1033-1156 for One Piece). Return the rows
  // that exist instead of hiding the title, but say so in the log.
  const isClearlyPartialLongSeries = declaredEpisodeCount && declaredEpisodeCount >= 50
    && rows.length < declaredEpisodeCount * 0.85;

  if (isClearlyPartialLongSeries) {
    console.log('[AnimeHeaven] extractEpisodes: partial catalog exposed by source for ' + target
      + ' declared=' + declaredEpisodeCount
      + ' parsed=' + rows.length
      + ' coverage=' + analysis.coverage.toFixed(3)
      + ' largestJump=' + analysis.largestJump
      + (analysis.firstLargeJump ? ' jump=' + analysis.firstLargeJump.from + '->' + analysis.firstLargeJump.to : '')
      + ' — returning available rows instead of hiding the title.');
  }

  if (!rows.length) {
    const hasEpisodeMarkers = /gateh\(|gatea\(|watch2|linetitle2/i.test(res.body);
    if (hasEpisodeMarkers || declaredEpisodeCount) {
      throw new Error('AnimeHeaven: episode markup changed or could not be parsed for ' + target
        + ' (declared=' + (declaredEpisodeCount || 'unknown') + ', episode markers present)');
    }
    throw new Error('AnimeHeaven: no episodes listed upstream for ' + target);
  }

  return rows;
}

async function extractStreamUrl(episodeHref, lang) {
  const deadline = Date.now() + 26000;
  // Episode metadata declares SUB only; a label cannot create an English dub.
  if (String(lang || '').toLowerCase() === 'dub') {
    throw new Error('AnimeHeaven: Dub is not available through this module');
  }
  const token = extractToken(episodeHref);
  if (!token || !isValidEpisodeToken(token)) {
    throw new Error('AnimeHeaven: episode link does not contain a valid episode token ('
      + String(episodeHref || '').slice(0, 60) + ')');
  }

  const gateHeaders = {
    'Cookie': 'key=' + token,
    'Referer': toAbsoluteUrl('/anime.php'),
    'Origin': BASE_URL,
  };

  const res = await request(GATE_ENDPOINT, { headers: gateHeaders });
  if (!res.ok || !res.body) {
    throw new Error('AnimeHeaven: gate request failed for episode '
      + token.slice(0, 8) + '… (HTTP ' + (res.status || 'no response') + ')');
  }
  if (looksLikeBlockPage(res.body)) {
    throw new Error('AnimeHeaven: gate returned a block or challenge page for episode '
      + token.slice(0, 8) + '…');
  }

  const candidates = await verifiedStreamCandidates(res.body, deadline);
  const streamUrl = candidates[0];
  if (!streamUrl) {
    throw new Error('AnimeHeaven: gate returned no playable video sources for episode '
      + token.slice(0, 8) + '…');
  }

  const headers = {'Referer':BASE_URL+'/', 'Origin':BASE_URL, 'User-Agent':USER_AGENT};
  return {
    streams: ['Auto', streamUrl],
    url: streamUrl,
    streamType: /\.m3u8(?:[?#]|$)/i.test(streamUrl) ? 'hls' : 'mp4',
    headers,
    servers: candidates.map((url,index) => ({name:'Source '+(index+1),url,headers,
      streamType:/\.m3u8(?:[?#]|$)/i.test(url)?'hls':'mp4'})),
  };
}

function toDiscoveryCards(items, limit) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(items) ? items : []) {
    const href = String(item && (item.href || item.url || item.id) || '').trim();
    const title = String(item && (item.title || item.name) || '').trim();
    if (!href || !title || seen.has(href)) continue;
    seen.add(href);
    out.push({ href, id: href, title, image: String(item.image || item.poster || '').trim() });
    if (out.length >= limit) break;
  }
  return out;
}

async function discoverFor(query, limit) {
  try {
    return toDiscoveryCards(await searchResults(query), limit);
  } catch (_) {
    return [];
  }
}

async function discoverCatalogPage(path) {
  try {
    const response = await request(BASE_URL + path);
    if (!response.ok || !response.body) return [];
    return toDiscoveryCards(parseHomeItems(response.body), 360);
  } catch (_) {
    return [];
  }
}

async function discoverHomeCatalog() {
  return discoverCatalogPage('/');
}

async function discoveryHome() {
  const groups = await Promise.all([
    discoverHomeCatalog(),
    discoverCatalogPage('/new.php'),
    discoverCatalogPage('/popular.php'),
  ]);
  const sections = [];
  if (groups[0].length) sections.push({ id: 'featured', title: 'Featured', style: 'hero', items: groups[0].slice(0, 8), viewAll: { mode: 'feed', feedId: 'all' } });
  if (groups[1].length) sections.push({ id: 'latest', title: 'Latest Updates', style: 'poster', items: groups[1].slice(0, 20), viewAll: { mode: 'feed', feedId: 'all' } });
  if (groups[2].length) sections.push({ id: 'popular', title: 'Popular', style: 'poster', items: groups[2].slice(0, 20), viewAll: { mode: 'feed', feedId: 'all' } });
  if (!sections.length) throw new Error('AnimeHeaven discovery returned no usable cards');
  return { sections };
}

async function discoveryFeed(feedId, page) {
  const pageNumber = Math.max(1, Number(page) || 1);
  if (String(feedId || '').toLowerCase() !== 'all') {
    return { items: [], page: pageNumber, hasMore: false };
  }
  const pages = await Promise.all([
    discoverHomeCatalog(),
    discoverCatalogPage('/new.php'),
    discoverCatalogPage('/popular.php'),
  ]);
  const catalog = toDiscoveryCards([].concat(pages[0], pages[1], pages[2]), 900);
  const pageSize = 30;
  const offset = (pageNumber - 1) * pageSize;
  const items = catalog.slice(offset, offset + pageSize);
  return { items, page: pageNumber, hasMore: offset + items.length < catalog.length };
}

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
