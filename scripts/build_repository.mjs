import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const MODULES = [
  { moduleId: 'plexfree-v1', name: 'Plex Free', file: 'modules/PlexFree-1.0.0.zip', version: '1.0.0' },
  { moduleId: 'goojara-v1', name: 'Goojara', file: 'modules/Goojara-1.0.1.zip', version: '1.0.1' },
  { moduleId: 'meowtv-v1', name: 'MeowTV', file: 'modules/MeowTV-1.0.0.zip', version: '1.0.0' },
  { moduleId: 'fibwatch-v1', name: 'FibWatch', file: 'modules/FibWatch-1.0.1.zip', version: '1.0.1' },
];

function sha256File(p) { return createHash('sha256').update(readFileSync(p)).digest('hex'); }

const publishedAtMs = 1798366684881;
const modules = MODULES.map(m => ({
  moduleId: m.moduleId,
  name: m.name,
  version: m.version,
  packagePath: m.file,
  packageUrl: `https://raw.githubusercontent.com/maxlander2004/max-modules/main/${m.file}`,
  sha256: sha256File(m.file),
  publishedAtMs,
}));

writeFileSync('repository.json', JSON.stringify({ schemaVersion: 1, repositoryId: 'max-modules', name: 'Max Modules', enabled: true, publishedAtMs, modules }, null, 2) + '\n');
writeFileSync('catalogue.json', JSON.stringify({ schemaVersion: 1, repositoryId: 'max-modules', name: 'Max Modules', enabled: true, modules: MODULES.map(m => ({ file: m.file })), publishedAtMs }, null, 2) + '\n');
writeFileSync('SHA256SUMS', modules.map(m => `${m.sha256}  ${m.packagePath}`).join('\n') + '\n');
console.log('done');