// Survey Plex Free catalogue: sections, hubs, search coverage, DRM share, seasons.
const crypto = require('crypto'), fs = require('fs');
const CID = crypto.randomUUID();
const BH = {'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
const qs = o => new URLSearchParams(o).toString();
(async () => {
  // 0. old token from 06:53 UTC
  const oldTok = 'gxnjxgamyS6soByG8rWV';
  const oldR = await fetch('https://vod.provider.plex.tv/library/metadata/5d776c097a53e9001e737a58', {headers: {...BH, 'X-Plex-Token': oldTok}});
  console.log('OLD token (created 06:53 UTC) metadata status at ' + new Date().toISOString() + ':', oldR.status); await oldR.text();
  const tok = (await (await fetch('https://plex.tv/api/v2/users/anonymous', {method:'POST', headers:BH})).json()).authToken;
  const H = {...BH, 'X-Plex-Token': tok};
  const g = async (u) => { const r = await fetch(u, {headers:H}); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {} return {status:r.status, j, t, mc:(j && j.MediaContainer) || {}}; };
  // 1. sections
  const sec = await g('https://vod.provider.plex.tv/library/sections');
  console.log('sections status', sec.status);
  for (const d of sec.mc.Directory || []) console.log('  section', JSON.stringify({key:d.key, title:d.title, type:d.type, totalSize:d.totalSize, content:d.content, filters:d.filters}).slice(0, 200));
  // 2. hubs
  const hubs = await g('https://vod.provider.plex.tv/hubs');
  console.log('hubs status', hubs.status, 'count', (hubs.mc.Hub || []).length);
  for (const h of hubs.mc.Hub || []) console.log('  hub', h.key, '|', h.title, '| type', h.type, '| size', h.size, '| total', h.totalSize);
  // 3. movie + tv totals from sections
  for (const d of sec.mc.Directory || []) {
    const all = await g('https://vod.provider.plex.tv/library/sections/' + d.key + '/all?' + qs({'X-Plex-Container-Start':0,'X-Plex-Container-Size':1}));
    console.log('  section', d.key, d.type, 'all status', all.status, 'totalSize', all.mc.totalSize, 'size', all.mc.size, 'first', ((all.mc.Metadata||[])[0]||{}).title);
  }
  // 4. search samples
  const titles = ['Inception', 'The Matrix', 'Hell\'s Kitchen', 'Doctor Who', 'Shark Tank', 'Kitchen Nightmares', 'The Office', 'Breaking Bad', 'Hannibal', 'Life, Animated', 'Uncut Gems', 'Schitt\'s Creek', '3:10 to Yuma', 'M*A*S*H', 'Se7en', 'Léon: The Professional', 'Amélie', 'The Graham Norton Show', 'The Apprentice', 'Baywatch', 'Hell on Wheels', 'The Twilight Zone'];
  for (const q of titles) {
    const s = await g('https://discover.provider.plex.tv/library/search?' + qs({query:q, searchTypes:'movies,tv', searchProviders:'discover,plexAVOD', includeMetadata:1, limit:50}));
    const rows = [];
    for (const sr of (s.mc.SearchResults || [])) for (const r of (sr.SearchResult || [])) { const m = r && r.Metadata; if (m && m.ratingKey) rows.push((m.type === 'show' ? 'TV:' : 'MOV:') + m.title + (m.year ? '(' + m.year + ')' : '')); }
    console.log('search', JSON.stringify(q), 'status', s.status, 'n', rows.length, '|', rows.slice(0, 5).join(' ; '));
  }
  // 5. DRM sample from movie section all + tv section all
  for (const d of sec.mc.Directory || []) {
    const type = String(d.type || '').toLowerCase();
    if (type !== 'movie' && type !== 'show') continue;
    const all = await g('https://vod.provider.plex.tv/library/sections/' + d.key + '/all?' + qs({'X-Plex-Container-Start':0,'X-Plex-Container-Size':40, includeMetadata:1}));
    const items = all.mc.Metadata || [];
    let drm = 0, clear = 0, other = 0; const clearList = []; const drmList = [];
    for (const it of items) {
      let rk = it.ratingKey;
      if (type === 'show') {
        const ch = await g('https://vod.provider.plex.tv/library/metadata/' + rk + '/children?' + qs({'X-Plex-Container-Start':0,'X-Plex-Container-Size':50}));
        const seasons = (ch.mc.Metadata || []).filter(x => x.type === 'season');
        let ep = null;
        for (const se of seasons.slice(0, 3)) { const e = await g('https://vod.provider.plex.tv/library/metadata/' + se.ratingKey + '/children?' + qs({'X-Plex-Container-Start':0,'X-Plex-Container-Size':5})); ep = (e.mc.Metadata || []).find(x => x.type === 'episode'); if (ep) break; }
        if (!ep) { other++; continue; }
        rk = ep.ratingKey;
      }
      const md = await g('https://vod.provider.plex.tv/library/metadata/' + rk + '?includeMarkers=1');
      const m = (md.mc.Metadata || [])[0];
      if (!m) { other++; continue; }
      const media = m.Media || [];
      const isClear = media.some(x => x && (x.drm === false || x.drm === 0 || x.drm === undefined) && x.protocol === 'hls');
      const isDrm = media.some(x => x && x.drm);
      if (isClear) { clear++; clearList.push((type === 'show' ? it.title + ' / ' + m.parentIndex + 'x' + m.index : it.title)); }
      else if (isDrm) { drm++; drmList.push((type === 'show' ? it.title + ' / ' + m.parentIndex + 'x' + m.index : it.title)); }
      else other++;
    }
    console.log('DRM sample', type, 'items', items.length, '| clear', clear, '| drm', drm, '| other', other);
    console.log('  clear:', clearList.join(' ; '));
    console.log('  drm:', drmList.slice(0, 20).join(' ; '));
    if (type === 'show') {
      // find shows with many seasons
      const ch = [];
      for (const it of items.slice(0, 25)) {
        const c = await g('https://vod.provider.plex.tv/library/metadata/' + it.ratingKey + '/children?' + qs({'X-Plex-Container-Start':0,'X-Plex-Container-Size':100}));
        const seasons = (c.mc.Metadata || []).filter(x => x.type === 'season');
        if (seasons.length >= 5) ch.push(it.title + ':' + seasons.length + ' seasons(start ' + Math.min(...seasons.map(s => Number(s.index) || 0)) + ')');
      }
      console.log('  shows with >=5 seasons:', ch.join(' ; '));
    }
  }
})().catch(e => console.log('ERR', e.stack));
