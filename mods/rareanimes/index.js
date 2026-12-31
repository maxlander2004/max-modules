/**
 * RareAnimes (480p-1080p) - anime movies and series from rareanimes.click.
 * Ported clean from the Vega RareAnimes provider. Public WordPress site, no
 * account, no login, no key, no Cloudflare solving. Episode pages link to the
 * site's zipper chain, which ends at a HubCloud page; HubCloud pages give
 * Pixeldrain / CF Storage / FastDl direct files.
 */
(function () {
  'use strict';

  var MODULE = 'RareAnimes';
  var SITE = 'https://www.rareanimes.click';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  var HD = {
    'User-Agent': UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9'
  };

  function log(m) { try { console.log('[' + MODULE + '] ' + String(m || '')); } catch (_) {} }
  function enc(v) { return encodeURIComponent(String(v == null ? '' : v)); }
  function clean(v) {
    return String(v == null ? '' : v).replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&#8211;|&ndash;/g, '-').replace(/&#8217;|&rsquo;/g, "'")
      .replace(/&#8230;|&hellip;/g, '...').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function abs(href, base) {
    var s = String(href || '').trim().replace(/&amp;/g, '&');
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.indexOf('//') === 0) return 'https:' + s;
    try { return new URL(s, base || (SITE + '/')).href; } catch (_) { return s; }
  }
  function attr(html, name) {
    var m = String(html || '').match(new RegExp(name + '\\s*=\\s*["\']([\\s\\S]*?)["\']', 'i'));
    return m ? clean(m[1]) : '';
  }
  function parseYear(text) {
    var m = String(text || '').match(/\b(19|20)\d{2}\b/);
    return m ? Number(m[0]) : undefined;
  }
  function b64enc(str) {
    try { return btoa(unescape(encodeURIComponent(str))); } catch (_) { return ''; }
  }
  function b64dec(str) {
    try { return decodeURIComponent(escape(atob(str))); } catch (_) { return ''; }
  }

  async function req(url, headers, method, body) {
    var call;
    var h = Object.assign({}, HD, headers || {});
    if (typeof fetchv2 === 'function') call = fetchv2(url, h, method || 'GET', body == null ? null : body);
    else call = fetch(url, { method: method || 'GET', headers: h, body: body == null ? undefined : body, redirect: 'follow' });
    var res = await call;
    var status = Number(res && res.status) || 0;
    var text = '';
    try { text = await res.text(); } catch (_) { text = ''; }
    var finalUrl = (res && res.url) || url;
    return { ok: status >= 200 && status < 300, status: status, text: text, url: finalUrl };
  }

  // ---- search -------------------------------------------------------------
  async function searchResults(query) {
    var q = clean(query);
    if (!q) return [];
    var res = await req(SITE + '/?s=' + enc(q), { Referer: 'https://www.google.com/' }, 'GET', null);
    if (!res.ok) throw new Error('RareAnimes: search HTTP ' + res.status);
    var html = res.text;
    var out = [], seen = {};
    var re = /<article[^>]*class="[^"]*herald-lay-[^"]*"[\s\S]*?<a\s+href="([^"]+)"\s+title="([^"]+)"/gi;
    var m;
    while ((m = re.exec(html)) && out.length < 40) {
      var href = abs(m[1], SITE + '/');
      var title = clean(m[2]);
      if (!href || !title || seen[href]) continue;
      seen[href] = 1;
      var img = (m[0].match(/<img[^>]+(?:data-src|src)="([^"]+)"/i) || [])[1] || '';
      out.push({
        id: href, href: href, title: title, image: abs(img, SITE + '/'), poster: abs(img, SITE + '/'),
        year: parseYear(title), type: /season\s*\d+/i.test(title) ? 'tv' : 'movie'
      });
    }
    // fallback: plain article title anchors
    if (!out.length) {
      var re2 = /<h2[^>]*class="[^"]*entry-title[^"]*"[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      while ((m = re2.exec(html)) && out.length < 40) {
        var h2 = abs(m[1], SITE + '/');
        var t2 = clean(m[2]);
        if (!h2 || !t2 || seen[h2]) continue;
        seen[h2] = 1;
        out.push({ id: h2, href: h2, title: t2, image: '', poster: '', year: parseYear(t2), type: /season\s*\d+/i.test(t2) ? 'tv' : 'movie' });
      }
    }
    return out;
  }

  async function discoveryHome() {
    try {
      var res = await req(SITE + '/', {}, 'GET', null);
      if (!res.ok) return { sections: [], reason: 'RareAnimes: home HTTP ' + res.status };
      var html = res.text, items = [], seen = {}, re = /<article[^>]*class="[^"]*herald-lay-[^"]*"[\s\S]*?<a\s+href="([^"]+)"\s+title="([^"]+)"/gi, m;
      while ((m = re.exec(html)) && items.length < 20) {
        var href = abs(m[1], SITE + '/');
        var title = clean(m[2]);
        if (!href || !title || seen[href]) continue;
        seen[href] = 1;
        var img = (m[0].match(/<img[^>]+(?:data-src|src)="([^"]+)"/i) || [])[1] || '';
        items.push({ id: href, href: href, title: title, image: abs(img, SITE + '/'), poster: abs(img, SITE + '/') });
      }
      return { sections: items.length ? [{ id: 'latest', title: 'Latest on RareAnimes', style: 'poster', items: items }] : [] };
    } catch (e) {
      return { sections: [], reason: 'RareAnimes: ' + String(e && e.message || e) };
    }
  }

  // ---- details ------------------------------------------------------------
  async function extractDetails(href) {
    var url = abs(href, SITE + '/');
    var res = await req(url, { Referer: SITE + '/' }, 'GET', null);
    if (!res.ok) return { title: 'Unavailable', description: 'RareAnimes page HTTP ' + res.status };
    var html = res.text;
    var h1 = clean((html.match(/<h1[^>]*class="[^"]*entry-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
    var og = attr((html.match(/<meta[^>]+property=["']og:title["'][^>]*>/i) || [])[0] || '', 'content');
    var title = h1 || og || 'Unknown Title';
    var image = (html.match(/<meta[^>]+property=["']og:image["'][^>]*content=["']([^"']+)["']/i) || [])[1] ||
      (html.match(/<img[^>]+class=["'][^"']*herald-post-thumbnail[^"']*["'][^>]+src=["']([^"']+)["']/i) || [])[1] ||
      (html.match(/<img[^>]+src=["']([^"']+)["'][^>]+class=["'][^"']*herald-post-thumbnail/i) || [])[1] || '';
    var content = html;
    var text = clean(content);
    var synopsis = '';
    var ps = content.match(/<p[^>]*>[\s\S]*?<\/p>/gi) || [];
    for (var i = 0; i < ps.length; i += 1) {
      var pt = clean(ps[i]);
      if (/^Synopsis/i.test(pt) && pt.length > 15) { synopsis = pt.replace(/^Synopsis\s*:?\s*/i, ''); break; }
    }
    if (!synopsis) {
      for (var j = 0; j < ps.length; j += 1) {
        var p2 = clean(ps[j]);
        if (p2.length > 50 && !/episode\s+\d+/i.test(p2) && !/watch|download/i.test(p2)) { synopsis = p2; break; }
      }
    }
    var hasEpisodes = /episode\s+\d+/i.test(text) && /zipper|hubcloud|watch/i.test(content);
    return {
      id: url, href: url, title: title, description: synopsis, synopsis: synopsis,
      image: abs(image, SITE + '/'), poster: abs(image, SITE + '/'),
      type: hasEpisodes ? 'tv' : 'movie', mediaType: hasEpisodes ? 'tv' : 'movie',
      year: parseYear(title)
    };
  }

  // ---- episodes -----------------------------------------------------------
  var LANG_ORDER = ['hindi dub', 'hindi', 'tamil', 'telugu', 'english', 'japanese', 'korean', 'malayalam', 'kannada', 'bengali', 'marathi', 'punjabi', 'urdu', 'multi-audio'];
  function langRank(name) {
    var s = String(name || '').toLowerCase().replace(/\s+/g, ' ');
    var idx = LANG_ORDER.indexOf(s);
    return idx < 0 ? 99 : idx;
  }
  function parseSeason(text) {
    var m = String(text || '').match(/season\s*:?\s*0*(\d{1,2})/i);
    return m ? Number(m[1]) : 0;
  }
  function makeEpHref(obj) { return 'rare://play/' + enc(b64enc(JSON.stringify(obj))); }
  function parseEpHref(href) {
    var raw = String(href || '').trim();
    if (raw.indexOf('rare://play/') === 0) {
      try { return JSON.parse(b64dec(decodeURIComponent(raw.substring('rare://play/'.length)))); } catch (_) { return null; }
    }
    return null;
  }
  function pickLink(pHtml) {
    var anchors = [], re = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, m;
    while ((m = re.exec(pHtml))) anchors.push({ href: m[1].replace(/&amp;/g, '&'), text: clean(m[2]) });
    // prefer HubCloud anchor, then WatchMultiQuality / WatchNow; skip Pentagon ads
    var order = ['hubcloud', 'watchmultiquality', 'watchnow', 'zipper'];
    for (var k = 0; k < order.length; k += 1) {
      for (var i = 0; i < anchors.length; i += 1) {
        var a = anchors[i];
        if (/pentagon|zippyshare|telegram/i.test(a.href + a.text)) continue;
        if (a.text.toLowerCase().indexOf(order[k]) >= 0 && /^https?:\/\//i.test(a.href)) return a.href;
      }
    }
    for (var n = 0; n < anchors.length; n += 1) {
      if (/zipper|hubcloud|animetoonhindi|codedew/i.test(anchors[n].href)) return anchors[n].href;
    }
    return '';
  }

  async function extractEpisodes(href) {
    var url = abs(href, SITE + '/');
    var res = await req(url, { Referer: SITE + '/' }, 'GET', null);
    if (!res.ok) return [];
    var html = res.text;
    var title = clean((html.match(/<h1[^>]*class="[^"]*entry-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
    var content = html;
    var seasonNo = parseSeason(content) || parseSeason(title) || 1;
    var ps = content.match(/<p[^>]*>[\s\S]*?<\/p>/gi) || [];

    // movie page: single watch/download paragraph, no Episode N markers
    var epRows = {}, currentEp = null;
    for (var i = 0; i < ps.length; i += 1) {
      var pHtml = ps[i];
      var txt = clean(pHtml);
      var hasLink = /<a[^>]+href=/i.test(pHtml);
      var em = txt.match(/^Episode\s+0*(\d+)(?:\s*\([^)]*\))?\s*(?:[-\u2013\u2014:]\s*(.*?))?$/i);
      if (em && !hasLink) {
        currentEp = { num: Number(em[1]), name: clean(em[2] || '') };
        continue;
      }
      if (!hasLink) continue;
      var inline = txt.match(/^Episode\s+0*(\d+)\b/i);
      if (!currentEp && inline) currentEp = { num: Number(inline[1]), name: '' };
      if (!currentEp) continue;
      if (!/zipper|hubcloud|animetoonhindi|codedew|watch|hubcloud/i.test(pHtml)) continue;
      var link = pickLink(pHtml);
      if (!link) continue;
      // language: first span text or leading word of the paragraph
      var sp = (pHtml.match(/<span[^>]*>([\s\S]*?)<\/span>/i) || [])[1] || '';
      var langRaw = clean(sp).replace(/[-\u2013]$/, '') || (txt.match(/^(Hindi\s*DUB|Hindi|Tamil|Telugu|English|Japanese|Korean|Malayalam|Kannada|Bengali|Marathi|Punjabi|Urdu|Multi[\s-]?Audio)\b/i) || [])[1] || '';
      if (!langRaw) continue;
      var lang = /multi[\s-]?audio/i.test(langRaw) ? 'Multi-Audio' : clean(langRaw);
      var epTitle = 'Episode ' + currentEp.num + (currentEp.name ? ' - ' + currentEp.name : '');
      var chosen = { num: currentEp.num, title: epTitle, name: currentEp.name, lang: lang, link: link };
      var prev = epRows[currentEp.num];
      if (!prev || langRank(lang) < langRank(prev.lang)) epRows[currentEp.num] = chosen;
    }

    var nums = Object.keys(epRows).map(Number).sort(function (a, b) { return a - b; });
    if (!nums.length) {
      // single movie page: find first zipper/hubcloud anchor in content
      var movieLink = '';
      var are = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, am;
      while ((am = are.exec(content))) {
        var al = am[1].replace(/&amp;/g, '&'), at = clean(am[2]);
        if (/pentagon|telegram/i.test(al + at)) continue;
        if (/zipper|hubcloud|animetoonhindi|codedew/i.test(al)) { movieLink = al; break; }
      }
      if (!movieLink) return [];
      var mh = makeEpHref({ u: movieLink, s: 1, e: 1, t: title || 'Movie' });
      return [{ id: mh, href: mh, number: 1, episodeNumber: 1, season: 1, seasonNumber: 1, title: title || 'Movie' }];
    }
    return nums.map(function (n) {
      var e = epRows[n];
      var h = makeEpHref({ u: e.link, s: seasonNo, e: n, t: e.title, l: e.lang });
      return {
        id: h, href: h, number: n, episodeNumber: n, season: seasonNo, seasonNumber: seasonNo,
        title: e.title + ' [' + e.lang + ']', language: e.lang
      };
    });
  }

  // ---- zipper + hubcloud resolution --------------------------------------
  function decodeAtob(v) {
    try { return typeof atob === 'function' ? atob(v) : Buffer.from(v, 'base64').toString('binary'); } catch (_) { return ''; }
  }
  function isZipper(url) {
    try {
      var host = new URL(url).hostname;
      return host.indexOf('codedew.com') >= 0 || host.indexOf('animetoonhindi.com') >= 0 || String(url).indexOf('/zipper') >= 0 || String(url).indexOf('ad_done') >= 0;
    } catch (_) { return String(url).indexOf('zipper') >= 0 || String(url).indexOf('ad_done') >= 0; }
  }
  function extractNextUrl(html, base) {
    var m = html.match(/data-href\s*=\s*["']([^"']+)["']/i);
    if (m && m[1].trim()) return abs(m[1], base);
    m = html.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*?url=([^"'&\s>]+)/i);
    if (m && m[1]) return abs(m[1], base);
    m = html.match(/<a[^>]+href=["']([^"']*(?:hubcloud|gamerxyt|drive)[^"']*)["']/i);
    if (m && m[1]) return abs(m[1], base);
    m = html.match(/(?:window\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/i);
    if (m && m[1]) return abs(m[1], base);
    return '';
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function allAnchors(html) {
    var out = [], re = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, m;
    while ((m = re.exec(html))) out.push({ href: m[1].replace(/&amp;/g, '&'), text: clean(m[2]) });
    return out;
  }
  function extractVcloud(html, fallback) {
    var m2 = html.match(/(?:var|let|const)\s+\w+\s*=\s*atob\(atob\(['"]([^'"]+)['"]\)\)/);
    if (m2 && m2[1]) {
      var once = decodeAtob(m2[1]);
      var twice = decodeAtob(once);
      if (/^https?:\/\//i.test(twice)) return twice;
      if (/^https?:\/\//i.test(once)) return once;
    }
    var mp = html.match(/var\s+url\s*=\s*['"]([^'"]+)['"]/);
    if (mp && mp[1]) {
      var raw = mp[1];
      if (raw.indexOf('r=') >= 0) { var d = decodeAtob(raw.split('r=')[1]); if (/^https?:\/\//i.test(d)) return d; }
      if (/^https?:\/\//i.test(raw)) return raw;
    }
    var any = allAnchors(html).filter(function (x) { return /hubcloud|gamerxyt|cloud|drive|token/i.test(x.href) && /^https?:\/\//i.test(x.href); })[0];
    if (any) return any.href;
    return fallback || '';
  }
  function pixelUrl(link) {
    var token = String(link || '').split('/').pop().split('?')[0];
    var base = String(link || '').split('/').slice(0, -2).join('/');
    return base + '/api/file/' + token + '?download';
  }
  function pxlUrl(text) {
    var m = String(text || '').match(/var\s+pxl\s*=\s*['"]([^'"]+)['"];?/i);
    return m ? m[1].trim() : '';
  }

  async function resolveHub(link, headers) {
    var out = [], seen = {};
    function add(server, url, type) {
      if (!url || seen[url]) return;
      seen[url] = 1;
      out.push({ server: server, url: url, type: type || 'mkv' });
    }
    var res = await req(link, headers, 'GET', null);
    if (!res.ok) return out;
    var vText = res.text;
    var vUrl = extractVcloud(vText, link);
    if (vUrl && vUrl.indexOf('/') === 0) vUrl = new URL(vUrl, res.url).href;
    var cloudText = '';
    if (vUrl && vUrl !== link && !/gofile\.io/i.test(vUrl)) {
      var r2 = await req(vUrl, headers, 'GET', null);
      if (r2.ok) cloudText = r2.text;
    }
    // RareAnimes special case: the real Pixeldrain file token is in var pxl
    var special = pxlUrl(vText) || pxlUrl(cloudText);
    if (special) {
      var sl = /api\/file/i.test(special) ? special : pixelUrl(special);
      add('Pixeldrain', sl, 'mkv');
    }
    var anchors = allAnchors(cloudText);
    anchors.forEach(function (a) {
      var l = a.href;
      if (!/^https?:\/\//i.test(l)) return;
      if (/pixeld/i.test(l)) {
        var api = /api\/file/i.test(l) ? l : pixelUrl(l);
        add('Pixeldrain', api, 'mkv');
      } else if (/cloudflarestorage/i.test(l)) {
        add('CF Storage', l, 'mkv');
      } else if (/fastdl|\/fsl\./i.test(l)) {
        add('FastDl', l, 'mkv');
      } else if (/hubcdn/i.test(l) && !/\/\?id=/i.test(l)) {
        add('HubCdn', l, 'mkv');
      } else if (/\.dev\//i.test(l) && !/\/\?id=/i.test(l)) {
        add('CF Worker', l, 'mkv');
      } else if (/\.mkv|\?token=/i.test(l)) {
        add('CF Worker', l, 'mkv');
      }
    });
    return out;
  }
  function hostRank(server) {
    var s = String(server || '').toLowerCase();
    if (s.indexOf('pixeldrain') >= 0) return 1;
    if (s.indexOf('fastdl') >= 0) return 2;
    if (s.indexOf('cf storage') >= 0) return 3;
    if (s.indexOf('hubcdn') >= 0) return 4;
    if (s.indexOf('worker') >= 0) return 7;
    return 6;
  }

  async function extractStreamUrl(href) {
    try {
      var ep = parseEpHref(href);
      if (!ep || !ep.u) {
        if (/^https?:\/\//i.test(String(href || ''))) ep = { u: href, s: 1, e: 1, t: 'Episode 1' };
        else return { streams: [], error: { message: 'RareAnimes: bad play link.' } };
      }
      var hdrs = { Referer: SITE + '/' };
      var current = ep.u;
      var finalLink = '';
      for (var hop = 1; hop <= 6; hop += 1) {
        if (!isZipper(current)) { finalLink = current; break; }
        var r = await req(current, hdrs, 'GET', null);
        if (!r.ok) break;
        var next = extractNextUrl(r.text, r.url || current);
        if (!next) break;
        current = next;
        if (hop <= 5 && isZipper(next)) await sleep(900);
      }
      if (!finalLink) {
        if (!isZipper(current)) finalLink = current;
        else if (/hubcloud/i.test(current)) finalLink = current;
      }
      if (!finalLink) return { streams: [], error: { message: 'RareAnimes: zipper chain did not reach a file page.' } };
      var links = await resolveHub(finalLink, hdrs);
      if (!links.length && /hubcloud/i.test(finalLink)) {
        // hubcloud page can also answer with direct anchors only
        var rr = await req(finalLink, hdrs, 'GET', null);
        if (rr.ok) {
          allAnchors(rr.text).forEach(function (a) {
            if (/pixeld/i.test(a.href)) links.push({ server: 'Pixeldrain', url: /api\/file/i.test(a.href) ? a.href : pixelUrl(a.href), type: 'mkv' });
            else if (/cloudflarestorage/i.test(a.href)) links.push({ server: 'CF Storage', url: a.href, type: 'mkv' });
          });
        }
      }
      if (!links.length) return { streams: [], error: { message: 'RareAnimes: no playable file found for this episode.' } };
      links.sort(function (a, b) { return hostRank(a.server) - hostRank(b.server); });
      var list = links.map(function (s) {
        return {
          url: s.url, type: s.type || 'mkv', streamType: s.type || 'mkv',
          quality: '480p-1080p', label: (ep.l ? ep.l + ' ' : '') + s.server + ' ' + (s.type || 'mkv'),
          server: s.server + (ep.l ? ' ' + ep.l : ''), name: s.server,
          headers: { Referer: SITE + '/', 'User-Agent': UA }
        };
      });
      return {
        url: list[0].url, streams: list, qualities: list, headers: list[0].headers,
        streamType: list[0].streamType, quality: list[0].quality, provider: 'rareanimes'
      };
    } catch (err) {
      log('stream error: ' + String(err && err.message || err));
      return { streams: [], error: { message: 'RareAnimes: ' + String(err && err.message || err) } };
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      searchResults: searchResults, extractDetails: extractDetails,
      extractEpisodes: extractEpisodes, extractStreamUrl: extractStreamUrl,
      getHomeContent: discoveryHome
    };
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.searchResults = searchResults;
    globalThis.extractDetails = extractDetails;
    globalThis.extractEpisodes = extractEpisodes;
    globalThis.extractStreamUrl = extractStreamUrl;
    globalThis.getHomeContent = discoveryHome;
  }
})();
