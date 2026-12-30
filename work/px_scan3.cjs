// Check whether discover,plexAVOD results resolve on vod and test title ranking fixes.
const crypto = require('crypto');
const CID = crypto.randomUUID();
const BH = {'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
const qs = o => new URLSearchParams(o).toString();
(async () => {
  const tok = (await (await fetch('https://plex.tv/api/v2/users/anonymous', {method:'POST', headers:BH})).json()).authToken;
  const H = {...BH, 'X-Plex-Token': tok};
  const g = async (u) => { const r = await fetch(u, {headers:H}); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {} return {status:r.status, j, mc:(j && j.MediaContainer) || {}}; };
  for (const q of ['Inception', 'Breaking Bad', 'The Office', 'Hell\'s Kitchen']) {
    const s = await g('https://discover.provider.plex.tv/library/search?' + qs({query:q, searchTypes:'movies,tv', searchProviders:'discover,plexAVOD', includeMetadata:1, limit:50}));
    const rows = []; for (const sr of (s.mc.SearchResults || [])) for (const r of (sr.SearchResult || [])) { const m = r && r.Metadata; if (m && m.ratingKey) rows.push(m); }
    console.log('===', q, 'results', rows.length);
    // resolution check + ranking by exact title
    const resolved = [];
    for (const m of rows) {
      const md = await g('https://vod.provider.plex.tv/library/metadata/' + m.ratingKey + '?includeMarkers=1');
      const ok = md.status === 200 && (md.mc.Metadata || []).length;
      resolved.push({title: m.title, year: m.year, type: m.type, rk: m.ratingKey, ok});
    }
    console.log('resolved on vod:', resolved.filter(x => x.ok).length, '/', resolved.length);
    // exact match (title + year)
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const qn = norm(q);
    const exact = resolved.filter(x => norm(x.title) === qn);
    console.log('exact title matches:', exact.map(x => x.title + '(' + x.year + ')' + (x.ok ? ' OK' : ' NORESOLVE')).join(' ; '));
    console.log('first 8 (sorted by resolution+exact):');
    resolved.sort((a, b) => (Number(b.ok) - Number(a.ok)) || (Number(norm(a.title) === qn) - Number(norm(b.title) === qn)));
    resolved.slice(0, 8).forEach(x => console.log('  ', x.type, x.title, x.year, x.ok ? 'OK' : 'NORESOLVE'));
  }
  // Also check whether plexAVOD-only search returns resolvable free titles by querying a plexAVOD result's metadata
  const p = await g('https://discover.provider.plex.tv/library/search?' + qs({query:'Inception', searchTypes:'movies,tv', searchProviders:'plexAVOD', includeMetadata:1, limit:50}));
  const prow = (p.mc.SearchResults || []).flatMap(sr => (sr.SearchResult || []).map(r => r.Metadata).filter(Boolean));
  console.log('plexAVOD-only results:', prow.length, 'sample', prow.slice(0, 3).map(m => m.title + ':' + m.ratingKey).join(' ; '));
})().catch(e => console.log('ERR', e.stack));
