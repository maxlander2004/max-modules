// Mocked-network tests for max-modules search ranking and identity safety.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const rank = require(path.join(root, 'shared', 'search_rank.js'));

const SHIPPED = [
  'alphamovies', 'anikoto', 'animesama', 'animeav1', 'animeheaven', 'animeworld',
  'dwlive', 'documentaryarea', 'dramacool', 'dramafun', 'justanime', 'meowtv',
  'moviedb', 'moviezz', 'movy', 'plaviohd', 'publicsports', 'publictv', 'raptor',
  'shahiid', 'toontales', 'castle', 'tubi', 'worldtv', 'xstream', 'yastream',
  'netflixmirror', 'primemirror', 'disneymirror',
];

const FIXTURE = [
  { id: 980431, media_type: 'movie', title: 'Avatar Aang: The Last Airbender', release_date: '2026-07-24', poster_path: '/aang.jpg', popularity: 80, genre_ids: [16, 12] },
  { id: 246, media_type: 'tv', name: 'Avatar: The Last Airbender', first_air_date: '2005-02-21', poster_path: '/atla2005.jpg', popularity: 90, genre_ids: [16] },
  { id: 82452, media_type: 'tv', name: 'Avatar: The Last Airbender', first_air_date: '2024-02-22', poster_path: '/atla2024.jpg', popularity: 70, genre_ids: [10759] },
  { id: 10196, media_type: 'movie', title: 'The Last Airbender', release_date: '2010-06-30', poster_path: '/last2010.jpg', popularity: 60, genre_ids: [10751] },
  { id: 9001, media_type: 'movie', title: 'أفاتار', release_date: '2009-12-16' },
  { id: 9002, media_type: 'movie', title: 'アバター', release_date: '2009-12-16' },
];

function mapped(items) {
  return items.map((r) => ({
    id: `https://www.themoviedb.org/${r.media_type}/${r.id}`,
    href: `https://www.themoviedb.org/${r.media_type}/${r.id}`,
    title: (r.title || r.name) + ' (' + (r.release_date || r.first_air_date || '').slice(0, 4) + ')',
    type: r.media_type,
    mediaType: r.media_type,
    year: (r.release_date || r.first_air_date || '').slice(0, 4),
    tmdbId: r.id,
    poster: r.poster_path ? 'https://image.tmdb.org/t/p/w500' + r.poster_path : '',
    image: r.poster_path ? 'https://image.tmdb.org/t/p/w500' + r.poster_path : '',
  }));
}

test('ranking helper: Avatar cases, partial, non-Latin, type and poster identity', () => {
  const rows = mapped(FIXTURE);
  const q1 = rank.rankResults(rows, 'Avatar Aang: The Last Airbender');
  assert.equal(q1[0].tmdbId, 980431);
  assert.equal(q1[0].type, 'movie');

  const q2 = rank.rankResults(rows, 'The Legend of Aang');
  assert.ok(q2.some((x) => x.tmdbId === 980431), 'alt-title query keeps the film');

  const q3 = rank.rankResults(rows, 'Avatar: The Last Airbender');
  assert.ok(q3.some((x) => x.tmdbId === 246 && x.type === 'tv'));
  assert.ok(q3.some((x) => x.tmdbId === 82452 && x.type === 'tv'));
  assert.notEqual(q3.find((x) => x.tmdbId === 246).poster, q3.find((x) => x.tmdbId === 82452).poster);

  assert.ok(rank.rankResults(rows, 'avat').length >= 3, 'partial query is not emptied');
  assert.ok(rank.rankResults(rows, 'أفاتار').some((x) => x.tmdbId === 9001), 'Arabic query is not emptied');
  assert.ok(rank.rankResults(rows, 'アバター').some((x) => x.tmdbId === 9002), 'Japanese query is not emptied');

  // Unknown poster stays empty; never borrowed from another id.
  const noPoster = rank.rankResults([{ title: 'No Art', type: 'movie', year: '2020', tmdbId: 5 }], 'No Art');
  assert.equal(noPoster[0].poster, '');
  assert.equal(noPoster[0].image, '');
});

test('ranking helper: pickBestCandidate never takes the wrong type/year/animation', () => {
  const cands = [
    { title: 'Avatar: The Last Airbender', type: 'tv', year: '2024', tmdbId: 82452, animation: false },
    { title: 'Avatar Aang: The Last Airbender', type: 'movie', year: '2026', tmdbId: 980431, animation: true },
  ];
  const picked = rank.pickBestCandidate(cands, { tmdbId: 980431, type: 'movie', year: 2026, animation: true }, 'Avatar Aang');
  assert.equal(picked.tmdbId, 980431);
  assert.equal(rank.pickBestCandidate(cands, { tmdbId: 1, type: 'movie', year: 1999, animation: true }, 'Avatar'), null);
});

function response(status, text) {
  return {
    status, ok: status >= 200 && status < 300, headers: {}, finalUrl: '',
    bodyDropped: false, bodyBytes: text.length, body: text,
    text: async () => text, json: async () => JSON.parse(text),
  };
}

async function load(name, fetchImpl) {
  const code = fs.readFileSync(path.join(root, 'mods', name, 'index.js'), 'utf8');
  const sandbox = {
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    fetch: async (url, opts = {}) => fetchImpl(url, opts),
    fetchv2: async (url, headers, method, body, opts = {}) => fetchImpl(url, { headers, method, body }),
    URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa,
    setTimeout, clearTimeout, setInterval, clearInterval, AbortController, AbortSignal,
    crypto: globalThis.crypto, Response, Request, Headers,
  };
  sandbox.globalThis = sandbox; sandbox.self = sandbox;
  vm.runInContext(code, vm.createContext(sandbox), { timeout: 8000 });
  return sandbox;
}

function tmdbMock(url) {
  const u = String(url);
  if (u.includes('api.themoviedb.org/3/search/multi')) {
    return response(200, JSON.stringify({ page: 1, total_pages: 1, results: FIXTURE }));
  }
  if (u.includes('api.themoviedb.org/3/movie/') || u.includes('api.themoviedb.org/3/tv/')) {
    const m = u.match(/\/(movie|tv)\/(\d+)/);
    const row = FIXTURE.find((r) => String(r.id) === (m && m[2])) || FIXTURE[0];
    return response(200, JSON.stringify({ ...row, id: row.id, genres: [], overview: '' }));
  }
  if (u.includes('moviedb.wiki')) return response(200, '<html><body></body></html>');
  return response(404, '');
}

for (const name of SHIPPED) {
  test(`every module: no destructive matcher and shared ranker is present (${name})`, async () => {
    const src = fs.readFileSync(path.join(root, 'mods', name, 'index.js'), 'utf8');
    assert.ok(!/__tmdbPoster/.test(src), 'poster fallback must be gone');
    assert.ok(!/r\s*=\s*r\.filter\([^\n]*__titleMatch/.test(src), 'old title filter must be gone');
    const sb = await load(name, tmdbMock);
    assert.equal(typeof sb.searchResults, 'function');
    assert.equal(typeof sb.__rankSearch, 'function');
    const ranked = sb.__rankSearch(mapped(FIXTURE), 'Avatar Aang: The Last Airbender');
    assert.equal(ranked[0].tmdbId, 980431);
    assert.ok(ranked.length >= 4);
  });
}

const tmdbModules = ['movy', 'moviezz', 'meowtv', 'plaviohd', 'raptor', 'xstream', 'moviedb'];
for (const name of tmdbModules) {
  test(`mocked TMDB search: Avatar queries and metadata (${name})`, async () => {
    const sb = await load(name, tmdbMock);
    for (const q of ['Avatar Aang: The Last Airbender', 'The Legend of Aang', 'Avatar: The Last Airbender', 'avat']) {
      const res = await sb.searchResults(q);
      assert.ok(Array.isArray(res) && res.length > 0, `${name} emptied for ${q}`);
      assert.ok(res.some((x) => /Avatar Aang|Legend of Aang/i.test(x.title || x.name || '')), `${name} lost the film for ${q}`);
    }
    const film = (await sb.searchResults('Avatar Aang: The Last Airbender')).find((x) => /Avatar Aang/.test(x.title));
    assert.equal(film.type, 'movie');
    assert.equal(String(film.year), '2026');
    assert.equal(String(film.tmdbId), '980431');
    assert.ok(!film.poster || film.poster.includes('aang.jpg'));
    const all = await sb.searchResults('Avatar: The Last Airbender');
    const types = all.filter((x) => /Avatar: The Last Airbender/.test(x.title || '')).map((x) => x.type);
    assert.ok(types.includes('tv'));
    for (const x of all) {
      assert.ok('type' in x && 'year' in x && 'tmdbId' in x, `${name} result lacks type/year/tmdbId`);
    }
    const arabic = await sb.searchResults('أفاتار');
    assert.ok(arabic.length > 0, `${name} emptied Arabic query`);
    const japanese = await sb.searchResults('アバター');
    assert.ok(japanese.length > 0, `${name} emptied Japanese query`);
  });
}

test('Continuum (2012): the 2012 tv series ranks above all junk rows', () => {
  const rows = [
    { title: 'Continuum FM', year: '2012', type: 'tv', tmdbId: 901 },
    { title: 'Continuum 1', year: '2012', type: 'movie', tmdbId: 902 },
    { title: 'Continuum: A Jaron Ikner Film', year: '2021', type: 'movie', tmdbId: 903 },
    { title: 'Continuum (1987)', year: '1987', type: 'movie', tmdbId: 904 },
    { title: 'Continuum (2012)', year: '2012', type: 'tv', tmdbId: 43020 },
  ];
  const out = rank.rankResults(rows.map((r) => ({ ...r })), 'Continuum (2012)');
  assert.equal(String(out[0].tmdbId), '43020');
  assert.equal(out[0].type, 'tv');
  assert.equal(String(out[0].year), '2012');
  for (const junk of [901, 902, 903, 904]) {
    const at = out.findIndex((r) => r.tmdbId === junk);
    assert.ok(at > 0, 'junk row kept but not first: ' + junk);
  }
  // The 1987 film stays below the 2012 series even when year fields are missing.
  const noYear = [
    { title: 'Continuum (1987)', type: 'movie' },
    { title: 'Continuum', type: 'tv', year: '2012', tmdbId: 43020 },
  ];
  assert.equal(String(rank.rankResults(noYear, 'Continuum (2012)')[0].tmdbId), '43020');
});
