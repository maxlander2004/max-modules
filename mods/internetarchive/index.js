/**
 * Internet Archive 1.0.0 - public-domain films and classic TV from archive.org.
 * Catalogue: archive.org's open advanced search across its free film and
 * classic-TV collections. Streams: direct MP4 files served from
 * archive.org/download, one entry per MP4 rendition with its real height
 * (for example 480p and 240p for His Girl Friday). No token is used.
 * TV items list their episodes as files named "S01E01" inside one item.
 */
(function () {
  'use strict';

  var MODULE = 'Internet Archive';
  var SITE = 'https://archive.org';
  var SEARCH = SITE + '/advancedsearch.php';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  var COLLECTIONS = '(feature_films OR feature_films_unsorted OR classic_tv OR classic_tv_1950s OR classic_tv_1960s OR classic_tv_1970s OR film_noir OR sci-fi_horror OR silent_films OR comedy_films OR short_films OR television)';
  var TV_COLLECTIONS = /^(classic_tv|classic_tv_\d+s|television|tv|classic_tv_series)$/i;

  var FEEDS = {
    'ia-feature_films': { title: 'Classic Feature Films', query: 'collection:(feature_films)' },
    'ia-classic_tv': { title: 'Classic TV', query: 'collection:(classic_tv)' },
    'ia-film_noir': { title: 'Film Noir', query: 'collection:(film_noir)' },
    'ia-sci-fi_horror': { title: 'Sci-Fi & Horror', query: 'collection:(sci-fi_horror)' },
    'ia-silent_films': { title: 'Silent Films', query: 'collection:(silent_films)' },
    'ia-comedy_films': { title: 'Comedy Films', query: 'collection:(comedy_films)' }
  };

  function log(msg) {
    try { console.log('[' + MODULE + '] ' + String(msg || '')); } catch (_) {}
  }
  function clean(value) {
    return String(value == null ? '' : value).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function enc(value) { return encodeURIComponent(String(value == null ? '' : value)); }
  function first(value) {
    if (Array.isArray(value)) return value.length ? value[0] : '';
    return value == null ? '' : value;
  }
  function asList(value) {
    if (Array.isArray(value)) return value.filter(function (v) { return v != null && v !== ''; });
    return value ? [value] : [];
  }

  function withTimeout(promise, ms, label) {
    var timer;
    return Promise.race([
      promise,
      new Promise(function (_, reject) {
        timer = setTimeout(function () { reject(new Error(MODULE + ' ' + (label || 'request') + ' timed out')); }, Math.max(1, ms));
      })
    ]).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
  }

  async function readText(res) {
    if (!res) return '';
    if (typeof res.body === 'string' && res.body) return res.body;
    if (typeof res.text === 'function') {
      try { var t = await res.text(); if (typeof t === 'string' && t) return t; } catch (_) {}
    }
    if (res.body && typeof res.body === 'object') {
      try { return JSON.stringify(res.body); } catch (_) {}
    }
    return '';
  }

  async function request(url, headers, timeoutMs) {
    var h = Object.assign({ 'User-Agent': UA, Accept: 'application/json,text/plain,*/*', Referer: SITE + '/' }, headers || {});
    var call;
    if (typeof fetchv2 === 'function') call = fetchv2(url, h, 'GET', null);
    else if (typeof fetch === 'function') call = fetch(url, { headers: h });
    else throw new Error(MODULE + ': no HTTP transport available');
    var res = await withTimeout(call, timeoutMs || 15000, 'request');
    var text = await readText(res);
    var status = Number(res && res.status) || 0;
    return { status: status, ok: status >= 200 && status < 300, text: text };
  }

  async function getJson(url, timeoutMs) {
    var res = await request(url, null, timeoutMs);
    if (!res.ok) throw new Error(MODULE + ': archive.org answered HTTP ' + res.status);
    try { return JSON.parse(res.text); } catch (_) { throw new Error(MODULE + ': archive.org returned invalid JSON'); }
  }

  // ---- hrefs and file helpers ---------------------------------------------

  function parseHref(value) {
    var raw = String(value || '').trim();
    var m = raw.match(/^(?:https?:\/\/)?(?:www\.)?archive\.org\/(?:details|download|embed)\/([^\/?#]+)(?:\/(.+))?$/i);
    if (!m) m = raw.match(/^ia:([^:\/?#]+)(?::(.+))?$/i);
    if (!m) return null;
    return { id: decodeURIComponent(m[1]), file: m[2] ? decodeURIComponent(m[2]) : '' };
  }

  function itemHref(id) { return SITE + '/details/' + enc(id); }
  function fileHref(id, file) {
    var parts = String(file || '').split('/').map(enc).join('/');
    return SITE + '/details/' + enc(id) + '/' + parts;
  }
  function downloadUrl(id, file) {
    var parts = String(file || '').split('/').map(enc).join('/');
    return SITE + '/download/' + enc(id) + '/' + parts;
  }

  function isPlayable(name) {
    var n = String(name || '');
    if (!/\.(mp4|m4v|webm)$/i.test(n)) return false;
    if (/\.ia\.mp4$/i.test(n) || /_thumb\.(mp4|m4v)$/i.test(n)) return false;
    return true;
  }

  // "Dragnet (1951) - S01E01 - The Human Bomb.mp4" -> {season:1, episode:1, title:'The Human Bomb'}
  function parseEpisodeName(name) {
    var base = String(name || '').split('/').pop().replace(/\.[a-z0-9]+$/i, '');
    var m = base.match(/S(\d{1,2})\s*[._-]?\s*E(\d{1,3})/i) || base.match(/(?:^|[^0-9])(\d{1,2})x(\d{1,3})(?:[^0-9]|$)/i);
    if (!m) return null;
    var title = base.slice(m.index + m[0].length).replace(/^[\s._\-–—:]+/, '').replace(/[._]+/g, ' ').trim();
    if (!title) title = base.replace(/[._]+/g, ' ').trim();
    return { season: Number(m[1]) || 1, episode: Number(m[2]) || 0, title: title || ('Episode ' + m[2]) };
  }

  // Rendition key: strip the extension and IA's size suffixes, keep the episode tag.
  function renditionKey(name) {
    var base = String(name || '').split('/').pop().replace(/\.[a-z0-9]+$/i, '');
    return base.replace(/[._\-\s]*\d+k(b|bps)?$/i, '').replace(/[._\-\s]*512kb$/i, '').replace(/[._\-\s]+$/, '').toLowerCase();
  }

  function heightOf(file) {
    var h = Number(file && file.height) || 0;
    var w = Number(file && file.width) || 0;
    if (h > 0) return h;
    if (w > 0) return Math.round(w * 9 / 16);
    return 0;
  }

  function videoFiles(info) {
    return (info && info.files ? info.files : []).filter(function (f) { return f && isPlayable(f.name); });
  }

  function isSeries(info) {
    var vids = videoFiles(info);
    var count = 0;
    for (var i = 0; i < vids.length; i += 1) if (parseEpisodeName(vids[i].name)) count += 1;
    return count >= 1 && (vids.length > 1 || count > 0);
  }

  function collectionsOf(item) {
    var meta = (item && item.metadata) || {};
    return asList(meta.collection).map(function (c) { return String(c); });
  }

  function itemTypeFromCollections(cols, title) {
    for (var i = 0; i < cols.length; i += 1) if (TV_COLLECTIONS.test(cols[i])) return 'tv';
    if (/^(classic_tv|classic_tv_\d+s|television|tv|classic_tv_series)$/i.test(cols.join(' '))) return 'tv';
    return 'movie';
  }

  function posterOf(id) { return 'https://archive.org/services/img/' + encodeURIComponent(id); }

  function mapDoc(doc) {
    if (!doc || !doc.identifier) return null;
    var id = String(doc.identifier);
    var title = (clean(first(doc.title)) || id).replace(/\s*\(\d{4}\)\s*$/, '');
    var cols = asList(doc.collection).map(String);
    var type = itemTypeFromCollections(cols, title);
    var year = String(first(doc.year) || first(doc.date) || '').slice(0, 4);
    var img = posterOf(id);
    return {
      id: itemHref(id),
      href: itemHref(id),
      title: title + (year ? ' (' + year + ')' : ''),
      image: img,
      poster: img,
      type: type,
      mediaType: type,
      year: year || undefined
    };
  }

  // ---- Catalogue ----------------------------------------------------------

  function lucene(q) {
    return String(q || '').replace(/[+\-!(){}[\]^"~*?:\\\/]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  async function searchDocs(queryText, page, rows) {
    var url = SEARCH + '?q=' + enc(queryText) +
      '&fl[]=identifier&fl[]=title&fl[]=year&fl[]=date&fl[]=downloads&fl[]=collection&fl[]=mediatype' +
      '&sort[]=' + enc('downloads desc') + '&rows=' + (rows || 20) + '&page=' + (page || 1) + '&output=json';
    var data = await getJson(url, 20000);
    return (data && data.response && Array.isArray(data.response.docs)) ? data.response.docs : [];
  }

  async function searchResults(query, page) {
    var q = lucene(query);
    var p = Math.max(1, Number(page) || 1);
    if (!q) {
      var docs0 = await searchDocs('collection:(feature_films) AND mediatype:movies', p, 20);
      return docs0.map(mapDoc).filter(Boolean);
    }
    var docs = await searchDocs('title:(' + q + ') AND mediatype:movies AND collection:(' + COLLECTIONS + ')', p, 20);
    if (docs.length < 3) {
      try {
        var loose = await searchDocs('(' + q + ') AND mediatype:movies AND collection:(' + COLLECTIONS + ')', p, 20);
        var seen = {};
        docs.concat(loose).forEach(function (d) { if (d && d.identifier) seen[d.identifier] = d; });
        docs = Object.keys(seen).map(function (k) { return seen[k]; });
      } catch (_) {}
    }
    return docs.map(mapDoc).filter(Boolean).slice(0, 40);
  }

  async function metadata(id) {
    var info = await getJson(SITE + '/metadata/' + enc(id), 15000);
    if (!info || !info.metadata) throw new Error(MODULE + ': archive.org has no item ' + id);
    return info;
  }

  async function extractDetails(urlOrId) {
    var ref = parseHref(urlOrId);
    if (!ref) return { title: 'Unavailable', description: 'Select an exact Internet Archive item.' };
    var info = await metadata(ref.id);
    var meta = info.metadata || {};
    var title = (clean(first(meta.title)) || ref.id).replace(/\s*\(\d{4}\)\s*$/, '');
    var type = isSeries(info) || itemTypeFromCollections(collectionsOf(info), title) === 'tv' ? 'tv' : 'movie';
    var year = String(first(meta.year) || first(meta.date) || '').slice(0, 4);
    var desc = clean(joinValue(meta.description)).slice(0, 900);
    var img = posterOf(ref.id);
    var vids = videoFiles(info);
    var runtime = '';
    for (var i = 0; i < vids.length; i += 1) if (vids[i].length) { runtime = vids[i].length; break; }
    return {
      id: itemHref(ref.id),
      href: itemHref(ref.id),
      title: title + (year ? ' (' + year + ')' : ''),
      image: img,
      poster: img,
      type: type,
      mediaType: type,
      year: year || undefined,
      description: desc,
      synopsis: desc,
      genres: asList(meta.subject).map(function (s) { return clean(String(s)).split(';')[0]; }).filter(Boolean).slice(0, 6),
      status: 'Free on Internet Archive',
      airdate: clean(first(meta.date) || first(meta.publicdate) || year),
      creator: clean(first(meta.creator)) || undefined,
      runtime: runtime ? Math.round(Number(runtime) / 60) || undefined : undefined
    };
  }

  function joinValue(value) {
    if (Array.isArray(value)) return value.map(function (v) { return String(v == null ? '' : v); }).join(' ');
    return value == null ? '' : String(value);
  }

  async function extractEpisodes(seriesId) {
    var ref = parseHref(seriesId);
    if (!ref) return [];
    var info = await metadata(ref.id);
    var vids = videoFiles(info);
    if (!vids.length) return [];
    var hasEpisodes = vids.some(function (f) { return parseEpisodeName(f.name); });
    if (!hasEpisodes && renditionKeys(vids).length <= 1) {
      return [{ id: fileHref(ref.id, vids[0].name), href: fileHref(ref.id, vids[0].name), number: 1, episodeNumber: 1, title: 'Movie' }];
    }
    var rows = [], seen = {};
    vids.forEach(function (f) {
      var ep = parseEpisodeName(f.name);
      var key = ep ? (ep.season + 'x' + ep.episode) : renditionKey(f.name);
      if (seen[key]) return;
      seen[key] = true;
      var title = ep ? ep.title : String(f.name).split('/').pop().replace(/\.[a-z0-9]+$/i, '').replace(/[._]+/g, ' ');
      rows.push({
        id: fileHref(ref.id, f.name),
        href: fileHref(ref.id, f.name),
        season: ep ? ep.season : 1,
        number: ep ? ep.episode : rows.length + 1,
        episodeNumber: ep ? ep.episode : rows.length + 1,
        title: title || ('Episode ' + (rows.length + 1))
      });
    });
    return rows.sort(function (a, b) { return a.season - b.season || a.number - b.number || a.title.localeCompare(b.title); }).slice(0, 400);
  }

  function renditionKeys(vids) {
    var keys = {}, order = [];
    vids.forEach(function (f) {
      var k = renditionKey(f.name);
      if (!keys[k]) { keys[k] = true; order.push(k); }
    });
    return order;
  }

  // ---- Streams ------------------------------------------------------------

  function streamHeaders() {
    return { 'User-Agent': UA, Referer: SITE + '/', Accept: 'video/mp4,video/*,*/*' };
  }

  function fileLabel(f) {
    var h = heightOf(f);
    var fmt = clean(f.format || '');
    var kind = /h\.?264/i.test(fmt) ? 'H.264' : (/mpeg4|mp4/i.test(fmt) ? 'MP4' : (fmt || 'MP4'));
    return h ? (h + 'p \u00b7 ' + kind) : kind;
  }

  async function extractStreamUrl(episodeHref) {
    var ref = parseHref(episodeHref);
    if (!ref) return { streams: [], subtitles: [], error: { message: 'Invalid Internet Archive link.' } };
    var info = await metadata(ref.id);
    var vids = videoFiles(info);
    if (!vids.length) return { streams: [], subtitles: [], error: { message: 'This item has no MP4 file.' } };

    var chosen;
    if (!ref.file) {
      // Item link without a file: pick the best rendition of the first episode.
      chosen = [vids.slice().sort(function (a, b) { return (heightOf(b) || 0) - (heightOf(a) || 0) || (Number(b.size) || 0) - (Number(a.size) || 0); })[0]];
    } else {
      var targetName = ref.file;
      var exact = vids.filter(function (f) { return f.name === targetName; });
      var baseKey = renditionKey(targetName);
      var ep = parseEpisodeName(targetName);
      chosen = vids.filter(function (f) {
        if (f.name === targetName) return true;
        if (renditionKey(f.name) !== baseKey) return false;
        var e2 = parseEpisodeName(f.name);
        if (ep && e2) return ep.season === e2.season && ep.episode === e2.episode;
        return true;
      });
      if (!chosen.length && exact.length) chosen = exact;
      if (!chosen.length) chosen = [vids[0]];
    }
    var hdrs = streamHeaders();
    var entries = [];
    var seen = {};
    chosen.forEach(function (f) {
      if (!f || !f.name || seen[f.name]) return;
      seen[f.name] = true;
      var h = heightOf(f);
      var label = fileLabel(f);
      entries.push({
        url: downloadUrl(ref.id, f.name),
        type: 'mp4',
        streamType: 'mp4',
        quality: label,
        label: label,
        height: h || undefined,
        width: Number(f.width) || undefined,
        format: clean(f.format || '') || undefined,
        headers: hdrs,
        requiresHeaders: false,
        lang: 'en'
      });
    });
    entries.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });
    if (!entries.length) return { streams: [], subtitles: [], error: { message: 'No playable MP4 rendition was found.' } };
    var primary = entries.filter(function (e) { return e.height && e.height <= 1080; })[0] || entries[0];
    return {
      url: primary.url,
      streams: entries,
      headers: hdrs,
      streamType: 'mp4',
      quality: primary.label,
      defaultQuality: primary.label,
      qualities: entries,
      subtitles: [],
      lang: 'en',
      provider: 'internetarchive'
    };
  }

  // ---- Discovery ----------------------------------------------------------

  async function feedItems(feedId, page) {
    var feed = FEEDS[feedId] || FEEDS['ia-feature_films'];
    var docs = await searchDocs(feed.query + ' AND mediatype:movies', page, 20);
    return docs.map(mapDoc).filter(Boolean);
  }

  async function discoveryHome() {
    var ids = Object.keys(FEEDS).slice(0, 5), sections = [];
    for (var i = 0; i < ids.length; i += 1) {
      try {
        var items = await feedItems(ids[i], 1);
        if (items.length) sections.push({ id: ids[i], title: FEEDS[ids[i]].title, style: 'poster', items: items });
      } catch (_) {}
    }
    return { sections: sections };
  }

  async function discoveryFeed(feedId, page) {
    var key = FEEDS[feedId] ? feedId : 'ia-feature_films';
    var p = Math.max(1, Number(page) || 1);
    var items = await feedItems(key, p);
    return { feedId: key, page: p, items: items, hasMore: items.length >= 20 };
  }

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;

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
