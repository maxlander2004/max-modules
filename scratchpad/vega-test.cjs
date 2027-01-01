// Test a Vega dist provider from Node with a real axios/cheerio context.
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
const providerContext = { axios: axiosPkg, cheerio, commonHeaders: headers };
const store = new Map();
providerContext.kvStore = {
  get: async (k) => store.get(k),
  set: async (k, v) => { store.set(k, v); },
  delete: async (k) => { store.delete(k); },
};

(async () => {
  const out = { provider: p, query: q, steps: {} };
  try {
    const postsMod = vreq(dist('posts'));
    const search = postsMod.getSearchPosts || postsMod.searchPosts;
    if (!search) { out.steps.search = { skip: 'no getSearchPosts' }; }
    else {
      const t0 = Date.now();
      const posts = await search({ searchQuery: q, page: 1, providerValue: p, providerContext, signal: new AbortController().signal });
      out.steps.search = { ms: Date.now() - t0, count: Array.isArray(posts) ? posts.length : typeof posts, first: posts && posts.slice ? posts.slice(0, 3) : posts };
      if (Array.isArray(posts) && posts.length) {
        const link = posts[0].link;
        try {
          const metaMod = vreq(dist('meta'));
          const meta = await metaMod.getMeta({ link, providerContext, signal: new AbortController().signal });
          out.steps.meta = { title: meta && meta.title, type: meta && meta.type, imdbId: meta && meta.imdbId, linkList: meta && meta.linkList && meta.linkList.slice(0, 2) };
          let playLink = null, playType = null;
          if (meta && meta.linkList) {
            for (const ll of meta.linkList) {
              if (ll.directLinks && ll.directLinks.length) { playLink = ll.directLinks[0].link; playType = 'movie'; break; }
              if (ll.episodesLink) {
                const epMod = vreq(dist('episodes'));
                const eps = await epMod.getEpisodes({ url: ll.episodesLink, providerContext, signal: new AbortController().signal });
                out.steps.episodes = { count: eps && eps.length, first: eps && eps[0] };
                if (eps && eps.length) { playLink = eps[0].link; playType = 'series'; }
                break;
              }
            }
          }
          if (playLink) {
            const streamMod = vreq(dist('stream'));
            const streams = await streamMod.getStream({ link: playLink, type: playType, providerContext, signal: new AbortController().signal });
            out.steps.stream = { count: streams && streams.length, list: streams && streams.slice(0, 5).map(s => ({ server: s.server, type: s.type, quality: s.quality, link: String(s.link || '').slice(0, 160) })) };
          } else out.steps.stream = { skip: 'no playLink' };
        } catch (e) { out.steps.meta = { error: String(e && e.message || e).slice(0, 300) }; }
      }
    }
  } catch (e) { out.error = String(e && e.stack || e).slice(0, 400); }
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})();
