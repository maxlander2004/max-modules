/*
 * OnlyFlix (onlyflix.to) - Synthetiq Player video module, contract v4.
 *
 * How the site works (all plain public requests, no login, no challenge):
 *  - Catalogue: WordPress search page (/?s=) and listing pages render
 *    `of-title-card-v2` cards carrying post id, kind (movies / tvshows),
 *    title, year, rating and poster.
 *  - Series episodes: admin-ajax `mcs_home_hero_tv_episodes` (show_id) returns
 *    every season with episode post ids and S/E numbers.
 *  - Servers: admin-ajax `mcp_get_available_players` (post_id, type) returns
 *    the embed list the site's own player shows.
 *  - Movies mostly play from "Cineby" (player.vpn84.xyz): POST
 *    /r2/api/resolve {id: imdb} -> fMP4 HLS (1080p + 720p media playlists).
 *  - Series play from "Balance" (*.medmedia03.wiki): availability API returns
 *    signed tickets, /embed-api/availability/play/<ticket> returns a proxied
 *    HLS playlist on the same node. Cached OpenSubtitles VTT files are listed
 *    by /embed-api/refresh/subtitles/<route>.
 * Other embeds (vidfast, Nontongo) rely on heavy obfuscation or ad scripts and
 * are not used.
 */
(function () {
  'use strict';

  var BASE = 'https://onlyflix.to';
  var AJAX = BASE + '/wp-admin/admin-ajax.php';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
  var MAX_HEIGHT = 1080;
  // The app allows 60 s for a stream; Balance needs ~35 s the first time anyone opens a rare title.
  var STREAM_BUDGET_MS = 52000;

  // ---------------------------------------------------------------- helpers

  function clean(v) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  }

  function decodeEntities(s) {
    return String(s == null ? '' : s)
      .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
      .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); })
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  }

  function text(html) {
    return clean(decodeEntities(String(html || '').replace(/<[^>]+>/g, ' ')));
  }

  function attr(tag, name) {
    var m = String(tag).match(new RegExp('\\s' + name + '="([^"]*)"'));
    return m ? decodeEntities(m[1]) : '';
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function stopTimer(timer) {
    try { if (typeof clearTimeout === 'function') clearTimeout(timer); } catch (_) {}
  }

  function withTimeout(promise, ms, fallback) {
    var timer;
    return Promise.race([promise, new Promise(function (resolve) {
      timer = setTimeout(function () { resolve(fallback); }, Math.max(1, ms));
    })]).then(function (v) { stopTimer(timer); return v; },
      function (e) { stopTimer(timer); throw e; });
  }

  function hostOf(url) {
    var m = String(url || '').match(/^https?:\/\/([^/?#]+)/i);
    return m ? m[1].toLowerCase() : '';
  }

  function originOf(url) {
    var m = String(url || '').match(/^(https?:\/\/[^/?#]+)/i);
    return m ? m[1] : '';
  }

  function absolute(url, base) {
    url = String(url || '').trim();
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) return url;
    if (url.indexOf('//') === 0) return 'https:' + url;
    if (url.charAt(0) === '/') return originOf(base) + url;
    var dir = String(base).replace(/[?#].*$/, '').replace(/[^/]*$/, '');
    return dir + url;
  }

  async function readBody(res) {
    // The app bridge may parse JSON natively and leave `body` empty, so an
    // empty body falls through to json() and then text().
    if (!res) return '';
    if (typeof res.body === 'string' && res.body) return res.body;
    if (res.json && typeof res.json === 'object') {
      try { return JSON.stringify(res.json); } catch (_) {}
    }
    if (typeof res.json === 'function') {
      try {
        var j = await res.json();
        if (j != null) return typeof j === 'string' ? j : JSON.stringify(j);
      } catch (_) {}
    }
    if (typeof res.text === 'function') {
      try { var t = await res.text(); if (typeof t === 'string') return t; } catch (_) {}
    }
    return '';
  }

  // One HTTP call through the app transport with a hard timeout.
  async function http(url, opts) {
    opts = opts || {};
    var timeout = opts.timeout || 12000;
    var headers = { 'User-Agent': UA, 'Accept': opts.accept || '*/*' };
    var extra = opts.headers || {};
    for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) headers[k] = extra[k];
    var call = (async function () {
      try {
        var res = await fetchv2(url, headers, opts.method || 'GET', opts.body || null,
          { followRedirects: true, timeoutMs: timeout, maxBytesHint: opts.maxBytes || 2400000 });
        var status = Number(res && res.status) || 0;
        var body = await readBody(res);
        return { ok: status >= 200 && status < 300, status: status, body: body };
      } catch (e) {
        return { ok: false, status: 0, body: '', error: String(e && e.message || e) };
      }
    })();
    return withTimeout(call, timeout + 500, { ok: false, status: 0, body: '', error: 'timeout' });
  }

  function parseJson(body) {
    try { return typeof body === 'string' ? JSON.parse(body) : body; } catch (_) { return null; }
  }

  async function getText(url, timeout) {
    var r = await http(url, { timeout: timeout || 12000, accept: 'text/html,application/xhtml+xml,*/*' });
    if (!r.ok) throw new Error('OnlyFlix returned HTTP ' + (r.status || 'error') + '.');
    return r.body;
  }

  async function ajax(fields, referer, timeout) {
    var parts = [];
    for (var k in fields) if (Object.prototype.hasOwnProperty.call(fields, k)) {
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(fields[k])));
    }
    var r = await http(AJAX, {
      method: 'POST', body: parts.join('&'), timeout: timeout || 10000, accept: 'application/json, */*',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        'Origin': BASE,
        'Referer': referer || (BASE + '/'),
      },
    });
    var j = parseJson(r.body);
    return j && typeof j === 'object' ? j : { success: false, data: null };
  }

  // Minimal base64url decoder (the JS engine may lack atob).
  function b64decode(s) {
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    s = String(s || '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
    var out = '', buf = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      buf = (buf << 6) | chars.indexOf(s.charAt(i));
      bits += 6;
      if (bits >= 8) { bits -= 8; out += String.fromCharCode((buf >> bits) & 255); }
    }
    return out;
  }

  // ---------------------------------------------------------------- catalogue

  function normTitle(s) {
    return decodeEntities(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function parseTitleCards(html) {
    var out = [], seen = {};
    var re = /<article class="of-title-card-v2"([^>]*)>([\s\S]*?)<\/article>/g, m;
    while ((m = re.exec(html))) {
      var tag = m[1], inner = m[2];
      var href = attr(tag, 'data-url');
      if (!href || seen[href]) continue;
      seen[href] = true;
      var img = inner.match(/<img[^>]+class="of-title-card-v2__poster"[^>]*>/);
      var kind = attr(tag, 'data-ofa-kind');
      out.push({
        href: href,
        title: decodeEntities(attr(tag, 'data-title')),
        image: img ? absolute(attr(img[0], 'src'), BASE) : '',
        year: attr(tag, 'data-year'),
        type: kind === 'tvshows' ? 'tv' : 'movie',
        rating: Number(attr(tag, 'data-rating')) || 0,
        description: decodeEntities(attr(tag, 'data-overview')),
      });
    }
    return out;
  }

  function parseMediaCards(html) {
    var out = [], seen = {};
    var re = /<article class="of-media-card[^"]*"([^>]*)>\s*<a class="of-media-card__link" href="([^"]+)" aria-label="([^"]*)"/g, m;
    while ((m = re.exec(html))) {
      var href = decodeEntities(m[2]);
      if (seen[href]) continue;
      seen[href] = true;
      out.push({
        href: href,
        title: decodeEntities(m[3]).replace(/^Open\s+/, ''),
        image: absolute(attr(m[1], 'data-of-lazy-poster') || attr(m[1], 'data-of-lazy-bg'), BASE),
        type: attr(m[1], 'data-kind') === 'tvshows' ? 'tv' : 'movie',
      });
    }
    return out;
  }

  function card(item) {
    var row = { href: item.href, title: item.title, image: item.image };
    if (item.year) row.year = item.year;
    if (item.type) row.type = item.type;
    if (item.description) row.description = item.description;
    return row;
  }

  // Site search is not relevance-ordered: put exact title matches first (best
  // rated first), then prefix matches, then the rest in site order.
  function rank(items, query) {
    var q = normTitle(query);
    var yearMatch = String(query).match(/\b(19|20)\d{2}\b/);
    var qNoYear = yearMatch ? normTitle(String(query).replace(yearMatch[0], '')) : q;
    return items.map(function (it, i) {
      var t = normTitle(it.title);
      var tier = 3;
      if (t === q || (yearMatch && t === qNoYear && it.year === yearMatch[0])) tier = 0;
      else if (yearMatch && t === qNoYear) tier = 1;
      else if (t.indexOf(q) === 0) tier = 2;
      return { it: it, i: i, tier: tier };
    }).sort(function (a, b) {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.tier <= 1) return (b.it.rating || 0) - (a.it.rating || 0) || a.i - b.i;
      return a.i - b.i;
    }).map(function (x) { return x.it; });
  }

  // The site's WordPress search is uncached and sometimes stalls for 15+ s on a first hit, while a
  // second request right after answers in 2 s: ask again if the first is slow or fails.
  async function searchPage(url) {
    var started = Date.now();
    var settle = function (p) { return p.then(function (h) { return { html: h }; }, function (e) { return { error: e }; }); };
    var first = settle(getText(url, 26000));
    var r = await withTimeout(first, 9000, null);
    if (r && !r.error) return r.html;
    if (r) await sleep(800);
    var second = settle(getText(url, Math.max(3000, 26000 - (Date.now() - started))));
    r = await Promise.race([first, second].map(function (p) {
      return p.then(function (x) { return x.error ? new Promise(function () {}) : x; });
    }).concat([Promise.all([first, second]).then(function (all) { return all[0].error ? all[1] : all[0]; })]));
    if (r.error) throw r.error;
    return r.html;
  }

  async function searchResults(query) {
    var q = clean(query);
    if (!q) {
      // Legacy home (no discovery): the site's home rails, flattened.
      var home = await discoveryHome();
      var seen = {}, rows = [];
      (home.sections || []).forEach(function (sec) {
        sec.items.forEach(function (it) { if (!seen[it.href]) { seen[it.href] = true; rows.push(it); } });
      });
      return rows.slice(0, 40);
    }
    if (/^https:\/\/onlyflix\.to\//i.test(q)) {
      var d = await extractDetails(q);
      return [{ href: q.replace(/#.*$/, ''), title: d.title, image: d.image }];
    }
    var html = await searchPage(BASE + '/?s=' + encodeURIComponent(q));
    return rank(parseTitleCards(html), q).slice(0, 40).map(card);
  }

  function pageInfo(html) {
    var info = { postId: '', type: '', nonce: '', playerPostId: '', playerType: '' };
    var acc = html.match(/var OnlyFlixAccounts\s*=\s*(\{[\s\S]*?\});/);
    var data = acc ? parseJson(acc[1]) : null;
    if (data && data.current) {
      info.postId = String(data.current.seriesPostId || data.current.postId || '');
      if (!Number(data.current.seriesPostId)) info.postId = String(data.current.postId || '');
      info.type = String(data.current.type || '');
      info.nonce = String(data.playerNonce || '');
    }
    var frame = html.match(/<div[^>]+data-player-post-id="(\d+)"[^>]*>/);
    if (frame) {
      info.playerPostId = frame[1];
      info.playerType = attr(frame[0], 'data-player-content-type');
      info.nonce = info.nonce || attr(frame[0], 'data-player-nonce');
    }
    if (!info.postId) {
      var body = html.match(/<body[^>]*class="[^"]*postid-(\d+)/);
      if (body) info.postId = body[1];
    }
    return info;
  }

  async function extractDetails(url) {
    var href = String(url || '').replace(/#.*$/, '');
    var html = await getText(href, 12000);
    var h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/g) || [];
    var title = '';
    for (var i = 0; i < h1.length; i++) {
      var t = text(h1[i]);
      if (t && !/official site/i.test(t)) { title = t; break; }
    }
    if (!title) {
      var og = html.match(/<meta property="og:title" content="([^"]*)"/);
      title = og ? decodeEntities(og[1]).replace(/\s*watch free.*$/i, '') : '';
    }
    var ov = html.match(/class="movie-overview[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    var poster = html.match(/<img[^>]+class="img-fluid movie-poster"[^>]*>/) || html.match(/<img[^>]+class="[^"]*movie-poster[^"]*"[^>]*>/);
    function info(label) {
      var m = html.match(new RegExp('movie-info-label">\\s*' + label + '[^<]*</span>\\s*<span class="movie-info-value">([\\s\\S]*?)</span>'));
      return m ? text(m[1]) : '';
    }
    var genres = info('Genre');
    return {
      title: title || 'OnlyFlix',
      description: ov ? text(ov[1]) : '',
      image: poster ? absolute(attr(poster[0], 'src'), BASE) : '',
      aliases: '',
      airdate: info('Release Date') || info('Release Year') || info('First Air Date'),
      year: info('Release Year'),
      genres: genres ? genres.split(/\s*,\s*/) : [],
      cast: info('Cast'),
      duration: info('Runtime'),
      href: href,
    };
  }

  // ---------------------------------------------------------------- episodes

  function encodeRef(pageUrl, pid, type, season, episode) {
    var h = String(pageUrl).replace(/#.*$/, '') + '#of=' + type + '&pid=' + pid;
    if (season) h += '&s=' + season + '&e=' + episode;
    return h;
  }

  function parseRef(href) {
    var s = String(href || '');
    var frag = (s.split('#')[1] || '');
    var ref = { page: s.replace(/#.*$/, ''), type: '', pid: '', season: 0, episode: 0 };
    frag.split('&').forEach(function (kv) {
      var p = kv.split('=');
      if (p[0] === 'of') ref.type = p[1] || '';
      if (p[0] === 'pid') ref.pid = (p[1] || '').replace(/\D/g, '');
      if (p[0] === 's') ref.season = Number(p[1]) || 0;
      if (p[0] === 'e') ref.episode = Number(p[1]) || 0;
    });
    return ref;
  }

  async function loadSeasons(showId, referer) {
    var j = await ajax({ action: 'mcs_home_hero_tv_episodes', show_id: showId }, referer, 15000);
    var seasons = j && j.success && j.data && Array.isArray(j.data.seasons) ? j.data.seasons : null;
    return seasons;
  }

  async function extractEpisodes(url) {
    var page = String(url || '').replace(/#.*$/, '');
    var html = await getText(page, 12000);
    var info = pageInfo(html);
    var type = info.type;
    if (type === 'tvshow' || type === 'tvshows' || /\/series\//.test(page)) {
      if (!info.postId) throw new Error('OnlyFlix series id not found.');
      var seasons = await loadSeasons(info.postId, page);
      if (!seasons) {
        seasons = await loadSeasons(info.postId, page);
        if (!seasons) throw new Error('OnlyFlix did not return the episode list.');
      }
      var out = [], seen = {};
      seasons.forEach(function (season) {
        (season.episodes || []).forEach(function (ep) {
          var s = Number(ep.season || season.season) || 0;
          var e = Number(ep.episode) || 0;
          if (!s || !e || !ep.id || seen[s + 'x' + e]) return;
          seen[s + 'x' + e] = true;
          var name = decodeEntities(ep.title || '').split(/\s+[\u2013-]\s+/);
          var epTitle = name.length >= 3 ? name.slice(2).join(' - ') : '';
          out.push({
            href: encodeRef(ep.permalink || page, ep.id, 'episode', s, e),
            number: e,
            episodeNumber: e,
            season: s,
            title: epTitle ? ('S' + s + 'E' + e + ' - ' + epTitle) : ('S' + s + 'E' + e),
            subAvailable: true,
            dubAvailable: false,
          });
        });
      });
      out.sort(function (a, b) { return a.season - b.season || a.number - b.number; });
      return out;
    }
    if (type === 'episode' || /\/episodes\//.test(page)) {
      var pid = info.playerPostId || info.postId;
      var se = page.match(/-s(\d+)e(\d+)/i);
      return [{ href: encodeRef(page, pid, 'episode', se ? Number(se[1]) : 1, se ? Number(se[2]) : 1),
        number: se ? Number(se[2]) : 1, season: se ? Number(se[1]) : 1, title: 'Episode', subAvailable: true, dubAvailable: false }];
    }
    var moviePid = info.playerPostId || info.postId;
    if (!moviePid) throw new Error('OnlyFlix movie id not found.');
    return [{ href: encodeRef(page, moviePid, 'movie'), number: 1, episodeNumber: 1, title: 'Movie',
      subAvailable: true, dubAvailable: false }];
  }

  // ---------------------------------------------------------------- streams

  async function getPlayers(ref) {
    var fields = { action: 'mcp_get_available_players', post_id: ref.pid, type: ref.type === 'episode' ? 'episode' : 'movie' };
    var j = await ajax(fields, ref.page, 10000);
    if (!(j && j.success)) {
      // Retry once with the page nonce, in case the site starts requiring it.
      try {
        var info = pageInfo(await getText(ref.page, 10000));
        if (info.nonce) fields.nonce = info.nonce;
      } catch (_) {}
      j = await ajax(fields, ref.page, 10000);
    }
    var list = j && j.success && j.data && Array.isArray(j.data.players) ? j.data.players : [];
    return list.filter(function (p) { return p && /^https:\/\//i.test(String(p.url || '')); });
  }

  function imdbFrom(players) {
    for (var i = 0; i < players.length; i++) {
      var m = String(players[i].url).match(/\b(tt\d{5,10})\b/);
      if (m) return m[1];
    }
    return '';
  }

  function heightOf(label) {
    var m = String(label || '').match(/(\d{3,4})p/i);
    return m ? Number(m[1]) : 0;
  }

  // Parse a playlist: returns { master, variants[{height,url}], segments, duration }.
  function parsePlaylist(body, url) {
    var lines = String(body || '').split(/\r?\n/);
    var res = { master: false, variants: [], segments: 0, duration: 0, valid: lines[0].indexOf('#EXTM3U') === 0 };
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].trim();
      if (l.indexOf('#EXT-X-STREAM-INF') === 0) {
        res.master = true;
        var rm = l.match(/RESOLUTION=\d+x(\d+)/);
        var next = '';
        for (var j = i + 1; j < lines.length; j++) { if (lines[j].trim() && lines[j].charAt(0) !== '#') { next = lines[j].trim(); break; } }
        if (next) res.variants.push({ height: rm ? Number(rm[1]) : 0, url: absolute(next, url) });
      } else if (l.indexOf('#EXTINF') === 0) {
        res.segments++;
        res.duration += parseFloat(l.slice(8)) || 0;
      }
    }
    return res;
  }

  function qualityList(entries, headers) {
    // entries: [{label,height,url}] ; cap at 1080p, highest first.
    var byHeight = {};
    var list = [];
    entries.forEach(function (q) {
      if (!q || !q.url) return;
      if (q.height && q.height > MAX_HEIGHT) return;
      var key = q.height ? String(q.height) : q.url;
      if (byHeight[key]) return;
      byHeight[key] = true;
      list.push({ label: q.label || (q.height ? q.height + 'p' : 'Auto'), url: q.url, height: q.height || 0, headers: headers });
    });
    list.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });
    return list;
  }

  // Cineby / vpn84: plain JSON resolve by IMDb id (movies).
  async function resolveCineby(playerUrl, imdb, deadline) {
    var origin = originOf(playerUrl) || 'https://player.vpn84.xyz';
    var m = String(playerUrl).match(/\/embed\/(tt\d+)/);
    var id = m ? m[1] : imdb;
    if (!id) return null;
    var embed = origin + '/embed/' + id;
    var r = await http(origin + '/r2/api/resolve', {
      method: 'POST', timeout: Math.min(12000, deadline - Date.now()), accept: 'application/json',
      body: JSON.stringify({ type: 'r2', id: id, season: 0, episode: 0, index: 0 }),
      headers: { 'Content-Type': 'application/json', 'Origin': origin, 'Referer': embed },
    });
    var j = parseJson(r.body);
    if (!j || !j.ok || !j.url || (j.format && j.format !== 'hls' && j.format !== 'mp4')) return null;
    var headers = { 'User-Agent': UA, 'Referer': origin + '/', 'Origin': origin };
    var entries = (Array.isArray(j.qualities) ? j.qualities : []).map(function (q) {
      return { label: q.label, height: Number(q.height) || heightOf(q.label), url: q.url };
    });
    if (!entries.length) entries.push({ label: 'Auto', height: 0, url: j.url });
    var quals = qualityList(entries, headers);
    if (!quals.length) return null;
    var streamType = j.format === 'mp4' ? 'mp4' : 'hls';
    // Cineby answers ok:true even for films it does not hold (every rendition then 404s), so
    // check each rendition and keep only real playlists. Nothing left -> null, and the caller
    // falls back to the site's other server.
    if (streamType === 'hls') {
      var checked = await Promise.all(quals.map(function (q) {
        return http(q.url, { timeout: Math.max(1500, Math.min(8000, deadline - Date.now())), headers: headers })
          .then(function (pr) {
            var pl = pr && pr.ok ? parsePlaylist(pr.body, q.url) : null;
            return !!(pl && pl.valid && (pl.master || pl.segments >= 3));
          }, function () { return false; });
      }));
      quals = quals.filter(function (_, i) { return checked[i]; });
      if (!quals.length) return null;
    }
    return { name: 'Cineby', url: quals[0].url, headers: headers, streamType: streamType, qualities: quals, subtitles: [] };
  }

  // Balance (medmedia): availability tickets -> proxied HLS on one node.
  var PROVIDER_ORDER = ['castletv', 'vaplayer', 'vidrock', 'cinejoy', 'onetouchtv', 'vidnest', 'zxcstreams', 'moviesapi', 'vidsrcpm', 'twoembed'];
  var nodeHealth = {};

  function balanceNodes(playerUrl) {
    var host = hostOf(playerUrl);
    var domain = host.replace(/^[^.]+\./, '');
    var nodes = [];
    if (!/^balance\./.test(host)) nodes.push(host);
    ['1', '2', '3', '4'].forEach(function (n) { nodes.push(n + '.' + domain); });
    nodes = nodes.filter(function (h, i) { return nodes.indexOf(h) === i; });
    nodes.sort(function (a, b) { return (nodeHealth[b] || 0) - (nodeHealth[a] || 0); });
    return nodes;
  }

  function balanceRoute(playerUrl) {
    var m = String(playerUrl).match(/\/embed\/((?:movie|tv)\/[\w/.-]+)/);
    return m ? m[1].replace(/\/+$/, '') : '';
  }

  async function balanceAvailability(node, route, deadline) {
    var r = await http('https://' + node + '/embed-api/availability/title/' + route, {
      timeout: Math.max(1000, Math.min(5000, deadline - Date.now())), accept: 'application/json',
      headers: { 'Referer': 'https://' + node + '/embed/' + route },
    });
    var j = r.ok ? parseJson(r.body) : null;
    return j && j.providers ? j : null;
  }

  function readyRows(data) {
    var rows = [];
    var providers = data.providers || {};
    Object.keys(providers).forEach(function (p) {
      if (/^vidcore/.test(p)) return; // very slow upstream, skipped
      (providers[p].rows || []).forEach(function (row) {
        if (row && row.status === 'ready' && row.ticket && !row.hidden) rows.push({ provider: p, row: row });
      });
    });
    rows.sort(function (a, b) {
      var ia = PROVIDER_ORDER.indexOf(a.provider), ib = PROVIDER_ORDER.indexOf(b.provider);
      ia = ia < 0 ? 99 : ia; ib = ib < 0 ? 99 : ib;
      // Best copy up to 1080p first; anything above is the kind of 4K that makes players stutter.
      var ha = heightOf(a.row.quality), hb = heightOf(b.row.quality);
      if (ha > MAX_HEIGHT) ha = 1; if (hb > MAX_HEIGHT) hb = 1;
      return ia - ib || hb - ha || (a.row.sourceIndex || 0) - (b.row.sourceIndex || 0);
    });
    return rows;
  }

  function allComplete(data) {
    var providers = data.providers || {};
    var keys = Object.keys(providers);
    return keys.length > 0 && keys.every(function (k) { return providers[k].complete; });
  }

  function upstreamHeight(proxyPath) {
    // /embed-media/<base64url json>.<sig> - the JSON names the upstream URL.
    var m = String(proxyPath).match(/\/embed-media\/([A-Za-z0-9_-]+)\./);
    if (!m) return 0;
    var json = parseJson(b64decode(m[1]));
    var up = json && json.url ? String(json.url) : '';
    var h = up.match(/\/(2160|1440|1080|720|480|360)p?\//) || up.match(/[_/-](2160|1080|720|480|360)p\b/);
    return h ? Number(h[1]) : 0;
  }

  async function balancePlay(node, entry, deadline) {
    var r = await http('https://' + node + '/embed-api/availability/play/' + entry.row.ticket, {
      timeout: Math.max(1000, Math.min(15000, deadline - Date.now())), accept: 'application/json',
    });
    var j = r.ok ? parseJson(r.body) : null;
    var path = j && j.stream && j.stream.url ? String(j.stream.url) : '';
    if (!path) return null;
    var url = absolute(path, 'https://' + node + '/');
    var headers = { 'User-Agent': UA, 'Referer': 'https://' + node + '/', 'Origin': 'https://' + node };
    var isHls = j.stream.route === '/m3u8-proxy' || /m3u8/i.test(path) || /embed-media/.test(path);
    if (!isHls) {
      return { name: 'Balance ' + entry.provider + ' #' + ((Number(entry.row.sourceIndex) || 0) + 1), url: url, headers: headers, streamType: 'mp4',
        qualities: [{ label: entry.row.quality || 'Auto', url: url, height: heightOf(entry.row.quality), headers: headers }] };
    }
    var pr = await http(url, { timeout: Math.max(1000, Math.min(8000, deadline - Date.now())), headers: headers });
    var pl = pr.ok ? parsePlaylist(pr.body, url) : null;
    if (!pl || !pl.valid) return null;
    var quals;
    if (pl.master) {
      var entries = pl.variants.map(function (v) { return { label: v.height ? v.height + 'p' : 'Auto', height: v.height, url: v.url }; });
      var has4k = pl.variants.some(function (v) { return v.height > MAX_HEIGHT; });
      if (!has4k) entries.push({ label: 'Auto', height: 0, url: url });
      quals = qualityList(entries, headers);
    } else {
      if (pl.segments < 3) return null;
      var h = upstreamHeight(path) || heightOf(entry.row.quality);
      if (h > MAX_HEIGHT) h = MAX_HEIGHT;
      quals = [{ label: h ? h + 'p' : 'Auto', url: url, height: h, headers: headers }];
    }
    if (!quals.length) return null;
    // The proxy can list a playlist whose upstream segments time out: probe one.
    var seconds = await probeSegment(quals[0].url, headers, deadline);
    if (!seconds) return null;
    // Some uploads are previews cut at 10:00 (600-604 s) and labelled as the full title.
    if (seconds >= 598 && seconds <= 606) return null;
    return { name: 'Balance ' + entry.provider + ' #' + ((Number(entry.row.sourceIndex) || 0) + 1), url: quals[0].url, headers: headers, streamType: 'hls', qualities: quals,
      duration: Math.round(seconds) };
  }

  async function probeSegment(url, headers, deadline) {
    var left = function () { return Math.max(800, Math.min(7000, deadline - Date.now())); };
    var r = await http(url, { timeout: left(), headers: headers });
    var pl = r.ok ? parsePlaylist(r.body, url) : null;
    if (!pl || !pl.valid) return false;
    if (pl.master) {
      var v = pl.variants.filter(function (x) { return !x.height || x.height <= MAX_HEIGHT; })[0];
      if (!v) return false;
      url = v.url;
      r = await http(url, { timeout: left(), headers: headers });
      pl = r.ok ? parsePlaylist(r.body, url) : null;
      if (!pl || !pl.valid || pl.master) return false;
    }
    var segs = String(r.body).split(/\r?\n/).filter(function (l) { return l.trim() && l.charAt(0) !== '#'; });
    if (segs.length < 3) return false;
    var seg = absolute(segs[Math.min(2, segs.length - 1)].trim(), url);
    var sr = await http(seg, { timeout: left(), headers: headers, maxBytes: 65536 });
    return sr.status === 200 || sr.status === 206 ? Math.max(1, pl.duration) : 0;
  }

  async function balanceSubtitles(node, route, deadline) {
    var out = [];
    var r = await http('https://' + node + '/embed-api/refresh/subtitles/' + route + '?language=en&page=1', {
      timeout: Math.max(800, Math.min(5000, deadline - Date.now())), accept: 'application/json',
    });
    var j = r.ok ? parseJson(r.body) : null;
    var items = j && Array.isArray(j.items) ? j.items : [];
    items.slice(0, 4).forEach(function (it, i) {
      if (!it || !it.url || it.machine) return;
      var label = 'English' + (it.hearingImpaired ? ' SDH' : '') + (i ? ' ' + (i + 1) : '');
      out.push({ url: absolute(it.url, 'https://' + node + '/'), label: label, language: 'en',
        format: 'vtt', headers: { 'User-Agent': UA } });
    });
    return out;
  }

  async function resolveBalance(playerUrl, deadline) {
    var route = balanceRoute(playerUrl);
    if (!route) return null;
    var nodes = balanceNodes(playerUrl);
    var node = '', data = null;
    for (var i = 0; i < nodes.length && !data && Date.now() < deadline - 4000; i++) {
      data = await balanceAvailability(nodes[i], route, Math.min(deadline, Date.now() + 4000));
      if (data) { node = nodes[i]; nodeHealth[node] = Date.now(); }
    }
    if (!data) return null;
    var subsPromise = balanceSubtitles(node, route, Math.min(deadline, Date.now() + 6000)).catch(function () { return []; });
    var rows = readyRows(data);
    var pollUntil = Math.min(deadline - 9000, Date.now() + 40000);
    while (!rows.length && !allComplete(data) && Date.now() < pollUntil) {
      await sleep(1500);
      var next = await balanceAvailability(node, route, deadline);
      if (next) { data = next; rows = readyRows(data); }
    }
    var servers = [];
    // Resolve at most two tickets in parallel, then the rest one by one.
    var first = rows.slice(0, 2);
    var got = await Promise.all(first.map(function (e) { return balancePlay(node, e, deadline).catch(function () { return null; }); }));
    got.forEach(function (s) { if (s) servers.push(s); });
    for (var k = 2; k < rows.length && !servers.length && Date.now() < deadline - 3000; k++) {
      var s = await balancePlay(node, rows[k], deadline).catch(function () { return null; });
      if (s) servers.push(s);
    }
    // Some uploads hold only part of an episode: if the first is far shorter than the other, swap.
    var longest = servers.reduce(function (m, s) { return Math.max(m, s.duration || 0); }, 0);
    if (servers.length > 1 && servers[0].duration && servers[0].duration < longest * 0.7) {
      servers.sort(function (a, b) { return (b.duration || 0) - (a.duration || 0); });
    }
    if (!servers.length) return null;
    var subs = await withTimeout(subsPromise, Math.max(200, Math.min(3000, deadline - Date.now())), []);
    servers.forEach(function (s) { s.subtitles = subs || []; });
    return servers;
  }

  // Movies: the site lists Balance only for series, but Balance also serves films by TMDB id.
  // Movie pages carry only the IMDb id, so map it with Wikidata (public, keyless).
  var BALANCE_DOMAIN = 'medmedia03.wiki';
  var tmdbCache = {};
  async function tmdbFromImdb(imdb, deadline) {
    if (!/^tt\d{5,10}$/.test(String(imdb || ''))) return '';
    if (tmdbCache[imdb] !== undefined) return tmdbCache[imdb];
    var q = 'SELECT ?t WHERE { ?i wdt:P345 "' + imdb + '"; wdt:P4947 ?t } LIMIT 1';
    var r = await http('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), {
      timeout: Math.max(1000, Math.min(6000, deadline - Date.now())), accept: 'application/sparql-results+json',
      headers: { 'User-Agent': 'SynthetiqPlayer-OnlyFlix/0.1 (module)' },
    });
    var j = r.ok ? parseJson(r.body) : null;
    var b = j && j.results && j.results.bindings && j.results.bindings[0];
    var id = b && b.t && /^\d+$/.test(String(b.t.value)) ? String(b.t.value) : '';
    tmdbCache[imdb] = id;
    return id;
  }

  async function movieSubtitles(tmdb, deadline) {
    if (!tmdb) return [];
    var route = 'movie/' + tmdb;
    var nodes = ['1.' + BALANCE_DOMAIN, '2.' + BALANCE_DOMAIN];
    for (var i = 0; i < nodes.length && Date.now() < deadline - 800; i++) {
      var subs = await balanceSubtitles(nodes[i], route, deadline).catch(function () { return null; });
      if (subs) return subs;
    }
    return [];
  }

  function pack(servers) {
    var primary = servers[0];
    var quals = primary.qualities.map(function (q) {
      return { label: q.label, url: q.url, height: q.height || 0, headers: q.headers || primary.headers };
    });
    var streams = quals.map(function (q) {
      return { label: q.label, url: q.url, headers: q.headers, height: q.height, streamType: primary.streamType };
    });
    return {
      url: primary.url,
      headers: primary.headers,
      streamType: primary.streamType,
      streams: streams,
      qualities: quals,
      quality: quals[0].label,
      defaultQuality: quals[0].label,
      subtitles: primary.subtitles || [],
      servers: servers.map(function (s) {
        return { name: s.name, label: s.name, url: s.url, headers: s.headers, streamType: s.streamType,
          subtitles: s.subtitles || [], qualities: s.qualities.map(function (q) {
            return { label: q.label, url: q.url, height: q.height || 0, headers: q.headers || s.headers };
          }) };
      }),
      lang: 'sub',
      audioLanguage: 'Original',
      provider: 'onlyflix',
    };
  }

  function failure(message) {
    return { streams: [], subtitles: [], error: { code: 'no_stream', message: message } };
  }

  async function resolveStream(episodeHref) {
    var deadline = Date.now() + STREAM_BUDGET_MS;
    var ref = parseRef(episodeHref);
    if (!ref.pid) {
      // Plain page URL: find the post id on the page.
      var html = await getText(ref.page, 10000);
      var info = pageInfo(html);
      ref.pid = info.playerPostId || info.postId;
      ref.type = info.playerType === 'episode' ? 'episode' : 'movie';
      if (!ref.pid) return failure('OnlyFlix post id not found.');
    }
    var players = await getPlayers(ref);
    var servers = [];
    var cineby = players.filter(function (p) { return /vpn84\./i.test(p.url); });
    var balance = players.filter(function (p) { return /medmedia\d*\.|\/embed\/(?:tv|movie)\/\d+/i.test(p.url) && !/vpn84/i.test(p.url); });
    var tmdbPromise = null;
    if (ref.type !== 'episode') {
      var imdb = imdbFrom(players);
      tmdbPromise = tmdbFromImdb(imdb, Math.min(deadline, Date.now() + 6000)).catch(function () { return ''; });
      var src = cineby.length ? cineby[0].url : (imdb ? 'https://player.vpn84.xyz/embed/' + imdb : '');
      if (src) {
        var c = await resolveCineby(src, imdb, deadline).catch(function () { return null; });
        if (c) servers.push(c);
      }
      if (c) {
        // Cineby carries no captions; Balance's cached English subtitles match by TMDB id.
        var tm = await withTimeout(tmdbPromise, Math.max(200, Math.min(4000, deadline - Date.now())), '');
        c.subtitles = await withTimeout(movieSubtitles(tm, Math.min(deadline, Date.now() + 5000)), 5500, []) || [];
      } else if (!balance.length) {
        var tmdb = await withTimeout(tmdbPromise, Math.max(200, Math.min(6000, deadline - Date.now())), '');
        if (tmdb) balance = [{ url: 'https://balance.' + BALANCE_DOMAIN + '/embed/movie/' + tmdb }];
      }
    }
    if (!servers.length && balance.length && Date.now() < deadline - 5000) {
      var b = await resolveBalance(balance[0].url, deadline).catch(function () { return null; });
      if (!b && Date.now() < deadline - 14000) {
        // Its upstream proxies fail in short bursts; one more pass usually succeeds.
        await sleep(2500);
        b = await resolveBalance(balance[0].url, deadline).catch(function () { return null; });
      }
      if (b) servers = servers.concat(b);
    }
    if (!servers.length) {
      if (!players.length) return failure('OnlyFlix lists no servers for this title right now.');
      return failure('OnlyFlix has no working server for this title right now. Try again in a minute.');
    }
    return pack(servers);
  }

  var inflight = {};
  async function extractStreamUrl(episodeHref) {
    var key = String(episodeHref || '');
    if (!inflight[key]) {
      inflight[key] = withTimeout(resolveStream(key).catch(function (e) {
        return failure(String(e && e.message || 'OnlyFlix stream lookup failed.'));
      }), STREAM_BUDGET_MS + 2500, failure('OnlyFlix took too long to answer. Try again.'));
    }
    try { return JSON.parse(JSON.stringify(await inflight[key])); }
    finally { delete inflight[key]; }
  }

  // ---------------------------------------------------------------- discovery

  var FEEDS = {
    'of-movies': { title: 'Movies', path: '/movies/' },
    'of-series': { title: 'TV Shows', path: '/series/' },
    'of-action': { title: 'Action', path: '/genre/action/' },
    'of-comedy': { title: 'Comedy', path: '/genre/comedy/' },
    'of-horror': { title: 'Horror', path: '/genre/horror/' },
    'of-animation': { title: 'Animation', path: '/genre/animation/' },
  };
  var HOME_RAILS = [
    { id: 'of-trending-movies', title: 'Trending Movies', style: 'hero', feed: 'of-movies' },
    { id: 'of-trending-tv', title: 'Trending TV Shows', style: 'poster', feed: 'of-series' },
    { id: 'of-featured-movies', title: 'Featured Movies', style: 'poster', feed: 'of-movies' },
    { id: 'of-featured-tv', title: 'Featured TV Shows', style: 'poster', feed: 'of-series' },
    { id: 'of-best-movies', title: 'Best 2026 Movies', match: /^Best \d{4} Movies$/, style: 'poster', feed: 'of-movies' },
    { id: 'of-best-tv', title: 'Best 2026 TV Shows', match: /^Best \d{4} TV Shows$/, style: 'poster', feed: 'of-series' },
  ];

  async function discoveryHome() {
    var html = await getText(BASE + '/', 7000);
    var heads = [], re = /<h2 class="of-browse-rail__title">([\s\S]*?)<\/h2>/g, m;
    while ((m = re.exec(html))) heads.push({ title: text(m[1]), start: m.index });
    var sections = [];
    HOME_RAILS.forEach(function (rail) {
      for (var i = 0; i < heads.length; i++) {
        var t = heads[i].title;
        if (!(rail.match ? rail.match.test(t) : t === rail.title)) continue;
        var end = i + 1 < heads.length ? heads[i + 1].start : Math.min(html.length, heads[i].start + 200000);
        var items = parseMediaCards(html.slice(heads[i].start, end)).map(card);
        if (items.length) {
          sections.push({ id: rail.id, title: t, style: rail.style,
            items: rail.style === 'hero' ? items.slice(0, 8) : items.slice(0, 30),
            viewAll: { mode: 'feed', feedId: rail.feed } });
        }
        break;
      }
    });
    if (!sections.length) {
      // Layout changed: fall back to the movie listing.
      var feed = await discoveryFeed('of-movies', 1);
      if (feed.items.length) sections.push({ id: 'of-movies', title: 'Movies', style: 'poster', items: feed.items.slice(0, 30),
        viewAll: { mode: 'feed', feedId: 'of-movies' } });
    }
    return { sections: sections.slice(0, 12) };
  }

  // Site pages hold 96 cards; the app takes 50 per page, so each site page
  // is served as two halves of 48.
  async function discoveryFeed(feedId, page) {
    var feed = FEEDS[feedId] || FEEDS['of-movies'];
    var p = Math.max(1, Number(page) || 1);
    var sitePage = Math.floor((p - 1) / 2) + 1;
    var half = (p - 1) % 2;
    var url = BASE + feed.path + (sitePage > 1 ? 'page/' + sitePage + '/' : '');
    var r = await http(url, { timeout: 8000, accept: 'text/html' });
    if (r.status === 404) return { items: [], page: p, hasMore: false };
    if (!r.ok) throw new Error('OnlyFlix listing returned HTTP ' + (r.status || 'error') + '.');
    var all = parseTitleCards(r.body);
    var items = all.slice(half * 48, half * 48 + 48).map(card);
    var hasNext = r.body.indexOf(feed.path + 'page/' + (sitePage + 1) + '/') >= 0;
    return { items: items, page: p, hasMore: items.length > 0 && (half === 0 ? all.length > 48 || hasNext : hasNext) };
  }

  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;
})();
