(function () {
  'use strict';
  // The site rotates its numbered host (…19 → …20 → …21) and 302s the old ones to the current one.
  // That redirect is fatal for session cookies: the client stores the token under the host it
  // actually reached, so a request that enters on the stale host and lands on the live one arrives
  // without its `yg_token` and gets the token-stub again (the module then reads "no playable
  // stream" / empty search). Address the current host directly and keep one bounded fallback.
  // Current host first; this list seeds the one-time redirect resolution below and doubles as the
  // bounded fallback when a host answers but serves a broken page.
  // 2026-11-15: the chain had grown to 23 → 25 → 26 → 27 → 28, one hop longer than the old 4-hop
  // budget, so resolution silently gave up, every request entered on a stale host and lost its
  // yg_token ("Catalogue session could not be started."). The resolver now follows a long chain
  // and, if every seed is dead, probes the next numbered hosts above the highest one it knows.
  // 2026-12-04: chain is now 27/28 -> 29 -> 30 (cookie-token interstitial, handled by startSession).
  // 2026-12-19: 30/31 -> 32 (33 serves the same site). Requests used to be built on the seed host
  // before resolution ran, so the token cookie landed on 32 while the request went to 30, and a
  // failed fallback then pinned an old seed for the whole session. Requests are now always
  // rewritten to the resolved host, a host is only adopted after its token endpoint answers, and
  // discovery is bounded in time (parallel probes, overall budget) so a dead host cannot stall
  // search past the app's call timeout.
  // 2027-01-01: megakino34.com is the live host and answers the yg_token session.
  const SITE_HOSTS = ['https://megakino34.com', 'https://megakino33.com', 'https://megakino32.com', 'https://megakino30.com', 'https://megakino31.com'];
  const MAX_REDIRECT_HOPS = 12;
  const FORWARD_PROBES = 6;
  const PROBE_BATCH = 3;
  const PROBE_BUDGET_MS = 7000;
  const RESOLVE_BUDGET_MS = 18000;
  const RESOLVE_RETRY_MS = 60000;
  const HOSTER_BUDGET_MS = 10000;
  const HOSTER_GRACE_MS = 1500;
  const UNRESOLVED_PAGE_BUDGET_MS = 8000;
  let SITE = SITE_HOSTS[0];
  let siteResolved = false;
  let resolvedAt = 0;
  let resolving = null;
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  let cookie = '';
  let sessionPromise = null;
  const pages = new Map();

  function text(s) {
    return String(s || '').replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<[^>]*>/g, ' ')
      .replace(/&#(x[\da-f]+|\d+);/gi, function (_, n) {
        const v = n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : Number(n);
        return v > 0 && v <= 0x10ffff ? String.fromCodePoint(v) : '';
      }).replace(/&(amp|quot|apos|nbsp|lt|gt|auml|ouml|uuml|Auml|Ouml|Uuml|szlig);/g, function (_, n) {
        return { amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>', auml: '\u00e4',
          ouml: '\u00f6', uuml: '\u00fc', Auml: '\u00c4', Ouml: '\u00d6', Uuml: '\u00dc', szlig: '\u00df' }[n];
      }).replace(/\s+/g, ' ').trim();
  }
  function attr(tag, name) {
    const m = String(tag).match(new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(["\'])([\\s\\S]*?)\\1', 'i'));
    return m ? text(m[2]) : '';
  }
  function absolute(value, base) {
    const v = String(value || '').trim().replace(/&amp;/g, '&');
    if (/^https:\/\//i.test(v)) return v;
    if (/^\/\//.test(v)) return 'https:' + v;
    if (/^[a-z][a-z\d+.-]*:/i.test(v)) return '';
    const root = (base || SITE).match(/^https:\/\/[^/]+/i);
    if (!root) return '';
    if (v[0] === '/') return root[0] + v;
    return (base || SITE + '/').replace(/[?#].*$/, '').replace(/[^/]*$/, '') + v;
  }
  function origin(url) { return (String(url).match(/^https:\/\/[^/]+/) || [''])[0]; }
  function publicHttps(url) {
    const m = String(url).match(/^https:\/\/([a-z\d.-]+)(?::443)?(?:\/|$)/i);
    return !!m && !/(?:^|\.)(localhost|local|internal)$/i.test(m[1]) && !/^\d+(?:\.\d+){3}$/.test(m[1]);
  }
  function siteUrl(value) {
    const u = absolute(String(value || '').split('#')[0].replace(/^https:\/\/megakino\d+\.com(?=\/)/i, SITE), SITE + '/');
    if (!u.startsWith(SITE + '/') || !/\/[^/?]+\/\d+-[^/?]+\.html$/.test(u)) throw new Error('Invalid MegaKino title link.');
    return u;
  }
  function header(headers, name) {
    const key = Object.keys(headers || {}).find(function (k) { return k.toLowerCase() === name.toLowerCase(); });
    const value = key ? headers[key] : '';
    return Array.isArray(value) ? value.join(', ') : String(value || '');
  }
  // Bounded wait. The app's fetchv2 ignores per-request timeouts (native deadline ~25 s) and its JS
  // engine has setTimeout but no clearTimeout, so the timer is simply left to fire harmlessly.
  function withBudget(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      let done = false;
      setTimeout(function () { if (!done) { done = true; reject(new Error(label || 'Timed out.')); } }, ms);
      Promise.resolve(promise).then(function (v) { if (!done) { done = true; resolve(v); } },
        function (e) { if (!done) { done = true; reject(e); } });
    });
  }
  async function request(url, headers, method, body) {
    if (!publicHttps(url)) throw new Error('Invalid source address.');
    const r = await fetchv2(url, Object.assign({ 'User-Agent': UA, Accept: '*/*' }, headers || {}), method || 'GET', body || null, { timeoutMs: 15000 });
    if (!r || r.status < 200 || r.status >= 300 || r.bodyDropped) throw new Error('Source unavailable. Please try again later.');
    const s = typeof r.body === 'string' ? r.body : typeof r.text === 'function' ? await r.text() : '';
    if (s.length > 3000000) throw new Error('Source response too large.');
    return { body: s, headers: r.headers || {} };
  }
  function tokenCookies(headers) {
    return header(headers, 'set-cookie').split(/,(?=\s*[^;,=\s]+=)/).map(function (c) { return c.trim().split(';')[0]; })
      .filter(function (c) { return /^[^=\s]+=/.test(c); });
  }
  let cookieHost = '';
  async function startSession() {
    if (!sessionPromise) sessionPromise = (async function () {
      const host = SITE;
      const r = await request(host + '/index.php?yg=token', { Referer: host + '/' });
      cookie = tokenCookies(r.headers).join('; ');
      cookieHost = host;
    })().finally(function () { sessionPromise = null; });
    await sessionPromise;
  }
  function mkOrigin(value) {
    const m = String(value || '').match(/^https:\/\/megakino\d+\.com/i);
    return m ? m[0].toLowerCase() : '';
  }
  function onSite(url) { return String(url).replace(/^https:\/\/megakino\d+\.com/i, SITE); }
  function pathKey(url) { return String(url).replace(/^https:\/\/megakino\d+\.com/i, ''); }
  // The family rotates its numbered host and 301s the old ones (…19 → …20 → …21 → …23). That
  // redirect is fatal for the session: the yg_token cookie lands on the host that actually
  // answered, so a later request entering on a stale host arrives without it and reads as an empty
  // page. Resolve the redirect once per session and address the live host directly.
  // Follows one host's redirect chain; returns the live origin or ''.
  async function followChain(start, visited) {
    let current = start;
    for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
      if (visited[current]) return '';
      visited[current] = true;
      let r;
      try {
        r = await fetchv2(current + '/', { 'User-Agent': UA, Accept: '*/*' }, 'GET', null,
          { followRedirects: false, timeoutMs: 15000 });
      } catch (_) { return ''; }
      if (!r) return '';
      if (r.status >= 300 && r.status < 400) {
        const loc = header(r.headers, 'location');
        const dest = mkOrigin(loc) || mkOrigin(absolute(loc, current + '/'));
        if (!dest || dest === current) return '';
        current = dest;
        continue;
      }
      return r.status >= 200 && r.status < 300 ? current : '';
    }
    return '';
  }
  // A numbered host only counts as the catalogue when its own token endpoint issues a yg_token
  // (a parked or unrelated domain answering 200 on "/" is not adopted).
  async function confirmHost(origin) {
    const r = await fetchv2(origin + '/index.php?yg=token', { 'User-Agent': UA, Accept: '*/*', Referer: origin + '/' }, 'GET', null,
      { followRedirects: false, timeoutMs: 15000 });
    if (!r || r.status < 200 || r.status >= 300) return '';
    const cookies = tokenCookies(r.headers);
    if (!cookies.some(function (c) { return /^yg_token=/i.test(c); })) return '';
    return cookies.join('; ');
  }
  async function probeHost(start, visited) {
    const live = await followChain(start, visited);
    if (!live) return null;
    const token = await confirmHost(live);
    return token ? { origin: live, cookie: token } : null;
  }
  // Probes a few hosts at once and returns the first confirmed one in list order.
  async function probeBatch(list, visited, deadline) {
    const left = deadline - Date.now();
    if (left <= 0 || !list.length) return null;
    const results = await Promise.all(list.map(function (h) {
      return withBudget(probeHost(h, visited), Math.min(PROBE_BUDGET_MS, left), 'probe').then(function (v) { return v; }, function () { return null; });
    }));
    return results.find(Boolean) || null;
  }
  function hostNumber(h) { return Number((String(h).match(/megakino(\d+)\.com/i) || [])[1]) || 0; }
  async function discoverSite() {
    const deadline = Date.now() + RESOLVE_BUDGET_MS;
    const visited = Object.create(null);
    const seeds = [SITE].concat(SITE_HOSTS.filter(function (h) { return h !== SITE; }));
    for (let i = 0; i < seeds.length; i += PROBE_BATCH) {
      const hit = await probeBatch(seeds.slice(i, i + PROBE_BATCH), visited, deadline);
      if (hit) return hit;
    }
    // Every seed is dead or loops: the family moved on without a redirect. Try the next numbers
    // above the highest one known (bounded count and time; never an open-ended scan).
    const top = Math.max.apply(null, seeds.map(hostNumber).concat(Object.keys(visited).map(hostNumber)));
    const forward = [];
    for (let n = top + 1; n <= top + FORWARD_PROBES; n++) forward.push('https://megakino' + n + '.com');
    for (let i = 0; i < forward.length; i += PROBE_BATCH) {
      const hit = await probeBatch(forward.slice(i, i + PROBE_BATCH), visited, deadline);
      if (hit) return hit;
    }
    return null;
  }
  async function resolveSite(force) {
    if (!force && siteResolved) return;
    if (!force && !siteResolved && resolvedAt && Date.now() - resolvedAt < RESOLVE_RETRY_MS) return;
    if (!resolving) resolving = (async function () {
      const hit = await discoverSite();
      resolvedAt = Date.now();
      if (hit) {
        SITE = hit.origin; cookie = hit.cookie; cookieHost = hit.origin; siteResolved = true;
      } else {
        // Keep the current address; retry discovery after a short pause instead of pinning a seed.
        siteResolved = false;
      }
    })().finally(function () { resolving = null; });
    await resolving;
  }
  async function fetchPage(url, body) {
    for (let i = 0; i < 2; i++) {
      const target = onSite(url);
      if (cookieHost !== SITE) { cookie = ''; cookieHost = SITE; }
      const h = { Referer: SITE + '/', 'Accept-Language': 'de-DE,de;q=0.9' };
      if (cookie) h.Cookie = cookie;
      if (body) h['Content-Type'] = 'application/x-www-form-urlencoded';
      const r = await request(target, h, body ? 'POST' : 'GET', body);
      if (/index\.php\?yg=token/.test(r.body) && !/<h1|class="poster/.test(r.body)) { await startSession(); continue; }
      if (!/<html[\s>]/i.test(r.body)) throw new Error('Unexpected catalogue response.');
      return r.body;
    }
    throw new Error('Catalogue session could not be started.');
  }
  async function page(url, body) {
    const key = pathKey(url);
    const cached = pages.get(key);
    if (!body && cached && Date.now() - cached.at < 120000) return cached.html;
    await resolveSite();
    let html;
    try {
      // Unconfirmed host (discovery failed): cap the wait so the call still ends inside the app's
      // 30 s timeout with a clear error instead of a generic timeout.
      html = siteResolved ? await fetchPage(url, body) : await withBudget(fetchPage(url, body), UNRESOLVED_PAGE_BUDGET_MS, 'Source unavailable. Please try again later.');
    } catch (first) {
      // A host that was working stopped mid-session: rediscover once, then retry on whatever is
      // live. If discovery already failed this round, fail fast instead of probing again.
      if (!siteResolved) throw first;
      await resolveSite(true);
      if (!siteResolved) throw first;
      html = await fetchPage(url, body);
    }
    if (!body) {
      if (pages.size >= 24) pages.delete(pages.keys().next().value);
      pages.set(key, { html: html, at: Date.now() });
    }
    return html;
  }
  function catalogue(html, kind) {
    const out = [], seen = new Set();
    const re = /<a\b([^>]*\bclass=["'][^"']*\b(?:poster|top)\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html))) {
      if (kind && !new RegExp('(?:^|\\s)' + kind + '(?:\\s|$)').test(attr(m[1], 'class'))) continue;
      const url = absolute(attr(m[1], 'href').replace(/^https:\/\/megakino\d+\.com(?=\/)/i, SITE), SITE + '/');
      if (!url.startsWith(SITE + '/') || !/\/\d+-[^/?]+\.html$/.test(url) || seen.has(url)) continue;
      const img = (m[2].match(/<img\b[^>]*>/i) || [''])[0];
      const title = attr(img, 'alt') || text((m[2].match(/<(?:h3|div)[^>]*class="(?:poster|top)__title[^>]*>([\s\S]*?)<\//i) || [])[1]);
      if (!title) continue;
      seen.add(url);
      out.push({ title: title, id: url, href: url, image: absolute(attr(img, 'data-src') || attr(img, 'src'), SITE + '/') });
    }
    return out.slice(0, 40);
  }
  // The site returns search hits in no useful order: exact title first, then starts-with, then contains.
  function rankByTitle(items, q) {
    const key = function (v) { return String(v).toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ').trim(); };
    const want = key(q);
    const score = function (x) { const t = key(x.title); return t === want ? 0 : t.startsWith(want + ' ') ? 1 : (' ' + t + ' ').includes(' ' + want + ' ') ? 2 : 3; };
    return items.map(function (x, i) { return { x: x, i: i, s: score(x) }; })
      .sort(function (a, b) { return a.s - b.s || a.i - b.i; }).map(function (r) { return r.x; });
  }
  async function searchResults(query, pageNumber) {
    const q = String(query || '').trim().slice(0, 180);
    const n = Math.max(1, Math.min(10000, Math.floor(Number(pageNumber) || 1)));
    // Search must be an HTTP GET. The site's search form still posts `do=search&subaction=search`,
    // but that POST response no longer contains any result items (verified 2026-09-26: zero poster
    // anchors over several queries, while the identical query parameters as a GET return the full
    // 20-item result page). The dead POST is why the in-app search bar showed nothing even though
    // the catalogue stayed healthy. Pagination is an offset: the template pages by 20 items.
    if (!q) return catalogue(await page(SITE + (n > 1 ? '/page/' + n + '/' : '/')));
    return rankByTitle(catalogue(await page(SITE + '/index.php?do=search&subaction=search&story=' + encodeURIComponent(q) + (n > 1 ? '&search_start=' + ((n - 1) * 20) : ''))), q);
  }
  async function discoveryFeed(feedId, pageNumber) {
    const n = Math.max(1, Math.min(10000, Math.floor(Number(pageNumber) || 1)));
    const root = feedId === 'latest-series' ? '/serials/' : feedId === 'latest-films' ? '/films/' : '/';
    const html = await page(SITE + root + (n > 1 ? 'page/' + n + '/' : ''));
    return { items: catalogue(html, 'poster'), page: n,
      hasMore: html.includes('/page/' + (n + 1) + '/') };
  }
  async function discoveryHome() {
    const html = await page(SITE + '/');
    const featured = catalogue(html, 'top').slice(0, 8);
    const used = new Set(featured.map(function (x) { return x.id; }));
    const latest = catalogue(html, 'poster').filter(function (x) { return !used.has(x.id); });
    const sections = [
      { id: 'featured', title: 'Featured on MegaKino', style: 'hero', items: featured },
      { id: 'latest-films', title: 'Latest films', style: 'poster', items: latest.filter(function (x) { return x.id.includes('/films/'); }) },
      { id: 'latest-series', title: 'Latest series', style: 'poster', items: latest.filter(function (x) { return x.id.includes('/serials/'); }) }
    ];
    // The homepage can contain only films; use the site's actual series category.
    if (!sections[2].items.length) {
      try { sections[2].items = catalogue(await page(SITE + '/serials/'), 'poster').filter(function (x) { return !used.has(x.id); }); } catch (_) {}
    }
    return { sections: sections.filter(function (s) { return s.items.length; }).map(function (s) {
      s.viewAll = {mode: 'feed', feedId: s.id}; return s;
    }) };
  }
  async function extractDetails(id) {
    const url = siteUrl(id), html = await page(url);
    const title = text((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]);
    if (!title) throw new Error('Title is no longer available.');
    const poster = (html.match(/<img\b[^>]*itemprop="image"[^>]*>/i) || [''])[0];
    return { title: title, url: url, image: absolute(attr(poster, 'data-src') || attr(poster, 'src'), SITE + '/'),
      description: text((html.match(/<div[^>]*itemprop="description"[^>]*>([\s\S]*?)<\/div>/i) || [])[1]) };
  }
  function episodeGroups(html) {
    const out = []; let m;
    const re = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
    while ((m = re.exec(html))) {
      const id = attr(m[1], 'id');
      if (!/^ep\d+$/i.test(id)) continue;
      const hosts = []; let o; const options = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
      while ((o = options.exec(m[2]))) { const u = attr(o[1], 'value'); if (isHost(u)) hosts.push(u); }
      if (hosts.length) out.push({ number: Number(id.slice(2)), hosts: hosts });
    }
    return out.sort(function (a, b) { return a.number - b.number; });
  }
  function isHost(url) { return /^https:\/\/(?:voe\.sx\/e\/[a-z\d]+|watch\.gxplayer\.xyz\/watch\?v=[a-z\d]+)(?:[&#]|$)/i.test(url); }
  function movieHosts(html) {
    const section = html.split('pmovie__player tabs-block')[1];
    if (!section) return [];
    const out = []; let m; const re = /<iframe\b[^>]*>/gi;
    while ((m = re.exec(section.split('pmovie__player-bottom')[0]))) {
      const u = attr(m[0], 'data-src') || attr(m[0], 'src');
      if (isHost(u) && !out.includes(u)) out.push(u);
    }
    return out;
  }
  async function extractEpisodes(id) {
    const url = siteUrl(id), html = await page(url), groups = episodeGroups(html);
    const title = text((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]);
    const season = Number((title.match(/(?:Staffel\s*(\d+)|(\d+)\.?\s*Staffel)/i) || []).slice(1).find(Boolean)) || 1;
    if (groups.length) return groups.map(function (g) { return { number: g.number, title: 'Episode ' + g.number,
      season: season, href: url + '#ep=' + g.number, subAvailable: false, dubAvailable: true }; });
    if (!movieHosts(html).length) return [];
    return [{ number: 1, title: title || 'Film', href: url + '#movie', subAvailable: false, dubAvailable: true }];
  }
  function b64(value) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', input = String(value).replace(/\s/g, '');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(input) || input.length % 4 === 1) throw new Error('Unsupported player configuration.');
    let bits = 0, buffer = 0, out = '';
    for (let i = 0; i < input.length && input[i] !== '='; i++) {
      buffer = (buffer << 6) | chars.indexOf(input[i]); bits += 6;
      if (bits >= 8) { bits -= 8; out += String.fromCharCode((buffer >> bits) & 255); }
    }
    return out;
  }
  function voeConfig(html, expectedId) {
    // Decode the site's data envelope only. Never execute downloaded scripts.
    const scripts = /<script\b[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = scripts.exec(html))) {
      try {
        const arr = JSON.parse(m[1]);
        if (!Array.isArray(arr) || typeof arr[0] !== 'string' || arr[0].length > 200000) continue;
        let s = arr[0].replace(/[a-zA-Z]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() <= 'm' ? 13 : -13)); });
        s = s.replace(/@\$|\^\^|~@|%\?|\*~|!!|#&|_/g, '');
        s = b64(s).split('').map(function (c) { return String.fromCharCode(c.charCodeAt(0) - 3); }).reverse().join('');
        const data = JSON.parse(b64(s));
        if (data.file_code === expectedId && publicHttps(data.source) && !/test-videos|big.?buck.?bunny/i.test(data.source)) return data;
      } catch (_) { /* Other JSON blocks are not player configuration. */ }
    }
    throw new Error('VOE player format unavailable.');
  }
  async function resolveVoe(embed) {
    const id = (embed.match(/\/e\/([a-z\d]+)/i) || [])[1];
    let target = embed, r = await request(target, { Referer: SITE + '/' });
    const redirect = r.body.match(/window\.location\.href\s*=\s*['"](https:\/\/[^'"\s]+)['"]/);
    if (redirect) {
      target = redirect[1];
      if (!publicHttps(target) || target.split('?')[0].split('/').pop() !== id) throw new Error('Unexpected VOE redirect.');
      r = await request(target, { Referer: embed });
    }
    const config = voeConfig(r.body, id);
    const headers = { Referer: origin(target) + '/', Origin: origin(target), 'User-Agent': UA };
    const tracks = Array.isArray(config.captions) ? config.captions.filter(function (c) { return c && publicHttps(c.file); }).map(function (c) {
      return { url: c.file, label: text(c.label || c.language || 'Subtitles'), language: c.language || '', headers: headers };
    }) : [];
    return { url: config.source, headers: headers, subtitles: tracks, provider: 'VOE' };
  }
  async function resolveGX(embed) {
    const r = await request(embed, { Referer: SITE + '/' });
    const m = r.body.match(/var\s+video\s*=\s*(\{[^\n]*?\});/);
    if (!m) throw new Error('GXPlayer configuration unavailable.');
    const v = JSON.parse(m[1]), slug = (embed.match(/[?&]v=([a-z\d]+)/i) || [])[1];
    if (v.slug !== slug || !/^\d+$/.test(v.uid) || !/^\d+$/.test(v.id) || !/^[a-f\d]{32}$/i.test(v.md5) || !/^\d+$/.test(v.status)) throw new Error('Invalid GXPlayer video identity.');
    const root = origin(embed);
    return { url: root + '/m3u8/' + v.uid + '/' + v.md5 + '/master.txt?s=1&id=' + v.id + '&cache=' + v.status,
      headers: { Referer: root + '/', Origin: root, 'User-Agent': UA }, subtitles: [], provider: 'GXPlayer' };
  }
  // The app's bridge hands binary bodies over as lossy UTF-8 text, so check what survives that:
  // error pages are text, media is not. MPEG-TS starts with 'G' (0x47); fMP4 carries box names.
  function looksLikeErrorPage(s) {
    const head = String(s).slice(0, 600);
    if (/^\s*(?:<|\{|\[)/.test(head)) return true;
    if (/<(?:html|body|br|b|head|title|div|p)[\s>\/]|<\?php|Fatal error|Warning:|Parse error|Not Found|Forbidden|Access denied/i.test(head)) return true;
    let printable = 0;
    for (let i = 0; i < head.length; i++) { const c = head.charCodeAt(i); if ((c >= 32 && c < 127) || c === 9 || c === 10 || c === 13) printable++; }
    return head.length >= 32 && printable / head.length > 0.95;
  }
  async function checkMedia(url, headers) {
    if (!url || !publicHttps(url)) throw new Error('Invalid video segments.');
    const r = await fetchv2(url, Object.assign({ Accept: '*/*' }, headers || {}, { Range: 'bytes=0-2047' }), 'GET', null, { timeoutMs: 15000 });
    if (!r || r.status < 200 || r.status >= 300) throw new Error('Video segment unavailable.');
    // A body too large for the bridge is a big binary file, not a short error page.
    if (r.bodyDropped) return;
    let s = typeof r.body === 'string' ? r.body : '';
    if (!s && typeof r.text === 'function') { try { s = await r.text(); } catch (_) { return; } }
    if (!s || s.length < 188) throw new Error('Video segment empty.');
    const type = header(r.headers, 'content-type').toLowerCase();
    if (/text\/html|application\/json/.test(type) && looksLikeErrorPage(s)) throw new Error('Video segment is an error page.');
    if (s[0] === 'G' || /ftyp|styp|moof|sidx|ID3/.test(s.slice(0, 64))) return;
    if (looksLikeErrorPage(s)) throw new Error('Video segment is an error page.');
  }
  async function verifyHls(candidate) {
    const master = (await request(candidate.url, candidate.headers)).body.trim();
    if (!master.startsWith('#EXTM3U')) throw new Error('Host did not return video.');
    const lines = master.split(/\r?\n/), variants = [];
    candidate.qualities = [];
    let maxHeight = 0;
    for (const line of lines) {
      if (!/^#EXT-X-MEDIA:/.test(line) || !/TYPE=SUBTITLES(?:,|$)/.test(line)) continue;
      const uri = (line.match(/URI="([^"]+)"/) || [])[1];
      const url = uri && absolute(uri, candidate.url);
      // Do not send a subtitle playlist to a player expecting a VTT/SRT file.
      if (!url || !publicHttps(url) || !/\.(?:vtt|srt)(?:[?#]|$)/i.test(url)) continue;
      if (!candidate.subtitles.some(function (s) { return s.url === url; })) candidate.subtitles.push({
        url: url, label: (line.match(/NAME="([^"]+)"/) || [])[1] || 'Subtitles',
        language: (line.match(/LANGUAGE="([^"]+)"/) || [])[1] || '', headers: candidate.headers
      });
    }
    for (let i = 0; i < lines.length - 1; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF:')) {
        const next = lines.slice(i + 1).find(function (s) { return s.trim() && s[0] !== '#'; });
        if (next) {
          const url = absolute(next.trim(), candidate.url);
          variants.push(url);
          const height = (lines[i].match(/RESOLUTION=\d+x(\d+)/i) || [])[1];
          if (Number(height) > maxHeight) maxHeight = Number(height);
          const bandwidth = (lines[i].match(/BANDWIDTH=(\d+)/i) || [])[1];
          candidate.qualities.push({label: height ? height + 'p' : bandwidth ? Math.round(Number(bandwidth) / 1000) + ' kbps' : 'Variant ' + variants.length,
            url: url, headers: candidate.headers});
        }
      }
    }
    // When the sound is a separate track, each quality link is picture only. Offer just the
    // master ("Auto"), which carries both, so nothing can play silently.
    // A master with separate audio must be played through the master URL, not a video-only variant.
    const separateAudio = /#EXT-X-MEDIA:[^\r\n]*TYPE=AUDIO[^\r\n]*URI=/.test(master);
    if (separateAudio) candidate.qualities = [];
    candidate.label = maxHeight ? maxHeight + 'p' : 'Auto';
    candidate.height = maxHeight || 0;
    const mediaUrl = variants[0] || candidate.url;
    const media = variants.length ? (await request(mediaUrl, candidate.headers)).body.trim() : master;
    if (!media.startsWith('#EXTM3U') || !/#EXTINF:/.test(media)) throw new Error('Empty video playlist.');
    const segments = media.split(/\r?\n/).filter(function (s) { return s.trim() && s[0] !== '#'; });
    if (!segments.length || segments.some(function (s) { return /\.(?:jpg|jpeg|png|webp)(?:[?#]|$)/i.test(s); })) throw new Error('Invalid video segments.');
    // A playlist can be fine while the file behind it is broken (one GX file serves a PHP error
    // page as segment 0). Fetch the start of the first media segment and require media bytes,
    // so a broken host falls through to the next one.
    await checkMedia(absolute(segments[0].trim(), mediaUrl), candidate.headers);
    // GX's .txt master is not detected consistently. Use its verified media
    // playlist only when no separate audio group would be lost.
    if (candidate.provider === 'GXPlayer' && variants.length && !/#EXT-X-MEDIA:.*TYPE=AUDIO/.test(master)) {
      candidate.url = mediaUrl;
    }
    return candidate;
  }
  async function extractStreamUrl(href, lang) {
    // Everything here is German dub. The TV app asks for SUB by default, so answer with the
    // German video either way; every result below says lang 'dub', never SUB.
    const url = siteUrl(href), html = await page(url), groups = episodeGroups(html);
    const ep = String(href).match(/#ep=(\d+)$/);
    let hosts;
    if (groups.length) {
      const g = ep && groups.find(function (v) { return v.number === Number(ep[1]); });
      if (!g) throw new Error('Episode not found.');
      hosts = g.hosts;
    } else hosts = movieHosts(html);
    // Prefer standard .m3u8 delivery; GX uses a .txt master which some players misdetect.
    hosts = hosts.slice().sort(function (a, b) { return Number(b.includes('voe.sx')) - Number(a.includes('voe.sx')); });
    // Hosts are tried in parallel, each with its own time budget: one hanging host used to cost
    // 30-45 s before the next was tried. The result keeps the preference order (VOE first).
    const list = [...new Set(hosts)].slice(0, 3);
    const results = new Array(list.length);
    await new Promise(function (resolve) {
      let pending = list.length, graceStarted = false;
      if (!pending) { resolve(); return; }
      list.forEach(function (host, index) {
        const job = (async function () { return verifyHls(host.includes('gxplayer') ? await resolveGX(host) : await resolveVoe(host)); })();
        withBudget(job, HOSTER_BUDGET_MS, 'Host timed out.').then(function (c) { results[index] = c; }, function () {
          console.log('[MegaKino] Source unavailable; trying the next listed host.');
        }).then(function () {
          pending--;
          if (!pending) { resolve(); return; }
          // Once a host works, give the others a short grace period instead of their full budget.
          if (results[index] && !graceStarted) { graceStarted = true; setTimeout(resolve, HOSTER_GRACE_MS); }
        });
      });
    });
    const candidates = [];
    for (const c of results) {
      if (c && !candidates.some(function (s) { return s.url === c.url; })) candidates.push(c);
    }
    if (!candidates.length) throw new Error('No working video source for this title. Please try again later.');
    const primary = candidates[0];
    const servers = candidates.map(function (c) { return {name: c.provider, url: c.url,
      headers: c.headers, subtitles: c.subtitles, qualities: c.qualities, lang: 'dub',
      label: c.label || 'Auto', height: c.height || 0, streamType: 'hls'}; });
    const primaryLabel = primary.label || 'Auto';
    const qualities = [{label: primaryLabel, url: primary.url, headers: primary.headers, height: primary.height || 0}].concat(primary.qualities);
    return {url: primary.url, server: primary.provider, lang: 'dub',
      streams: ['Deutsch dub ' + primaryLabel + ' - ' + primary.provider, primary.url], servers: servers,
      qualities: qualities, quality: primaryLabel, defaultQuality: primaryLabel,
      headers: primary.headers, subtitles: primary.subtitles, streamType: 'hls'};
  }
  globalThis.searchResults = searchResults;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;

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
