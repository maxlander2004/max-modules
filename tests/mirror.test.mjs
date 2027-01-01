// Mocked-network tests for the three NetMirror modules: search title/year/type,
// episode list, HLS master variants with real heights, direct file size via
// range request, Cloudflare bridge clearance, and honest failure without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const MODS = ['netflixmirror', 'primemirror', 'disneymirror'];
const PREFIX = { netflixmirror: '', primemirror: 'pv', disneymirror: 'hs' };
const FUTURE_TS = Math.floor(Date.now() / 1000) + 3600;
const VALID_TOKEN = `tok1::tok2::${FUTURE_TS}::ni`;

function response(status, text, headers = {}) {
  const lower = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
  return {
    status, ok: status >= 200 && status < 300, headers: lower, url: '',
    body: text, contentType: lower['content-type'] || '',
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

async function load(name, fetchImpl, extra = {}) {
  const code = fs.readFileSync(path.join(root, 'mods', name, 'index.js'), 'utf8');
  const sandbox = {
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    fetch: async (url, opts = {}) => fetchImpl(url, opts),
    fetchv2: async (url, headers, method, body) => fetchImpl(url, { headers, method, body }),
    URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa,
    setTimeout, clearTimeout, setInterval, clearInterval, AbortController, AbortSignal,
    crypto: globalThis.crypto, Response, Request, Headers,
    ...extra,
  };
  sandbox.globalThis = sandbox; sandbox.self = sandbox;
  vm.runInContext(code, vm.createContext(sandbox), { timeout: 8000 });
  return sandbox;
}

function mirrorMock(name, log, opts = {}) {
  const p = PREFIX[name];
  const marker = p ? p + '/' : '';
  const base = 'https://net90.cc';
  return async (url, req = {}) => {
    const hdr = req.headers || {};
    const cookie = String(hdr.Cookie || '');
    const bearer = /t_hash_t=([^;]+)/.exec(cookie);
    log.push({ url, method: (req.method || 'GET').toUpperCase(), headers: hdr });
    if (/mobiledetect|mobidetect/.test(url)) {
      return response(404, '');
    }
    if (opts.challenge && /\/mobile/.test(url) && !/cf_clearance=cf1/.test(cookie)) {
      return response(403, '<title>Just a moment...</title>', { 'cf-mitigated': 'challenge' });
    }
    if (url.includes('/mobile/home')) {
      return response(200, '<div class="tray-container"><h2>Only on Netflix</h2><article><a data-post="111"><img data-src="https://imgcdn.kim/poster/v/111.jpg" alt="Sample Film" /></a></article></div>', { 'set-cookie': `t_hash_t=${VALID_TOKEN}; path=/` });
    }
    if (url.includes('/search.php')) {
      return response(200, JSON.stringify({ searchResult: [
        { id: '111', t: 'Sample Film', y: '2024', r: 'Movie' },
        { id: '222', t: 'Sample Series', y: '2020', r: 'Series' },
      ] }));
    }
    if (url.includes('/post.php')) {
      if (!bearer || bearer[1] !== VALID_TOKEN) return response(200, JSON.stringify({ error: 'Invalid User' }));
      if (url.includes('id=111')) {
        return response(200, JSON.stringify({ title: 'Sample Film', year: '2024', desc: 'A film.', type: 'm', episodes: [{ id: '111', ep: 1 }] }));
      }
      if (url.includes('id=222')) {
        return response(200, JSON.stringify({ title: 'Sample Series', year: '2020', desc: 'A series.', type: 't', season: [{ id: 's1', s: '1' }] }));
      }
      if (url.includes('id=e1')) {
        return response(200, JSON.stringify({ title: 'Sample Series', type: 't', s: '1', ep: '1' }));
      }
      return response(404, '');
    }
    if (url.includes('/episodes.php')) {
      return response(200, JSON.stringify({ episodes: [
        { id: 'e1', ep: '1', s: '1', t: 'Pilot' },
        { id: 'e2', ep: '2', s: '1', t: 'Second' },
      ], nextPageShow: 0 }));
    }
    if (url.includes('/playlist.php')) {
      if (url.includes('id=111')) {
        return response(200, JSON.stringify([{
          sources: [
            { label: 'Full HD', file: base + '/files/111-1080.mp4', size: 2147483648 },
            { label: 'Low HD', file: base + '/files/111-480.mp4' },
          ],
          tracks: [{ file: 'https://cdn.example/subs.vtt', label: 'English' }],
        }]));
      }
      if (url.includes('id=e1')) {
        return response(200, JSON.stringify([{
          sources: [{ label: 'Mid HD', file: base + '/hls/e1.m3u8' }],
        }]));
      }
      return response(200, '[]');
    }
    if (url.endsWith('/hls/e1.m3u8')) {
      return response(200, '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nv1080.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720\nv720.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=854x480\nv480.m3u8\n');
    }
    if (/\/files\/111-/.test(url)) {
      if (hdr.Range) return response(206, '', { 'content-range': 'bytes 0-0/4294967296', 'content-length': '1' });
      return response(200, 'video');
    }
    if (url.includes('/check.php') || url.includes('/checknewtv.php')) return response(404, '');
    return response(404, '');
  };
}

for (const name of MODS) {
  test(`${name}: search fills real title, year and type from post.php`, async () => {
    const log = [];
    const sb = await load(name, mirrorMock(name, log));
    const res = await sb.searchResults('Sample');
    assert.equal(res.length, 2);
    const film = res.find((x) => x.id === '111');
    const series = res.find((x) => x.id === '222');
    assert.equal(film.title, 'Sample Film');
    assert.equal(film.year, '2024');
    assert.equal(film.type, 'movie');
    assert.equal(series.title, 'Sample Series');
    assert.equal(series.year, '2020');
    assert.equal(series.type, 'tv');
    assert.match(film.href, new RegExp('^111\\|' + PREFIX[name] + '\\|'));
  });

  test(`${name}: series episodes and stream variants use real heights and size`, async () => {
    const log = [];
    const sb = await load(name, mirrorMock(name, log));
    const film = (await sb.searchResults('Sample')).find((x) => x.id === '111');
    const series = (await sb.searchResults('Sample')).find((x) => x.id === '222');
    const fdetail = await sb.extractDetails(film.href);
    assert.equal(fdetail.type, 'movie');
    assert.equal(fdetail.year, '2024');
    const feps = await sb.extractEpisodes(fdetail.href);
    assert.equal(feps.length, 1);
    const fstream = await sb.extractStreamUrl(feps[0].href);
    assert.equal(fstream.streams.length, 2);
    assert.equal(fstream.streams[0].quality, '1080p');
    assert.equal(fstream.streams[0].size, 2147483648);
    assert.equal(fstream.streams[1].quality, '480p');
    assert.equal(fstream.streams[1].size, 4294967296);

    const sdetail = await sb.extractDetails(series.href);
    assert.equal(sdetail.type, 'tv');
    const seps = await sb.extractEpisodes(sdetail.href);
    assert.equal(seps.length, 2);
    assert.match(seps[0].href, /\|1\|1$/);
    const sstream = await sb.extractStreamUrl(seps[0].href);
    assert.equal(sstream.streams.map((s) => s.quality).join(','), '1080p,720p,480p');
    assert.equal(sstream.streams[0].height, 1080);
    const probeReq = log.find((x) => x.url.endsWith('/files/111-480.mp4') && x.headers.Range);
    assert.ok(probeReq, 'range request used to get real size');
  });

  test(`${name}: Cloudflare bridge is used and retried; no bridge gives an honest reason`, async () => {
    const log = [];
    let solvedUrl = '';
    const withBridge = await load(name, mirrorMock(name, log, { challenge: true }), {
      solveSite: async (url) => {
        solvedUrl = url;
        return { ok: true, status: 200, html: '<html>ok</html>', cookies: { cf_clearance: 'cf1' }, userAgent: 'Solved-UA/1.0', challenge: false, solved: true };
      },
    });
    const home = await withBridge.discoveryHome();
    assert.equal(home.sections.length, 1);
    assert.match(solvedUrl, /net90\.cc/);
    assert.ok(log.some((x) => x.headers['User-Agent'] === 'Solved-UA/1.0'));

    const noBridge = await load(name, mirrorMock(name, [], { challenge: true }));
    const home2 = await noBridge.discoveryHome();
    assert.equal(home2.sections.length, 0);
    assert.match(String(home2.reason), /Cloudflare|WebView/i);
  });
}
