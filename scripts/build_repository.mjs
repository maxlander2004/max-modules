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
    zip: 'X-Stream-1.3.5-beta.6.zip',
    icon: 'xstream.png',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV', language: 'English' },
    changelog: ['1.3.5-beta.6: Unmodified release from the Synthetiq catalogue. Verified end to end (The Matrix, Breaking Bad S1E1; 1080p + 720p HLS).'],
  },
  {
    zip: 'Movy-0.1.0-beta.8.zip',
    icon: null,
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV', recommended: true, language: 'Original audio; source subtitles' },
    changelog: ['0.1.0-beta.8: Unmodified release from the Synthetiq catalogue. Verified end to end (The Matrix, Breaking Bad S1E1; 1080p + 720p HLS).'],
  },
  {
    zip: 'MovieDB-0.1.0-beta.27.zip',
    icon: 'moviedb.png',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV Shows — fast multi-source streams', recommended: false, language: 'Original audio', languages: ['sub'] },
    changelog: ['0.1.0-beta.27: Last published MovieDB zip (retired from the active Synthetiq catalogue). Verified end to end (Inception, Breaking Bad S1E1; 480p, 720p, 1080p, 2160p HLS). Streams currently resolve through the same backup provider Movy uses.'],
  },
  {
    zip: 'DramaFun-4.0.2.zip',
    icon: 'dramafun.png',
    presentation: { category: 'Movies & TV', purpose: 'Spanish Drama', language: 'Spanish' },
    changelog: ['4.0.2: Unmodified release from the Synthetiq catalogue. Spanish films and series. Verified end to end (Matrix, Rubí 2020; 320p/480p and 360p HLS).'],
  },
  {
    zip: 'DramaCool-1.0.5-beta.1.zip',
    icon: 'dramacool.png',
    presentation: { category: 'Drama', purpose: 'Asian Drama (Korean / Chinese / Japanese)', recommended: true, language: 'Korean / Asian', languages: ['sub'] },
    changelog: ['1.0.5-beta.1: Unmodified release from the Synthetiq catalogue. Verified end to end (Parasite, My Demon; single 720p HLS / single 640p HLS master).'],
  },
  {
    zip: 'Drama-Direct-0.1.0-beta.9.zip',
    icon: 'drama-direct.png',
    presentation: { category: 'Drama', purpose: 'Drama Direct (Experimental)', recommended: false, language: 'Original audio / source subtitles', languages: ['sub'] },
    changelog: ['0.1.0-beta.9: Unmodified release from the Synthetiq catalogue. Verified end to end (Train to Busan, The Glory Fades; single HLS stream, quality not declared).'],
  },
  {
    zip: 'ToonTales-4.0.0-beta.1.zip',
    icon: 'toontales.png',
    presentation: { category: 'Specialist', purpose: 'Cartoons', language: 'English' },
    changelog: ['4.0.0-beta.1: Unmodified release from the Synthetiq catalogue. Cartoon shorts and shows (no films). Verified end to end (Tom and Jerry; single MP4).'],
  },
  {
    zip: 'AniKoto-5.0.6-beta.4.zip',
    icon: 'anikoto.png',
    presentation: { category: 'Anime', purpose: 'Anime', recommended: true, language: 'English Sub/Dub', languages: ['sub', 'dub'] },
    changelog: ['5.0.6-beta.4: Unmodified release from the Synthetiq catalogue. Verified end to end (One Piece; 1080p HLS).'],
  },
  {
    zip: 'JustAnime-1.0.2.zip',
    icon: 'justanime.png',
    presentation: { category: 'Anime', purpose: 'English Anime (SUB / DUB)', recommended: true, language: 'English Sub/Dub', languages: ['sub', 'dub'] },
    changelog: ['1.0.2: Unmodified release from the Synthetiq catalogue. Verified end to end (One Piece; HLS master stream).'],
  },
  {
    zip: 'AnimeHeaven-4.1.1-beta.1.zip',
    icon: 'animeheaven.png',
    presentation: { category: 'Anime', purpose: 'Anime', language: 'English Sub' },
    changelog: ['4.1.1-beta.1: Unmodified release from the Synthetiq catalogue. Verified end to end (One Piece; MP4 stream).'],
  },
  {
    zip: 'Anime-Sama-1.1.4.zip',
    icon: 'anime-sama.png',
    presentation: { category: 'Anime', purpose: 'French Anime', language: 'French (VOSTFR / VF)' },
    changelog: ['1.1.4: Unmodified release from the Synthetiq catalogue. French anime. Verified end to end (One Piece; HLS stream).'],
  },
  {
    zip: 'AnimeAV1-1.3.0-beta.9.zip',
    icon: 'animeav1.png',
    presentation: { category: 'Anime', purpose: 'Spanish Anime', language: 'Spanish', languages: ['sub', 'dub'] },
    changelog: ['1.3.0-beta.9: Unmodified release from the Synthetiq catalogue. Spanish anime. Verified end to end (One Piece; HLS master stream).'],
  },
  {
    zip: 'Shahiid-2.1.3-beta.5.zip',
    icon: 'shahiid.png',
    presentation: { category: 'Anime', purpose: 'Arabic Anime', language: 'Arabic Sub/Dub' },
    changelog: ['2.1.3-beta.5: Unmodified release from the Synthetiq catalogue. Arabic anime. Verified end to end (One Piece; HLS master stream).'],
  },
  {
    zip: 'Tubi-1.0.0.zip',
    icon: 'tubi.png',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV', language: 'English' },
    changelog: ['1.0.0: New module written for this repository (tubitv.com public API, anonymous device token). Verified end to end from a cloud server: The 39 Steps (H.264 720p/576p/480p/360p) and Bloodsuckers: Origins S1E1 (HEVC 1080p-360p + H.264 720p-240p); every master variant is listed with its real resolution and bandwidth.'],
  },
  {
    zip: 'MeowTV-1.0.0.zip',
    icon: 'meowtv.png',
    presentation: { category: 'Movies & TV', purpose: 'Movies & TV', language: 'English' },
    changelog: ['1.0.0: New module written for this repository (meowtv.ru stream API with single-use ticket and enc-dec.app decrypt; TMDB catalogue). Verified end to end: Inception and Breaking Bad S1E1, single 720p HLS quality per title, signed URL valid about 2 hours.'],
  },
  {
    zip: 'InternetArchive-1.0.0.zip',
    icon: 'internetarchive.png',
    presentation: { category: 'Movies & TV', purpose: 'Public-domain films and classic TV', language: 'English' },
    changelog: ['1.0.0: New module written for this repository (archive.org open search and download API). Verified end to end: His Girl Friday 480p + 240p MP4 and Dragnet S1E1 240p MP4; direct MP4 files with Range 206 and no token.'],
  },
  {
    zip: 'PlexFree-1.0.0.zip',
    icon: 'plexfree.png',
    presentation: { category: 'Movies & TV', purpose: 'Free movies & TV (Plex on-demand)', language: 'English' },
    changelog: ['1.0.0: New module written for this repository (Plex free on-demand library with an anonymous token). Verified end to end: Life, Animated and Hannibal S1E1. Plays the HLS master (Auto) because Plex splits audio into a separate rendition; lists the master variants with real resolution and bandwidth (720p, 540p, 360p, 270p). DRM titles return a clear message.'],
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
const defaultModules = entryIds.some((id) => id === 'xstream-v1') ? { video: 'xstream-v1' } : {};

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
