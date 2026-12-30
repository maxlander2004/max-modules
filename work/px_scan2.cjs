// Search-provider comparison, DRM share sample, season counts.
const crypto = require('crypto');
const CID = crypto.randomUUID();
const BH = {'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
const qs = o => new URLSearchParams(o).toString();
(async () => {
  const tok = (await (await fetch('https://plex.tv/api/v2/users/anonymous', {method:'POST', headers:BH})).json()).authToken;
  const H = {...BH, 'X-Plex-Token': tok};
  const g = async (u) => { const r = await fetch(u, {headers:H}); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {} return {status:r.status, j, t, mc:(j && j.MediaContainer) || {}}; };
  const search = async (q, providers, types, limit) => {
    const s = await g('https://discover.provider.plex.tv/library/search?' + qs({query:q, searchTypes:types || 'movies,tv', searchProviders:providers, includeMetadata:1, limit:limit || 50}));
    const rows = [];
    for (const sr of (s.mc.SearchResults || [])) for (const r of (sr.SearchResult || [])) { const m = r && r.Metadata; if (m && m.ratingKey) rows.push((m.type === 'show' ? 'TV:' : 'MOV:') + m.title + (m.year ? '(' + m.year + ')' : '')); }
    return {status: s.status, rows, total: s.mc.totalSize, size: s.mc.size};
  };
  console.log('=== search comparison ===');
  for (const q of ['Inception', 'Schitt\'s Creek', 'The Office', 'Doctor Who', '3:10 to Yuma', 'Breaking Bad', 'The Twilight Zone', 'Hell\'s Kitchen']) {
    for (const prov of ['plexAVOD', 'discover,plexAVOD', 'discover']) {
      const r = await search(q, prov, 'movies,tv', 50);
      const idx = r.rows.findIndex(x => x.toLowerCase().replace(/[^a-z0-9]/g, '').includes(q.toLowerCase().replace(/[^a-z0-9]/g, '')));
      console.log(JSON.stringify(q), '|', prov.padEnd(16), '| n', r.rows.length, 'total', r.total, '| firstMatchIdx', idx, '| top:', r.rows.slice(0, 4).join(' ; '));
    }
    const one = await search(q, 'plexAVOD', 'movies', 50);
    const two = await search(q, 'plexAVOD', 'tv', 50);
    console.log('   plexAVOD only movies:', one.rows.slice(0, 3).join(' ; '), ' || tv:', two.rows.slice(0, 3).join(' ; '));
  }
  console.log('=== DRM sample + seasons ===');
  const movies = [], shows = [];
  const hubKeys = ['/hubs/sections/movies/trending', '/hubs/sections/movies/recentlyAdded', '/hubs/sections/movies/recommended', '/hubs/sections/movies/drama_tv', '/hubs/sections/movies/binge-worthy-shows'];
  for (const key of hubKeys) {
    for (let start = 0; start < 80 && (movies.length < 30 || shows.length < 14); start += 20) {
      const r = await g('https://vod.provider.plex.tv' + key + '?' + qs({'X-Plex-Container-Start': start, 'X-Plex-Container-Size': 20}));
      for (const m of r.mc.Metadata || []) {
        if (m.type === 'movie' && movies.length < 30 && !movies.find(x => x.ratingKey === m.ratingKey)) movies.push(m);
        if (m.type === 'show' && shows.length < 14 && !shows.find(x => x.ratingKey === m.ratingKey)) shows.push(m);
      }
    }
  }
  console.log('collected movies', movies.length, 'shows', shows.length);
  let mClear = 0, mDrm = 0, mOther = 0; const mClearL = [], mDrmL = [], protos = new Set();
  for (const it of movies) {
    const md = await g('https://vod.provider.plex.tv/library/metadata/' + it.ratingKey + '?includeMarkers=1');
    const m = (md.mc.Metadata || [])[0]; if (!m) { mOther++; continue; }
    const media = m.Media || [];
    const clear = media.some(x => x && (x.drm === false || x.drm === 0 || x.drm === undefined) && x.protocol === 'hls');
    const drm = media.some(x => x && x.drm);
    media.forEach(x => protos.add(x.protocol));
    if (clear) { mClear++; mClearL.push(it.title + (it.year ? '(' + it.year + ')' : '')); } else if (drm) { mDrm++; mDrmL.push(it.title + (it.year ? '(' + it.year + ')' : '') + '[' + media.map(x => x.protocol + ':' + x.drm).join(',') + ']'); } else mOther++;
  }
  console.log('MOVIES clear', mClear, 'drm', mDrm, 'other', mOther, '| protocols', [...protos].join(','));
  console.log('  drm:', mDrmL.join(' ; '));
  let sClear = 0, sDrm = 0, sOther = 0; const multi = [];
  for (const it of shows) {
    const ch = await g('https://vod.provider.plex.tv/library/metadata/' + it.ratingKey + '/children?' + qs({'X-Plex-Container-Start':0,'X-Plex-Container-Size':200}));
    const seasons = (ch.mc.Metadata || []).filter(x => x.type === 'season');
    let ep = null, epInfo = '';
    for (const se of seasons.slice().sort((a, b) => (Number(a.index)||0) - (Number(b.index)||0))) {
      const e = await g('https://vod.provider.plex.tv/library/metadata/' + se.ratingKey + '/children?' + qs({'X-Plex-Container-Start':0,'X-Plex-Container-Size':5}));
      const eps = (e.mc.Metadata || []).filter(x => x.type === 'episode');
      if (eps.length) { ep = eps[0]; epInfo = 'S' + (ep.parentIndex || se.index) + 'E' + ep.index; break; }
    }
    if (!ep) { sOther++; multi.push(it.title + ':no-episodes'); continue; }
    const md = await g('https://vod.provider.plex.tv/library/metadata/' + ep.ratingKey + '?includeMarkers=1');
    const m = (md.mc.Metadata || [])[0]; const media = (m && m.Media) || [];
    const clear = media.some(x => x && (x.drm === false || x.drm === 0 || x.drm === undefined) && x.protocol === 'hls');
    const drm = media.some(x => x && x.drm);
    if (clear) sClear++; else if (drm) sDrm++; else sOther++;
    multi.push(it.title + '(' + (it.year || '') + '): seasons=' + seasons.length + ' firstEp=' + epInfo + ' ' + (clear ? 'CLEAR' : drm ? 'DRM' : 'other') + (seasons.length > 6 ? ' *** >6 SEASONS' : ''));
  }
  console.log('SHOWS (first episode) clear', sClear, 'drm', sDrm, 'other', sOther);
  console.log(multi.join('\n'));
})().catch(e => console.log('ERR', e.stack));
