const crypto=require('crypto');
const OWNER='maxlander2004',REPO='max-modules';
const api=async(u,raw)=>{const r=await fetch(u,{headers:{'User-Agent':'verify',...(raw?{Accept:'application/vnd.github.raw'}:{})}});return {status:r.status,buf:Buffer.from(await r.arrayBuffer()),headers:r.headers};};
(async()=>{
  const repo=JSON.parse((await api(`https://api.github.com/repos/${OWNER}/${REPO}`)).buf.toString());
  console.log('repo private:',repo.private,'| default_branch:',repo.default_branch);
  const head=(await api(`https://api.github.com/repos/${OWNER}/${REPO}/commits?per_page=1`)).buf.toString();const sha=JSON.parse(head)[0].sha;console.log('head',sha.slice(0,8),JSON.parse(head)[0].commit.message.split('\n')[0].slice(0,70));
  const getC=async(p)=>{const r=await api(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${p}?ref=${sha}`,true);return r;};
  const repoJ=JSON.parse((await getC('repository.json')).buf.toString());
  const catJ=JSON.parse((await getC('catalogue.json')).buf.toString());
  const sums=(await getC('SHA256SUMS')).buf.toString().trim().split('\n').map(l=>{const m=l.match(/^([0-9a-f]{64})\s+(.+)$/);return m?{sha:m[1],path:m[2]}:null;}).filter(Boolean);
  console.log('repository.json: modules',repoJ.modules.length,'publishedAtMs',repoJ.publishedAtMs,'| catalogue modules',catJ.modules.length,'| SHA256SUMS lines',sums.length);
  console.log('signature fields present:',repoJ.modules.filter(m=>m.signature!==undefined).length);
  const sumMap=Object.fromEntries(sums.map(s=>[s.path,s.sha]));
  let bad=0;
  for(const m of repoJ.modules){
    const r=await getC(m.packagePath);
    const h=crypto.createHash('sha256').update(r.buf).digest('hex');
    const ok=r.status===200&&h===m.sha256&&h===sumMap[m.packagePath];
    if(!ok){bad++;console.log('  MISMATCH',m.moduleId,r.status,h.slice(0,10),m.sha256.slice(0,10),sumMap[m.packagePath]&&sumMap[m.packagePath].slice(0,10));}
    else console.log('  ok',m.moduleId.padEnd(20),m.packagePath.padEnd(36),h.slice(0,12),'icon:',m.presentation.iconUrl?m.presentation.iconUrl.split('/').pop():'(none)');
  }
  console.log('bad zips:',bad);
  // raw urls
  for(const m of repoJ.modules.filter(x=>/tubi|meowtv|internetarchive|plexfree/.test(x.moduleId))){
    const r=await api(m.packageUrl);const h=crypto.createHash('sha256').update(r.buf).digest('hex');
    const ic=m.presentation.iconUrl;const ir=await api(ic);
    console.log('  raw',m.moduleId,r.status,h===m.sha256?'sha-match':'SHA-STALE/NEW','| icon',ir.status,ir.headers.get('content-type'));
  }
  const rawRepo=await api(`https://raw.githubusercontent.com/${OWNER}/${REPO}/main/repository.json`);
  const rr=JSON.parse(rawRepo.buf.toString());console.log('raw main repository.json: modules',rr.modules.length,'publishedAtMs',rr.publishedAtMs);
})().catch(e=>console.log('ERR',e.stack));
