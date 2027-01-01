(() => {
  'use strict';

  const MODULE_NAME = 'Shahiid';
  const SITE = 'https://shahiid-anime.net';
  const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  const MAX_EPISODES = 1240;
  const MAX_SEASONS = 15;
  // The season paginator is a rolling window (page 1 links only to 2-4) but the same season URL also
  // accepts ?epp=N directly — verified to N=61 on One Piece, which carries ~1180 episodes. Walking in
  // small parallel batches reaches the end of long series that a 25-page sequential cap used to hide
  // (it returned 500 of ~1180).
  const MAX_PAGES = 62;
  const PAGE_BATCH = 6;
  // The app gives extractEpisodes 30s and a stream 60s; these stay inside both. The site answers in
  // under a second or stalls ~20s with a 522, so a slow request is raced against a fresh one.
  const EPISODES_DEADLINE_MS = 26000;
  const STREAM_DEADLINE_MS = 50000;
  const HEDGE_MS = 3500;
  const MAX_ATTEMPTS = 4;
  const MIRROR_TIMEOUT_MS = 12000;

  function log(message) {
    try { console.log('[' + MODULE_NAME + '] ' + String(message || '')); } catch (_) {}
  }

  function decodeHtml(text) {
    return String(text || '')
      .replace(/&#0?39;|&#x27;|&apos;/g, "'")
      .replace(/&#8217;/g, "'")
      .replace(/&#8211;|&ndash;/g, '-')
      .replace(/&quot;|&#8221;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (all, code) => {
        const n = /^x/i.test(code) ? parseInt(code.slice(1), 16) : parseInt(code, 10);
        if (n === 8216 || n === 8217) return "'";
        if (n === 8220 || n === 8221) return '"';
        if (n === 8211) return '-';
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
      })
      .trim();
  }

  // Titles arrive double-encoded (&amp;#038;), so decode twice.
  function stripTags(text) {
    return decodeHtml(decodeHtml(String(text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')));
  }

  function toAbsoluteUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith('//')) return 'https:' + raw;
    if (raw.startsWith('/')) return SITE + raw;
    return SITE + '/' + raw;
  }

  function normalizeHref(value) {
    let raw = String(value || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) {
      const m = raw.match(/^https?:\/\/[^/]+([^?]*)(\?.*)?$/i);
      if (!m) return '';
      raw = (m[1] || '/') + (m[2] || '');
    } else {
      if (raw.startsWith('//')) raw = raw.slice(1);
      if (!raw.startsWith('/')) raw = '/' + raw;
    }
    raw = raw.replace(/\/{2,}/g, '/');
    if (raw.length > 1 && !raw.includes('?') && !/\/$/.test(raw)) raw += '/';
    return raw;
  }

  function looksLikeBlockPage(html) {
    const s = String(html || '');
    if (!s) return false;
    if (/just a moment|attention required|cf-browser-verification|checking your browser/i.test(s)) return true;
    if (/<title>[^<]*(access denied|blocked|403)[^<]*<\/title>/i.test(s)) return true;
    return false;
  }

  async function requestText(url, extraHeaders) {
    const headers = Object.assign({
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/json,*/*',
      Referer: SITE + '/',
    }, extraHeaders || {});
    let res = null;
    if (typeof fetchv2 === 'function') {
      res = await fetchv2(url, headers, 'GET', null);
    } else if (typeof fetch === 'function') {
      res = await fetch(url, { headers });
    }
    const status = Number((res && res.status) || 0);
    let text = '';
    let json = null;
    if (res && typeof res.json === 'function') {
      try { json = await res.json(); } catch (_) {}
    } else if (res && res.json !== undefined && res.json !== null) {
      json = res.json;
    }
    if (res && typeof res.text === 'function') {
      try { text = await res.text(); } catch (_) {}
    } else if (res && typeof res.body === 'string') {
      text = res.body;
    }
    if (!text && json) {
      try { text = JSON.stringify(json); } catch (_) {}
    }
    return {
      status: status,
      ok: status >= 200 && status < 400,
      text: text || '',
      json: json,
      finalUrl: (res && res.url) || url,
    };
  }

  // Resolves with the promise, or with `fallback` after ms. No clearTimeout in the app engine.
  function withTimeout(promise, ms, fallback) {
    if (typeof setTimeout !== 'function') return promise;
    return new Promise((resolve, reject) => {
      let done = false;
      setTimeout(() => { if (!done) { done = true; resolve(fallback); } }, Math.max(0, ms));
      promise.then(
        (v) => { if (!done) { done = true; resolve(v); } },
        (e) => { if (!done) { done = true; reject(e); } },
      );
    });
  }

  // GET with retries: a fresh attempt starts when one fails or has not answered in HEDGE_MS.
  // Returns the first real answer; status 0/408/429/5xx count as failures.
  function requestRetry(url, extraHeaders, deadline) {
    const failed = { status: 0, ok: false, text: '', json: null, finalUrl: url };
    if (typeof setTimeout !== 'function') return requestText(url, extraHeaders);
    return new Promise((resolve) => {
      let done = false;
      let started = 0;
      let pending = 0;
      let last = failed;
      const finish = (res) => { if (!done) { done = true; resolve(res); } };
      const attempt = () => {
        if (done || started >= MAX_ATTEMPTS || Date.now() >= deadline) return;
        const mine = ++started;
        pending += 1;
        const settle = (res) => {
          pending -= 1;
          if (done) return;
          if (res.status >= 200 && res.status < 500 && res.status !== 408 && res.status !== 429) return finish(res);
          last = res;
          if (mine === started) {
            if (res.status === 429) setTimeout(attempt, 1500);
            else attempt();
          }
          if (!pending && started >= MAX_ATTEMPTS) finish(last);
        };
        requestText(url, extraHeaders).then(settle, () => settle(failed));
        setTimeout(() => { if (mine === started) attempt(); }, HEDGE_MS);
      };
      setTimeout(() => finish(last), Math.max(0, deadline - Date.now()));
      attempt();
    });
  }

  async function requestPostForm(url, fields, extraHeaders) {
    const bodyParts = [];
    for (const key of Object.keys(fields)) {
      bodyParts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(fields[key] == null ? '' : fields[key])));
    }
    const body = bodyParts.join('&');
    const headers = Object.assign({
      'User-Agent': USER_AGENT,
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      Accept: '*/*',
      Referer: SITE + '/',
    }, extraHeaders || {});
    let res = null;
    if (typeof fetchv2 === 'function') {
      res = await fetchv2(url, headers, 'POST', body);
    } else if (typeof fetch === 'function') {
      res = await fetch(url, { method: 'POST', headers, body });
    }
    const status = Number((res && res.status) || 0);
    let text = '';
    if (res && typeof res.text === 'function') text = await res.text();
    else if (res && typeof res.body === 'string') text = res.body;
    return { status: status, ok: status >= 200 && status < 400, text: text || '' };
  }

  // ---------- card parsing (search + home + catalog pages) ----------

  function parsePosterCards(html, catalogueOnly) {
    const out = [];
    const seen = new Set();
    const text = String(html || '');
    // Poster anchors carry the link + image; the visible <h2><a>Title</a></h2>
    // follows just after the closing </a>. Match them in sequence so both
    // search cards and home/carousel rows parse reliably.
    const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(text)) !== null) {
      const href = normalizeHref(m[1]);
      if (!href || seen.has(href)) continue;
      if (!/^\/(?:anime|series(?:Dubbed)?|seasons(?:Dubbed)?|episodes(?:Dubbed)?)\/[^/?]+/i.test(href)) continue;
      if (catalogueOnly && /^\/episodes(?:Dubbed)?\//i.test(href)) continue;
      if (/(\/feed\/|wp-login|#respond|\/search\/)/i.test(href)) continue;
      const img = m[2].match(/<img\b([^>]*)>/i);
      if (!img) continue;
      const attrs = img[1];
      const srcM = attrs.match(/\bdata-src=["']([^"']+)["']/i)
        || attrs.match(/\bdata-original=["']([^"']+)["']/i)
        || attrs.match(/\bsrc=["']([^"']+)["']/i);
      if (!srcM) continue;

      const tailStart = m.index + m[0].length;
      const tail = text.slice(tailStart, tailStart + 900);
      const titleM = m[2].match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)
        || tail.match(/^\s*(?:<\/div>\s*)?<h2[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/i)
        || attrs.match(/alt=["']([^"']{2,})["']/i)
        || tail.match(/alt=["']([^"']{2,})["']/i);
      const title = stripTags(titleM ? titleM[1] : '');
      if (!title || title.length < 2) continue;
      seen.add(href);
      out.push({ href, image: toAbsoluteUrl(decodeHtml(srcM[1])), title });
      if (out.length >= 60) break;
    }
    return out;
  }

  // ---------- search ----------

  // Cache only successful catalogue results, never playback links or errors.
  const searchCache = new Map();
  const pendingSearches = new Map();

  async function searchResults(query) {
    const term = String(query || '').trim();
    if (!term) {
      return (await discoveryFeed('subbed', 1)).items;
    }
    const key = term.toLowerCase();
    const cached = searchCache.get(key);
    if (cached && Date.now() - cached.at < 60000) return cached.items.map(item => Object.assign({}, item));
    if (pendingSearches.has(key)) return (await pendingSearches.get(key)).map(item => Object.assign({}, item));
    const pending = searchUncached(term);
    pendingSearches.set(key, pending);
    try {
      const items = await pending;
      if (items.length) {
        searchCache.delete(key);
        searchCache.set(key, { at: Date.now(), items });
        if (searchCache.size > 10) searchCache.delete(searchCache.keys().next().value);
      }
      return items.map(item => Object.assign({}, item));
    } finally { pendingSearches.delete(key); }
  }

  async function searchUncached(term) {
    const res = await requestRetry(SITE + '/?s=' + encodeURIComponent(term), null,
      Date.now() + EPISODES_DEADLINE_MS);
    if (!res.ok) throw new Error('Shahiid: search request failed (HTTP ' + res.status + ')');
    if (looksLikeBlockPage(res.text)) throw new Error('Shahiid: search returned a block page');
    const items = parsePosterCards(res.text);
    if (!items.length) log('search: no result cards for "' + term + '"');

    // Closest title first; within the same closeness keep the old page-type order.
    const normalizeTitle = (value) => stripTags(value).toLowerCase()
      .replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا')
      .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
      .replace(/(^| )(?:انمي|مترجمة|مترجم|مدبلجة|مدبلج|اون لاين|وتحميل|جميع حلقات|مسلسل)(?= |$)/g, ' ')
      .trim().replace(/\s+/g, ' ');
    const queryTitle = normalizeTitle(term);
    const closeness = (item) => {
      if (!queryTitle) return 0;
      const title = normalizeTitle(item.title);
      // Titles are often "English عربي": either half counts as the whole name.
      const latin = title.replace(/[\u0600-\u06ff]+/g, ' ').trim().replace(/\s+/g, ' ');
      const arabic = title.replace(/[a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
      const names = [title, latin, arabic];
      if (names.indexOf(queryTitle) >= 0) return 0;
      if (names.some((n) => n.indexOf(queryTitle + ' ') === 0)) return 1;
      if ((' ' + title + ' ').indexOf(' ' + queryTitle + ' ') >= 0) return 2;
      const words = (' ' + title + ' ');
      if (queryTitle.split(' ').every((w) => words.indexOf(' ' + w + ' ') >= 0)) return 3;
      return 4;
    };
    const pageRank = (item) => {
      const href = item.href;
      const rank = /^\/?seasons(?:Dubbed)?\//i.test(href) ? 0
        : /^\/?series(?:Dubbed)?\//i.test(href) ? 1
          : /^\/?anime\//i.test(href) ? 2 : 3;
      // Single-item pages (specials, films) sit under the same /seasons/ path as real series and can
      // outrank them in the site's own ordering.
      return rank + (/(?:حلقة\s*خاصة|فيلم|movie|special)/i.test(stripTags(item.title)) ? 0.5 : 0);
    };
    // Unless asked for: specials and films, then later seasons, then dubs rank just after the plain
    // series of the same closeness.
    const extra = /خاصه|خاصة|اوفا|فيلم|(?:^| )(?:ova|movie|special)/;
    const later = /(?:^| )(?:الموسم|الجزء|البارت|season|part)(?! الاول)(?= |$)/;
    const score = (item) => {
      // normalizeTitle drops "مدبلج", so read the dub mark from the raw title.
      const title = normalizeTitle(item.title);
      return closeness(item)
        + (!extra.test(queryTitle) && extra.test(title) ? 0.5 : 0)
        + (!later.test(queryTitle) && later.test(title) ? 0.25 : 0)
        + (!/مدبلج/.test(term) && /مدبلج|مدبلجة/.test(item.title) ? 0.1 : 0);
    };
    items.sort((a, b) => score(a) - score(b) || pageRank(a) - pageRank(b));

    return items;
  }

  // ---------- details ----------

  async function extractDetails(urlOrId) {
    const path = normalizeHref(urlOrId);
    if (!path) throw new Error('Shahiid: extractDetails received an empty or foreign URL');
    const res = await requestText(SITE + path);
    if (!res.ok) throw new Error('Shahiid: details request failed (HTTP ' + res.status + ') for ' + path);
    if (looksLikeBlockPage(res.text)) throw new Error('Shahiid: details page returned a block page');
    const html = res.text;

    const og = (prop) => {
      const needle = 'og:' + prop;
      const tagRe = /<meta\b[^>]*>/gi;
      let tag;
      while ((tag = tagRe.exec(html)) !== null) {
        const t = tag[0];
        if (t.indexOf(needle) < 0) continue;
        const c = t.match(/content\s*=\s*"([^"]*)"/i) || t.match(/content\s*=\s*'([^']*)'/i);
        if (c) return decodeHtml(c[1]);
      }
      return '';
    };

    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    let title = stripTags(og('title') || (h1 ? h1[1] : '') || '');

    // Category archive pages on shahiid have generic "مواسم الأنمي Archive" in og:title
    if (/Archive/i.test(title) || /مواسم الأنمي/i.test(title)) {
      if (h1) {
        title = stripTags(h1[1]);
      } else {
        const headingMatch = html.match(/<h[12][^>]*class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\/h[12]>/i);
        if (headingMatch) title = stripTags(headingMatch[1]);
      }
      title = title.replace(/\s*Archive.*$/i, '').trim();
    }

    const description = stripTags(og('description'));
    let image = toAbsoluteUrl(og('image'));
    if (!image && title) {
      const expected = title.replace(/\s+-\s+Shahiid.*$/i, '').trim().toLowerCase();
      for (const tag of (html.match(/<img\b[^>]*>/gi) || [])) {
        const alt = tag.match(/\balt=["']([^"']*)["']/i);
        if (!alt || !expected || !decodeHtml(alt[1]).toLowerCase().includes(expected)) continue;
        const src = tag.match(/\bdata-src=["']([^"']+)["']/i) || tag.match(/\bsrc=["']([^"']+)["']/i);
        if (src) { image = toAbsoluteUrl(decodeHtml(src[1])); break; }
      }
    }

    return {
      href: SITE + path,
      title: title || 'Unknown',
      description: description || 'No description available.',
      image: image,
    };
  }

  // ---------- episodes ----------

  function episodeNumberFromPath(path) {
    let decoded = path;
    try { decoded = decodeURIComponent(path); } catch (_) {}
    let m = decoded.match(/(?:\u0627\u0644\u062d\u0644\u0642\u0629|\u062d\u0644\u0642\u0629|episode|ep)[-_ ](?:\u0627\u0644\u062e\u0627\u0635\u0629[-_ ])?([0-9]+(?:\.[0-9]+)?)/i);
    if (m) return Number(m[1]);
    m = decoded.match(/-([0-9]+(?:\.[0-9]+)?)-?\/*$/);
    if (m) return Number(m[1]);
    m = decoded.match(/([0-9]+(?:\.[0-9]+)?)(?:\/|$)/);
    if (m) return Number(m[1]);
    return null;
  }

  function episodeVariantFromPath(path) {
    const p = decodeURIComponent(String(path || ''));
    return /(Dubbed|%d9%85%d8%af%d8%a8%d9%84%d8%ac|مدبلج|دبلجة)/i.test(p) ? 'dub' : 'sub';
  }

  function makeEpisode(path, fallbackNumber) {
    const num = episodeNumberFromPath(path) || fallbackNumber || 1;
    const variant = episodeVariantFromPath(path);
    return {
      number: num,
      href: path,
      title: '\u0627\u0644\u062d\u0644\u0642\u0629 ' + num,
      subAvailable: variant !== 'dub',
      dubAvailable: variant === 'dub',
    };
  }

  function collectEpisodeLinks(html) {
    const out = [];
    const seen = new Set();
    const re = /href=["']([^"']*\/episodes(?:Dubbed)?\/[^"'?]+)["']/gi;
    let m;
    while ((m = re.exec(String(html || ''))) !== null) {
      const href = normalizeHref(m[1]);
      if (!href || seen.has(href) || /\/page\//i.test(href)) continue;
      seen.add(href);
      out.push(href);
    }
    return out;
  }

  function missingPagesError(detail) {
    return new Error('Shahiid: the site did not answer for part of the episode list (' + detail
      + '). Please try again in a moment.');
  }

  // Highest page number the paginator on this page links to (it is a rolling window).
  function highestLinkedPage(html) {
    let max = 0;
    const re = /(?:[?&]epp=|\/page\/)(\d+)/g;
    let m;
    while ((m = re.exec(html)) !== null) max = Math.max(max, Number(m[1]));
    return max;
  }

  // Loads every page of one season. Returns the episode links per page in order, or throws when a
  // page that should exist could not be loaded: a short list must never look complete.
  async function fetchSeasonLinks(seasonPath, deadline, workers) {
    const res = await requestRetry(SITE + seasonPath, null, deadline);
    if (res.status === 404 || res.status === 410) return [];
    if (!res.ok) throw missingPagesError('page 1, HTTP ' + res.status);
    if (looksLikeBlockPage(res.text)) throw new Error('Shahiid: season page returned a block page');
    const firstLinks = collectEpisodeLinks(res.text);
    if (!firstLinks.length) return [];
    const firstKey = firstLinks.join('|');
    const pages = [firstLinks];
    const seasonBase = seasonPath.split('?')[0].replace(/\/$/, '') + '/';
    let known = highestLinkedPage(res.text);
    let end = known <= 1 && (known === 1 || firstLinks.length < 20) ? 2 : MAX_PAGES + 1;
    let next = 2;
    let missing = 0;
    let gaveUp = false;

    const load = async (url) => {
      const page = await requestRetry(url, null, deadline);
      if (page.status === 404) return { links: [], max: 0 };
      if (!page.ok || looksLikeBlockPage(page.text)) return null;
      const links = collectEpisodeLinks(page.text);
      return { links: links.join('|') === firstKey ? [] : links, max: highestLinkedPage(page.text) };
    };

    const worker = async () => {
      while (next < end && !gaveUp) {
        if (Date.now() >= deadline) return;
        const n = next++;
        let page = await load(SITE + seasonBase + '?epp=' + n);
        // The paginator says this page exists but it came back empty: try the legacy form.
        if (page && !page.links.length && n <= known) {
          page = await load(SITE + seasonBase + 'page/' + n + '/');
          if (page && !page.links.length) page = null;
        }
        if (!page) {
          missing += 1;
          if (n <= known) gaveUp = true;
          continue;
        }
        if (!page.links.length) { end = Math.min(end, n); continue; }
        pages[n - 1] = page.links;
        known = Math.max(known, page.max);
        if (page.max <= n && (page.max > 0 || page.links.length < 20)) end = Math.min(end, n + 1);
      }
    };
    const pool = [];
    for (let i = 0; i < workers; i++) pool.push(worker());
    await Promise.all(pool);

    const last = Math.min(end - 1, MAX_PAGES);
    let absent = 0;
    for (let n = 1; n <= last; n++) if (!pages[n - 1]) absent += 1;
    // Without a confirmed end, every page up to the last one asked for has to be there.
    if (gaveUp || absent) throw missingPagesError((absent || missing) + ' page(s) missing');
    return pages.slice(0, last);
  }

  function addSeason(pages, collected, seenHrefs) {
    const first = collected.length;
    pages.forEach((links, index) => {
      for (const link of links) {
        if (seenHrefs.has(link) || collected.length >= MAX_EPISODES) continue;
        seenHrefs.add(link);
        collected.push(makeEpisode(link, collected.length + 1 - (index === 0 ? first : 0)));
      }
    });
  }

  async function extractEpisodes(seriesId) {
    const path = normalizeHref(seriesId);
    if (!path) throw new Error('Shahiid: extractEpisodes received an empty or foreign URL');

    // Single episode href -> one-entry list
    if (/^\/?episodes(?:Dubbed)?\//i.test(path)) return [makeEpisode(path, 1)];

    // Movie page -> the movie itself is the playable entry
    if (/^\/?anime\//i.test(path)) {
      const variant = episodeVariantFromPath(path);
      return [{
        number: 1,
        href: path,
        title: '\u0641\u064a\u0644\u0645',
        subAvailable: variant !== 'dub',
        dubAvailable: variant === 'dub',
      }];
    }

    const collected = [];
    const seenHrefs = new Set();
    const deadline = Date.now() + EPISODES_DEADLINE_MS;

    if (/^\/?(?:seasons)(?:Dubbed)?\//i.test(path) || /^\/?seasonsDubbed\/\?/i.test(path)) {
      addSeason(await fetchSeasonLinks(path, deadline, PAGE_BATCH), collected, seenHrefs);
    } else if (/^\/?(?:series)(?:Dubbed)?\//i.test(path)) {
      // series page redirects to a seasons listing — gather every season
      const res = await requestRetry(SITE + path, null, deadline);
      if (!res.ok) throw new Error('Shahiid: series request failed (HTTP ' + res.status + ')');
      if (looksLikeBlockPage(res.text)) throw new Error('Shahiid: series page returned a block page');
      const seasonRe = /href=["']([^"']*\/seasons(?:Dubbed)?\/[^"'?][^"']*)["']/gi;
      const seasons = [];
      let m;
      while ((m = seasonRe.exec(res.text)) !== null) {
        const sp = normalizeHref(m[1]);
        if (/^\/seasons(?:Dubbed)?\/[^/?]+\/?$/i.test(sp)
          && !/\/feed\/|\/page\//i.test(sp) && seasons.indexOf(sp) < 0) seasons.push(sp);
      }
      log('series has ' + seasons.length + ' season page(s)');
      const wanted = seasons.slice(0, MAX_SEASONS);
      // Two seasons at a time, never more than PAGE_BATCH pages in flight.
      for (let i = 0; i < wanted.length && collected.length < MAX_EPISODES; i += 2) {
        if (Date.now() >= deadline) throw missingPagesError((wanted.length - i) + ' season(s) not loaded');
        const workers = wanted.length === 1 ? PAGE_BATCH : PAGE_BATCH / 2;
        const loaded = await Promise.all(wanted.slice(i, i + 2)
          .map((season) => fetchSeasonLinks(season, deadline, workers)));
        for (const pages of loaded) addSeason(pages, collected, seenHrefs);
      }
    } else {
      throw new Error('Shahiid: unrecognised series URL shape: ' + path.slice(0, 80));
    }

    if (!collected.length) {
      // Some entries live under /seasons/ but are single movies or bare landing pages with no player
      // at all (verified: a Naruto movie page carries an <h1> and a rating widget, nothing else).
      // The app requires a list from extractEpisodes, so report the empty case in the log instead of
      // throwing an exception that surfaces as a broken screen.
      log('no episodes found for ' + path.slice(0, 80)
        + ' — single-movie/landing page upstream or the site markup changed');
      return [];
    }

    // Episode hrefs are authoritative; specials/seasons may reuse numbers.
    collected.sort((a, b) => (a.number - b.number) || (a.href < b.href ? -1 : 1));
    const finalSeen = new Set();
    const out = [];
    for (const ep of collected) {
      if (finalSeen.has(ep.href)) continue;
      finalSeen.add(ep.href);
      out.push(ep);
    }
    return out;
  }

  // ---------- streams ----------

  function unpackPackedJs(source) {
    const text = String(source || '');
    const m = text.match(/\}\s*\(\s*['"]([\s\S]+?)['"]\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*['"]([\s\S]+?)['"]\.split\(\s*['"]\|['"]\s*\)/);
    if (!m) return null;
    let p = m[1];
    const a = parseInt(m[2], 10) || 36;
    let c = parseInt(m[3], 10) || 0;
    const k = m[4].split('|');
    function e(c) {
      return (c < a ? '' : e(parseInt(c / a, 10))) + ((c = c % a) > 35 ? String.fromCharCode(c + 29) : c.toString(36));
    }
    while (c--) {
      if (k[c]) {
        p = p.replace(new RegExp('\\b' + e(c) + '\\b', 'g'), k[c]);
      }
    }
    return p;
  }

  function resolveMediaReference(base, value) {
    if (/^https?:\/\//i.test(value)) return value;
    if (value.startsWith('//')) return 'https:' + value;
    const origin = base.match(/^https?:\/\/[^/]+/i);
    if (!origin) return '';
    const pathname = value.startsWith('/') ? value
      : base.slice(origin[0].length).split('?')[0].replace(/[^/]*$/, '') + value;
    const parts = [];
    for (const part of pathname.split('/')) {
      if (part === '..') parts.pop();
      else if (part && part !== '.') parts.push(part);
    }
    return origin[0] + '/' + parts.join('/');
  }

  async function probeMedia(url, referer, depth) {
    if ((depth || 0) > 3) return { ok: false, reason: 'playlist nesting limit' };
    const ref = referer || (SITE + '/');
    const origin = ref.replace(/^(https?:\/\/[^\/]+).*$/, '$1');
    const headers = {
      'User-Agent': USER_AGENT,
      Referer: ref,
      Origin: origin,
      Accept: '*/*',
    };
    const isHlsCandidate = /\.m3u8(?:\?|$)/i.test(url);
    const reqHeaders = isHlsCandidate
      ? headers
      : Object.assign({ Range: 'bytes=0-1023' }, headers);

    let res = null;
    if (typeof fetchv2 === 'function') {
      res = await fetchv2(url, reqHeaders, 'GET', null, isHlsCandidate ? { maxBytesHint: 65536 } : { maxBytesHint: 2048 });
    } else if (typeof fetch === 'function') {
      res = await fetch(url, { headers: reqHeaders });
    }
    const status = Number((res && res.status) || 0);
    if (!(status === 200 || status === 206)) return { ok: false, reason: 'HTTP ' + status };
    const contentType = String(
      (res && ((res.headers && (res.headers['content-type'] || res.headers['Content-Type'])) || res.contentType)) || '',
    ).toLowerCase();
    let body = '';
    if (res && typeof res.text === 'function') { try { body = await res.text(); } catch (_) {} }
    else if (res && typeof res.body === 'string') body = res.body;

    const isHlsUrl = isHlsCandidate || contentType.indexOf('mpegurl') >= 0;
    if (isHlsUrl) {
      const t = String(body || '').trim();
      if (t.indexOf('#EXTM3U') !== 0) return { ok: false, reason: 'not an HLS playlist' };
      const resources = t.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
      if (!resources.length) return { ok: false, reason: 'empty playlist' };
      if (resources.some((line) => /\.(?:jpe?g|png|webp|gif)(?:\?|$)/i.test(line))) return { ok: false, reason: 'image playlist' };
      if (/<!doctype|<html|just a moment/i.test(t)) return { ok: false, reason: 'html playlist' };
      const next = resolveMediaReference(url, resources[0]);
      if (!next) return { ok: false, reason: 'invalid media reference' };
      const child = await probeMedia(next, ref, (depth || 0) + 1);
      if (!child.ok) return child;
      return { ok: true, kind: 'hls' };
    }
    if (contentType.indexOf('text/') >= 0) return { ok: false, reason: 'text response (' + contentType + ')' };
    if (contentType.indexOf('image/') >= 0) return { ok: false, reason: 'image response' };
    if (contentType.indexOf('html') >= 0) return { ok: false, reason: 'html response' };
    // Progressive media must show real binary/video evidence.
    const binaryOk = contentType.indexOf('video/') >= 0
      || contentType.indexOf('octet-stream') >= 0
      || /^ftyp|\u0000\u0000\u0000 ftyp|moov|mdat/i.test(String(body || '').slice(0, 64));
    if (!binaryOk) return { ok: false, reason: 'no media signature' };
    return { ok: true, kind: 'mp4' };
  }

  async function resolveLulustream(mirrorUrl) {
    let url = mirrorUrl;
    if (url.startsWith('//')) url = 'https:' + url;
    const origin = url.replace(/^(https?:\/\/[^\/]+).*$/, '$1');
    const res = await requestText(url, { Referer: 'https://share4max.com/' });
    if (!res.ok) return null;
    const unpacked = unpackPackedJs(res.text) || '';
    const blob = unpacked + '\n' + res.text.replace(/\\\//g, '/').replace(/&amp;/g, '&');
    const m = blob.match(/https?:\/\/[^\s"']+\.m3u8[^\s"']*/i);
    if (!m) return null;
    const m3u8Url = m[0];
    const probe = await probeMedia(m3u8Url, origin + '/');
    if (!probe.ok) return null;
    return {
      label: 'HLS',
      url: m3u8Url,
      streamType: 'hls',
      headers: { 'User-Agent': USER_AGENT, Referer: origin + '/', Origin: origin, Accept: '*/*' },
    };
  }

  async function resolveStreamtape(mirrorUrl) {
    let url = mirrorUrl;
    if (url.startsWith('//')) url = 'https:' + url;
    const origin = url.replace(/^(https?:\/\/[^\/]+).*$/, '$1');
    const res = await requestText(url, { Referer: 'https://share4max.com/' });
    if (!res.ok) return null;
    const m = res.text.match(/getElementById\(['"]robotlink['"]\)\.innerHTML\s*=\s*['"]([^'"]+)['"]\s*\+\s*\(?['"]([^'"]+)['"]\)?\.substring\((\d+)\)(?:\.substring\((\d+)\))?/);
    if (!m) return null;
    let part1 = m[1];
    let part2 = m[2];
    if (m[3]) part2 = part2.substring(Number(m[3]));
    if (m[4]) part2 = part2.substring(Number(m[4]));
    let videoUrl = part1 + part2;
    if (videoUrl.startsWith('//')) videoUrl = 'https:' + videoUrl;
    return {
      label: 'MP4',
      url: videoUrl,
      streamType: 'mp4',
      headers: {
        'User-Agent': USER_AGENT,
        Referer: origin + '/',
        Origin: origin,
        Accept: '*/*',
      },
    };
  }

  async function resolveGenericMirror(mirrorUrl) {
    let url = mirrorUrl;
    if (url.startsWith('//')) url = 'https:' + url;
    const origin = url.replace(/^(https?:\/\/[^\/]+).*$/, '$1');
    const res = await requestText(url, { Referer: 'https://share4max.com/' });
    if (/^https:\/\/(?:docs|drive)\.google\.com\//i.test(url)
      && /violation of our Terms of Service/i.test(res.text)) {
      throw new Error('Shahiid: the video host has removed this file. Choose another episode or source.');
    }
    if (!res.ok) return null;
    const unpacked = unpackPackedJs(res.text) || '';
    const blob = unpacked + '\n' + res.text;
    const assetRe = /\.(?:css|js|png|jpe?g|gif|svg|ico|woff2?|ttf|html?)(?:\?|$)/i;
    let candidate = '';
    const m3u8 = blob.match(/https?:\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*/i);
    if (m3u8 && !assetRe.test(m3u8[0])) {
      candidate = m3u8[0];
    } else {
      const mp4 = blob.match(/["'[](https?:\/\/[^"'\\\s]+\.m[pk]4[a-z]?[^"'\s]*)/i)
        || blob.match(/https?:\/\/[^\s"'<>]+\.(?:mp4|mkv)[^\s"'<>]*/i);
      if (mp4 && !assetRe.test(mp4[1] || mp4[0])) candidate = mp4[1] || mp4[0];
    }
    if (!candidate) return null;
    const probe = await probeMedia(candidate, origin + '/');
    if (!probe.ok) return null;
    return {
      label: (probe.kind === 'hls' || candidate.includes('.m3u8')) ? 'HLS' : 'MP4',
      url: candidate,
      streamType: (probe.kind === 'hls' || candidate.includes('.m3u8')) ? 'hls' : (probe.kind || 'mp4'),
      headers: { 'User-Agent': USER_AGENT, Referer: origin + '/', Origin: origin, Accept: '*/*' },
    };
  }

  // ---- VOE (voe.sx redirects to a rotating mirror domain, payload is an obfuscated JSON blob) ----
  const B64CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function b64decodeStr(str) {
    const t = String(str || '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
    let out = '', bits = 0, acc = 0;
    for (let i = 0; i < t.length; i++) {
      acc = (acc << 6) | B64CHARS.indexOf(t[i]); bits += 6;
      if (bits >= 8) { bits -= 8; out += String.fromCharCode((acc >> bits) & 255); acc &= (1 << bits) - 1; }
    }
    return out;
  }
  function rot13Str(s) {
    return String(s).replace(/[A-Za-z]/g, (ch) => {
      const base = ch <= 'Z' ? 65 : 97;
      return String.fromCharCode(((ch.charCodeAt(0) - base + 13) % 26) + base);
    });
  }
  function decodeVoePayload(enc) {
    let s = rot13Str(enc);
    ['@$', '^^', '~@', '%?', '*~', '!!', '#&'].forEach((tk) => { s = s.split(tk).join(''); });
    s = b64decodeStr(s);
    s = s.split('').map((ch) => String.fromCharCode(ch.charCodeAt(0) - 3)).join('');
    s = s.split('').reverse().join('');
    return JSON.parse(b64decodeStr(s));
  }

  async function resolveVoe(mirrorUrl) {
    let url = mirrorUrl;
    if (url.startsWith('//')) url = 'https:' + url;
    let text = '';
    for (let hop = 0; hop < 3; hop++) {
      const res = await requestText(url, { Referer: 'https://share4max.com/' });
      if (!res.ok || !res.text) return null;
      text = res.text;
      const redir = text.match(/(?:window\.location(?:\.href)?\s*=|location\.replace\()\s*['"](https?:[^'"]+)['"]/);
      if (redir && text.length < 6000) { url = redir[1]; continue; }
      break;
    }
    const origin = url.replace(/^(https?:\/\/[^\/]+).*$/, '$1');
    const found = [];
    ['hls', 'mp4'].forEach((k) => {
      const m = text.match(new RegExp('[\'"]' + k + '[\'"]\\s*:\\s*[\'"]([A-Za-z0-9+/=_-]{20,})[\'"]'));
      if (m) { const d = b64decodeStr(m[1]); if (/^https?:\/\//i.test(d)) found.push(d); }
    });
    const enc = text.match(/<script[^>]*type=["']application\/json["'][^>]*>\s*\[?\s*"([^"]+)"\s*\]?\s*<\/script>/i);
    if (enc) {
      try {
        const j = decodeVoePayload(enc[1]);
        [j.source, j.direct_access_url, j.file].forEach((x) => { if (x && /^https?:\/\//i.test(x)) found.push(x); });
      } catch (e) { log('voe decode failed: ' + String(e.message || e).slice(0, 60)); }
    }
    for (const cand of found) {
      const probe = await probeMedia(cand, origin + '/');
      if (!probe.ok) { log('voe probe failed: ' + probe.reason); continue; }
      const isHls = probe.kind === 'hls' || /\.m3u8/i.test(cand);
      return {
        label: isHls ? 'HLS' : 'MP4',
        url: cand,
        streamType: isHls ? 'hls' : 'mp4',
        headers: { 'User-Agent': USER_AGENT, Referer: origin + '/', Origin: origin, Accept: '*/*' },
      };
    }
    return null;
  }

  async function resolveMirror(mir, link) {
    let item = null;
    if (/streamtape/i.test(mir.driver + link)) item = await resolveStreamtape(link);
    if (!item && /lulustream|tnmr/i.test(mir.driver + link)) item = await resolveLulustream(link);
    if (!item && /voe/i.test(mir.driver + link)) item = await resolveVoe(link);
    if (!item) item = await resolveGenericMirror(link);
    return item;
  }

  // Time one mirror may take: short once something already plays, never past the call's deadline.
  function mirrorBudget(found, deadline) {
    const left = deadline - Date.now();
    if (found) return Math.min(6000, left - 20000);
    return Math.min(MIRROR_TIMEOUT_MS, left);
  }

  async function resolveShare4max(hashId, deadline) {
    const iframeUrl = 'https://share4max.com/iframe/' + encodeURIComponent(hashId);
    const page = await requestRetry(iframeUrl, { Referer: SITE + '/' }, deadline - 12000);
    log('resolveShare4max page status=' + page.status + ' ok=' + page.ok);
    if (!page.ok) throw new Error('Shahiid: share4max embed request failed (HTTP ' + page.status + ')');
    const versionM = page.text.match(/"version":"([^"]+)"/);
    const componentM = page.text.match(/"component":"([^"]+)"/);
    if (!versionM || !componentM) {
      log('resolveShare4max markup changed: page text sample=' + page.text.slice(0, 200));
      throw new Error('Shahiid: share4max embed markup changed (no Inertia version/component)');
    }
    const component = componentM[1].replace(/\\\//g, '/');
    log('resolveShare4max version=' + versionM[1] + ' component=' + component);
    const partial = await requestRetry(iframeUrl + '?prop=streams', {
      Referer: iframeUrl,
      Accept: 'text/html, application/xhtml+xml',
      'X-Inertia': 'true',
      'X-Inertia-Version': versionM[1],
      'X-Inertia-Partial-Component': component,
      'X-Inertia-Partial-Data': 'streams,subtitles',
      'X-Requested-With': 'XMLHttpRequest',
    }, deadline - 6000);
    log('resolveShare4max partial status=' + partial.status + ' hasJson=' + !!partial.json + ' textLen=' + (partial.text || '').length);
    if (!partial.ok) throw new Error('Shahiid: share4max sources request failed (HTTP ' + partial.status + ')');

    let mirrors = [];
    try {
      const envelope = partial.json || (partial.text ? JSON.parse(partial.text) : null);
      const data = (((envelope && envelope.props || {}).streams || {}).data) || [];
      for (const group of data) {
        for (const mir of (group.mirrors || [])) {
          mirrors.push({
            driver: String(mir.driver || ''),
            link: String(mir.link || ''),
            resolution: String(group.resolution || group.label || ''),
          });
        }
      }
    } catch (e) {
      log('resolveShare4max json parse err: ' + (e.message || e));
      throw new Error('Shahiid: share4max sources response was not valid JSON (markup changed)');
    }
    log('resolveShare4max found mirrors=' + mirrors.length);
    if (!mirrors.length) throw new Error('Shahiid: share4max returned no mirrors for this episode');

    const priority = (d) => {
      const l = d.toLowerCase();
      if (l.indexOf('streamtape') >= 0) return 0;
      if (l.indexOf('lulustream') >= 0) return 1;
      if (l.indexOf('byse') >= 0) return 2;
      if (l.indexOf('voe') >= 0) return 3;
      if (l.indexOf('fileserve') >= 0 || l.indexOf('firestream') >= 0) return 4;
      return 5;
    };
    const resHeight = (r) => {
      const m = String(r || '').match(/(\d{3,4})p?/i);
      return m ? Number(m[1]) : 0;
    };
    mirrors.sort((a, b) => {
      const diffH = resHeight(b.resolution) - resHeight(a.resolution);
      if (diffH !== 0) return diffH;
      return priority(a.driver) - priority(b.driver);
    });

    const streams = [];
    for (let i = 0; i < mirrors.length && streams.length < 4; i++) {
      const mir = mirrors[i];
      let link = mir.link;
      if (!link) continue;
      if (link.startsWith('//')) link = 'https:' + link;
      if (!/^https?:\/\//i.test(link)) continue;
      if (/doodstream|mixdrop|savefiles/i.test(mir.driver + link)) continue; // CF-walled in practice
      const budget = mirrorBudget(streams.length, deadline);
      if (budget <= 1000) break;
      try {
        const item = await withTimeout(resolveMirror(mir, link), budget, null);
        if (item) {
          const resLabel = mir.resolution && /^\d+p$/i.test(mir.resolution) ? mir.resolution : '';
          item.label = (item.label || 'HLS') + (resLabel ? ' ' + resLabel : '');
          item.height = resHeight(mir.resolution) || undefined;
          item.serverId = link;
          item.serverName = mir.driver || link.replace(/^https?:\/\//, '').split('/')[0];
          streams.push(item);
          log('resolveShare4max resolved stream: ' + item.label + ' url=' + item.url.slice(0, 60));
        }
      } catch (e) {
        log('mirror ' + mir.driver + ' failed: ' + String(e.message || e).slice(0, 80));
      }
    }
    return streams;
  }

  // Server-button pages (older dubbed titles): each button carries
  // data-post / data-frameserver / data-serv and the real embed arrives via a
  // WordPress admin-ajax call.
  function parseServerButtons(html) {
    const buttons = [];
    const re = /<a\b[^>]*class=["'][^"']*buttosn[^"']*["'][^>]*>/gi;
    let m;
    while ((m = re.exec(String(html || ''))) !== null) {
      const tag = m[0];
      const attr = (name) => {
        const am = tag.match(new RegExp('data-' + name + '=["\\\']([^"\\\']*)["\\\']', 'i'));
        return am ? decodeHtml(am[1]).trim() : '';
      };
      const post = attr('post');
      const frameserver = attr('frameserver');
      const serv = attr('serv');
      if (!frameserver || !post) continue;
      buttons.push({ post: post, frameserver: frameserver, serv: serv });
      if (buttons.length >= 4) break;
    }
    return buttons;
  }

  async function fetchServerEmbedUrl(button, episodePageUrl) {
    try {
      const res = await requestPostForm(SITE + '/wp-admin/admin-ajax.php', {
        action: 'codecanal_ajax_request',
        post: button.post,
        _server_code_: '',
        frameserver: button.frameserver,
        is_film: '',
        serv: button.serv || '_server_movie_' + button.post,
      }, { Referer: episodePageUrl });
      if (!res.ok) return '';
      const m = res.text.match(/(?:src|SRC)=["']([^"']+)["']/);
      if (!m) return '';
      let url = decodeHtml(m[1]).trim();
      if (url.startsWith('//')) url = 'https:' + url;
      return /^https?:\/\//i.test(url) ? url : '';
    } catch (_) {
      return '';
    }
  }

  async function extractStreamUrl(episodeHref, lang) {
    try {
      const path = normalizeHref(episodeHref);
      if (!path) throw new Error('Shahiid: extractStreamUrl received an empty or foreign URL');

      log('extractStreamUrl path=' + path + ' lang=' + lang);
      const variant = episodeVariantFromPath(path);
      const requestedDub = String(lang || '').toLowerCase() === 'dub';
      const requestedSub = String(lang || '').toLowerCase() === 'sub';

      if (requestedDub && variant !== 'dub') {
        throw new Error('Shahiid: requested DUB but this episode is subtitle-only (مترجم)');
      }
      if (requestedSub && variant === 'dub') {
        throw new Error('Shahiid: requested SUB but this episode is dubbed-only (مدبلج)');
      }

      const deadline = Date.now() + STREAM_DEADLINE_MS;
      const res = await requestRetry(SITE + path, null, deadline - 25000);
      if (!res.ok) throw new Error('Shahiid: episode request failed (HTTP ' + res.status + ')');
      if (looksLikeBlockPage(res.text)) throw new Error('Shahiid: episode page returned a block page');

      const iframes = [];
      const re = /<iframe[^>]*src=["']([^"']+)["']/gi;
      let m;
      while ((m = re.exec(res.text)) !== null) iframes.push(decodeHtml(m[1]));

      log('extractStreamUrl iframes: ' + iframes.join(', '));
      const shareM = iframes.map((u) => u.match(/(?:share4max\.com|megamax\.me)\/iframe\/([a-zA-Z0-9_-]+)/)).find(Boolean);

      let streams = [];
      let embedUrls = [];
      let unavailableReason = '';

      if (shareM) {
        log('extractStreamUrl resolving share4max ' + shareM[1]);
        streams = await resolveShare4max(shareM[1], deadline);
      } else {
        embedUrls = iframes.filter((u) => !/shahiid-anime\.net|youtube|facebook/i.test(u));
        const buttons = parseServerButtons(res.text);
        for (const button of buttons) {
          if (embedUrls.length >= 4) break;
          const embed = await withTimeout(fetchServerEmbedUrl(button, SITE + path), 8000, '');
          if (embed && embedUrls.indexOf(embed) < 0) {
            log('server button -> ' + embed.replace(/^https?:\/\//, '').slice(0, 60));
            embedUrls.push(embed);
          }
        }
        for (const embed of embedUrls.slice(0, 3)) {
          const budget = mirrorBudget(streams.length, deadline);
          if (budget <= 1000) break;
          try {
            let items = [];
            const shareMatch = embed.match(/(?:share4max\.com|megamax\.me)\/iframe\/([a-zA-Z0-9_-]+)/);
            if (shareMatch) {
              items = await resolveShare4max(shareMatch[1], deadline);
            } else if (/ok\.ru\/videoembed\//i.test(embed)) {
              const idM = embed.match(/videoembed\/(\d+)/i);
              const item = await withTimeout(resolveGenericMirror(
                'https://ok.ru/videoembed/' + (idM ? idM[1] : ''),
              ), budget, null);
              if (item) items.push(item);
            } else {
              const item = await withTimeout(resolveGenericMirror(embed), budget, null);
              if (item) items.push(item);
            }
            for (const item of items) {
              item.serverId = item.serverId || embed;
              item.serverName = item.serverName || embed.replace(/^https?:\/\//, '').split('/')[0];
              streams.push(item);
              if (streams.length >= 3) break;
            }
            if (streams.length >= 2) break;
          } catch (e) {
            if (/video host has removed this file/.test(String(e.message || e))) unavailableReason = e.message;
            log('embed failed: ' + String(e.message || e).slice(0, 80));
          }
        }
      }

      if (!streams.length) {
        if (unavailableReason) throw new Error(unavailableReason);
        throw new Error('Shahiid: no playable stream could be extracted for ' + path.slice(0, 80)
          + ' — every server on this episode failed validation'
          + (embedUrls.length ? ' (' + embedUrls.length + ' upstream servers tried)' : ''));
      }

      const flatStreams = [];
      for (const s of streams) flatStreams.push(s.label, s.url);
      const primary = streams[0];
      return {
        url: primary.url,
        streams: flatStreams,
        qualities: streams.map((s) => ({
          label: s.label,
          url: s.url,
          headers: s.headers,
          height: s.height || undefined,
        })),
        servers: streams.map((s) => ({
          id: s.serverId || s.url,
          name: (s.serverName || 'Source') + (s.height ? ' ' + s.height + 'p' : ''),
          url: s.url,
          headers: s.headers,
          streamType: s.streamType || 'hls',
          lang: variant === 'dub' ? 'dub' : 'sub',
        })),
        headers: primary.headers || { 'User-Agent': USER_AGENT, Referer: SITE + '/' },
        lang: variant === 'dub' ? 'dub' : 'sub',
        streamType: primary.streamType || 'hls',
        defaultQuality: primary.label,
        subtitles: [],
      };
    } catch (err) {
      log('extractStreamUrl ERROR: ' + (err && err.stack ? err.stack : (err && err.message ? err.message : String(err))));
      throw err;
    }
  }

  // ---------- discovery ----------

  async function discoveryHome() {
    // The site's latest-episode cards are not series. Use its title archives
    // without resolving one parent page per card or opening any player.
    const subbed = await discoveryFeed('subbed', 1);
    const dubbed = await discoveryFeed('dubbed', 1);
    const movies = await discoveryFeed('movies', 1);
    const sections = [];
    const allCards = subbed.items;
    if (allCards.length >= 3) {
      sections.push({
        id: 'featured',
        title: 'مميز (Featured)',
        style: 'hero',
        items: allCards.slice(0, 6),
        viewAll: { mode: 'feed', feedId: 'subbed' },
      });
    }

    const dubbedCards = dubbed.items;
    if (dubbedCards.length) {
      sections.push({
        id: 'dubbed',
        title: 'أنمي مدبلج',
        style: 'poster',
        items: dubbedCards.slice(0, 24),
        viewAll: { mode: 'feed', feedId: 'dubbed' },
      });
    }

    const movieCards = movies.items;
    if (movieCards.length) {
      sections.push({
        id: 'movies',
        title: 'أفلام الأنمي',
        style: 'poster',
        items: movieCards.slice(0, 24),
        viewAll: { mode: 'feed', feedId: 'movies' },
      });
    }

    const subbedCards = subbed.items;
    if (subbedCards.length) {
      sections.push({
        id: 'subbed',
        title: 'مواسم الأنمي المترجم',
        style: 'poster',
        items: subbedCards.slice(0, 24),
        viewAll: { mode: 'feed', feedId: 'subbed' },
      });
    }

    return { sections: sections.slice(0, 6) };
  }

  async function discoveryFeed(feedId, page) {
    const pageNumber = Math.max(1, Number(page) || 1);
    const paths = {
      dubbed: '/seriesDubbed/',
      subbed: '/series/',
      movies: '/anime/',
      featured: '/series/',
      latest: '/series/',
    };
    const base = paths[String(feedId || '').toLowerCase()] || '/seriesDubbed/';
    const url = pageNumber > 1
      ? SITE + base.replace(/\/$/, '') + '/page/' + pageNumber + '/'
      : SITE + base;
    const res = await requestText(url);
    if (!res.ok) throw new Error('Shahiid: discovery feed request failed (HTTP ' + res.status + ')');
    if (looksLikeBlockPage(res.text)) throw new Error('Shahiid: discovery returned a block page');
    const items = parsePosterCards(res.text, true).slice(0, 30);
    const hasMore = new RegExp('/page/' + (pageNumber + 1) + '/', 'i').test(res.text);
    return { items: items, page: pageNumber, hasMore: hasMore };
  }

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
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
