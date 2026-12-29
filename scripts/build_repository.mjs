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

// Modules included in the repository. Zips are unmodified files from the
// kas021/Synthetiq-Modules catalogue (MovieDB 0.1.0-beta.27 is the last
// published zip from that repository's modules/ folder; it is no longer in
// the active catalogue). `presentation` mirrors the source catalogue entry and
// `icon` is a file under assets/module-icons.
const MODULES = [
  {
    zip: 'MeowTV-1.1.3.zip',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV', language: 'English' },
    changelog: ['1.1.0: sources() returns the single 720p quality with a clean 720p label (no kbps suffix) so download quality matching is exact.', '1.1.1: all seasons and episodes returned for series.', '1.1.2: cached stream ticket and decrypt answer; reduced timeouts; retry decrypt once; target under 8s.'],
  },
  {
    zip: 'Raptor-1.2.2.zip',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV (Raptor)', language: 'English' },
    changelog: ['1.2.0: New module from the Raptor Stremio addon. sources() returns 2160p/1080p/720p/480p HLS variants with their own variant URLs and required proxy headers.', '1.2.1: retry stream request once on failure; all seasons/episodes returned.'],
  },
  {
    zip: 'PlavioHD-1.2.1.zip',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV (PlavioHD)', language: 'English' },
    changelog: ['1.2.0: New module from PlavioHD stream endpoint. Multi-host streams up to 4K with sizes and headers.'],
  },
  {
    zip: 'Moviezz-1.2.3.zip',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV (Moviezz)', language: 'English' },
    changelog: ['1.2.0: New module from Moviezz stream endpoint. HLS and direct streams with quality and size.', '1.2.1: Exact-title guard in searchResults (normalized title + year); rejects wrong-kind hits.'],
  },
  {
    zip: 'Yastream-1.2.1.zip',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV (Yastream)', language: 'English' },
    changelog: ['1.2.0: New module from Yastream stream endpoint. HLS streams requiring Dalvik User-Agent.'],
  },
  {
    zip: 'Tubi-1.2.1.zip',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV (Tubi)', language: 'English' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'Movy-1.2.2.zip',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV (Movy)', language: 'English' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'XStream-1.2.1.zip',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV (X-Stream)', language: 'English' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'JustAnime-1.2.1.zip',
    presentation: { category: 'Movies & TV', purpose: 'Anime (JustAnime)', language: 'English' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'AnimeAV1-1.2.2.zip',
    presentation: { category: 'Movies & TV', purpose: 'Anime (AnimeAV1)', language: 'Spanish' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'AnimeHeaven-1.2.1.zip',
    presentation: { category: 'Movies & TV', purpose: 'Anime (AnimeHeaven)', language: 'English' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'AnimeSama-1.2.1.zip',
    presentation: { category: 'Movies & TV', purpose: 'Anime (Anime-Sama)', language: 'French' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'ShahiidAnime-1.2.1.zip',
    presentation: { category: 'Movies & TV', purpose: 'Anime (Shahiid)', language: 'Arabic' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'Anikoto-1.2.1.zip',
    presentation: { category: 'Movies & TV', purpose: 'Anime (Anikoto)', language: 'English' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'DramaCool-1.2.1.zip',
    presentation: { category: 'Movies & TV', purpose: 'Dramas (DramaCool)', language: 'English' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'DramaFun-1.2.2.zip',
    presentation: { category: 'Movies & TV', purpose: 'Dramas (DramaFun)', language: 'English' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'MovieDB-1.2.2.zip',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV (MovieDB)', language: 'English' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'ToonTales-1.2.1.zip',
    presentation: { category: 'Movies & TV', purpose: 'Cartoons (ToonTales)', language: 'English' },
    changelog: ['1.2.0: Adapted into max-modules from a working plain-HTTP source. Search, home, details, episodes and stream verified.'],
  },
  {
    zip: 'Alpha-Movies-0.2.0-beta.7.zip',
    icon: 'alpha-movies.png',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV (Alpha Movies)', language: 'English' },
    changelog: ['0.2.0-beta.6: ported into max-modules; stream labels fixed.'],
  },
  {
    zip: 'AnimeWorld-1.0.0-beta.4.zip',
    icon: 'animeworld.png',
    presentation: { category: 'Movies & TV', purpose: 'Anime (AnimeWorld 480p)', language: 'Italian' },
    changelog: ['1.0.0-beta.3: ported into max-modules; quality label real 480p.'],
  },
  {
    zip: 'DocumentaryArea-1.0.0-beta.6.zip',
    icon: 'documentaryarea.png',
    presentation: { category: 'Movies & TV', purpose: 'Documentaries (DocumentaryArea 480p-720p)', language: 'English' },
    changelog: ['1.0.0-beta.3: ported into max-modules; quality labels real 480p/720p.'],
  },
  {
    zip: 'DW-Live-0.1.0-beta.4.zip',
    presentation: { category: 'Live TV', purpose: 'News (DW Live)', language: 'English / Spanish / Arabic' },
    changelog: ['0.1.0-beta.4: New Live TV module from the Synthetiq-Modules catalogue. Official DW English/Spanish/Arabic live HLS channels; stream resolves in about 1 s.'],
  },
  {
    zip: 'World-TV-Live-0.1.0-beta.5.zip',
    presentation: { category: 'Live TV', purpose: 'Live TV (World TV Live)', language: 'Multiple languages' },
    changelog: ['0.1.0-beta.5: New Live TV module from the Synthetiq-Modules catalogue. 980 free public TV channels from open lists; stream resolves in about 1 s.'],
  },
  {
    zip: 'Public-TV-Live-0.1.0-beta.5.zip',
    presentation: { category: 'Live TV', purpose: 'Live TV (Public TV Live)', language: 'Multiple languages' },
    changelog: ['0.1.0-beta.5: New Live TV module from the Synthetiq-Modules catalogue. Small set of free public TV channels; stream resolves in about 1 s.'],
  },
  {
    zip: 'Public-Sports-Live-0.1.0-beta.5.zip',
    presentation: { category: 'Live TV', purpose: 'Sports (Public Sports Live)', language: 'English' },
    changelog: ['0.1.0-beta.5: New Live TV module from the Synthetiq-Modules catalogue. Free public sports channels; stream resolves in under 1 s.'],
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

  const presentation = { ...(manifest.presentation || {}), ...(item.presentation || {}) };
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
  const entryPresentation = Object.fromEntries(
    presentationKeys.filter((k) => presentation[k] !== undefined).map((k) => [k, presentation[k]]),
  );

  return {
    file: packagePath,
    presentation: entryPresentation,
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
      presentation: entryPresentation,
    },
  };
});

const entryIds = modules.map((m) => m.release.moduleId);
const defaultModules = entryIds.length ? { video: entryIds[0] } : {};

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
