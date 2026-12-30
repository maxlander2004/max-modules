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
    // External audio and subtitle renditions require their master playlist.
    const externalRenditions=r.body.split(/\r?\n/).some(line=>{
      if (!/^\s*#EXT-X-MEDIA:/i.test(line)) return false;
      const attrs={};
      const re=/(?:^|,)\s*([A-Z0-9-]+)\s*=\s*("[^"]*"|[^,]*)/gi;
      let match;
      const list=line.slice(line.indexOf(':')+1);
      while ((match=re.exec(list))) attrs[match[1].toUpperCase()]=match[2].trim().replace(/^"|"$/g,'');
      return /^(?:AUDIO|SUBTITLES)$/i.test(attrs.TYPE||'') && !!attrs.URI;
    });
    if (externalRenditions) return Object.assign({},candidate,{url:r.url,streamType:'hls',qualities:[{label:'Auto',url:r.url,headers}]});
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

(function () {
  'use strict';

  const BASE_URL = 'https://animeunity.cv';
  const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

  function log(msg) {
    if (typeof console !== 'undefined' && console.log) {
      console.log('[AnimeUnity] ' + msg);
    }
  }

  function cleanText(t) {
    if (!t) return '';
    return String(t)
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#039;/g, "'")
      .trim();
  }

  async function parseJson(res) {
    if (!res) return null;
    if (typeof res.json === 'function') {
      try {
        const j = await res.json();
        if (j !== undefined && j !== null) return j;
      } catch (_) {}
    }
    if (res.json !== undefined && res.json !== null && typeof res.json === 'object') {
      return res.json;
    }
    let body = '';
    if (typeof res.text === 'function') {
      try {
        body = await res.text();
      } catch (_) {}
    }
    if (!body && typeof res.body === 'string') {
      body = res.body;
    }
    if (body && typeof body === 'string' && body.trim()) {
      try {
        return JSON.parse(body.trim());
      } catch (_) {}
    }
    return null;
  }

  async function parseText(res) {
    if (!res) return '';
    if (typeof res.text === 'function') {
      try {
        const t = await res.text();
        if (typeof t === 'string') return t;
      } catch (_) {}
    }
    if (typeof res.body === 'string') {
      return res.body;
    }
    return '';
  }

  // animeunity.cv (Dec 2026) is a rebuilt site: one entry per anime, each episode carrying one
  // video per language, served as plain JSON by /api/archive and /api/anime/<id>/episodes.
  async function getJson(path) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await globalThis.fetchv2(BASE_URL + path, {
          'User-Agent': USER_AGENT, 'Accept': 'application/json',
          'X-Requested-With': 'XMLHttpRequest', 'Referer': BASE_URL + '/archive'
        });
        if (res && res.status === 404) return null;
        const json = await parseJson(res);
        if (json && !json.message) return json;
      } catch (e) {
        log('request failed: ' + (e && e.message ? e.message : e));
      }
    }
    throw new Error('AnimeUnity is not answering. Try again.');
  }

  function decodeEntities(value) {
    return String(value || '').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }

  async function getPage(path) {
    const res = await globalThis.fetchv2(BASE_URL + path, {
      'User-Agent': USER_AGENT, 'Accept': 'text/html,*/*', 'Referer': BASE_URL + '/'
    });
    const html = await parseText(res);
    const raw = (html.match(/<script[^>]*data-page[^>]*>([\s\S]*?)<\/script>/) || [])[1] ||
      decodeEntities((html.match(/data-page="([^"]+)"/) || [])[1]);
    try { return JSON.parse(raw).props || null; } catch (_) { return null; }
  }

  function normalize(value) {
    return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function idOf(value) {
    const m = String(value || '').match(/\/anime\/(\d+)/) || String(value || '').match(/^(\d+)/);
    return m ? m[1] : '';
  }

  function languagesOf(r) {
    const variants = Array.isArray(r.variants) ? r.variants : [];
    const has = test => variants.some(v => v && Number(v.episodes_count) !== 0 && test(v.language));
    return { dub: has(l => l === 'ita'), sub: has(l => l !== 'ita'), known: variants.length > 0 };
  }

  const STATUS = { ongoing: 'Ongoing', completed: 'Completed', upcoming: 'Upcoming', dropped: 'Dropped' };

  function mapRecordToCard(r, rank) {
    const href = '/anime/' + r.id + '-' + (r.slug || 'anime');
    const images = r.images || {};
    const poster = images.poster || images.cover || '';
    const banner = images.banner || images.cover || poster;
    const title = cleanText(r.title || r.title_it || r.title_ja || String(r.slug || '').replace(/-/g, ' ')) || 'Anime';
    const lang = languagesOf(r);
    return {
      id: href, href, title, name: title,
      image: poster, poster, posterUrl: poster, cover: poster, coverUrl: poster,
      backdrop: banner, backdropUrl: banner,
      type: String(r.type || 'tv').toUpperCase(),
      status: STATUS[r.default_status] || '',
      year: Number(r.year) || undefined,
      score: Number(r.score) ? String(r.score) : undefined,
      description: cleanText(r.plot || ''), synopsis: cleanText(r.plot || ''),
      language: lang.dub && lang.sub ? 'Italian (Sub/Dub)' : lang.dub ? 'Italian (Dub)' : 'Italian (Sub)',
      subAvailable: lang.known ? lang.sub : undefined,
      dubAvailable: lang.known ? lang.dub : undefined,
      rank
    };
  }

  async function archive(params) {
    const json = await getJson('/api/archive?' + params);
    return { rows: (json && Array.isArray(json.data) && json.data) || [], last: Number(json && json.last_page) || 1 };
  }

  function rankRecords(rows, query) {
    const q = normalize(query);
    const compact = q.replace(/ /g, '');
    const words = q.split(' ').filter(w => w.length > 1);
    return rows.map((r, i) => {
      const names = [r.title, r.title_it, r.title_ja, r.slug].map(normalize).filter(Boolean);
      let tier = 9;
      for (const n of names) {
        if (n === q || n.replace(/ /g, '') === compact) tier = Math.min(tier, 0);
        else if (n.indexOf(q + ' ') === 0) tier = Math.min(tier, r.type === 'tv' ? 1 : 2);
        else if (n.indexOf(q) >= 0) tier = Math.min(tier, 3);
        else if (words.length && words.every(w => n.split(' ').indexOf(w) >= 0)) tier = Math.min(tier, 4);
      }
      return { r, i, tier };
    }).sort((a, b) => a.tier - b.tier || (Number(b.r.views) || 0) - (Number(a.r.views) || 0) || a.i - b.i);
  }

  // Titles the site files under another name.
  const ALIASES = [
    [/parasyte/i, 'Kiseijuu'], [/your name/i, 'Kimi no Na wa'], [/howl/i, 'Il castello errante di Howl'],
    [/princess mononoke/i, 'Principessa Mononoke'], [/spirited away/i, 'La citta incantata'],
    [/tomorrow'?s? joe|ashita no joe/i, 'Rocky Joe'], [/great teacher onizuka/i, 'GTO'],
    [/attack on titan/i, 'Shingeki no Kyojin'], [/demon slayer/i, 'Kimetsu no Yaiba']
  ];

  async function searchResults(keyword) {
    const query = cleanText(typeof keyword === 'string' ? keyword : '');
    if (!query) return (await archive('sort_by=views')).rows.map((r, i) => mapRecordToCard(r, i + 1));
    const plain = query.replace(/[\u2018\u2019`]/g, "'").replace(/[:\-\u2013\u2014._!?]/g, ' ').replace(/\s+/g, ' ').trim();
    const queries = [query];
    if (plain && plain !== query) queries.push(plain);
    ALIASES.forEach(pair => { if (pair[0].test(query)) queries.push(pair[1]); });
    const seen = {}, out = [];
    const add = (rows, against, limit) => rankRecords(rows, against).forEach(x => {
      if (x.tier <= limit && !seen[x.r.id]) { seen[x.r.id] = true; out.push(x.r); }
    });
    // The site numbers seasons as "Name 2" (or "Name II"), so put the asked season first.
    const season = plain.match(/^(.+?) (?:(?:season|stagione) (\d{1,2})|(\d{1,2})(?:st|nd|rd|th)? (?:season|stagione))$/i);
    if (season) {
      const base = season[1], n = Number(season[2] || season[3]);
      const names = [base];
      ALIASES.forEach(pair => { if (pair[0].test(base)) names.push(pair[1]); });
      const found = [];
      for (const name of names) found.push(...(await archive('query=' + encodeURIComponent(name))).rows);
      for (const name of names) {
        if (n === 1) add(found, name, 0);
        else {
          add(found, name + ' ' + n, 1);
          const roman = ['', '', 'II', 'III', 'IV', 'V'][n];
          if (roman) add(found, name + ' ' + roman, 1);
        }
      }
      // Seasons with their own titles have no number to match: keep the normal order for those.
      if (out.length) for (const name of names) add(found, name, 4);
    }
    for (const q of queries) add((await archive('query=' + encodeURIComponent(q))).rows, q, 9);
    const words = plain.split(' ').filter(w => w.length > 1);
    if (!out.length && words.length > 2) {
      // "Name Season 2" style queries: search the first words, keep only rows that contain them all.
      const short = words.slice(0, 2).join(' ');
      add((await archive('query=' + encodeURIComponent(short))).rows, short, 4);
    }
    return out.slice(0, 40).map((r, i) => mapRecordToCard(r, i + 1));
  }

  async function extractDetails(urlOrId) {
    const id = idOf(urlOrId);
    if (!id) throw new Error('AnimeUnity: unknown title.');
    const slug = (String(urlOrId).match(/\/anime\/\d+-([^/?#]+)/) || [])[1] || 'anime';
    const props = await getPage('/anime/' + id + '-' + slug);
    const anime = props && props.anime;
    if (!anime) throw new Error('AnimeUnity details are unavailable right now.');
    const card = mapRecordToCard(anime, 1);
    const count = Math.max(0, ...(anime.variants || []).map(v => Number(v.episodes_count) || 0));
    return Object.assign(card, {
      seriesId: id, slug: anime.slug || slug, rawTitle: card.title, banner: card.backdrop,
      genres: (anime.genres || []).map(x => x && x.name).filter(Boolean),
      rating: Number(anime.score) || undefined, episodesCount: count
    });
  }

  async function episodePage(id, start) {
    const json = await getJson('/api/anime/' + id + '/episodes?start=' + start);
    return json || {};
  }

  // is_hidden is deliberately ignored: the site's own player ignores it too, counts those videos
  // in the public episode totals and plays them for every visitor (many Italian dubs carry it).
  function videosOf(ep) { return (ep && Array.isArray(ep.videos) ? ep.videos : []).filter(v => v && v.id); }

  async function extractEpisodes(seriesId) {
    const id = idOf(seriesId);
    if (!id) return [];
    const slug = (String(seriesId).match(/\/anime\/\d+-([^/?#]+)/) || [])[1] || 'anime';
    const first = await episodePage(id, 1);
    const size = Math.max(1, Number(first.tab_size) || 120);
    const starts = [];
    for (let s = 1 + size; s <= (Number(first.total) || 0) && starts.length < 40; s += size) starts.push(s);
    const pages = [first];
    for (let i = 0; i < starts.length; i += 3) {
      pages.push(...await Promise.all(starts.slice(i, i + 3).map(s => episodePage(id, s))));
    }
    const seen = {}, rows = [];
    pages.forEach(page => (page.episodes || []).forEach(ep => {
      const videos = videosOf(ep);
      const text = String(ep.number || '');
      const num = /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : Number(ep.seq_number_start);
      if (!videos.length || !Number.isFinite(num) || seen[ep.id]) return;
      seen[ep.id] = true;
      const dub = videos.find(v => v.language === 'ita');
      const sub = videos.find(v => v.language === 'jpn') || videos.find(v => v.language !== 'ita');
      const name = 'Episodio ' + (text || num) + (ep.is_filler ? ' (Filler)' : '');
      rows.push({
        id: String(ep.id), number: num, episodeNumber: num, season: 1, seasonNumber: 1, name, title: name,
        subAvailable: !!sub, dubAvailable: !!dub,
        href: '/anime/' + id + '-' + slug + '?ep=' + encodeURIComponent(text || num) +
          '&sub=' + (sub ? sub.id : '') + '&dub=' + (dub ? dub.id : '')
      });
    }));
    return rows.sort((a, b) => a.number - b.number);
  }

  // Returns the site's player URL for exactly this episode and language, or ''.
  async function embedFor(episodeHref, lang) {
    const href = String(episodeHref || '');
    const param = key => decodeURIComponent((href.match(new RegExp('[?&]' + key + '=([^&#]*)')) || [])[1] || '');
    const current = href.match(/\/anime\/(\d+)-([^/?#]+)\?/);
    let id = '', slug = 'anime', video = '';
    if (current) {
      id = current[1]; slug = current[2]; video = param(lang);
    } else if (/\/embed-url\/\d+/.test(href) && param('series') && param('ep')) {
      // Links saved by older module versions: same anime ids, look the episode up by number.
      id = param('series'); slug = param('slug') || 'anime';
      const number = param('ep');
      const page = await episodePage(id, Math.max(1, Math.floor(Number(number)) || 1));
      const ep = (page.episodes || []).find(e => String(e.number) === number);
      const match = videosOf(ep).find(v => lang === 'dub' ? v.language === 'ita' : v.language !== 'ita');
      video = match ? String(match.id) : '';
    }
    if (!id || !video) return '';
    const props = await getPage('/anime/' + id + '-' + slug + '/' + video);
    return props && props.video && String(props.video.id) === String(video) ? String(props.embedUrl || '') : '';
  }

  function playlistSubtitles(text, base, headers) {
    const rows = [];
    const seen = {};
    for (const line of text.split(/\r?\n/)) {
      if (!/^#EXT-X-MEDIA:/.test(line)) continue;
      const attributes = {};
      line.replace(/([A-Z0-9-]+)=("(?:[^"]*)"|[^,]*)/g, (_, key, value) => {
        attributes[key] = value.replace(/^"|"$/g, '');
        return '';
      });
      if (attributes.TYPE !== 'SUBTITLES' || !attributes.URI) continue;
      const url = globalThis.__trioMedia.absolute(attributes.URI, base);
      if (!/^https:\/\//i.test(url) || seen[url]) continue;
      seen[url] = true;
      rows.push({url, file: url, label: attributes.NAME || attributes.LANGUAGE || 'Subtitles',
        language: attributes.LANGUAGE || 'und', kind: 'subtitles',
        default: attributes.DEFAULT === 'YES', headers});
    }
    return rows;
  }

  async function extractStreamUrl(episodeHref, lang = 'sub') {
    const empty = {streams: [], servers: [], subtitles: [], lang};
    try {
      if (lang !== 'sub' && lang !== 'dub') return empty;
      const embedUrl = await embedFor(episodeHref, lang);
      const embedHost = embedUrl.match(/^(https:\/\/vixcloud\.(?:co|cc))\/embed\//i);
      if (!embedHost) return empty;
      const playerOrigin = embedHost[1];
      const vixRes = await globalThis.fetchv2(embedUrl, {
        'User-Agent': USER_AGENT, 'Referer': BASE_URL + '/'
      });
      const html = await parseText(vixRes);
      const token = (html.match(/['"]token['"]:\s*['"]([^'"]+)['"]/i) || [])[1];
      const expires = (html.match(/['"]expires['"]:\s*['"]([^'"]+)['"]/i) || [])[1];
      const asn = (html.match(/['"]asn['"]:\s*['"]([^'"]*)['"]/i) || [])[1] || '';
      const videoId = (embedUrl.match(/\/embed\/(\d+)/) || [])[1];
      if (!token || !expires || !videoId) return empty;
      let sources = [];
      const streamsMatch = html.match(/window\.streams\s*=\s*(\[[\s\S]*?\])\s*;/i);
      if (streamsMatch) {
        try { sources = JSON.parse(streamsMatch[1]); } catch (_) {}
      }
      sources = sources.filter(row => row && /^https:\/\/vixcloud\.(?:co|cc)\/playlist\//i.test(String(row.url || '')));
      if (!sources.length) sources = ['ub', 'ab', 'b'].map((key, i) => ({
        name: 'Server ' + (i + 1), url: playerOrigin + '/playlist/' + videoId + '?' + key + '=1'
      }));
      const active = row => row.active === true || row.active === 1 || row.active === '1';
      sources.sort((a, b) => Number(active(b)) - Number(active(a)));
      const headers = {'User-Agent': USER_AGENT, 'Referer': embedUrl, 'Origin': playerOrigin};
      const fullHD = /canPlayFHD\s*=\s*true/i.test(html) || /[?&]canPlayFHD=1/i.test(embedUrl);
      const deadline = Date.now() + 22000;
      const rows = [], seen = {};
      for (const source of sources.slice(0, 6)) {
        if (Date.now() >= deadline || seen[source.url]) continue;
        seen[source.url] = true;
        const params = ['token=' + encodeURIComponent(token), 'expires=' + encodeURIComponent(expires)];
        if (asn) params.push('asn=' + encodeURIComponent(asn));
        if (fullHD) params.push('h=1');
        const url = source.url + (source.url.includes('?') ? '&' : '?') + params.join('&');
        const playlist = await globalThis.__trioMedia.get(url, headers, deadline, false);
        if (!playlist || !/^\s*#EXTM3U/.test(playlist.body)) continue;
        const checked = await globalThis.__trioMedia.check({
          url: playlist.url, headers, streamType: 'hls', kind: 'hls',
          name: cleanText(source.name) || 'VixCloud', provider: 'animeunity-vixcloud',
          subtitles: playlistSubtitles(playlist.body, playlist.url, headers)
        }, deadline);
        if (checked) rows.push(checked);
      }
      // The optional download route is checked, not assumed to be 1080p media.
      const download = (html.match(/window\.downloadUrl\s*=\s*['"]([^'"]+)['"]/i) || [])[1];
      if (download && /^https:\/\//i.test(download) && Date.now() < deadline) {
        const direct = await globalThis.__trioMedia.check({
          url: download, headers, streamType: 'mp4', kind: 'mp4',
          name: 'Direct download', provider: 'animeunity-vixcloud', subtitles: []
        }, deadline);
        if (direct) rows.push(direct);
      }
      return globalThis.__trioMedia.result(rows, lang);
    } catch (_) {
      log('Stream resolution failed; no substitute episode or language returned.');
      return empty;
    }
  }

  // Newly added entries are mostly announcements: the site lists no videos for them yet.
  function hasEpisodes(r) {
    return !Array.isArray(r.variants) || r.variants.some(v => v && Number(v.episodes_count) !== 0);
  }

  // Feed page 1 joins the site's first three pages, so it is not left nearly empty.
  async function latestPage(page) {
    const numbers = page === 1 ? [1, 2, 3] : [page + 2];
    const results = await Promise.all(numbers.map(n =>
      archive('sort_by=latest&page=' + n).catch(e => { if (n === numbers[0]) throw e; return null; })));
    const seen = {};
    const rows = [].concat(...results.map(x => x ? x.rows : []))
      .filter(r => hasEpisodes(r) && !seen[r.id] && (seen[r.id] = true));
    const last = Math.max(...results.map(x => x ? x.last : 1));
    return { rows, hasMore: page + 2 < last };
  }

  async function discoveryHome() {
    const [popular, dubbed, latest] = await Promise.all([
      archive('sort_by=views').then(x => x.rows, () => []),
      archive('sort_by=views&language=ita').then(x => x.rows, () => []),
      latestPage(1).then(x => x.rows, () => [])
    ]);
    const cards = (rows, n) => rows.slice(0, n).map((r, i) => mapRecordToCard(r, i + 1));
    const sections = [];
    if (popular.length) {
      sections.push({ id: 'featured', title: 'In Evidenza', style: 'hero', items: cards(popular, 8) });
      sections.push({ id: 'popular', title: 'I Più Popolari', style: 'poster', items: cards(popular, 24), viewAll: { mode: 'feed', feedId: 'popular' } });
    }
    if (latest.length) sections.push({ id: 'latest', title: 'Aggiunti di Recente', style: 'poster', items: cards(latest, 24), viewAll: { mode: 'feed', feedId: 'latest' } });
    if (dubbed.length) sections.push({ id: 'dubbed', title: 'Doppiati in Italiano (ITA)', style: 'poster', items: cards(dubbed, 24), viewAll: { mode: 'feed', feedId: 'dubbed' } });
    return { sections };
  }

  async function discoveryFeed(feedId, page = 1) {
    const p = Math.max(1, Number(page) || 1);
    if (feedId === 'latest') {
      const latest = await latestPage(p);
      return { items: latest.rows.map((r, i) => mapRecordToCard(r, (p - 1) * 30 + i + 1)), page: p, hasMore: latest.hasMore };
    }
    const params = feedId === 'dubbed' ? 'sort_by=views&language=ita' : 'sort_by=views';
    const result = await archive(params + '&page=' + p);
    return { items: result.rows.map((r, i) => mapRecordToCard(r, (p - 1) * 30 + i + 1)), page: p, hasMore: p < result.last };
  }

    // Export to global scope
  globalThis.searchResults = searchResults;
  globalThis.extractDetails = extractDetails;
  globalThis.extractEpisodes = extractEpisodes;
  globalThis.extractStreamUrl = extractStreamUrl;
  globalThis.discoveryHome = discoveryHome;
  globalThis.discoveryFeed = discoveryFeed;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      searchResults: searchResults,
      extractDetails: extractDetails,
      extractEpisodes: extractEpisodes,
      extractStreamUrl: extractStreamUrl,
      discoveryHome: discoveryHome,
      discoveryFeed: discoveryFeed
    };
  }
})();
