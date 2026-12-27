// Builds repository.json, catalogue.json and SHA256SUMS for max-modules.
//
// Format follows the Vesper Player / Synthetiq Contract V4 repository layout
// (see kas021/Synthetiq-Modules scripts/build_repository.mjs). This repository
// does NOT sign releases: Vesper Player accepts modules that have no
// `signature` field as long as `sha256` matches the downloaded zip, and rejects
// only signatures that are present and invalid.
//
// Usage: node scripts/build_repository.mjs
// Optional: PUBLISHED_AT_MS=<unix ms> to pin publishedAtMs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const OWNER = 'maxlander2004';
const REPO = 'max-modules';
const RAW_BASE = `https://raw.githubusercontent.com/${OWNER}/${REPO}/main`;
const MIN_APP_VERSION = '9.0.112';
const publishedAtMs = Number(process.env.PUBLISHED_AT_MS || Date.now());

// Modules included in the repository. `icon` is a file under assets/module-icons
// (omit when no icon is available). `changelog` is shown by the app.
const MODULES = [
  {
    zip: 'X-Stream-1.3.5-beta.6.zip',
    icon: 'xstream.png',
    changelog: ['1.3.5-beta.6: Unmodified release from the Synthetiq catalogue. Verified end to end (search, details, episodes, 1080p HLS stream).'],
  },
  {
    zip: 'Movy-0.1.0-beta.8.zip',
    icon: null,
    changelog: ['0.1.0-beta.8: Unmodified release from the Synthetiq catalogue. Verified end to end (search, details, 1080p HLS stream).'],
  },
  {
    zip: 'AniKoto-5.0.6-beta.4.zip',
    icon: 'anikoto.png',
    changelog: ['5.0.6-beta.4: Unmodified release from the Synthetiq catalogue. Verified end to end (search, details, 1180 episodes, 1080p HLS stream).'],
  },
  {
    zip: 'JustAnime-1.0.2.zip',
    icon: 'justanime.png',
    changelog: ['1.0.2: Unmodified release from the Synthetiq catalogue. Verified end to end (search, details, 1180 episodes, HLS master stream).'],
  },
  {
    zip: 'AnimeHeaven-4.1.1-beta.1.zip',
    icon: 'animeheaven.png',
    changelog: ['4.1.1-beta.1: Unmodified release from the Synthetiq catalogue. Verified end to end (search, details, 292 episodes, MP4 stream).'],
  },
  {
    zip: 'Anime-Sama-1.1.4.zip',
    icon: 'anime-sama.png',
    changelog: ['1.1.4: Unmodified release from the Synthetiq catalogue. French anime. Verified end to end (search, details, 1198 episodes, HLS stream).'],
  },
  {
    zip: 'AnimeAV1-1.3.0-beta.9.zip',
    icon: 'animeav1.png',
    changelog: ['1.3.0-beta.9: Unmodified release from the Synthetiq catalogue. Spanish anime. Verified end to end (search, details, 1180 episodes, HLS master stream).'],
  },
  {
    zip: 'Shahiid-2.1.3-beta.5.zip',
    icon: 'shahiid.png',
    changelog: ['2.1.3-beta.5: Unmodified release from the Synthetiq catalogue. Arabic anime. Verified end to end (search, details, 1203 episodes, HLS master stream).'],
  },
];

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function text(value) {
  const result = value == null ? '' : String(value).trim();
  return result || null;
}

function readManifest(zipFile) {
  const entries = execFileSync('unzip', ['-Z1', zipFile], { encoding: 'utf8' })
    .split('\n').map((line) => line.trim()).filter(Boolean);
  for (const entry of entries) {
    if (entry.includes('..') || entry.startsWith('/') || entry.includes('\\')) {
      throw new Error(`${path.basename(zipFile)} contains an unsafe path: ${entry}`);
    }
  }
  for (const entry of entries) {
    if (entry !== 'module.json' && !/^[^/]+\/module\.json$/.test(entry)) continue;
    const decoded = JSON.parse(execFileSync('unzip', ['-p', zipFile, entry], { encoding: 'utf8' }));
    if (decoded.id || decoded.moduleId) return decoded;
  }
  throw new Error(`${path.basename(zipFile)} has no module.json`);
}

const ids = new Set();
const modules = MODULES.map((item) => {
  const zipPath = path.join(root, 'modules', item.zip);
  if (!fs.existsSync(zipPath)) throw new Error(`Missing modules/${item.zip}`);
  if (fs.statSync(zipPath).size > 15 * 1024 * 1024) throw new Error(`${item.zip} exceeds 15 MB`);
  const manifest = readManifest(zipPath);
  const moduleId = text(manifest.id) || text(manifest.moduleId);
  const version = text(manifest.moduleVersion) || text(manifest.version);
  const contentType = (text(manifest.contentType) || 'video').toLowerCase();
  if (!moduleId || !version) throw new Error(`${item.zip} lacks id or version`);
  if (ids.has(moduleId)) throw new Error(`Duplicate module id: ${moduleId}`);
  ids.add(moduleId);
  if ((manifest.contractVersion ?? 4) !== 4) throw new Error(`${item.zip} is not contract v4`);

  const presentation = manifest.presentation ? { ...manifest.presentation } : {};
  delete presentation.iconUrl;
  if (item.icon) {
    const iconPath = path.join(root, 'assets', 'module-icons', item.icon);
    if (!fs.existsSync(iconPath)) throw new Error(`Missing icon assets/module-icons/${item.icon}`);
    presentation.iconUrl = `${RAW_BASE}/assets/module-icons/${item.icon}`;
  }
  const rawNumber = manifest.moduleIdentityNumber ?? manifest.config?.moduleIdentityNumber;
  const moduleIdentityNumber = rawNumber == null ? null : Number(rawNumber);
  const digest = sha256(zipPath);
  const packagePath = `modules/${item.zip}`;
  const presentationKeys = ['category', 'purpose', 'recommended', 'language', 'languages', 'iconUrl'];

  return {
    file: packagePath,
    presentation: Object.fromEntries(presentationKeys.filter((k) => presentation[k] !== undefined).map((k) => [k, presentation[k]])),
    ...(manifest.compatibility ? { compatibility: manifest.compatibility } : {}),
    changelog: item.changelog,
    release: {
      moduleId,
      ...(text(manifest.name) ? { name: text(manifest.name) } : {}),
      moduleFamilyId: text(manifest.moduleFamilyId ?? manifest.config?.moduleFamilyId),
      moduleIdentity: text(manifest.moduleIdentity ?? manifest.config?.moduleIdentity),
      moduleIdentityNumber,
      contentType,
      version,
      minAppVersion: MIN_APP_VERSION,
      packageUrl: `${RAW_BASE}/${packagePath}`,
      packagePath,
      sha256: digest,
      publishedAtMs,
      changelog: item.changelog,
      ...(manifest.compatibility ? { compatibility: manifest.compatibility } : {}),
      ...(presentation.iconUrl ? { presentation } : {}),
    },
  };
});

const entryIds = modules.map((m) => m.release.moduleId);
const defaultModules = entryIds.some((id) => id === 'xstream-v1')
  ? { video: 'xstream-v1' }
  : {};

const catalogue = {
  schemaVersion: 1,
  repositoryId: 'max-modules',
  name: 'Max Modules',
  enabled: true,
  defaultModules,
  bundleVersion: 0,
  bundleFile: '',
  minAppVersion: MIN_APP_VERSION,
  modules: modules.map(({ release, ...entry }) => entry),
};

const repository = {
  schemaVersion: 1,
  repositoryId: 'max-modules',
  name: 'Max Modules',
  enabled: true,
  publishedAtMs,
  modules: modules.map((m) => m.release),
};

fs.writeFileSync(path.join(root, 'repository.json'), `${JSON.stringify(repository, null, 2)}\n`);
fs.writeFileSync(path.join(root, 'catalogue.json'), `${JSON.stringify(catalogue, null, 2)}\n`);
fs.writeFileSync(
  path.join(root, 'SHA256SUMS'),
  `${modules.map((m) => `${m.release.sha256}  ${m.release.packagePath}`).join('\n')}\n`,
);
console.log(`Built repository.json with ${modules.length} modules, publishedAtMs=${publishedAtMs}`);
