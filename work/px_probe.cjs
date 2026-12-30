// Probe Plex Free: token fields, metadata Media[], master playlist, token requirement, range.
const crypto = require('crypto'), fs = require('fs');
const CID = crypto.randomUUID();
const BH = {'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
function dec(jwt){ try{ const p=jwt.split('.'); if(p.length!==3) return null; const b=Buffer.from(p[1].replace(/-/g,'+').replace(/_/g,'/'),'base64').toString(); return JSON.parse(b); }catch(e){ return null; } }
(async () => {
  const tr = await fetch('https://plex.tv/api/v2/users/anonymous', {method:'POST', headers:BH});
  const trText = await tr.text();
  let tj = null; try { tj = JSON.parse(trText); } catch (e) {}
  console.log('token status', tr.status, '| fields:', Object.keys(tj || {}).join(','));
  if (tj) {
    const short = {}; for (const k of Object.keys(tj)) { if (typeof tj[k] === 'string' && tj[k].length > 30) short[k] = tj[k].slice(0, 12) + '...(' + tj[k].length + ')'; else short[k] = tj[k]; }
    console.log('token json:', JSON.stringify(short));
    console.log('token jwt payload:', JSON.stringify(dec(tj.authToken)));
  }
  const tok = tj && tj.authToken;
  const H = {...BH, 'X-Plex-Token': tok};
  // metadata for Life, Animated
  const md = await (await fetch('https://vod.provider.plex.tv/library/metadata/5d776c097a53e9001e737a58?includeMarkers=1', {headers:H})).json();
  const it = md.MediaContainer.Metadata[0];
  console.log('item:', it.title, it.type, '| Media count', (it.Media||[]).length);
  for (const m of it.Media || []) {
    const c = {...m}; delete c.Part;
    console.log('  Media:', JSON.stringify(c).slice(0, 700));
    console.log('    Parts:', JSON.stringify((m.Part||[]).map(p => ({key:p.key, container:p.container, size:p.size, duration:p.duration, videoProfile:p.videoProfile, audioProfile:p.audioProfile}))).slice(0, 500));
  }
  const clear = (it.Media || []).find(m => m.protocol === 'hls' && !m.drm);
  const url = 'https://vod.provider.plex.tv' + clear.Part[0].key;
  const mres = await fetch(url, {headers:{...H, Accept:'*/*'}});
  const master = await mres.text();
  fs.writeFileSync(__dirname + '/px_master.m3u8', master);
  console.log('master url', url, '| status', mres.status, '| bytes', master.length);
  console.log('--- MASTER ---\n' + master + '\n--- END ---');
  const noTok = await fetch(url, {headers:{...BH, Accept:'*/*'}});
  console.log('master without token:', noTok.status, (await noTok.text()).slice(0, 80).replace(/\n/g, ' '));
  const badTok = await fetch(url, {headers:{...H, 'X-Plex-Token': 'invalidtoken123', Accept:'*/*'}});
  console.log('master with bad token:', badTok.status, (await badTok.text()).slice(0, 80).replace(/\n/g, ' '));
  // variant probes
  const vline = master.split('\n').find(l => l.startsWith('#EXT-X-STREAM-INF'));
  const lines = master.split('\n'); const vi = lines.findIndex(l => l.startsWith('#EXT-X-STREAM-INF'));
  let vu = lines[vi + 1]; if (vu && !/^https?:/.test(vu)) vu = new URL(vu, url).toString();
  const vr = await fetch(vu);
  const vt = await vr.text();
  console.log('variant (no headers):', vr.status, (vr.headers.get('content-type')||''), '| bytes', vt.length, '| first lines:', vt.split('\n').slice(0, 6).join(' | ').slice(0, 300));
  const vrr = await fetch(vu, {headers:{Range:'bytes=0-1023'}});
  console.log('variant Range: status', vrr.status, '| Content-Range', vrr.headers.get('content-range'), '| Accept-Ranges', vrr.headers.get('accept-ranges'));
  // variant with token header
  const vrt = await fetch(vu, {headers:H});
  console.log('variant with token header:', vrt.status);
  // audio line
  const aline = lines.find(l => l.startsWith('#EXT-X-MEDIA:TYPE=AUDIO'));
  console.log('audio line:', aline);
  // segment
  const seg = vt.split('\n').filter(l => l && !l.startsWith('#'))[0];
  if (seg) {
    const su = new URL(seg, vu).toString();
    const sr = await fetch(su, {headers:{Range:'bytes=0-1023'}});
    console.log('segment:', su.slice(0, 120), '| Range status', sr.status, '| Content-Range', sr.headers.get('content-range'), '| len', sr.headers.get('content-length'), '| ctype', sr.headers.get('content-type'));
    await sr.arrayBuffer().catch(()=>{});
    const sn = await fetch(su);
    console.log('segment without Range:', sn.status, '| len', sn.headers.get('content-length'), '| Accept-Ranges', sn.headers.get('accept-ranges'));
    await sn.arrayBuffer().catch(()=>{});
  }
})().catch(e => console.log('ERR', e.stack));
