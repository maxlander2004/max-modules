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
  const repoEntry = repo.modules.find(m=>m.moduleId === mj.id);
  if (!repoEntry) { continue; }  // skip mods not shipped
  const found = path.basename(repoEntry.packagePath);
  const relPath = repoEntry.packagePath.replace(/^\/maxlander2004\/max-modules\/main\//, '');
  const zp = path.join(root, relPath);
  if (!fs.existsSync(zp)) { console.error('NO ZIP for mod', dir, repoEntry.packagePath); ok = false; continue; }
  // manifest version must match repository.json version
  if ((mj.moduleVersion || mj.version) !== repoEntry.version) {
    console.error('VERSION MISMATCH', dir, mj.moduleVersion || mj.version, repoEntry.version); ok = false;
  }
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
  const rel = m.packagePath.replace(/^\/maxlander2004\/max-modules\/main\//, '');
  const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex');
  if (actual !== m.sha256) { console.error('HASH DRIFT (repo)', rel); ok = false; }
  if (sumMap[rel] && sumMap[rel] !== actual) { console.error('HASH DRIFT (SHA256SUMS)', rel); ok = false; }
}
if (!ok) { console.error('VALIDATION FAILED'); process.exit(1); }
console.log('Validation OK');
