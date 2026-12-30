// Bundled into each module. No remote code or new runtime APIs.
globalThis.__trioMedia = (() => {
  const parked = Object.create(null);
  function absolute(value, base) {
    if (/^https?:\/\//i.test(value)) return value;
    if (value.indexOf('//') === 0) return 'https:' + value;
    const origin = (base.match(/^https?:\/\/[^/]+/i) || [''])[0];
    if (value[0] === '/') return origin + value;
    const joined=base.split('?')[0].replace(/[^/]*$/, '')+value;
    const suffix=joined.slice(origin.length), parts=suffix.split('/'), clean=[];
    for(const part of parts){if(part==='..')clean.pop();else if(part!=='.')clean.push(part);}
    return origin+clean.join('/');
  }
  async function get(url, headers, deadline, range) {
    for (let hop=0;hop<5;hop++) {
      const host=(url.match(/^https?:\/\/([^/]+)/i)||[])[1];
      if (!host || Date.now() >= deadline || parked[host] > Date.now()) return null;
      const h=Object.assign({},headers,range ? {Range:'bytes=0-1023'} : {});
      let timer;
      let r=await Promise.race([
        fetchv2(url,h,'GET',null,{followRedirects:false,maxBytesHint:range?2048:1048576}),
        new Promise(resolve=>{timer=setTimeout(()=>resolve(null),Math.max(1,deadline-Date.now()));})
      ]).finally(()=>{if(typeof clearTimeout==='function') clearTimeout(timer);});
      if (!r) return null;
      const status=Number(r.status), rh=r.headers||{};
      if (status===429 || status===403) {parked[host]=Date.now()+900000;return null;}
      const loc=rh.location||rh.Location;
      if (status>=300 && status<400 && loc) {url=absolute(loc,url);continue;}
      if (!(status>=200 && status<300)) return null;
      // The shipped bridge deliberately returns no body for manual redirects.
      // Once the final URL is known, read the playlist through the text bridge.
      if (!range && !r.body && Date.now()<deadline) {
        let bodyTimer;
        r=await Promise.race([fetchv2(url,h,'GET',null,{followRedirects:true,maxBytesHint:1048576}),new Promise(resolve=>{bodyTimer=setTimeout(()=>resolve(null),Math.max(1,deadline-Date.now()));})]).finally(()=>{if(typeof clearTimeout==='function')clearTimeout(bodyTimer);});
        if (!r || Number(r.status)<200 || Number(r.status)>=300) return null;
      }
      let body=typeof r.body==='string'?r.body:'';
      if (!body && typeof r.text==='function') body=await r.text();
      console.log('[media-check] '+host+' status='+status+' type='+String(rh['content-type']||rh['Content-Type']||'')+' chars='+body.length);
      return {url,body:body||'',type:String(rh['content-type']||rh['Content-Type']||'')};
    }
    return null;
  }
  async function check(candidate, deadline) {
    const headers=candidate.headers||{};
    const hls=candidate.streamType==='hls'||/\.m3u8(?:[?#]|$)/i.test(candidate.url);
    const r=await get(candidate.url,headers,deadline,!hls);
    if (!r || /text\/html|image\//i.test(r.type) || /^\s*(?:<!doctype|<html)/i.test(r.body)) return null;
    if (!hls) {
      // Runtime text bridges may drop binary bodies; require media MIME there.
      if (!/video\/|application\/octet-stream/i.test(r.type) && !/ftyp/.test(r.body.slice(0,32))) return null;
      return Object.assign({},candidate,{url:r.url,streamType:'mp4',qualities:[{label:'Auto',url:r.url,headers}]});
    }
    if (!/^\s*#EXTM3U/.test(r.body)) return null;
    const variants=[];
    const re=/#EXT-X-STREAM-INF:([^\r\n]*)[\r\n]+([^#\r\n][^\r\n]*)/g;
    let m;
    while ((m=re.exec(r.body))) {
      const height=Number((m[1].match(/RESOLUTION=\d+x(\d+)/i)||[])[1])||0;
      variants.push({label:height?height+'p':'Auto',height,url:absolute(m[2].trim(),r.url),headers});
    }
    const checked=[];
    for (const v of variants.length?variants:[{label:'Auto',url:r.url,headers}]) {
      if (Date.now()>=deadline) break;
      const p=variants.length?await get(v.url,headers,deadline,false):r;
      if (!p || !/^\s*#EXTM3U/.test(p.body) || /\.(?:jpg|jpeg|png|webp)(?:[?#\s]|$)/i.test(p.body)) continue;
      const segment=p.body.split(/\r?\n/).map(x=>x.trim()).find(x=>x && x[0]!=='#');
      if (!segment || !/#EXTINF:/.test(p.body)) continue;
      const bytes=await get(absolute(segment,p.url),headers,deadline,true);
      if (!bytes || /image\/|text\/html/i.test(bytes.type) || /^\s*(?:<!doctype|<html)/i.test(bytes.body)) continue;
      if (!/video\/|application\/octet-stream/i.test(bytes.type) && bytes.body[0]!=='G' && !/styp|ftyp|moof/.test(bytes.body.slice(0,40))) continue;
      checked.push(Object.assign({},v,{url:p.url}));
    }
    if (!checked.length) return null;
    checked.sort((a,b)=>(b.height||0)-(a.height||0));
    // Preserve external audio groups by keeping their master as the default.
    const externalAudio=/#EXT-X-MEDIA:.*TYPE=AUDIO.*URI=/i.test(r.body);
    if (externalAudio) return Object.assign({},candidate,{url:r.url,streamType:'hls',qualities:[{label:'Auto',url:r.url,headers}]});
    return Object.assign({},candidate,{url:checked[0].url,streamType:'hls',qualities:checked});
  }
  function result(rows, lang) {
    const seen=Object.create(null);
    const servers=rows.filter(r=>{
      const key=r.url+JSON.stringify(r.headers||{})+JSON.stringify(r.subtitles||[]);
      if (seen[key]) return false; seen[key]=true; return true;
    }).map((r,i)=>Object.assign({},r,{id:'server-'+(i+1),name:r.name||'Server '+(i+1),lang,
      streams:r.qualities.flatMap(q=>[q.label,q.url]),subtitles:r.subtitles||[]}));
    if (!servers.length) return {streams:[],servers:[],subtitles:[],lang};
    const first=servers[0];
    return Object.assign({},first,{servers,streams:first.qualities.flatMap(q=>[q.label,q.url])});
  }
  return {absolute,get,check,result};
})();

(() => {
  'use strict';

  const MODULE_NAME = 'Aniworld';
  const SITE = 'https://aniworld.to';
  const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

  const LANG_KEYS = { dub: '1', sub: '2', deSub: '3' };
  const LANG_LABELS = { '1': 'Deutsch', '2': 'EN Subs', '3': 'DE Subs' };
  const HOSTER_PRIORITY = ['Vidmoly', 'Filemoon', 'VOE', 'Doodstream'];
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

  const streamCache = Object.create(null);
  const hostParked = Object.create(null);
  const anilistIdCache = Object.create(null);
  const HOST_COOLDOWN_MS = 10 * 60 * 1000;
  function hostOf(url) {
    return (String(url || '').match(/^https?:\/\/([^/]+)/i) || [])[1] || '';
  }
  function retryAfterMs(headers) {
    const raw = headerValue(headers, 'retry-after');
    const secs = Number(raw);
    if (Number.isFinite(secs) && secs > 0) return Math.min(secs * 1000, HOST_COOLDOWN_MS);
    return 0;
  }
  function parkHost(host, ms, why) {
    if (!host) return;
    const wait = Math.max(60000, Math.min(Number(ms) || HOST_COOLDOWN_MS, HOST_COOLDOWN_MS));
    hostParked[host] = Date.now() + wait;
    log('cooldown ' + host + ' ' + Math.round(wait / 1000) + 's' + (why ? ' (' + why + ')' : ''));
  }

  function log(message) {
    try {
      console.log('[' + MODULE_NAME + '] ' + String(message || ''));
    } catch (_) {}
  }

  function cleanText(value) {
    return String(value == null ? '' : value)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#0?39;|&apos;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&#8230;/gi, '...')
      .replace(/&auml;|&Auml;|&ouml;|&Ouml;|&uuml;|&Uuml;|&szlig;/gi, function (m) {
        return {
          '&auml;': '\u00e4',
          '&Auml;': '\u00c4',
          '&ouml;': '\u00f6',
          '&Ouml;': '\u00d6',
          '&uuml;': '\u00fc',
          '&Uuml;': '\u00dc',
          '&szlig;': '\u00df',
        }[m];
      })
      .replace(/\s+/g, ' ')
      .trim();
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function settleWithin(promise, timeoutMs, fallback) {
    const waitMs = Math.max(1, Number(timeoutMs) || 0);
    return Promise.race([promise, sleep(waitMs).then(() => fallback)]);
  }

  function toAbsolute(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.indexOf('//') === 0) return 'https:' + raw;
    if (raw.charAt(0) === '/') return SITE + raw;
    return SITE + '/' + raw;
  }

  // Accepts the current /anime/<slug> URLs and the pre-redesign /anime/stream/<slug>
  // URLs saved by 1.3.2 and older (the site 301s those to /anime/<slug>).
  function slugFromHref(input) {
    const m = String(input || '').match(/\/anime\/(?:stream\/)?([a-z0-9][a-z0-9-]*)(?=[\/?#"'\s]|$)/i);
    if (!m || !m[1]) return '';
    const slug = m[1].toLowerCase();
    if (slug === 'stream' || /^(?:staffel-\d+|episode-\d+|filme?|film-\d+)$/.test(slug)) return '';
    return slug;
  }

  function seriesUrl(slug) {
    return SITE + '/anime/' + slug;
  }

  // Episode href -> {slug, season, episode}. Legacy /filme/film-N links have no
  // reliable mapping in the new staffel-0 numbering and are reported as such.
  function parseEpisodeHref(input) {
    const raw = toAbsolute(String(input || '').trim());
    const m = raw.match(/^https:\/\/aniworld\.to\/anime\/(?:stream\/)?([a-z0-9][a-z0-9-]*)\/(?:staffel-(\d+)\/episode-(\d+)|filme\/film-(\d+))(?:[\/?#].*)?$/i);
    if (!m) return null;
    if (m[4]) return { slug: m[1].toLowerCase(), legacyFilm: Number(m[4]) };
    return { slug: m[1].toLowerCase(), season: Number(m[2]), episode: Number(m[3]) };
  }

  function channelImage(id) {
    return id ? SITE + '/media/images/channel/desktop/' + id + '?format=jpg' : '';
  }

  /* -------------------- HTTP -------------------- */

  async function readBody(res) {
    if (!res) return '';
    if (typeof res.body === 'string' && res.body.length) return res.body;
    if (typeof res.text === 'function') {
      try {
        const text = await res.text();
        if (typeof text === 'string' && text.length) return text;
      } catch (_) {}
    }
    if (typeof res.json === 'function') {
      try {
        return JSON.stringify(await res.json());
      } catch (_) {}
    }
    return '';
  }

  function headerValue(headers, name) {
    if (!headers) return '';
    const lower = String(name || '').toLowerCase();
    if (typeof headers.get === 'function') {
      try {
        const v = headers.get(name) || headers.get(lower);
        if (v) return v;
      } catch (_) {}
    }
    if (typeof headers === 'object') {
      const keys = Object.keys(headers);
      for (let i = 0; i < keys.length; i++) {
        if (keys[i].toLowerCase() === lower) return String(headers[keys[i]] || '');
      }
    }
    return '';
  }

  async function rawRequest(url, options) {
    const cfg = options || {};
    const host = hostOf(url);
    if (host && hostParked[host] > Date.now()) {
      log('skip parked host ' + host);
      return { ok: false, status: 0, body: '', headers: {}, url: url, parked: true };
    }
    const headers = Object.assign(
      {
        'User-Agent': USER_AGENT,
        Accept: cfg.accept || '*/*',
        'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
      },
      cfg.headers || {},
    );
    const method = cfg.method || 'GET';
    const body = cfg.body == null ? null : cfg.body;
    let res = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (typeof fetchv2 === 'function') {
          res = await fetchv2(url, headers, method, body, {followRedirects:cfg.followRedirects !== false});
        } else if (typeof fetch === 'function') {
          res = await fetch(url, { method: method, headers: headers, body: body });
        } else {
          throw new Error('No fetch available');
        }
      } catch (_) { res = null; }
      const status = Number((res && res.status) || 0);
      if (res && attempt === 0 && (status === 429 || status === 403 || status >= 500)) {
        await sleep(Math.min(retryAfterMs(res.headers) || 700, 4000));
        continue;
      }
      if (res && (status === 429 || status === 403 || status >= 500)) {
        if (/aniworld\.to$/i.test(host)) {
          // The catalogue site is the module's lifeline: per-URL failures (dead redirects,
          // transient CF rules) must never block the whole site. Keep attempting each fetch.
          log('site fetch failed HTTP ' + status + ' (not parked)');
        } else {
          parkHost(host, retryAfterMs(res.headers) || (/anilist/.test(host) ? 60000 : HOST_COOLDOWN_MS), 'HTTP ' + status);
        }
      }
      break;
    }
    const status = Number((res && res.status) || 0);
    const ok =
      res &&
      (res.ok === true ||
        res.ok === 1 ||
        (!status && res.ok !== false) ||
        (status >= 200 && status < 400));
    const text = await readBody(res);
    return { ok: !!ok, status: status, body: text || '', headers: (res && res.headers) || {}, url: url };
  }

  async function request(url, options) {
    return rawRequest(url, options || {});
  }

  async function followGet(url, options) {
    let current = url;
    let res = null;
    for (let i = 0; i < 6; i++) {
      res = await request(current, Object.assign({},options||{},{followRedirects:false}));
      const status = Number(res.status || 0);
      if (status >= 300 && status < 400) {
        const loc = headerValue(res.headers, 'location');
        if (loc) {
          current = globalThis.__trioMedia.absolute(loc, current);
          continue;
        }
      }
      if (!res.body && status>=200 && status<300) {
        res=await request(current,Object.assign({},options||{},{followRedirects:true}));
        res.url=current;
      }
      break;
    }
    return res;
  }

  /* -------------------- card / page parsers -------------------- */

  // Card markup varies per page (home shelves "v2-poster", catalogue/genre "show-card",
  // search "cover-card"). All of them link to /anime/<slug> and carry a
  // /media/images/channel/<size>/<id> poster, so cards are parsed generically: every
  // series link opens a window that runs until the next link to a different series.
  function parseSeriesCards(html) {
    const src = String(html || '');
    const out = [], seen = Object.create(null);
    const re = /href=["'](?:https:\/\/aniworld\.to)?\/anime\/([a-z0-9][a-z0-9-]*)\/?["']/gi;
    const hits = [];
    let m;
    while ((m = re.exec(src))) hits.push({ slug: m[1].toLowerCase(), at: m.index });
    for (let i = 0; i < hits.length; i++) {
      const slug = hits[i].slug;
      if (i > 0 && hits[i - 1].slug === slug) continue;
      if (slug === 'stream' || seen[slug]) continue;
      let end = src.length;
      for (let j = i + 1; j < hits.length; j++) {
        if (hits[j].slug !== slug) { end = hits[j].at; break; }
      }
      const win = src.slice(hits[i].at, Math.min(end, hits[i].at + 8000));
      const imgId = (win.match(/\/media\/images\/channel\/[a-z0-9-]+\/([A-Za-z0-9_-]+)\?/i) || [])[1] || '';
      if (!imgId) continue;
      const title =
        cleanText((win.match(/<img\b[^>]*\balt="([^"]+)"/i) || [])[1] || '') ||
        cleanText((win.match(/class="[^"]*(?:v2-poster__title|show-title)[^"]*"[^>]*\btitle="([^"]+)"/i) || [])[1] || '') ||
        cleanText((win.match(/<h6[^>]*>([\s\S]*?)<\/h6>/i) || [])[1] || '') ||
        cleanText((win.match(/class="[^"]*v2-poster__title[^"]*"[^>]*>([\s\S]*?)<\/span>/i) || [])[1] || '');
      if (!title) continue;
      seen[slug] = true;
      const href = seriesUrl(slug), image = channelImage(imgId);
      out.push({ id: href, href, title, image, poster: image, type: 'tv', mediaType: 'tv' });
    }
    return out;
  }

  // Home hero slides: overlay link + <h2> title; the art is a backdrop, so prefer the
  // channel poster of the same series elsewhere on the page when one exists.
  function parseHeroCards(html, posterBySlug) {
    const src = String(html || '');
    const out = [], seen = Object.create(null);
    const re = /<a\s+href="\/anime\/([a-z0-9][a-z0-9-]*)"\s+class="home-hero-overlay"[\s\S]*?<h2[^>]*>([\s\S]*?)<\/h2>/gi;
    let m, last = 0;
    while ((m = re.exec(src))) {
      const slug = m[1].toLowerCase(), title = cleanText(m[2]);
      const before = src.slice(last, m.index);
      last = m.index + m[0].length;
      if (!title || seen[slug]) continue;
      seen[slug] = true;
      const backdropPath = (before.match(/\/media\/images\/backdrop\/hero-desktop\/[A-Za-z0-9_-]+/g) || []).pop() || '';
      const backdrop = backdropPath ? SITE + backdropPath + '?format=jpg' : '';
      const image = posterBySlug[slug] || backdrop;
      if (!image) continue;
      const href = seriesUrl(slug);
      out.push({ id: href, href, title, image, poster: image, backdrop: backdrop || image, type: 'tv', mediaType: 'tv' });
    }
    return out;
  }

  function parseHomeSections(html) {
    const sections = [];
    const parts = String(html || '').split(/<h2[^>]*>/i);
    for (let i = 1; i < parts.length; i++) {
      const chunk = parts[i];
      const heading = cleanText((chunk.match(/^([\s\S]{0,120}?)<\/h2>/i) || [])[1] || '');
      if (!heading) continue;
      const rest = chunk.replace(/^[\s\S]{0,120}?<\/h2>/i, '');
      const items = parseSeriesCards(rest).slice(0, 30);
      if (!items.length) continue;
      sections.push({ heading: heading, items: items });
    }
    return sections;
  }

  function parseSeasonNumbers(html, slug) {
    const seasons = [];
    const seen = Object.create(null);
    const re = new RegExp('\\/anime\\/' + slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\/staffel-(\\d+)(?=["\x27?#\\s]|$)', 'g');
    let m;
    while ((m = re.exec(String(html || '')))) {
      const n = Number(m[1]);
      if (n >= 0 && !seen[n]) {
        seen[n] = true;
        seasons.push(n);
      }
    }
    return seasons.sort((a, b) => a - b);
  }

  // The bare series page renders one season's episode table (marked is-current).
  function currentSeason(html) {
    const tags = String(html || '').match(/<a\b[^>]*data-season-pill="\d+"[^>]*>/gi) || [];
    for (let i = 0; i < tags.length; i++) {
      if (/\bis-current\b/.test(tags[i])) return Number((tags[i].match(/data-season-pill="(\d+)"/) || [])[1]);
    }
    return -1;
  }

  function parseEpisodeRows(html, slug, season) {
    const out = [];
    const seen = Object.create(null);
    const rows = String(html || '').split(/<tr\b/i).slice(1);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i].split(/<\/tr>/i)[0];
      if (!/episode-row/.test(row.slice(0, 200))) continue;
      const match = row.match(/\/anime\/([a-z0-9-]+)\/staffel-(\d+)\/episode-(\d+)(?=["'?#\s]|$)/i);
      if (!match || match[1].toLowerCase() !== slug) continue;
      const s = Number(match[2]);
      const e = Number(match[3]);
      if (s !== season || !e || seen[e]) continue;
      seen[e] = true;
      const deTitle = cleanText((row.match(/<strong[^>]*episode-title-ger[^>]*>([\s\S]*?)<\/strong>/i) || [])[1] || '');
      const origTitle = cleanText((row.match(/<span[^>]*episode-title-eng[^>]*>([\s\S]*?)<\/span>/i) || [])[1] || '');
      const title =
        (deTitle ? (origTitle && origTitle !== deTitle ? deTitle + ' (' + origTitle + ')' : deTitle) : origTitle) ||
        'Episode ' + e;
      out.push({
        number: e,
        season: s,
        title: (s === 0 ? 'Film ' + e : 'S' + s + 'E' + e) + ' - ' + title,
        href: SITE + '/anime/' + slug + '/staffel-' + s + '/episode-' + e,
        subAvailable: /lang-chip--sub/.test(row),
        dubAvailable: /lang-chip--dub/.test(row),
      });
    }
    out.sort((a, b) => Number(a.number) - Number(b.number));
    return out;
  }

  /* -------------------- slug resolution (1.3.2 saved-href compatibility) -------------------- */

  const slugAlias = Object.create(null);

  async function suggestShows(term) {
    const res = await request(SITE + '/api/search/suggest?term=' + encodeURIComponent(term), {
      accept: 'application/json',
      headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: SITE + '/' },
    });
    let data = null;
    try { data = JSON.parse(res.body || ''); } catch (_) { data = null; }
    const shows = (data && Array.isArray(data.shows)) ? data.shows : [];
    const out = [];
    for (let i = 0; i < shows.length; i++) {
      const row = shows[i] || {};
      const slug = slugFromHref(row.url);
      const title = cleanText(row.name || '');
      if (!slug || !title) continue;
      const image = channelImage(String(row.poster || '').replace(/[^A-Za-z0-9_-]/g, ''));
      out.push({ id: seriesUrl(slug), href: seriesUrl(slug), title, image, poster: image, type: 'tv', mediaType: 'tv' });
    }
    return out;
  }

  // Fetch the series page for a slug. Some series were renamed in the redesign (old
  // German slug -> new slug, old URL 404s); for those, look the slug up via the site's
  // suggest API and accept only an unambiguous match.
  async function fetchSeriesPage(slug) {
    const target = slugAlias[slug] || slug;
    let res = await request(seriesUrl(target), { accept: 'text/html,*/*' });
    if (res.status === 404 && !slugAlias[slug]) {
      let picked = '';
      try {
        const words = slug.replace(/-/g, ' ');
        const shows = await suggestShows(words);
        const exact = shows.filter((s) => slugFromHref(s.href).indexOf(slug + '-') === 0);
        if (exact.length === 1) picked = slugFromHref(exact[0].href);
        else if (shows.length === 1 && queryRelevance(words, shows[0].title) >= 3) picked = slugFromHref(shows[0].href);
      } catch (_) {}
      if (picked && picked !== slug) {
        log('slug ' + slug + ' -> ' + picked);
        slugAlias[slug] = picked;
        res = await request(seriesUrl(picked), { accept: 'text/html,*/*' });
      }
    }
    return { slug: slugAlias[slug] || slug, html: res.status >= 200 && res.status < 300 ? (res.body || '') : '', status: res.status };
  }

  /* -------------------- search -------------------- */

  async function homeCards() {
    const res = await request(SITE + '/', { accept: 'text/html,*/*' });
    return parseSeriesCards((res && res.body) || '').slice(0, 40);
  }

  async function searchResults(query) {
    const q = String(query == null ? '' : query).trim();
    if (!q) {
      try {
        return await homeCards();
      } catch (e) {
        log('home search fail: ' + (e && e.message ? e.message : e));
        return [];
      }
    }
    try {
      const forms = searchForms(q);
      const out = [];
      const seen = Object.create(null);
      for (let fi = 0; fi < forms.length; fi++) {
        const form = forms[fi];
        let rows = [];
        try {
          rows = await siteSearch(form);
        } catch (e) {
          rows = [];
        }
        if (!rows.length) continue;
        const isFallback = fi > 0;
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          const slug = slugFromHref(row.href);
          if (!slug || seen[slug]) continue;
          if (isFallback && queryRelevance(q, row.title) < 1) continue;
          seen[slug] = true;
          out.push(row);
        }
        if (out.length) break;
      }
      return out;
    } catch (e) {
      log('search error: ' + (e && e.message ? e.message : e));
      return [];
    }
  }

  function searchForms(query) {
    const q = String(query || '').trim();
    const forms = [q];
    const noPunct = q
      .replace(/['’`´.]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (noPunct && noPunct !== q) forms.push(noPunct);
    const words = noPunct.split(/\s+/).filter(Boolean);
    if (words.length > 2) forms.push(words.slice(0, 2).join(' '));
    if (words.length > 1) forms.push(words[0]);
    if (words.length > 2) forms.push(words[words.length - 1]);
    const noArticle = noPunct.replace(/^(the|a|an)\s+/i, '');
    if (noArticle && noArticle !== noPunct) forms.push(noArticle);
    const seen = Object.create(null);
    return forms.filter((f) => {
      if (!f || seen[f]) return false;
      seen[f] = true;
      return true;
    });
  }

  function queryRelevance(query, title) {
    const q = String(query || '')
      .toLowerCase()
      .replace(/['’`´.]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1);
    const t = String(title || '')
      .toLowerCase()
      .replace(/['’`´.]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1);
    if (!q.length) return 0;
    let score = 0;
    for (const w of q) {
      if (t.indexOf(w) >= 0) score += 1;
    }
    if (t.join(' ').indexOf(q.join(' ')) >= 0) score += 3;
    return score;
  }

  // Redesigned site search: the full results page /suche?term=..&type=shows (24 per
  // page, with posters); the JSON suggest endpoint is the fallback.
  async function siteSearch(keyword) {
    let rows = [];
    try {
      const res = await request(SITE + '/suche?term=' + encodeURIComponent(keyword) + '&type=shows', {
        accept: 'text/html,*/*',
        headers: { Referer: SITE + '/' },
      });
      if (res.status >= 200 && res.status < 300) rows = parseSeriesCards(res.body || '');
    } catch (_) { rows = []; }
    if (!rows.length) {
      try { rows = await suggestShows(keyword); } catch (_) { rows = []; }
    }
    return rows;
  }

  /* -------------------- details -------------------- */

  async function extractDetails(urlOrId) {
    const inSlug = slugFromHref(urlOrId);
    if (!inSlug) {
      throw new Error('Aniworld: unrecognised series link');
    }
    const page = await fetchSeriesPage(inSlug);
    const slug = page.slug;
    const html = page.html;
    if (!html) throw new Error('Aniworld: series page unavailable (HTTP ' + (page.status || 0) + ')');
    const title = cleanText((String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)||[])[1]||'') || slug;
    const description =
      cleanText((String(html).match(/<span[^>]*data-desc-body[^>]*>([\s\S]*?)<\/span>/i) || [])[1] || '') ||
      cleanText((String(html).match(/<meta\s+name="description"\s+content="([^"]*)"/i) || [])[1] || '') ||
      'No description available.';
    const heroPoster = (String(html).match(/series-hero__poster[\s\S]{0,1500}?\/media\/images\/channel\/[a-z0-9-]+\/([A-Za-z0-9_-]+)\?/i) || [])[1] || '';
    const image = channelImage(heroPoster);
    const backdrop = (String(html).match(/<meta\s+property="og:image"\s+content="([^"]+)"/i) || [])[1] || '';

    const seasons = parseSeasonNumbers(html, slug);
    const href = seriesUrl(slug);
    return {
      id: href,
      href: href,
      url: href,
      title: title,
      description: description,
      image: image,
      poster: image,
      backdrop: backdrop,
      type: 'tv',
      mediaType: 'tv',
      seasons: seasons.length || 1,
      seasonNumbers: seasons,
      isMovie: false,
      _html: html,
      _slug: slug,
    };
  }

  async function extractDetailsPublic(urlOrId) {
    const d = await extractDetails(urlOrId);
    delete d._html;
    delete d._slug;
    return d;
  }

  /* -------------------- episodes -------------------- */

  async function extractEpisodes(seriesId) {
    const inSlug = slugFromHref(seriesId);
    if (!inSlug) return [];

    let seasons = [];
    let slug = inSlug;
    let baseHtml = '';
    try {
      const details = await extractDetails(seriesUrl(inSlug));
      seasons = (details.seasonNumbers || []).slice();
      slug = details._slug || inSlug;
      baseHtml = details._html || '';
    } catch (_) {}
    if (!seasons.length) seasons = [1];
    const baseSeason = currentSeason(baseHtml);

    const episodes = [];
    const CONCURRENCY = 3;
    for (let i = 0; i < seasons.length; i += CONCURRENCY) {
      const chunk = seasons.slice(i, i + CONCURRENCY);
      const pages = await Promise.all(
        chunk.map(async (season) => {
          if (season === baseSeason && baseHtml) return parseEpisodeRows(baseHtml, slug, season);
          const res = await request(seriesUrl(slug) + '/staffel-' + season, { accept: 'text/html,*/*' });
          return parseEpisodeRows((res && res.body) || '', slug, season);
        }),
      );
      for (let j = 0; j < pages.length; j++) {
        for (let k = 0; k < pages[j].length; k++) episodes.push(pages[j][k]);
      }
    }

    episodes.sort((a, b) => {
      const s = Number(a.season) - Number(b.season);
      if (s !== 0) return s;
      return Number(a.number || 0) - Number(b.number || 0);
    });
    return episodes;
  }

  /* -------------------- hoster / streams -------------------- */

  // Track key -> the module's language keys: '1' German dub, '2' EN sub, '3' DE sub.
  const TRACK_KEYS = { de: '1', 'ja+en': '2', 'ja+de': '3' };

  function attr(tag, name) {
    const m = String(tag || '').match(new RegExp('\\s' + name + '="([^"]*)"', 'i'));
    return m ? cleanText(m[1]) : '';
  }

  function parseHosterLinks(html) {
    const byLang = Object.create(null);
    const tags = String(html || '').match(/<button\b[^>]*\bhb-host-item\b[^>]*>/gi) || [];
    for (let i = 0; i < tags.length; i++) {
      const tag = tags[i];
      const playUrl = attr(tag, 'data-play-url');
      const hoster = attr(tag, 'data-provider-name');
      const track = attr(tag, 'data-track-key').toLowerCase();
      const lang = TRACK_KEYS[track] || attr(tag, 'data-language-id');
      if (!playUrl || !hoster || !/^[123]$/.test(lang)) continue;
      if (!/^\/r\?t=/.test(playUrl) && !/^https:\/\/aniworld\.to\/r\?t=/.test(playUrl)) continue;
      if (!byLang[lang]) byLang[lang] = [];
      byLang[lang].push({ hoster: hoster, target: toAbsolute(playUrl), id: attr(tag, 'data-link-id') });
    }
    for (const k of Object.keys(byLang)) {
      byLang[k].sort((a, b) => {
        const ia = HOSTER_PRIORITY.indexOf(a.hoster);
        const ib = HOSTER_PRIORITY.indexOf(b.hoster);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      });
    }
    return byLang;
  }

  function redirectGateTier(html) {
    const tag = (String(html || '').match(/<[^>]*id="episode-redirect-gate-root"[^>]*>/i) || [])[0] || '';
    if (!tag) return 'none';
    return (attr(tag, 'data-redirect-gate-tier') || 'none').toLowerCase();
  }

  function isChallengePage(body) {
    return /<title>\s*(?:just a moment|attention required|nur einen moment)/i.test(String(body || '')) ||
      /cf-turnstile|challenges\.cloudflare\.com\/turnstile|altcha/i.test(String(body || '').slice(0, 20000));
  }

  // GET /r?t=... (with the episode page as Referer) answers 302 -> hoster embed when no
  // redirect gate is active. Anything else (200 challenge page, redirect back to the
  // site, verification widget) means the gate is required: fail this link, never solve.
  async function openPlayLink(target, episodeUrl) {
    const res = await request(target, {
      accept: 'text/html,*/*',
      followRedirects: false,
      headers: { Referer: episodeUrl },
    });
    const status = Number(res.status || 0);
    const loc = headerValue(res.headers, 'location');
    if (status >= 300 && status < 400 && loc) {
      const embed = globalThis.__trioMedia.absolute(loc, target);
      if (/^https:\/\//i.test(embed) && !/^https?:\/\/(?:www\.)?aniworld\.to\//i.test(embed)) return { embed: embed };
      return { gated: true };
    }
    if (status >= 200 && status < 300 && isChallengePage(res.body)) return { gated: true };
    return {};
  }

  function hosterHeaders(referer) {
    return {
      'User-Agent': USER_AGENT,
      Accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,video/*,*/*',
      Referer: referer || SITE + '/',
    };
  }

  function originOf(url) {
    return (String(url || '').match(/^https?:\/\/[^/]+/i) || [''])[0];
  }

  async function resolveVidmoly(embedUrl) {
    const res = await followGet(embedUrl, {
      accept: 'text/html,*/*',
      headers: { Referer: SITE + '/' },
    });
    const body = (res && res.body) || '';
    if (!body || isChallengePage(body)) return null;
    const file =
      (body.match(/sources:\s*\[\s*\{[\s\S]*?file:\s*['"]([^'"]+)['"]/i) || [])[1] || '';
    if (!file || file.indexOf('http') !== 0) return null;
    const kind = /\.m3u8(\?|$)/i.test(file) ? 'hls' : 'mp4';
    const origin = originOf(res.url) || 'https://vidmoly.biz';
    return {
      url: file,
      kind: kind,
      container: kind === 'hls' ? 'hls' : '',
      headers: hosterHeaders(origin + '/'),
      provider: 'vidmoly',
      playable: true,
    };
  }

  // VOE embeds carry the player config as an obfuscated JSON string:
  // rot13 -> strip junk markers -> base64 -> char shift -3 -> reverse -> base64 -> JSON.
  function voeDecode(encoded) {
    try {
      let s = String(encoded || '').replace(/[a-zA-Z]/g, function (c) {
        const base = c <= 'Z' ? 65 : 97;
        return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
      });
      const junk = ['@$', '^^', '~@', '%?', '*~', '!!', '#&'];
      for (let i = 0; i < junk.length; i++) s = s.split(junk[i]).join('');
      const b1 = _fmB64u(s.replace(/\+/g, '-').replace(/\//g, '_'));
      let shifted = '';
      for (let i = 0; i < b1.length; i++) shifted += String.fromCharCode(b1[i] - 3);
      const reversed = shifted.split('').reverse().join('');
      const b2 = _fmB64u(reversed.replace(/\+/g, '-').replace(/\//g, '_'));
      return JSON.parse(_fmUtf8(b2));
    } catch (_) {
      return null;
    }
  }

  async function resolveVoe(embedUrl) {
    const first = await followGet(embedUrl, {
      accept: 'text/html,*/*',
      headers: { Referer: SITE + '/' },
    });
    let body = (first && first.body) || '';
    let pageUrl = (first && first.url) || embedUrl;
    if (!body || isChallengePage(body)) return null;
    const mirror =
      (body.match(/window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i) || [])[1] || '';
    if (mirror && body.length < 20000) {
      const embed = await followGet(mirror, {
        accept: 'text/html,*/*',
        headers: { Referer: SITE + '/' },
      });
      body = (embed && embed.body) || '';
      pageUrl = (embed && embed.url) || mirror;
      if (!body || isChallengePage(body)) return null;
    }
    let file = '';
    const json = (body.match(/<script\s+type="application\/json">\s*([\s\S]*?)<\/script>/i) || [])[1] || '';
    if (json) {
      let arr = null;
      try { arr = JSON.parse(json); } catch (_) { arr = null; }
      const cfg = voeDecode(Array.isArray(arr) ? arr[0] : arr);
      if (cfg) file = String(cfg.source || cfg.direct_access_url || '');
    }
    if (!file) {
      file =
        (body.match(/sources:\s*\[[\s\S]*?file:\s*['"]([^'"]+)['"]/i) || [])[1] ||
        (body.match(/https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*/i) || [])[0] ||
        '';
    }
    if (!file || file.indexOf('http') !== 0) return null;
    const kind = /\.m3u8(\?|$)/i.test(file) ? 'hls' : 'mp4';
    return {
      url: file,
      kind: kind,
      container: kind === 'hls' ? 'hls' : '',
      headers: hosterHeaders(originOf(pageUrl) + '/'),
      provider: 'voe',
      playable: true,
    };
  }

  async function resolveDoodstream(embedStart) {
    const res = await followGet(embedStart, {
      accept: 'text/html,*/*',
      headers: { Referer: SITE + '/' },
    });
    const body = (res && res.body) || '';
    const embedUrl = (res && res.url) || '';
    if (!body || !/^https?:/i.test(embedUrl) || isChallengePage(body) || Number(res.status) >= 400) return null;
    const hostM = embedUrl.match(/^https?:\/\/([^/]+)/i);
    const host = hostM ? hostM[1] : '';
    if (!host) return null;
    const passPath = (body.match(/(\/pass_md5\/[A-Za-z0-9._\/-]+)/) || [])[1] || '';
    const token =
      (body.match(/[?&]token=([A-Za-z0-9._-]+)/) || [])[1] ||
      (body.match(/token['"]?\s*[:=]\s*['"]([A-Za-z0-9._-]+)['"]/i) || [])[1] ||
      '';
    if (!passPath) return null;
    const pass = await followGet('https://' + host + passPath, {
      accept: '*/*',
      headers: { Referer: embedUrl, 'User-Agent': USER_AGENT },
    });
    const prefix = (((pass && pass.body) || '').trim().split('\n')[0] || '').trim();
    if (!/^https?:\/\//.test(prefix)) return null;
    let rnd = '';
    const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    for (let i = 0; i < 10; i++) rnd += alphabet[Math.floor(Math.random() * alphabet.length)];
    const url = prefix + rnd + '?token=' + token + '&expiry=' + Date.now();
    return {
      url: url,
      kind: 'mp4',
      container: '',
      headers: hosterHeaders(embedUrl),
      provider: 'doodstream',
      playable: true,
    };
  }
  /* -------- Filemoon (byse) hoster — the 4th site server --------------------------------
   * The site's Filemoon links redirect to a byse SPA. The stream config comes from a
   * public JSON API: GET /api/videos/<code> -> playback {algorithm: AES-256-GCM, iv,
   * payload, key_parts, version}. Key = b64u(key_parts[v-1]) || b64u(key_parts[31-v-1]),
   * payload = ciphertext||tag. The decrypt below is a self-contained, dependency-free
   * AES-256-GCM (FIPS-197 checked) using plain-Array byte math — no TypedArrays, no atob,
   * no crypto.subtle — matching the module runtime's constraints. */
  var _FM_SBOX = (function () {
    function rotl8(x, s) { return ((x << s) | (x >>> (8 - s))) & 0xff; }
    var sbox = new Array(256);
    var p = 1, q = 1;
    do {
      p = (p ^ ((p << 1) & 0xff) ^ ((p & 0x80) ? 0x1b : 0)) & 0xff;
      q = q ^ (q << 1);
      q = q ^ (q << 2);
      q = q ^ (q << 4);
      q = q & 0xff;
      if (q & 0x80) q = q ^ 0x09;
      sbox[p] = (q ^ rotl8(q, 1) ^ rotl8(q, 2) ^ rotl8(q, 3) ^ rotl8(q, 4) ^ 0x63) & 0xff;
    } while (p !== 1);
    sbox[0] = 0x63;
    return sbox;
  })();
  var _FM_RCON = (function () {
    var r = [0];
    for (var i = 1; i <= 10; i++) { var v = (r[i - 1] === 0) ? 1 : (r[i - 1] << 1); r[i] = (v > 0xff) ? (v ^ 0x11b) & 0xff : v; }
    return r;
  })();
  function _fmExpandKey(key) {
    var Nk = 8, Nr = 14, w = [], i;
    for (i = 0; i < Nk; i++) w[i] = (((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0);
    for (i = Nk; i < 4 * (Nr + 1); i++) {
      var t = w[i - 1];
      if (i % Nk === 0) {
        t = (((_FM_SBOX[(t >>> 16) & 0xff] << 24) | (_FM_SBOX[(t >>> 8) & 0xff] << 16) | (_FM_SBOX[t & 0xff] << 8) | _FM_SBOX[(t >>> 24) & 0xff]) >>> 0) ^ (_FM_RCON[(i / Nk) | 0] << 24);
      } else if (i % Nk === 4) {
        t = (((_FM_SBOX[(t >>> 24) & 0xff] << 24) | (_FM_SBOX[(t >>> 16) & 0xff] << 16) | (_FM_SBOX[(t >>> 8) & 0xff] << 8) | _FM_SBOX[t & 0xff]) >>> 0);
      }
      w[i] = (w[i - Nk] ^ t) >>> 0;
    }
    return w;
  }
  function _fmEncryptBlock(w, block) {
    var s = block.slice();
    function xt(b) { return ((b << 1) & 0xff) ^ ((b & 0x80) ? 0x1b : 0); }
    function addRoundKey(round) {
      var wb = [w[round * 4], w[round * 4 + 1], w[round * 4 + 2], w[round * 4 + 3]];
      for (var k = 0; k < 4; k++) {
        s[4 * k] ^= (wb[k] >>> 24) & 0xff;
        s[4 * k + 1] ^= (wb[k] >>> 16) & 0xff;
        s[4 * k + 2] ^= (wb[k] >>> 8) & 0xff;
        s[4 * k + 3] ^= wb[k] & 0xff;
      }
    }
    function subShift() {
      for (var k = 0; k < 16; k++) s[k] = _FM_SBOX[s[k]];
      var t = s.slice();
      for (var ro = 0; ro < 4; ro++) for (var c = 0; c < 4; c++) s[4 * ro + c] = t[4 * ((ro + c) % 4) + c];
    }
    function mixColumns() {
      for (var c = 0; c < 4; c++) {
        var a0 = s[4 * c], a1 = s[4 * c + 1], a2 = s[4 * c + 2], a3 = s[4 * c + 3];
        var x0 = a0 ^ a1 ^ a2 ^ a3;
        s[4 * c] = (a0 ^ x0 ^ xt(a0 ^ a1)) & 0xff;
        s[4 * c + 1] = (a1 ^ x0 ^ xt(a1 ^ a2)) & 0xff;
        s[4 * c + 2] = (a2 ^ x0 ^ xt(a2 ^ a3)) & 0xff;
        s[4 * c + 3] = (a3 ^ x0 ^ xt(a3 ^ a0)) & 0xff;
      }
    }
    var r;
    addRoundKey(0);
    for (r = 1; r < 14; r++) { subShift(); mixColumns(); addRoundKey(r); }
    subShift(); addRoundKey(14);
    return s;
  }
  function _fmGfMul(x, y) {
    var z = [], v = x.slice(), i, j, lsb;
    for (i = 0; i < 16; i++) z[i] = 0;
    for (i = 0; i < 128; i++) {
      if ((y[(i >> 3)] >> (7 - (i & 7))) & 1) for (j = 0; j < 16; j++) z[j] = z[j] ^ v[j];
      lsb = v[15] & 1;
      for (j = 15; j > 0; j--) v[j] = ((v[j] >>> 1) | ((v[j - 1] & 1) << 7)) & 0xff;
      v[0] = v[0] >>> 1;
      if (lsb) v[0] = v[0] ^ 0xe1;
    }
    return z;
  }
  function _fmGhash(H, ct) {
    var y = [], i, j, off = 0;
    for (i = 0; i < 16; i++) y[i] = 0;
    while (off < ct.length) {
      var blk = [], have = Math.min(16, ct.length - off);
      for (j = 0; j < 16; j++) blk[j] = ((j < have ? ct[off + j] : 0) ^ y[j]);
      y = _fmGfMul(blk, H);
      off += 16;
    }
    var lenBlk = [], bitLen = ct.length * 8;
    for (j = 0; j < 16; j++) lenBlk[j] = 0;
    for (j = 15; j >= 8; j--) { lenBlk[j] = bitLen & 0xff; bitLen = Math.floor(bitLen / 256); }
    for (j = 0; j < 16; j++) lenBlk[j] = lenBlk[j] ^ y[j];
    return _fmGfMul(lenBlk, H);
  }
  function _fmInc32(counter) {
    var c = counter.slice();
    for (var i = 15; i >= 12; i--) { c[i] = (c[i] + 1) & 0xff; if (c[i] !== 0) break; }
    return c;
  }
  function _fmAesGcmOpen(key, iv, data) {
    if (key.length !== 32 || iv.length !== 12 || data.length < 16) return null;
    var w = _fmExpandKey(key), zero = [], i, j;
    for (i = 0; i < 16; i++) zero[i] = 0;
    var H = _fmEncryptBlock(w, zero);
    var J0 = iv.concat([0, 0, 0, 1]);
    var tag = data.slice(data.length - 16), ct = data.slice(0, data.length - 16);
    var g = _fmGhash(H, ct);
    var ek = _fmEncryptBlock(w, J0);
    var diff = 0;
    for (j = 0; j < 16; j++) diff |= (g[j] ^ ek[j] ^ tag[j]) & 0xff;
    if (diff !== 0) return null;
    var out = [], counter = J0.slice();
    for (var off = 0; off < ct.length; off += 16) {
      counter = _fmInc32(counter);
      var ks = _fmEncryptBlock(w, counter);
      for (j = 0; j < 16 && off + j < ct.length; j++) out.push(ct[off + j] ^ ks[j]);
    }
    return out;
  }
  function _fmB64u(str) {
    var s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var out = [], buf = 0, bits = 0, i;
    for (i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (c === '=') break;
      var v = chars.indexOf(c);
      if (v < 0) continue;
      buf = (buf << 6) | v;
      bits += 6;
      if (bits >= 8) { bits -= 8; out.push((buf >>> bits) & 0xff); }
    }
    return out;
  }
  function _fmUtf8(bytes) {
    var s = '', i = 0;
    while (i < bytes.length) {
      var b = bytes[i++];
      if (b < 0x80) { s += String.fromCharCode(b); }
      else if (b >= 0xc0 && b < 0xe0) { s += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i++] & 0x3f)); }
      else if (b >= 0xe0 && b < 0xf0) { s += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)); }
      else {
        var cp = ((b & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
        cp -= 0x10000;
        s += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
      }
    }
    return s;
  }
  function filemoonPlayback(pb) {
    try {
      if (!pb || String(pb.algorithm || '').toUpperCase().indexOf('GCM') < 0) return null;
      var parts = pb.key_parts;
      if (!parts || typeof parts.length !== 'number') return null;
      var v = Number(pb.version);
      if (!(v > 0 && v <= 20)) return null;
      var a = v, b = 31 - v;
      if (a < 1 || b < 1 || a > parts.length || b > parts.length) return null;
      var ka = _fmB64u(parts[a - 1]), kb = _fmB64u(parts[b - 1]);
      if (ka.length + kb.length !== 32) return null;
      var out = _fmAesGcmOpen(ka.concat(kb), _fmB64u(pb.iv), _fmB64u(pb.payload));
      if (!out) return null;
      return JSON.parse(_fmUtf8(out));
    } catch (_) { return null; }
  }
  async function resolveFilemoon(embedUrl) {
    const res = await followGet(embedUrl, {
      accept: 'text/html,*/*',
      headers: { Referer: SITE + '/' },
    });
    const finalUrl = (res && res.url) || embedUrl;
    const body = (res && res.body) || '';
    if (!finalUrl && !body) return null;
    let host = (String(finalUrl).match(/^https?:\/\/([^/]+)/i) || [])[1] || '';
    let code = (String(finalUrl).match(/\/(?:d|e)\/([A-Za-z0-9]+)/) || [])[1] || '';
    if (!code && body) code = (body.match(/\/(?:d|e)\/([A-Za-z0-9]{6,})/) || [])[1] || '';
    if (!host) host = (body.match(/https?:\/\/([^/'"\s]+)\/(?:d|e)\//) || [])[1] || '';
    if (!host || !code) return null;
    const origin = 'https://' + host;
    const apiUrl = origin + '/api/videos/' + code;
    const apiRes = await followGet(apiUrl, {
      accept: 'application/json,*/*',
      headers: { Referer: finalUrl || (origin + '/d/' + code), Origin: origin },
    });
    const raw = (apiRes && apiRes.body) || '';
    if (!raw || raw.charAt(0) !== '{') return null;
    let info = null;
    try { info = JSON.parse(raw); } catch (_) { return null; }
    const dec = filemoonPlayback(info && info.playback);
    const sources = (dec && dec.sources) || [];
    let url = '', kind = '';
    for (let i = 0; i < sources.length && !url; i++) {
      const s = sources[i] || {};
      if (typeof s.url !== 'string' || s.url.indexOf('http') !== 0) continue;
      if (/\.m3u8(\?|$)/i.test(s.url) || /mpegurl/i.test(String(s.mime_type || s.mimeType || ''))) { url = s.url; kind = 'hls'; }
    }
    if (!url) {
      for (let i = 0; i < sources.length && !url; i++) {
        const s = sources[i] || {};
        if (typeof s.url === 'string' && s.url.indexOf('http') === 0) { url = s.url; kind = 'mp4'; }
      }
    }
    if (!url) return null;
    return {
      url: url,
      kind: kind,
      container: kind === 'hls' ? 'hls' : '',
      headers: hosterHeaders(origin + '/'),
      provider: 'filemoon',
      playable: true,
    };
  }
  async function sniffHeight(url, headers) {
    try {
      const res = await settleWithin(
        request(url, {
          accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,*/*',
          headers: headers,
        }),
        5000,
        null,
      );
      const body = (res && res.body) || '';
      const m = body.match(/RESOLUTION=(\d+)x(\d+)/i);
      if (m) return Number(m[2]) || 0;
    } catch (_) {}
    return 0;
  }

  /* -------- Vidhawk backbone (the Synthetiq Anime / Synthetiq Flux provider pattern) --------
   * Labelled last-resort in SUB mode only: JP audio with soft subtitles — German on a
   * share of titles, English broadly. German site hosters stay primary; this engages
   * only when the hoster race leaves fewer than two verified routes (or none). */
  const VIDHAWK = 'https://vidhawk.buzz';
  const CAPTION_LANG_ALIASES = {
    english: 'en', japanese: 'ja', spanish: 'es', portuguese: 'pt', french: 'fr', german: 'de',
    italian: 'it', russian: 'ru', arabic: 'ar', hindi: 'hi', korean: 'ko', chinese: 'zh',
    'chinese (simplified)': 'zh', 'chinese (traditional)': 'zh', indonesian: 'id', thai: 'th',
    turkish: 'tr', vietnamese: 'vi', dutch: 'nl', polish: 'pl', ukrainian: 'uk', czech: 'cs',
  };
  function captionLanguage(label) {
    const base = String(label || '').toLowerCase().split(/[(-]/)[0].replace(/\s+$/, '').trim();
    return CAPTION_LANG_ALIASES[base] || base || 'und';
  }
  function vidhawkHeaders(accept) {
    return { 'User-Agent': USER_AGENT, Accept: accept || 'application/json,*/*', Referer: VIDHAWK + '/', Origin: VIDHAWK };
  }
  async function fetchAniListIdForSlug(slug) {
    const key = String(slug || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (!key) return '';
    if (anilistIdCache[key] !== undefined) return anilistIdCache[key];
    let id = '';
    try {
      const res = await request('https://graphql.anilist.co', {
        method: 'POST',
        accept: 'application/json',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          query: 'query($s:String){Media(search:$s,type:ANIME){id}}',
          variables: { s: String(slug || '').replace(/-/g, ' ') },
        }),
      });
      if (res.status >= 200 && res.status < 300) {
        try {
          const j = JSON.parse(res.body || '');
          id = j && j.data && j.data.Media && j.data.Media.id ? String(j.data.Media.id) : '';
        } catch (_) {}
      }
    } catch (_) {}
    anilistIdCache[key] = id;
    return id;
  }
  async function fetchVidhawkRoute(anilistId, epNum, deadline) {
    if (!anilistId || hostParked['vidhawk.buzz'] > Date.now()) return null;
    try {
      const race = await request(
        VIDHAWK + '/api/stream/race?episode=' + encodeURIComponent(String(epNum)) + '&audio=sub&server=flow&anilistId=' + encodeURIComponent(String(anilistId)),
        { accept: 'application/json', headers: vidhawkHeaders() },
      );
      if (!race.ok || !race.body) return null;
      let rd = null;
      try { rd = JSON.parse(race.body); } catch (_) { return null; }
      const ticket = rd && rd.ticket;
      if (!ticket) return null;
      const play = await request(VIDHAWK + '/api/play?t=' + encodeURIComponent(ticket), { accept: 'application/json', headers: vidhawkHeaders() });
      if (!play.ok || !play.body) return null;
      let data = null;
      try { data = JSON.parse(play.body); } catch (_) { return null; }
      const track = (data.tracks || []).find(function (row) { return row && row.id === 'sub' && row.src; });
      if (!track) return null;
      const caps = (data.captions && data.captions.sub) || [];
      const seenCaps = Object.create(null);
      const subtitles = [];
      caps.forEach(function (entry) {
        const url = entry && entry.src;
        if (!url || seenCaps[url]) return;
        seenCaps[url] = true;
        subtitles.push({ url: url, language: captionLanguage(entry.label || entry.lang || ''), label: cleanText(entry.label || 'Subtitle'), headers: vidhawkHeaders('*/*') });
      });
      // Verify before exposing: the provider's caption lists routinely include empty
      // placeholder files ("WEBVTT" with zero cues). Surface only captions with real
      // cues — an empty German track reads to the user as "subtitles do not display".
      const usable = [];
      for (let i = 0; i < subtitles.length; i++) {
        if (Date.now() >= deadline) break;
        const sub = subtitles[i];
        try {
          const vtt = await request(sub.url, { accept: 'text/vtt,*/*', headers: sub.headers });
          if (vtt && vtt.status >= 200 && vtt.status < 300 && vtt.body && (vtt.body.match(/-->/g) || []).length >= 3) usable.push(sub);
        } catch (_) {}
      }
      // German captions are preferred on this German source: stable de-first order.
      const orderedSubs = [];
      for (let pass = 0; pass < 3; pass++) {
        const want = pass === 0 ? 'de' : pass === 1 ? 'en' : '';
        for (let i = 0; i < usable.length; i++) {
          const code = usable[i].language;
          if (pass < 2 ? code === want : (code !== 'de' && code !== 'en')) orderedSubs.push(usable[i]);
        }
      }
      const langs = [];
      orderedSubs.forEach(function (sub) { if (langs.indexOf(sub.language) === -1) langs.push(sub.language); });
      langs.sort(function (a, b) {
        const rank = function (code) { return code === 'de' ? 0 : code === 'en' ? 1 : 2; };
        return rank(a) - rank(b);
      });
      const langLabel = langs.slice(0, 4).map(function (code) { return code.toUpperCase(); }).join(',');
      return {
        name: 'Vidhawk',
        label: langLabel ? 'Vidhawk · subs: ' + langLabel : 'Vidhawk',
        url: track.src,
        streamType: 'hls',
        headers: vidhawkHeaders('application/vnd.apple.mpegurl,*/*'),
        subtitles: orderedSubs,
      };
    } catch (_) {
      log('vidhawk fallback unavailable');
      return null;
    }
  }

  function resolverFor(hoster) {
    const h = String(hoster || '');
    if (/vidmoly/i.test(h)) return resolveVidmoly;
    if (/voe/i.test(h)) return resolveVoe;
    if (/dood|playmogo|myvidplay/i.test(h)) return resolveDoodstream;
    if (/filemoon|byse/i.test(h)) return resolveFilemoon;
    return null;
  }

  async function fetchEpisodePage(ep) {
    let slug = slugAlias[ep.slug] || ep.slug;
    const path = '/staffel-' + ep.season + '/episode-' + ep.episode;
    let res = await request(seriesUrl(slug) + path, { accept: 'text/html,*/*' });
    if (res.status === 404 && !slugAlias[ep.slug]) {
      // Possibly a renamed series saved by 1.3.2: resolve the new slug once.
      const page = await fetchSeriesPage(ep.slug);
      if (page.slug !== slug) {
        slug = page.slug;
        res = await request(seriesUrl(slug) + path, { accept: 'text/html,*/*' });
      }
    }
    return { slug: slug, url: seriesUrl(slug) + path, html: res.status >= 200 && res.status < 300 ? (res.body || '') : '', status: res.status };
  }

  async function extractStreamUrl(episodeHref, lang) {
    const label = String(lang || 'sub').toLowerCase();
    const ep = parseEpisodeHref(episodeHref);
    if (!/^(sub|dub)$/.test(label) || !ep) return {streams:[]};
    if (ep.legacyFilm) throw new Error('Aniworld: this saved film link uses the old site layout; open the series again and pick it from "Filme".');
    const cacheKey=label+'|'+(slugAlias[ep.slug]||ep.slug)+'|'+ep.season+'|'+ep.episode;
    const cached=streamCache[cacheKey];
    if (cached && cached.expires>Date.now()) { log('stream cache hit ('+label+')'); return cached.value; }
    const deadline=Date.now()+24000;
    const page=await fetchEpisodePage(ep);
    if (!page.html) throw new Error('Aniworld: episode page unavailable (HTTP '+(page.status||0)+')');
    const tier=redirectGateTier(page.html);
    if (tier!=='none') {
      // Hard rule: never solve or automate the site's verification (Turnstile/ALTCHA).
      throw new Error('Aniworld: hoster links for this episode are behind a browser verification gate (tier "'+tier+'"), which the app does not support.');
    }
    const groups=parseHosterLinks(page.html);
    // German captions are preferred for this German source. Never fall back to dubbed speech for Sub.
    const keys=label==='dub'?['1']:['3','2'];
    const candidates=[];
    for (const key of keys) {
      for (const link of groups[key]||[]) {
        const resolver=resolverFor(link.hoster);
        if (resolver) candidates.push({link:link,key:key,resolver:resolver});
      }
    }
    // Bounded race (Synthetiq first-ready pattern): up to three hoster resolvers run
    // concurrently; the first verified route leads and the rest get a short grace
    // window as extra server choices.
    const resolved=[];
    const seenRoute=Object.create(null);
    let cursor=0;
    let firstVerifiedAt=0;
    let gated=0;
    async function worker() {
      while (true) {
        if (Date.now()>=deadline) return;
        if (firstVerifiedAt && Date.now()>=firstVerifiedAt+3500) return;
        const c=candidates[cursor++];
        if (!c) return;
        try {
          const opened=await openPlayLink(c.link.target,page.url);
          if (opened.gated) { gated++; log('play link gated: '+c.link.hoster); continue; }
          if (!opened.embed || Date.now()>=deadline) continue;
          const resolver=resolverFor(hostOf(opened.embed))||c.resolver;
          const route=await resolver(opened.embed);
          if (!route || Date.now()>=deadline) continue;
          route.name=c.link.hoster+' '+LANG_LABELS[c.key];
          route.streamType=route.kind;
          route.subtitleLanguage=c.key==='3'?'de':c.key==='2'?'en':undefined;
          route._tier=c.key==='3'?0:1;
          const checked=await globalThis.__trioMedia.check(route,deadline);
          if (checked && checked.url && !seenRoute[checked.url]) {
            seenRoute[checked.url]=true;
            resolved.push(checked);
            if (!firstVerifiedAt) firstVerifiedAt=Date.now();
          }
        } catch (_) {}
      }
    }
    await Promise.all(Array.from({length:Math.min(3,candidates.length)},worker));
    // Subtitles-only backbone: Vidhawk joins in SUB mode whenever no route carries a
    // German caption track (site hosters ship none — the usual case), and its VERIFIED
    // captions attach to every route so the German track stays pickable even when the
    // media relay cannot serve a stream (captions ride a separate endpoint). Its own
    // stream remains a labelled extra server.
    if (label==='sub' && Date.now()<deadline-4000 && !resolved.some(function (r) { return (r.subtitles||[]).some(function (s) { return s.language === 'de'; }); })) {
      try {
        const slug=page.slug;
        const epNum=ep.episode;
        if (slug && epNum) {
          const anilistId=await fetchAniListIdForSlug(slug);
          if (anilistId && Date.now()<deadline-2000) {
            // Bounded: the captions backbone must never eat the hoster deadline.
            const vhBudget=Math.min(6000,deadline-Date.now()-1500);
            const route=vhBudget>500?await settleWithin(fetchVidhawkRoute(anilistId,epNum,Date.now()+vhBudget),vhBudget,'timeout'):null;
            if (route==='timeout') parkHost('vidhawk.buzz',HOST_COOLDOWN_MS,'timeout');
            else if (route) {
              const captions=(route.subtitles||[]);
              if (captions.length) {
                for (let i=0;i<resolved.length;i++) {
                  const row=resolved[i];
                  if (!row.subtitles || !row.subtitles.length) row.subtitles=captions.slice();
                }
              }
              const checked=await globalThis.__trioMedia.check(route,deadline);
              if (checked && checked.url && !seenRoute[checked.url]) {
                seenRoute[checked.url]=true;
                if (!checked.subtitles || !checked.subtitles.length) checked.subtitles=captions.slice();
                checked._tier=2;
                resolved.push(checked);
                log('vidhawk fallback attached ('+(route.label||'')+')');
              } else if (captions.length) {
                log('vidhawk captions attached without route');
              }
            }
          }
        }
      } catch (_) { log('vidhawk fallback unavailable'); }
    }
    if (!resolved.length && gated>0) {
      throw new Error('Aniworld: hoster links for this episode require browser verification, which the app does not support.');
    }
    // Deterministic route order: the German-sub route leads, then the English-sub
    // route, then the captions backbone — never first-to-resolve randomness.
    const ordered=[];
    for (let tier2=0;tier2<3;tier2++) {
      for (let i=0;i<resolved.length;i++) {
        const row=resolved[i];
        if ((row._tier===undefined?2:row._tier)===tier2) { delete row._tier; ordered.push(row); }
      }
    }
    const value=globalThis.__trioMedia.result(ordered,label);
    if (value && (value.streams||[]).length) streamCache[cacheKey]={expires:Date.now()+240000,value:value};
    else streamCache[cacheKey]={expires:Date.now()+20000,value:value};
    log('resolved '+resolved.length+' route(s) for '+label);
    return value;
  }
  /* -------------------- discovery -------------------- */

  const HOME_LABEL_MAP = {
    'Angesagt': { id: 'home-trending', style: 'top10', feed: 'popular' },
    'Neu auf AniWorld': { id: 'home-new', style: 'poster', feed: 'new' },
    'Entdecken': { id: 'home-discover', style: 'poster', feed: 'popular' },
  };

  function posterMap(sections) {
    const map = Object.create(null);
    for (let i = 0; i < sections.length; i++) {
      for (let j = 0; j < sections[i].items.length; j++) {
        const it = sections[i].items[j];
        const slug = slugFromHref(it.href);
        if (slug && !map[slug]) map[slug] = it.image;
      }
    }
    return map;
  }

  async function discoveryHome() {
    const [homeRes, popRes, kataRes, actionRes] = await Promise.all([
      request(SITE + '/', { accept: 'text/html,*/*' }).catch(() => ({ body: '' })),
      request(SITE + '/beliebte-animes', { accept: 'text/html,*/*' }).catch(() => ({ body: '' })),
      request(SITE + '/katalog/A', { accept: 'text/html,*/*' }).catch(() => ({ body: '' })),
      request(SITE + '/genre/action', { accept: 'text/html,*/*' }).catch(() => ({ body: '' })),
    ]);

    const sections = [];
    const homeHtml = (homeRes && homeRes.body) || '';
    const homeSections = parseHomeSections(homeHtml);
    const popular = parseSeriesCards((popRes && popRes.body) || '').slice(0, 45);

    const posters = posterMap(homeSections.concat([{ items: popular }]));
    const hero = parseHeroCards(homeHtml, posters).slice(0, 8);
    if (hero.length) {
      sections.push({
        id: 'home-popular',
        title: 'Highlights',
        style: 'hero',
        items: hero,
        viewAll: { mode: 'feed', feedId: 'popular' },
      });
    }

    for (let i = 0; i < homeSections.length; i++) {
      const s = homeSections[i];
      const cfg = HOME_LABEL_MAP[s.heading];
      if (!cfg) continue;
      if (sections.some((x) => x.id === cfg.id)) continue;
      const cap = cfg.style === 'hero' ? 8 : cfg.style === 'top10' ? 10 : 30;
      sections.push({
        id: cfg.id,
        title: s.heading,
        style: cfg.style,
        items: s.items.slice(0, cap),
        viewAll: { mode: 'feed', feedId: cfg.feed },
      });
    }

    if (popular.length) {
      sections.push({
        id: 'popular',
        title: 'Beliebte Animes',
        style: 'top10',
        items: popular.slice(0, 10),
        viewAll: { mode: 'feed', feedId: 'popular' },
      });
    }

    const catalog = parseSeriesCards((kataRes && kataRes.body) || '').slice(0, 30);
    if (catalog.length) {
      sections.push({
        id: 'catalog',
        title: 'Browse A-Z',
        style: 'poster',
        items: catalog,
        viewAll: { mode: 'feed', feedId: 'catalog' },
      });
    }

    const action = parseSeriesCards((actionRes && actionRes.body) || '').slice(0, 30);
    if (action.length) {
      sections.push({
        id: 'genre-action',
        title: 'Action Anime',
        style: 'poster',
        items: action,
        viewAll: { mode: 'feed', feedId: 'genre:action' },
      });
    }

    return { sections: sections.slice(0, 12) };
  }

  function hasNextPage(html, page) {
    return new RegExp('[?&](?:amp;)?page=' + (page + 1) + '(?![0-9])').test(String(html || ''));
  }

  const catalogCursors={1:{letter:0,inner:1}};
  const catalogResults=Object.create(null);
  async function discoveryFeed(feedId, page) {
    const id = String(feedId || '');
    const pageNum = Math.max(1, Number(page) || 1);

    if (id === 'popular' || id === 'trending') {
      if (pageNum > 1) return { items: [], page: pageNum, hasMore: false };
      const res = await request(SITE + '/beliebte-animes', { accept: 'text/html,*/*' });
      return { items: parseSeriesCards((res && res.body) || '').slice(0, 60), page: 1, hasMore: false };
    }

    if (id === 'new') {
      if (pageNum > 1) return { items: [], page: pageNum, hasMore: false };
      const res = await request(SITE + '/', { accept: 'text/html,*/*' });
      const hs = parseHomeSections((res && res.body) || '');
      let items = [];
      for (let i = 0; i < hs.length; i++) {
        if (hs[i].heading === 'Neu auf AniWorld') {
          items = hs[i].items;
          break;
        }
      }
      return { items: items.slice(0, 30), page: 1, hasMore: false };
    }

    if (id === 'catalog') {
      if (pageNum>300) return {items:[],page:pageNum,hasMore:false};
      for(let n=1;n<=pageNum;n++){
        if(catalogResults[n])continue;
        const cursor=catalogCursors[n];
        if(!cursor || cursor.letter>=LETTERS.length)return {items:[],page:pageNum,hasMore:false};
        const base=SITE+'/katalog/'+LETTERS[cursor.letter];
        const res=await request(base+(cursor.inner>1?'?page='+cursor.inner:''),{accept:'text/html,*/*'});
        const html=res.body||'';
        const next=hasNextPage(html,cursor.inner)?{letter:cursor.letter,inner:cursor.inner+1}:{letter:cursor.letter+1,inner:1};
        catalogCursors[n+1]=next;
        catalogResults[n]={items:parseSeriesCards(html),page:n,hasMore:next.letter<LETTERS.length};
      }
      return catalogResults[pageNum];
    }

    if (id.indexOf('genre:') === 0) {
      const slug = id.slice(6);
      const url =
        SITE + '/genre/' + encodeURIComponent(slug) + (pageNum > 1 ? '?page=' + pageNum : '');
      const res = await request(url, { accept: 'text/html,*/*' });
      const html = (res && res.body) || '';
      const items = parseSeriesCards(html).slice(0, 60);
      return { items: items, page: pageNum, hasMore: items.length > 0 && hasNextPage(html, pageNum) };
    }

    return { items: [], page: pageNum, hasMore: false };
  }

  /* -------------------- exports -------------------- */

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetailsPublic;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;
})();
