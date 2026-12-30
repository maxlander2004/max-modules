/**
 * MyFlixer 0.1.0 — myflixer.win catalogue + VidMoly/kaembed HLS resolution.
 * Chain: search HTML -> detail page -> ajax player token -> server list
 *        -> VidMoly mirror (0123movie.space) -> kaembed JW config -> HLS master.
 * No browser, no captcha, no credentials. Movies and TV series.
 */
(function () {
  'use strict';

  var MODULE = 'MyFlixer';
  var BASE = 'https://myflixer.win';
  var KA = 'https://kaembed.net';
  var UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  var PREFERRED = ['Vidmoly', 'UpCloud', 'Streamhide', 'Netu', 'Videasy', 'Vidsrc'];
  var HDRS = {
    'User-Agent': UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  var STREAM_HDRS = {
    'User-Agent': UA,
    Accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,video/*,*/*',
    Referer: KA + '/',
    Origin: KA,
  };

  function log(msg) {
    try { console.log('[' + MODULE + '] ' + String(msg || '')); } catch (_) {}
  }

  async function readBody(res) {
    if (!res) return '';
    if (typeof res.text === 'string' && res.text) return res.text;
    if (typeof res.body === 'string' && res.body) return res.body;
    // JSON responses arrive with an EMPTY body/text and only json() populated,
    // so an empty text() must fall through to json() before giving up.
    if (typeof res.text === 'function') {
      try {
        var t = await res.text();
        if (typeof t === 'string' && t) return t;
      } catch (_) {}
    }
    var parsed = res.json;
    if (typeof parsed === 'function') {
      try { parsed = await parsed(); } catch (_) { parsed = null; }
    }
    if (parsed != null) {
      try { return typeof parsed === 'string' ? parsed : JSON.stringify(parsed); } catch (_) {}
    }
    return '';
  }

  async function request(url, hdrs, opts) {
    var options = opts || {};
    var headers = {};
    var key;
    for (key in HDRS) if (Object.prototype.hasOwnProperty.call(HDRS, key)) headers[key] = HDRS[key];
    if (hdrs) for (key in hdrs) if (Object.prototype.hasOwnProperty.call(hdrs, key)) headers[key] = hdrs[key];
    var res = null;
    try {
      if (typeof fetchv2 === 'function') {
        res = await fetchv2(url, headers, 'GET', null, options);
      } else if (typeof fetch === 'function') {
        res = await fetch(url, { method: 'GET', headers: headers, redirect: options.followRedirects === false ? 'manual' : 'follow' });
      }
    } catch (error) {
      return { ok: false, status: 0, text: '', json: null, headers: {}, url: url };
    }
    var text = await readBody(res);
    var status = Number(res && res.status) || 0;
    var out = {
      ok: status >= 200 && status < 400,
      status: status,
      text: text || '',
      headers: (res && res.headers) || {},
      url: (res && res.url) || url,
    };
    if (!out.text && typeof res.text === 'function') {
      try { out.text = (await res.text()) || ''; } catch (_) {}
    }
    if (out.text) {
      try { out.json = JSON.parse(out.text); } catch (_) { out.json = null; }
    }
    return out;
  }

  function clean(value) {
    return String(value == null ? '' : value)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function absolute(url) {
    var value = String(url || '').trim();
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;
    if (value.charAt(0) === '/' && value.charAt(1) === '/') return 'https:' + value;
    if (value.charAt(0) === '/') return BASE + value;
    return BASE + '/' + value.replace(/^\.?\//, '');
  }

  // The app JS sandbox does not always expose URL; parse by hand.
  function pathOf(url) {
    var text = String(url || '');
    var m = text.match(/^https?:\/\/[^/]+(\/[^?#]*)?/i);
    if (m) return m[1] || '/';
    return text;
  }

  function resolveUrl(base, rel) {
    var value = String(rel || '').trim();
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;
    var m = String(base || '').match(/^(https?:\/\/[^/]+)(\/[^?#]*)?/i);
    var origin = m ? m[1] : '';
    if (!origin) return value;
    if (value.charAt(0) === '/') return origin + value;
    var path = (m && m[2]) || '/';
    path = path.replace(/[^/]*$/, '');
    return origin + path + value;
  }

  function isSeries(url) {
    return pathOf(url).indexOf('/series/') === 0;
  }

  // ---------- listing ----------

  function parseCards(html) {
    var out = [];
    var seen = {};
    if (!html) return out;
    var chunks = String(html).split('class="flw-item"');
    var i;
    for (i = 1; i < chunks.length; i += 1) {
      var block = chunks[i];
      var hrefMatch = block.match(/href="(https?:\/\/(?:www\.)?myflixer\.[a-z]+\/(?:movie|series)\/[^"#?]+)"/i);
      if (!hrefMatch) continue;
      var href = hrefMatch[1];
      if (seen[href]) continue;
      var titleMatch = block.match(/<h3 class="film-name">\s*<a[^>]*?title="([^"]*)"/i) ||
        block.match(/<h3 class="film-name">\s*<a[^>]*>([\s\S]*?)<\/a>/i);
      var title = clean(titleMatch && titleMatch[1]);
      if (!title) {
        titleMatch = block.match(/title="([^"]+)" alt="/i);
        title = clean(titleMatch && titleMatch[1]);
      }
      if (!title) title = 'Untitled';
      var imgMatch = block.match(/<img[^>]*?src="([^"]+)"[^>]*class="[^"]*film-poster-img/i) ||
        block.match(/<img[^>]*class="[^"]*film-poster-img[^"]*"[^>]*?src="([^"]+)"/i) ||
        block.match(/<img[^>]*?src="([^"]+)"/i);
      var image = imgMatch ? absolute(imgMatch[1]) : '';
      if (/\.svg($|\?)/i.test(image)) image = '';
      var metaMatch = block.match(/<div class="fd-infor">([\s\S]*?)<\/div>/i);
      var meta = clean(metaMatch && metaMatch[1]);
      var yearMatch = meta.match(/\b(19|20)\d{2}\b/);
      seen[href] = true;
      out.push({
        href: href,
        title: title,
        image: image,
        description: meta,
        type: /\/series\//i.test(href) ? 'series' : 'movie',
        year: yearMatch ? Number(yearMatch[0]) : 0,
      });
    }
    return out;
  }

  // Exact-title hits first so the obvious match is the first card the app opens.
  function rank(items, query) {
    var needle = clean(query).toLowerCase();
    function score(item) {
      var title = clean(item.title).toLowerCase();
      if (title === needle) return 0;
      if (title.indexOf(needle) === 0) return 1;
      if (title.indexOf(needle) >= 0) return 2;
      return 3;
    }
    return items
      .map(function (item, index) { return { item: item, index: index, score: score(item) }; })
      .sort(function (a, b) {
        if (a.score !== b.score) return a.score - b.score;
        // Same title: the long-running series is the canonical entry, and of two
        // series the earlier one is the original run rather than a remake.
        var ta = a.item.type === 'series' ? 0 : 1;
        var tb = b.item.type === 'series' ? 0 : 1;
        if (ta !== tb) return ta - tb;
        if (a.score === 0) {
          var ya = Number(a.item.year) || 9999;
          var yb = Number(b.item.year) || 9999;
          if (ya !== yb) return ya - yb;
        }
        return a.index - b.index;
      })
      .map(function (row) { return row.item; });
  }

  async function searchResults(query) {
    var q = String(query == null ? '' : query).trim();
    var url = q ? BASE + '/search?keyword=' + encodeURIComponent(q) : BASE + '/home/';
    var res = await request(url);
    if (!res.ok || !res.text) return [];
    var items = parseCards(res.text);
    if (!items.length && q) {
      var alt = await request(BASE + '/search/' + encodeURIComponent(q) + '/');
      if (alt.ok) items = parseCards(alt.text);
    }
    if (q) items = rank(items, q);
    return items;
  }

  async function discoveryHome() {
    var sections = [];
    try {
      var home = await request(BASE + '/home/');
      var trending = parseCards(home.text).slice(0, 30);
      if (trending.length) {
        sections.push({ id: 'myflixer-trending', title: 'Trending', style: 'poster', items: trending, viewAll: { feedId: 'movies', page: 1, mode: 'feed' } });
      }
      var movies = await request(BASE + '/movies/');
      var movieItems = parseCards(movies.text).slice(0, 30);
      if (movieItems.length) {
        sections.push({ id: 'myflixer-movies', title: 'Latest Movies', style: 'poster', items: movieItems, viewAll: { feedId: 'movies', page: 1, mode: 'feed' } });
      }
      var series = await request(BASE + '/tv-series/');
      var seriesItems = parseCards(series.text).slice(0, 30);
      if (seriesItems.length) {
        sections.push({ id: 'myflixer-series', title: 'Latest TV Shows', style: 'poster', items: seriesItems, viewAll: { feedId: 'series', page: 1, mode: 'feed' } });
      }
    } catch (_) {}
    return { sections: sections };
  }

  async function discoveryFeed(feedId, page) {
    var feed = String(feedId || 'movies');
    var pageNumber = Math.max(1, Number(page) || 1);
    var root = feed === 'series' ? '/tv-series/' : '/movies/';
    var url = BASE + root + (pageNumber > 1 ? 'page/' + pageNumber + '/' : '');
    var res = await request(url);
    var items = res.ok ? parseCards(res.text) : [];
    return { feedId: feed, page: pageNumber, items: items.slice(0, 50), hasMore: items.length > 0 };
  }

  // ---------- details ----------

  async function extractDetails(urlOrId) {
    var url = absolute(urlOrId);
    var res = await request(url);
    if (!res.ok || !res.text) throw new Error('MyFlixer: could not open ' + url);
    var html = res.text;
    var titleMatch = html.match(/<h2 class="heading-name">\s*<a[^>]*>([\s\S]*?)<\/a>/i);
    var title = clean(titleMatch && titleMatch[1]);
    if (!title) {
      var og = html.match(/<meta property="og:title" content="([^"]+)"/i);
      title = clean(og && og[1]);
    }
    var descMatch = html.match(/<div class="description">([\s\S]*?)<\/div>/i);
    var description = clean(descMatch && descMatch[1]);
    var poster = '';
    var pm = html.match(/class="film-poster-img"[\s\S]{0,300}?src="([^"]+)"/i);
    if (pm) poster = absolute(pm[1]);
    var yearMatch = html.match(/\b(19|20)\d{2}\b/);
    var type = isSeries(url) ? 'series' : 'movie';
    return {
      title: title || 'Untitled',
      description: description,
      image: poster,
      year: yearMatch ? Number(yearMatch[0]) : 0,
      type: type,
      url: url,
      href: url,
      subAvailable: true,
      dubAvailable: false,
    };
  }

  // ---------- episodes ----------

  function parseEpisodeAnchors(html, season) {
    var out = [];
    var seen = {};
    var re = /<a\b[^>]*class="[^"]*eps-item[^"]*"[^>]*>/gi;
    var m;
    while ((m = re.exec(html)) !== null) {
      var tag = m[0];
      var hrefM = tag.match(/href="([^"]+)"/i);
      if (!hrefM) continue;
      var href = absolute(hrefM[1]);
      if (seen[href]) continue;
      var titleM = tag.match(/title="([^"]*)"/i);
      var label = clean(titleM && titleM[1]);
      var epM = href.match(/\/(\d+)-(\d+)\/?$/) || label.match(/Eps\s+(\d+)/i);
      var number = 0;
      var seasonNo = season;
      if (epM && epM.length >= 3) {
        seasonNo = Number(epM[1]) || season;
        number = Number(epM[2]) || 0;
      } else if (epM) {
        number = Number(epM[1]) || 0;
      }
      if (!number) continue;
      seen[href] = true;
      out.push({
        id: href,
        href: href,
        season: seasonNo,
        number: number,
        episodeNumber: number,
        title: label || 'S' + seasonNo + 'E' + number,
        subAvailable: true,
        dubAvailable: false,
      });
    }
    return out;
  }

  async function extractEpisodes(seriesRef) {
    var url = absolute(seriesRef);
    if (!isSeries(url)) {
      return [{ id: url, href: url, number: 1, episodeNumber: 1, season: 1, title: 'Movie', subAvailable: true, dubAvailable: false }];
    }
    var page = await request(url);
    if (!page.ok || !page.text) return [];
    var html = page.text;
    var seasons = [];
    var seen = {};
    var reTok = /data-ss="(\d+)"\s+data-id="([^"]+)"/g;
    var m;
    while ((m = reTok.exec(html)) !== null) {
      var num = Number(m[1]);
      if (!num || seen[num]) continue;
      seen[num] = true;
      seasons.push({ season: num, token: m[2] });
    }
    if (!seasons.length) {
      var cur = html.match(/const current_url = '([^']+)'/);
      if (cur) seasons.push({ season: 1, token: '' , url: cur[1] });
    }
    seasons.sort(function (a, b) { return a.season - b.season; });
    var out = [];
    var i;
    for (i = 0; i < seasons.length && i < 40; i += 1) {
      var season = seasons[i];
      var listUrl = season.url || (BASE + '/ajax/ajax.php?episode=' + encodeURIComponent(season.token));
      var res = await request(listUrl, { Referer: url });
      if (!res.ok || !res.text) continue;
      out = out.concat(parseEpisodeAnchors(res.text, season.season));
    }
    return out;
  }

  // ---------- stream ----------

  function parseServers(html) {
    var out = [];
    var re = /<a\b[^>]*data-srv="([^"]+)"[^>]*data-id="([^"]+)"/gi;
    var m;
    while ((m = re.exec(html)) !== null) {
      out.push({ name: m[1], url: m[2] });
    }
    if (!out.length) {
      var re2 = /data-id="([^"]+)"[^>]*data-srv="([^"]+)"/gi;
      while ((m = re2.exec(html)) !== null) out.push({ name: m[2], url: m[1] });
    }
    return out;
  }

  function orderServers(list) {
    var rank = {};
    PREFERRED.forEach(function (name, idx) { rank[name.toLowerCase()] = idx; });
    return list.slice().sort(function (a, b) {
      var ra = rank[String(a.name).toLowerCase()];
      var rb = rank[String(b.name).toLowerCase()];
      if (ra == null) ra = 90;
      if (rb == null) rb = 90;
      return ra - rb;
    });
  }

  // indexOf scan instead of a quoted-URL regex: an unbounded [^"']+ quantifier
  // over a 40 KB embed page backtracks long enough to kill the app's JS runtime.
  function findMasterUrl(html) {
    var text = String(html || '');
    var at = text.indexOf('.m3u8');
    while (at >= 0) {
      var start = at;
      var guard = 0;
      while (start > 0 && guard < 400) {
        var prev = text.charAt(start - 1);
        if (prev === '"' || prev === "'" || prev === ' ' || prev === '(' || prev === '=') break;
        start -= 1;
        guard += 1;
      }
      var end = at;
      guard = 0;
      while (end < text.length && guard < 600) {
        var ch = text.charAt(end);
        if (ch === '"' || ch === "'" || ch === ')' || ch === ' ' || ch === '\n' || ch === '\r') break;
        end += 1;
        guard += 1;
      }
      var candidate = text.slice(start, end).trim();
      var http = candidate.indexOf('http');
      if (http >= 0) return candidate.slice(http);
      at = text.indexOf('.m3u8', at + 5);
    }
    return '';
  }

  function firstMatch(text, patterns) {
    var i;
    for (i = 0; i < patterns.length; i += 1) {
      var m = String(text || '').match(patterns[i]);
      if (m && m[1]) return m[1];
    }
    return '';
  }

  // Scan by anchor + bounded window: a cross-field lazy regex over a 40 KB embed
  // page backtracks for minutes inside the app's QuickJS runtime.
  function parseCaptions(html) {
    var out = [];
    var seen = {};
    var text = String(html || '');
    var anchor = "kind: 'captions'";
    var cursor = 0;
    while (cursor < text.length) {
      var at = text.indexOf(anchor, cursor);
      if (at < 0) break;
      cursor = at + anchor.length;
      var windowText = text.slice(Math.max(0, at - 900), at);
      // nearest .vtt before the anchor — the same array also carries a
      // 'kind: thumbnails' jpg slide track that must not be taken as a caption
      var vtt = null;
      var vttRe = /file:\s*'([^']+\.vtt[^']*)'/g;
      var vm;
      while ((vm = vttRe.exec(windowText)) !== null) vtt = vm[1];
      if (!vtt) continue;
      var labelMatch = windowText.match(/label:\s*'([^']*)'/);
      var file = absolute(vtt);
      if (!file || seen[file]) continue;
      seen[file] = true;
      var label = clean(labelMatch && labelMatch[1]) || 'English';
      out.push({
        id: file,
        url: file,
        file: file,
        label: label,
        language: /^[a-z]{2}$/i.test(label) ? label.toLowerCase() : 'en',
        lang: /^[a-z]{2}$/i.test(label) ? label.toLowerCase() : 'en',
        kind: 'subtitle',
        headers: STREAM_HDRS,
      });
    }
    return out;
  }

  function parseQualities(master, base) {
    var rows = [];
    var lines = String(master || '').split(/\r?\n/);
    var i;
    for (i = 0; i < lines.length; i += 1) {
      var line = lines[i].trim();
      if (line.indexOf('#EXT-X-STREAM-INF') !== 0) continue;
      var resM = line.match(/RESOLUTION=(\d+)x(\d+)/i);
      var j = i + 1;
      var url = '';
      while (j < lines.length) {
        var next = lines[j].trim();
        if (next && next.charAt(0) !== '#') { url = next; break; }
        j += 1;
      }
      if (!url) continue;
      var height = resM ? Number(resM[2]) : 0;
      rows.push({
        label: height ? height + 'p' : 'Auto',
        height: height,
        url: resolveUrl(base, url),
        headers: STREAM_HDRS,
      });
    }
    rows.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });
    return rows;
  }

  // Confirm the embed's master really is an HLS playlist and read its variants.
  // No segment/byte probe: the app's native bridge blocks on binary media, and
  // the player/S2 media gate verifies decodability of the URL we return.
  async function readMaster(masterUrl) {
    if (!masterUrl) return null;
    var master = await request(masterUrl, STREAM_HDRS);
    if (!master || !master.ok) return null;
    var body = String(master.text || '');
    if (body.indexOf('#EXTM3U') < 0) return null;
    return { qualities: parseQualities(body, masterUrl) };
  }

  // Hosts whose redirect target is a captcha wall or an unreachable network.
  var BLOCKED_HOST = /(?:^|\.)(?:vidsrc-embed\.ru|vidsrc\.cc|vidsrc\.to|vidfast\.(?:pro|vc)|player\.videasy\.(?:net|to)|videasy\.to|2embed\.[a-z]+)$/i;
  // The only embed family this module knows how to read an HLS master out of.
  var GOOD_HOST = /(?:^|\.)(?:kaembed\.(?:net|com)|moly\.(?:to|me)|vidmoly\.(?:to|biz))$/i;

  function headerValue(headers, name) {
    if (!headers) return '';
    var want = String(name).toLowerCase();
    var key;
    for (key in headers) {
      if (Object.prototype.hasOwnProperty.call(headers, key) && String(key).toLowerCase() === want) {
        return String(headers[key] || '');
      }
    }
    return '';
  }

  function hostOf(url) {
    var m = String(url || '').match(/^https?:\/\/([^/?#]+)/i);
    return m ? m[1].toLowerCase() : '';
  }

  // Read the 302 by hand: the app's native client follows redirects by default,
  // and following one into vidsrc/videasy stalls the JS runtime for the whole
  // resolve budget. Only kaembed-family embeds are followed.
  async function openEmbed(server) {
    var first = await request(server.url, { Referer: BASE + '/' }, { followRedirects: false });
    if (!first) return null;
    if (first.status >= 300 && first.status < 400) {
      var target = resolveUrl(server.url, headerValue(first.headers, 'location'));
      if (!target) return null;
      var host = hostOf(target);
      if (BLOCKED_HOST.test(host) || !GOOD_HOST.test(host)) {
        log('skip ' + host);
        return null;
      }
      var page = await request(target, { Referer: BASE + '/' });
      return page && page.ok && page.text ? page : null;
    }
    if (first.status === 200 && first.text) return first;
    return null;
  }

  async function resolveVidmoly(server) {
    var res = await openEmbed(server);
    if (!res) return null;
    var html = res.text;
    log('embed ' + html.length + 'b');
    var master = firstMatch(html, [
      /sources:\s*\[\s*\{\s*file:\s*'([^']+\.m3u8[^']*)'/i,
      /sources:\s*\[\s*\{\s*file:\s*"([^"]+\.m3u8[^"]*)"/i,
      /["'](https?:\/\/[^"']{0,400}\.m3u8[^"']{0,300})["']/i,
    ]);
    if (!master) master = findMasterUrl(html);
    if (!master) { log('no master in embed'); return null; }
    master = absolute(master);
    var check = await readMaster(master);
    if (!check) { log('master rejected'); return null; }
    var subtitles = parseCaptions(html);
    return {
      name: server.name,
      url: master,
      headers: STREAM_HDRS,
      streamType: 'hls',
      qualities: check.qualities,
      subtitles: subtitles,
    };
  }

  async function extractStreamUrl(episodeHref, lang) {
    // Honest refusal: this source carries the English audio track only.
    if (String(lang || '').toLowerCase() === 'dub') {
      throw new Error('MyFlixer: English audio only — no dub track for this title.');
    }
    var url = absolute(episodeHref);
    var t0 = Date.now();
    var page = await request(url);
    log('page ' + page.status + ' ' + (page.text ? page.text.length : 0) + 'b ' + (Date.now() - t0) + 'ms');
    if (!page.ok || !page.text) {
      return { streams: [], subtitles: [], lang: lang || 'sub', error: { message: 'MyFlixer could not open this title.' } };
    }
    var token = page.text.match(/const pl_url = '([^']+)'/);
    if (!token) {
      return { streams: [], subtitles: [], lang: lang || 'sub', error: { message: 'MyFlixer found no player for this title.' } };
    }
    var player = await request(absolute(token[1]), { Referer: url, 'X-Requested-With': 'XMLHttpRequest' });
    log('player ' + player.status + ' ' + (player.text ? player.text.length : 0) + 'b');
    if (!player.ok || !player.text) {
      return { streams: [], subtitles: [], lang: lang || 'sub', error: { message: 'MyFlixer player list was empty.' } };
    }
    var servers = orderServers(parseServers(player.text));
    var resolved = [];
    var subs = [];
    var i;
    for (i = 0; i < servers.length && i < 4 && resolved.length < 3; i += 1) {
      var srv = servers[i];
      if (!/^https?:\/\//i.test(srv.url)) continue;
      if (BLOCKED_HOST.test(hostOf(srv.url))) { log('blocked ' + srv.name); continue; }
      if (Date.now() - t0 > 42000) { log('deadline'); break; }
      log('try ' + srv.name + ' ' + srv.url.slice(0, 70));
      var row = null;
      try { row = await resolveVidmoly(srv); } catch (_) { row = null; }
      if (!row) { log('miss ' + srv.name + ' after ' + (Date.now() - t0) + 'ms'); continue; }
      log('hit ' + srv.name + ' after ' + (Date.now() - t0) + 'ms');
      if (!subs.length && row.subtitles && row.subtitles.length) subs = row.subtitles;
      resolved.push(row);
      if (resolved.length >= 2) break;
    }
    if (!resolved.length) {
      return {
        streams: [],
        subtitles: [],
        lang: lang || 'sub',
        error: { message: 'MyFlixer has no playable stream for this title right now.' },
      };
    }
    var primary = resolved[0];
    return {
      url: primary.url,
      streams: resolved,
      headers: primary.headers,
      streamType: 'hls',
      lang: lang || 'sub',
      audioLanguage: 'en',
      quality: primary.qualities && primary.qualities.length ? primary.qualities[0].label : 'Auto',
      defaultQuality: 'Auto',
      qualities: [{ label: 'Auto', url: primary.url, headers: primary.headers }].concat(primary.qualities || []),
      subtitles: subs,
      servers: resolved.map(function (row) {
        return {
          name: row.name,
          label: row.name,
          url: row.url,
          headers: row.headers,
          streamType: 'hls',
          lang: lang || 'sub',
          audioLanguage: 'en',
        };
      }),
    };
  }

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;
})();
