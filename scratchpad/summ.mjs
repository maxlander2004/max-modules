import fs from 'node:fs';
const files = process.argv.slice(2);
for (const f of files) {
  let j;
  try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.log('=== ' + f + ' NO JSON: ' + e.message); continue; }
  console.log('=== ' + j.module + ' (' + j.name + ') ok ' + (j.okCount ?? 0) + '/' + (j.tests || []).length + (j.error ? ' ERROR ' + j.error : ''));
  for (const t of j.tests || []) {
    const st = t.steps || {};
    console.log('- ' + t.query + ' ok=' + t.ok + (t.reason ? ' | ' + t.reason : ''));
    if (st.search) console.log('  search: ' + JSON.stringify({ count: st.search.count, titleOk: st.search.titleOk, match: st.search.match, top: st.search.top && st.search.top[0] }));
    if (st.meta) console.log('  meta: ' + JSON.stringify(st.meta));
    if (st.episodes) console.log('  episodes: ' + JSON.stringify(st.episodes));
    if (st.stream) console.log('  stream: ' + JSON.stringify({ count: st.stream.count, quality: st.stream.quality, error: st.stream.error }));
    if (st.hosts) console.log('  hosts: ' + st.hosts.join(', '));
    for (const p of st.probes || []) {
      console.log('  probe: ' + (p.ok ? 'OK ' : 'BAD ') + p.host + ' q=' + p.quality + ' ' + (p.variantRes || '') + ' ct=' + p.contentType + (p.durationSec ? ' dur=' + p.durationSec + 's segs=' + p.segmentCount : '') + (p.sizeBytes ? ' size=' + p.sizeBytes : '') + (p.bytesRead ? ' read=' + p.bytesRead : '') + (p.firstSegment ? ' seg=' + p.firstSegment.status + '/' + p.firstSegment.bytes : '') + ((p.problems || []).length ? ' PROBLEMS: ' + p.problems.join('; ') : ''));
    }
    if (st.fallback) console.log('  fallback: ' + st.fallback);
    if (st.nameCheck) console.log('  name: ' + st.nameCheck);
  }
}
