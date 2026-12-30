import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const repo = JSON.parse(fs.readFileSync(path.join(root, 'repository.json'), 'utf8'));
let ok = true;

function zipRead(zip, entry) {
  try { return execFileSync('unzip', ['-p', zip, entry], { encoding: 'utf8' }); }
  catch (e) { return null; }
}

for (const dir of fs.readdirSync(path.join(root, 'mods'))) {
  const modDir = path.join(root, 'mods', dir);
  if (!fs.statSync(modDir).isDirectory()) continue;
  const idxPath = path.join(modDir, 'index.js');
  const mjPath = path.join(modDir, 'module.json');
  if (!fs.existsSync(idxPath) || !fs.existsSync(mjPath)) continue;
  const mj = JSON.parse(fs.readFileSync(mjPath, 'utf8'));
  const repoIds = new Set(repo.modules.map(m=>m.moduleId));
  if (!repoIds.has(mj.id)) { continue; }  // skip mods not shipped
  const ver = mj.moduleVersion || mj.version;
  const baseName = (mj.name || dir).replace(/ /g, '-').replace(/-+$/, '');
  // find zip in modules/ containing this module id
  const zips = fs.readdirSync(path.join(root, 'modules')).filter(f => f.endsWith('.zip'));
  let found = null;
  for (const z of zips) {
    const zp = path.join(root, 'modules', z);
    const manifest = JSON.parse(zipRead(zp, 'module.json') || 'null' || '{}');
    if (manifest && (manifest.id === mj.id)) { found = z; break; }
  }
  if (!found) { console.error('NO ZIP for mod', dir, mj.id); ok = false; continue; }
  const zp = path.join(root, 'modules', found);
  const zIdx = zipRead(zp, 'index.js');
  const zMj = zipRead(zp, 'module.json');
  const localIdx = fs.readFileSync(idxPath, 'utf8');
  const localMj = fs.readFileSync(mjPath, 'utf8');
  if (zIdx !== localIdx) { console.error('INDEX MISMATCH', dir, found); ok = false; }
  if (zMj !== localMj) { console.error('MANIFEST MISMATCH', dir, found); ok = false; }
  // hash parity check vs repository.json
}
// hash parity across modules/*.zip, repository.json, SHA256SUMS
const sums = fs.readFileSync(path.join(root, 'SHA256SUMS'), 'utf8').trim().split('\n');
const sumMap = Object.fromEntries(sums.map(l => { const [h,p]=l.split(/\s+/); return [p,h]; }));
for (const m of repo.modules) {
  const p = m.packagePath;
  const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, p))).digest('hex');
  if (actual !== m.sha256) { console.error('HASH DRIFT (repo)', p); ok = false; }
  if (sumMap[p] && sumMap[p] !== actual) { console.error('HASH DRIFT (SHA256SUMS)', p); ok = false; }
}
if (!ok) { console.error('VALIDATION FAILED'); process.exit(1); }
console.log('Validation OK');
