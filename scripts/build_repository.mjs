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

// Short notes on known problems per module (DRM, region block, unstable chains).
const MODULE_STATUS = {
  'alpha-movies': 'degraded',
  'meowtv-v1': 'degraded',
  'moviedb-wiki-v1': 'degraded',
  'plaviohd-v1': 'degraded',
  'raptor-v1': 'degraded',
  'shahiid-v1': 'degraded',
  'tubi-v1': 'degraded',
  'yastream-v1': 'degraded',
};

const MODULE_NOTES = {
  'alpha-movies': 'Primary provider blocks or rate-limits some cloud IPs; returns a clear busy message.',
  'meowtv-v1': 'Some TMDB titles have no stream on MeowTV.',
  'moviedb-wiki-v1': 'Site pages are Cloudflare-blocked from some IPs; search/details use the TMDB fallback.',
  'plaviohd-v1': 'Stream hosts return 401/403 from some cloud IPs; returns a clear busy message.',
  'raptor-v1': 'Some titles are blocked by the stream host from cloud IPs; returns a clear busy message.',
  'shahiid-v1': 'Some home cards are landing pages with no episodes; series pages play.',
  'tubi-v1': 'Some Tubi titles list no video for the current region.',
  'yastream-v1': 'Asian-drama-only catalogue; backend search only covers the first catalogue page.',
  default: 'No known issues reported.',
};

const CHANGELOGS = {
  'alpha-movies': ['Rebased on upstream 0.2.0-beta.5; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking; kept provider retry and busy message.'],
  'anikoto-v4': ['Rebased on upstream 5.0.6-beta.4; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'anime-sama-v1': ['Rebased on upstream 1.1.4; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'animeav1-v1': ['Rebased on upstream 1.3.0-beta.9; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'animeheaven-v2-1': ['Rebased on upstream 4.1.1-beta.1; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'animeworld-v1': ['Rebased on upstream 1.0.0-beta.2; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'dw-live-v1': ['Rebased on upstream 0.1.0-beta.4; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'documentaryarea-v1': ['Rebased on upstream 1.0.0-beta.2; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'dramacool-v1': ['Rebased on upstream 1.0.5-beta.1; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'dramafun-v3': ['Rebased on upstream 4.0.2; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'justanime-v1': ['Rebased on upstream 1.0.2; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'meowtv-v1': ['Removed the destructive title filter and poster fallback; search ranks and keeps all rows; Unicode-safe normalization; TMDB identity kept on cards. Query year is stripped before TMDB search and used as a tie-breaker.'],
  'moviedb-wiki-v1': ['Search ranking fix: a year mismatch now adds a stronger penalty, so "Continuum (2012)" puts the 2012 TV series first and keeps junk and the 1987 film below it. Rebased on upstream 0.1.0-beta.27; removed the destructive title filter and poster fallback; kept type/mediaType tags and TMDB href direct identity; non-destructive Unicode-safe search ranking.'],
  'castletv-v1': ['New module ported from the Vega Castle TV provider: public API, no login, HLS streams in 480p and 720p; quality range kept in the name.'],
  'rareanimes-v1': ['New module ported from the Vega RareAnimes provider: public WordPress site, no login, direct Pixeldrain/CF Storage links from the site zipper and HubCloud chain.'],
  'moviezz-v1': ['Removed the destructive title filter and poster fallback; search ranks and keeps all rows; Unicode-safe normalization; TMDB identity kept on cards. Query year is stripped before TMDB search and used as a tie-breaker.'],
  'movy-v1': ['Updated to upstream 0.1.0-beta.9; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking. Query year is stripped before TMDB search and used as a tie-breaker.'],
  'plaviohd-v1': ['Removed the destructive title filter and poster fallback; search ranks and keeps all rows; Unicode-safe normalization; TMDB identity kept on cards. Query year is stripped before TMDB search and used as a tie-breaker.'],
  'public-sports-live-v1': ['Rebased on upstream 0.1.0-beta.5; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'public-tv-live-v1': ['Rebased on upstream 0.1.0-beta.5; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'raptor-v1': ['Removed the destructive title filter and poster fallback; search ranks and keeps all rows; Unicode-safe normalization; TMDB identity kept on cards. Query year is stripped before TMDB search and used as a tie-breaker.'],
  'shahiid-v1': ['Rebased on upstream 2.1.3-beta.5; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'toontales-v1': ['Rebased on upstream 4.0.0-beta.1; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'tubi-v1': ['Removed the destructive title filter, the year-deleting filter and the poster fallback; search ranks and keeps all rows; Unicode-safe normalization.'],
  'world-tv-live-v1': ['Rebased on upstream 0.1.0-beta.5; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'xstream-v1': ['Search ranking fix: a year mismatch now adds a stronger penalty, so "Continuum (2012)" puts the 2012 TV series first and keeps junk and the 1987 film below it. Updated to upstream 1.3.5-beta.7; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking; TMDB id kept on cards.'],
  'yastream-v1': ['Rebased on upstream 1.0.0; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking; name and description say Asian drama only.'],
};

// Modules included in the repository. Zips are unmodified files from the
// kas021/Synthetiq-Modules catalogue (MovieDB 0.1.0-beta.27 is the last
// published zip from that repository's modules/ folder; it is no longer in
// the active catalogue). `presentation` mirrors the source catalogue entry and
// `icon` is a file under assets/module-icons.
const MODULES = [
  {
    "zip": "Alpha-Movies-0.2.0-beta.6.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "Alpha Movies 2160p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "AniKoto-5.0.6-beta.5.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "Anikoto 1080p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "Anime-Sama-1.1.5.zip",
    "presentation": {
      "category": "Anime",
      "purpose": "Anime-Sama 1080p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "AnimeAV1-1.3.0-beta.10.zip",
    "presentation": {
      "category": "Anime",
      "purpose": "AnimeAV1 720p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "AnimeHeaven-4.1.1-beta.2.zip",
    "presentation": {
      "category": "Anime",
      "purpose": "AnimeHeaven 720p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "AnimeWorld-1.0.0-beta.3.zip",
    "presentation": {
      "category": "Anime",
      "purpose": "AnimeWorld 480p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "Castle-TV-1.0.0.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "Castle TV 480p-720p",
      "language": "English"
    },
    "changelog": [
      "New module ported from the Vega Castle TV provider: public API, no login, HLS streams in 480p and 720p."
    ]
  },
  {
    "zip": "DW-Live-0.1.0-beta.5.zip",
    "presentation": {
      "category": "Live TV",
      "purpose": "DW Live",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "DocumentaryArea-1.0.0-beta.3.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "DocumentaryArea 720p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "DramaCool-1.0.5-beta.2.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "DramaCool 1080p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "DramaFun-4.0.3.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "DramaFun 480p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "JustAnime-1.0.3.zip",
    "presentation": {
      "category": "Anime",
      "purpose": "JustAnime 1080p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "MeowTV-1.1.4.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "MeowTV 720p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "MovieDB-0.1.0-beta.29.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "MovieDB 2160p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "Moviezz-1.2.4.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "Moviezz 2160p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "Movy-0.1.0-beta.10.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "Movy 1080p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "PlavioHD-1.2.2.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "PlavioHD 2160p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "Public-Sports-Live-0.1.0-beta.6.zip",
    "presentation": {
      "category": "Live TV",
      "purpose": "Public Sports Live",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "Public-TV-Live-0.1.0-beta.6.zip",
    "presentation": {
      "category": "Live TV",
      "purpose": "Public TV Live",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "RareAnimes-1.0.0.zip",
    "presentation": {
      "category": "Anime",
      "purpose": "RareAnimes 480p-1080p",
      "language": "English"
    },
    "changelog": [
      "New module ported from the Vega RareAnimes provider: public WordPress site, no login, direct Pixeldrain/CF Storage links from the site zipper and HubCloud chain."
    ]
  },
  {
    "zip": "Raptor-1.2.3.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "Raptor 2160p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "Shahiid-2.1.3-beta.6.zip",
    "presentation": {
      "category": "Anime",
      "purpose": "Shahiid Anime 480p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "ToonTales-4.0.0-beta.2.zip",
    "presentation": {
      "category": "Anime",
      "purpose": "ToonTales 480p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "Tubi-1.2.2.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "Tubi 1080p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "World-TV-Live-0.1.0-beta.6.zip",
    "presentation": {
      "category": "Live TV",
      "purpose": "World TV Live",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "X-Stream-1.3.5-beta.9.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "X-Stream 1080p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },
  {
    "zip": "YASTREAM-1.0.1.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "Yastream 480p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  }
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
  const changelog = CHANGELOGS[moduleId] || item.changelog;

  return {
    file: packagePath,
    presentation: entryPresentation,
    ...(manifest.compatibility ? { compatibility: manifest.compatibility } : {}),
    changelog,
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
      changelog,
      ...(manifest.compatibility ? { compatibility: manifest.compatibility } : {}),
      presentation: entryPresentation,
      status: MODULE_STATUS[moduleId] || 'healthy',
      lastChecked: publishedAtMs,
      notes: MODULE_NOTES[moduleId] || 'No known issues reported.',
    },
  };
});

const entryIds = modules.map((m) => m.release.moduleId);
const defaultModules = entryIds.length ? { video: entryIds[0] } : {};

const catalogue = {
  contractVersion: 'V4',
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
  contractVersion: 'V4',
  schemaVersion: 1,
  repositoryId: 'max-modules',
  name: 'Max Modules',
  enabled: true,
  publishedAtMs,
  modules: modules.map((m) => m.release),
};

// Optional signing from env var or GitHub secret. Unsigned builds still work with a warning.
const signingJwkRaw = process.env.MODULE_REPOSITORY_SIGNING_JWK;
if (signingJwkRaw) {
  try {
    const jwk = JSON.parse(signingJwkRaw);
    const key = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
    const sig = crypto.sign('sha256', Buffer.from(JSON.stringify(repository), 'utf8'), { key, dsaEncoding: 'ieee-p1363' }).toString('base64');
    repository.signature = sig;
    repository.publicKey = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
    console.log('Signed repository.json');
  } catch (e) {
    console.warn('Signing failed, writing unsigned: ' + String(e && e.message || e));
  }
} else {
  console.warn('MODULE_REPOSITORY_SIGNING_JWK not set; writing unsigned repository.json');
}

fs.writeFileSync(path.join(root, 'repository.json'), `${JSON.stringify(repository, null, 2)}\n`);
fs.writeFileSync(path.join(root, 'catalogue.json'), `${JSON.stringify(catalogue, null, 2)}\n`);
fs.writeFileSync(
  path.join(root, 'SHA256SUMS'),
  `${modules.map((m) => `${m.release.sha256}  ${m.release.packagePath}`).join('\n')}\n`,
);
console.log(`Built repository.json with ${modules.length} modules, publishedAtMs=${publishedAtMs}`);
