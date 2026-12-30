/*
 * ToonTales 4.0 - toontales.net was rebuilt as a static site (Dec 2026). Its public video
 * sitemap lists every cartoon with title, artwork, characters and MP4, so one request powers
 * search, home and episode lists.
 */
(function () {
  'use strict';

  const BASE = 'https://www.toontales.net';
  const INDEX_URL = BASE + '/yoast-video-sitemap.xml';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  const HEADERS = { 'User-Agent': UA, 'Referer': BASE + '/', 'Origin': BASE };
  const SERIES = ['Looney Tunes', 'Merrie Melodies', 'Tom and Jerry', 'The Pink Panther', 'Disney', 'Popeye the Sailor'];
  const INDEX_TTL_MS = 30 * 60 * 1000;

  let indexCache = null, indexAt = 0, indexPending = null;

  async function getText(url, timeoutMs) {
    const res = await fetchv2(url, { 'User-Agent': UA, 'Accept': '*/*' }, 'GET', null,
      { followRedirects: true, timeoutMs: timeoutMs, maxBytesHint: 5000000 });
    if (!res || Number(res.status) !== 200) throw new Error('ToonTales returned HTTP ' + ((res && res.status) || 'error') + '.');
    if (typeof res.text === 'function') return String(await res.text() || '');
    return String(res.body || '');
  }

  function decode(value) {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    return String(value || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, n) => named[n])
      .replace(/\s+/g, ' ').trim();
  }

  function normalize(value) {
    return String(value || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/['\u2018\u2019]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ')
      .replace(/^the /, '').trim();
  }

  const slug = value => normalize(value).replace(/ /g, '-');

  function parseIndex(xml) {
    const rows = [];
    const blocks = String(xml || '').split('<url>');
    for (let i = 1; i < blocks.length; i++) {
      const b = blocks[i];
      const pick = tag => decode((b.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>')) || [])[1]);
      const href = pick('loc'), title = pick('video:title'), video = pick('video:content_loc');
      if (!title || !/\/short\/[^/]+\/?$/.test(href) || !/^https:\/\//.test(video)) continue;
      const tags = (b.match(/<video:tag>[\s\S]*?<\/video:tag>/g) || []).map(t => decode(t.replace(/<\/?video:tag>/g, '')));
      rows.push({
        href, title, video, image: pick('video:thumbnail_loc'), description: pick('video:description'),
        seconds: Number(pick('video:duration')) || 0, views: Number(pick('video:view_count')) || 0,
        date: pick('video:publication_date'), tags,
        series: tags.find(t => SERIES.indexOf(t) >= 0) || ''
      });
    }
    return rows;
  }

  function buildIndex(rows) {
    const byHref = Object.create(null), groups = Object.create(null), list = [];
    rows.forEach(r => {
      byHref[r.href.replace(/\/$/, '')] = r;
      r.tags.forEach(tag => {
        const kind = SERIES.indexOf(tag) >= 0 ? 'series' : 'characters';
        const key = kind + '/' + slug(tag);
        if (!groups[key]) { groups[key] = { key, kind, name: tag, rows: [] }; list.push(groups[key]); }
        groups[key].rows.push(r);
      });
    });
    return { rows, byHref, groups, list };
  }

  async function getIndex() {
    if (indexCache && Date.now() - indexAt < INDEX_TTL_MS) return indexCache;
    if (!indexPending) {
      indexPending = getText(INDEX_URL, 25000).then(xml => {
        const rows = parseIndex(xml);
        if (!rows.length) throw new Error('ToonTales catalogue is unavailable right now.');
        indexCache = buildIndex(rows); indexAt = Date.now();
        return indexCache;
      });
    }
    try { return await indexPending; }
    catch (e) { if (indexCache) return indexCache; throw e; }
    finally { indexPending = null; }
  }

  const byViews = rows => rows.slice().sort((a, b) => b.views - a.views);

  function shortCard(r) {
    return { id: r.href, href: r.href, title: r.title, image: r.image, poster: r.image, description: r.description, type: 'Short' };
  }

  function groupCard(g) {
    const art = byViews(g.rows)[0].image;
    const what = g.kind === 'series' ? 'cartoons' : 'cartoons with ' + g.name;
    const href = BASE + '/' + g.key + '/';
    return { id: href, href, title: g.name, image: art, poster: art, description: g.rows.length + ' ' + what + '.', type: 'TV' };
  }

  function findGroup(index, href) {
    const m = String(href || '').match(/\/(series|characters)\/([^/?#]+)/);
    return m ? index.groups[m[1] + '/' + m[2]] || null : null;
  }

  function findShort(index, href) {
    const m = String(href || '').match(/\/short\/([^/?#]+)/);
    return m ? index.byHref[BASE + '/short/' + m[1]] || null : null;
  }

  async function searchResults(query) {
    const index = await getIndex();
    const q = normalize(query);
    if (!q) {
      return index.list.filter(g => g.kind === 'series').map(groupCard).concat(byViews(index.rows).slice(0, 24).map(shortCard));
    }
    const words = q.split(' ');
    const score = name => {
      const n = normalize(name);
      if (n === q) return 0;
      if (n.indexOf(q + ' ') === 0) return 1;
      if ((' ' + n + ' ').indexOf(' ' + q + ' ') >= 0) return 2;
      if (words.every(w => n.indexOf(w) >= 0)) return 3;
      return 9;
    };
    const rank = (items, name) => items.map((x, i) => ({ x, i, s: score(name(x)) })).filter(x => x.s < 9)
      .sort((a, b) => a.s - b.s || a.i - b.i);
    const groups = rank(index.list, g => g.name).sort((a, b) => a.s - b.s || (a.x.kind === 'series' ? -1 : 1) - (b.x.kind === 'series' ? -1 : 1));
    const shorts = rank(byViews(index.rows), r => r.title);
    const exact = shorts.filter(x => x.s === 0);
    const out = groups.filter(x => x.s === 0).map(x => groupCard(x.x))
      .concat(exact.map(x => shortCard(x.x)), groups.filter(x => x.s > 0).map(x => groupCard(x.x)),
        shorts.filter(x => x.s > 0).map(x => shortCard(x.x)));
    return out.slice(0, 40);
  }

  async function extractDetails(href) {
    const index = await getIndex();
    const group = findGroup(index, href);
    if (group) {
      const card = groupCard(group);
      return Object.assign(card, { genres: ['Cartoon'], episodesCount: group.rows.length });
    }
    const row = findShort(index, href);
    if (!row) throw new Error('This cartoon is no longer on ToonTales.');
    return Object.assign(shortCard(row), { genres: ['Cartoon'].concat(row.series ? [row.series] : []), episodesCount: 1 });
  }

  async function extractEpisodes(href) {
    const index = await getIndex();
    const group = findGroup(index, href);
    const single = group ? null : findShort(index, href);
    const rows = group ? group.rows : single ? [single] : [];
    return rows.map((r, i) => ({
      number: i + 1, title: r.title, name: r.title, href: r.href, image: r.image, thumbnail: r.image,
      description: r.description, duration: r.seconds
    }));
  }

  async function extractStreamUrl(href) {
    const row = findShort(await getIndex(), href);
    if (!row) return { streams: [], subtitles: [], error: { code: 'not_found', message: 'This cartoon is no longer on ToonTales.' } };
    return {
      url: row.video, headers: HEADERS, streamType: 'mp4', kind: 'mp4', quality: 'Original',
      streams: ['Original', row.video], subtitles: []
    };
  }

  async function discoveryHome() {
    const index = await getIndex();
    const cards = rows => rows.slice(0, 24).map(shortCard);
    const feed = id => ({ mode: 'feed', feedId: id });
    const series = SERIES.map(name => index.groups['series/' + slug(name)]).filter(Boolean);
    const characters = index.list.filter(g => g.kind === 'characters').sort((a, b) => b.rows.length - a.rows.length);
    const sections = [
      { id: 'popular', title: 'Most Watched', style: 'hero', items: cards(byViews(index.rows)).slice(0, 8) },
      { id: 'series', title: 'Shows', style: 'poster', items: series.map(groupCard) },
      { id: 'characters', title: 'Characters', style: 'poster', items: characters.slice(0, 24).map(groupCard) }
    ];
    series.forEach(g => sections.push({ id: g.key, title: g.name, style: 'poster', items: cards(byViews(g.rows)), viewAll: feed(g.key) }));
    return { sections: sections.filter(s => s.items.length) };
  }

  async function discoveryFeed(feedId, page) {
    const index = await getIndex();
    const group = index.groups[String(feedId || '')];
    const rows = byViews(group ? group.rows : index.rows);
    const p = Math.max(1, Number(page) || 1), size = 30;
    return { items: rows.slice((p - 1) * size, p * size).map(shortCard), page: p, hasMore: p * size < rows.length };
  }

  Object.assign(globalThis, { searchResults, extractDetails, extractEpisodes, extractStreamUrl, discoveryHome, discoveryFeed });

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
