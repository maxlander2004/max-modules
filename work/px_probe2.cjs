// Probe Plex Free: token/session behaviour, master playlist with/without token, audio/video split.
const crypto = require('crypto'), fs = require('fs');
const CID = crypto.randomUUID();
const BH = {'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
const PART = '62be19165e5872e950f1f918';
const MASTER = 'https://vod.provider.plex.tv/library/parts/' + PART + '-hls.m3u8';
const getTok = async () => { const r = await fetch('https://plex.tv/api/v2/users/anonymous', {method:'POST', headers:BH}); return {status:r.status, tok:(await r.json()).authToken}; };
const sidOf = (t) => { const m = String(t).match(/streams\/[0-9a-f]+\/([0-9a-f-]+)\//); return m ? m[1] : ''; };
(async () => {
  const a = await getTok(); console.log('token A', a.status, a.tok);
  const b = await getTok(); console.log('token B', b.status, b.tok);
  const HA = {...BH, 'X-Plex-Token': a.tok, Accept:'*/*'};
  const HB = {...BH, 'X-Plex-Token': b.tok, Accept:'*/*'};
  const m1r = await fetch(MASTER, {headers: HA}); const m1 = await m1r.text();
  console.log('master with A #1:', m1r.status, '| sid', sidOf(m1), '| headers: cache-control=', m1r.headers.get('cache-control'), 'expires=', m1r.headers.get('expires'), 'age=', m1r.headers.get('age'), 'x-cache=', m1r.headers.get('x-cache'));
  const m2r = await fetch(MASTER, {headers: HA}); const m2 = await m2r.text();
  console.log('master with A #2:', m2r.status, '| sid', sidOf(m2), '| identical:', m1 === m2);
  const m3r = await fetch(MASTER, {headers: HB}); const m3 = await m3r.text();
  console.log('master URL with token B:', m3r.status, '| sid', sidOf(m3), '| identical to A:', m1 === m3, '| body:', m3r.status !== 200 ? m3.slice(0, 120) : '(ok)');
  // query-param token
  const q = await fetch(MASTER + '?X-Plex-Token=' + encodeURIComponent(a.tok), {headers: {...BH, Accept:'*/*'}});
  console.log('master with ?X-Plex-Token (no header):', q.status);
  // master with Range
  const mr = await fetch(MASTER, {headers: {...HA, Range:'bytes=0-99'}});
  console.log('master with Range:', mr.status, 'len', mr.headers.get('content-length'), 'CR', mr.headers.get('content-range'));
  await mr.text();
  // master without Accept */* (plain browser-like)
  const mp = await fetch(MASTER, {headers: {...a ? {} : {}, 'X-Plex-Token': a.tok}});
  console.log('master with token, no other headers:', mp.status); await mp.text();
  // variant playlist
  const lines = m1.split('\n');
  const vIdx = lines.findIndex(l => l.startsWith('#EXT-X-STREAM-INF'));
  const vUrl = lines[vIdx + 1].trim();
  const vr = await fetch(vUrl); const vt = await vr.text();
  console.log('variant', vUrl.split('/').pop(), 'status', vr.status, '| headers cache=', vr.headers.get('cache-control'), 'expires=', vr.headers.get('expires'));
  const vSegs = vt.split('\n').filter(l => l && !l.startsWith('#'));
  console.log('variant lines with EXT-X-MEDIA:', vt.split('\n').filter(l => l.includes('MEDIA')).length, '| #EXT-X-MAP:', vt.split('\n').filter(l => l.startsWith('#EXT-X-MAP')).join(' | ').slice(0, 160));
  console.log('variant segment name sample:', vSegs.slice(0, 4).join(' '), '| total segs', vSegs.length, '| any audio_ or mp4a:', /audio_|mp4a/.test(vt));
  // audio playlist
  const aline = lines.find(l => l.startsWith('#EXT-X-MEDIA:TYPE=AUDIO'));
  const aUrl = (aline.match(/URI="([^"]+)"/) || [])[1];
  const ar = await fetch(aUrl); const at = await ar.text();
  const aSegs = at.split('\n').filter(l => l && !l.startsWith('#'));
  console.log('audio', aUrl.split('/').pop(), 'status', ar.status, '| headers cache=', ar.headers.get('cache-control'), 'expires=', ar.headers.get('expires'), '| first:', at.split('\n').slice(0, 5).join(' | ').slice(0, 200));
  console.log('audio segs sample:', aSegs.slice(0, 3).join(' '), '| total', aSegs.length);
  // segment fetch
  const vSegUrl = new URL(vSegs[0], vUrl).toString();
  const sr = await fetch(vSegUrl, {headers:{Range:'bytes=0-99'}});
  console.log('video segment:', vSegUrl.split('/').slice(-2).join('/'), '| Range', sr.status, sr.headers.get('content-range'), '| Accept-Ranges', sr.headers.get('accept-ranges'), '| cache', sr.headers.get('cache-control'));
  await sr.arrayBuffer().catch(()=>{});
  // token A after master calls: metadata still works?
  const md = await fetch('https://vod.provider.plex.tv/library/metadata/5d776c097a53e9001e737a58?includeMarkers=1', {headers: {...BH, 'X-Plex-Token': a.tok}});
  console.log('metadata with A after master:', md.status, '| cache=', md.headers.get('cache-control'));
  // DRM title sample: Halt and Catch Fire ep
  const drmMd = await fetch('https://vod.provider.plex.tv/library/metadata/5d9c0aad08fddd001f2b8fde?includeMarkers=1', {headers: {...BH, 'X-Plex-Token': a.tok}});
  const dtext = await drmMd.text();
  console.log('DRM ep metadata:', drmMd.status, '| drm fields:', (dtext.match(/"drm[^,}]*/g) || []).join(' ; '), '| protocol:', (dtext.match(/"protocol":"[^"]+"/g) || []).join(','));
  // save token A + sid + first variant + first segment URL for later wait test
  fs.writeFileSync(__dirname + '/px_state.json', JSON.stringify({tokenA: a.tok, tokenB: b.tok, sid: sidOf(m1), at: Date.now(), atIso: new Date().toISOString(), master: MASTER, variant: vUrl, audio: aUrl, vSeg: vSegUrl, aSeg: new URL(aSegs[0], aUrl).toString(), headers: BH}, null, 1));
  console.log('saved px_state.json at', new Date().toISOString());
})().catch(e => console.log('ERR', e.stack));
