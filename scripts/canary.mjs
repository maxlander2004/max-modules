// Live canary: run search/details/episodes/stream for a set of titles across shipped modules.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const titles = ['Continuum', 'Avatar', 'One Piece'];
const modules = JSON.parse(fs.readFileSync(path.join(root, 'repository.json'), 'utf8')).modules.map(m => m.moduleId);

const results = [];
for (const modDir of fs.readdirSync(path.join(root, 'mods'))) {
  const mjPath = path.join(root, 'mods', modDir, 'module.json');
  if (!fs.existsSync(mjPath)) continue;
  const mj = JSON.parse(fs.readFileSync(mjPath, 'utf8'));
  if (!modules.includes(mj.id)) continue;
  for (const t of titles) {
    try {
      const out = execFileSync('node', [path.join(root, 'flow.cjs'), modDir, t], { encoding: 'utf8', timeout: 60000 });
      results.push({ module: modDir, title: t, ok: true, out: out.trim().slice(0, 200) });
    } catch (e) {
      results.push({ module: modDir, title: t, ok: false, out: String(e && e.message || e).slice(0, 200) });
    }
  }
}
const failures = results.filter(r => !r.ok);
console.log('Canary ran', results.length, 'checks,', failures.length, 'failures');
for (const f of failures) console.log('FAIL', f.module, f.title, '::', f.out);
process.exit(failures.length ? 1 : 0);
