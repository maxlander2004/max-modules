// Run a Vega dist provider for one query and immediately probe the stream URLs.
const path = require('path');
const { createRequire } = require('module');
const VEGA = '/tmp/vega-providers';
const vreq = createRequire(VEGA + '/package.json');
const axiosPkg = vreq('axios');
const cheerio = vreq('cheerio');
const { headers } = vreq(VEGA + '/dist/headers.js');
const p = process.argv[2];
const q = process.argv[3] || 'Continuum';
const dist = (f) => path.join(VEGA, 'dist', p, f + '.js');
const providerContext = { axios: axiosPkg, cheerio, commonHeaders: headers, kvStore: { get: async () => undefined, set: async () => {} } };
(async () => {
  const postsMod = vreq(dist('posts'));
  const posts = await (postsMod.getSearchPosts || postsMod.searchPosts)({ searchQuery: q, page: 1, providerValue: p, providerContext, signal: new AbortController().signal });
  console.log('search', posts && posts.length, posts && posts[0] && posts[0].title);
  if (!posts || !posts.length) process.exit(0);
  const metaMod = vreq(dist('meta'));
  const meta = await metaMod.getMeta({ link: posts[0].link, providerContext, signal: new AbortController().signal });
  console.log('meta', meta && meta.title, meta && meta.type);
  let playLink = null, playType = null;
  if (meta && meta.linkList) {
    for (const ll of meta.linkList) {
      if (ll.directLinks && ll.directLinks.length) { playLink = ll.directLinks[0].link; playType = 'movie'; break; }
      if (ll.episodesLink) {
        try {
          const eps = await vreq(dist('episodes')).getEpisodes({ url: ll.episodesLink, providerContext, signal: new AbortController().signal });
          console.log('eps', eps && eps.length, eps && eps[0] && eps[0].title);
          if (eps && eps.length) { playLink = eps[0].link; playType = 'series'; }
        } catch (e) { console.log('eps err', e.message); }
        break;
      }
    }
  }
  if (!playLink) { console.log('no playLink'); process.exit(0); }
  const streams = await vreq(dist('stream')).getStream({ link: playLink, type: playType, providerContext, signal: new AbortController().signal });
  console.log('streams', streams && streams.length);
  for (const s of (streams || []).slice(0, 8)) {
    try {
      const r = await fetch(s.link, { headers: { ...headers, Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(15000) });
      const b = await r.text();
      console.log(' ', s.server, '|', s.quality || '', '|', r.status, r.headers.get('content-type'), r.headers.get('content-range') || r.headers.get('content-length'), '|', b.slice(0, 50).replace(/\n/g, ' '));
    } catch (e) { console.log(' ', s.server, '|', s.quality || '', '| ERR', e.message); }
  }
  process.exit(0);
})();
