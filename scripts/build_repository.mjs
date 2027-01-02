// Builds a signed Synthetiq Player repository index for max-modules.
// Format matches kas021/Synthetiq-Modules repository.json: publicKeyJwk,
// signed bundle, per-module signatures and compatibility blocks,
// defaultModules with defaultModulesSignature, and an index signature.
// The ECDSA P-256 private JWK comes from MODULE_REPOSITORY_SIGNING_JWK or the
// local untracked file scratchpad/max-modules-signing-jwk.json.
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

// Short notes on known problems per module (DRM, region block, unstable chains).
const MODULE_STATUS = {
  'alpha-movies': 'degraded',
  'toontales-v1': 'degraded',
  'fibwatch-v1': 'degraded',
  'anikoto-v4': 'degraded',
  'moviedb-wiki-v1': 'degraded',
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
  'moviedb-wiki-v1': 'Size probes raised to 30s with HEAD then range GET; returns unknown size when both fail.',
  'plaviohd-v1': 'Stream hosts return 401/403 from some cloud IPs; returns a clear busy message.',
  'raptor-v1': 'Some titles are blocked by the stream host from cloud IPs; returns a clear busy message.',
  'shahiid-v1': 'Offline in this cloud audit: every server fails validation for the tested series.',
  'moviezz-v1': 'Offline in this cloud audit: the Stremio addon returns empty streams.',
  'netflix-mirror-v1': 'Requires in-app Cloudflare clearance bridge (window.solveSite); not verified in cloud audit. Audio fixed: stream URL now keeps the master playlist with its audio track group.',
  'prime-mirror-v1': 'Requires in-app Cloudflare clearance bridge (window.solveSite); not verified in cloud audit. Audio fixed: stream URL now keeps the master playlist with its audio track group.',
  'disney-mirror-v1': 'Requires in-app Cloudflare clearance bridge (window.solveSite); not verified in cloud audit. Audio fixed: stream URL now keeps the master playlist with its audio track group.',
  'anikoto-v4': 'Primary stream host rate-limits cloud IPs; slower pace and one retry with backoff added; second fallback host not yet wired; degraded if both hosts 429.',
  'tubi-v1': 'Some Tubi titles list no video for the current region.',
  'yastream-v1': 'Asian-drama-only catalogue; backend search only covers the first catalogue page.',
  'toontales-v1': 'Catalogue fetch blocked in cloud; search and home share the same request, so no code discrepancy; needs phone check.',
  'fibwatch-v1': 'Search returns no rows in cloud; needs a browser cookie/session; mark needs phone check.',
  'alpha-movies': 'Works on phone; provider busy from cloud IPs; mark needs phone check.',
  'raptor-v1': 'Works on phone; provider busy from cloud IPs; mark needs phone check.',
  default: 'No known issues reported.',
};

const CHANGELOGS = {
  'alpha-movies': ['Rebased on upstream 0.2.0-beta.5; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking; kept provider retry and busy message.'],
  'anikoto-v4': [
    "Tune exact-size probe to 20s/8s/5s; version 5.0.6-beta.10.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 5.0.6-beta.9.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 5.0.6-beta.8.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 5.0.6-beta.7.",
    "Live stream audit fixes; version 5.0.6-beta.6.",'Rebased on upstream 5.0.6-beta.4; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'anime-sama-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 1.1.10.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 1.1.9.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 1.1.8.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 1.1.7.",
    "Live stream audit fixes; version 1.1.6.",'Rebased on upstream 1.1.4; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'animeav1-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 1.3.0-beta.15.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 1.3.0-beta.14.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 1.3.0-beta.13.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 1.3.0-beta.12.",
    "Live stream audit fixes; version 1.3.0-beta.11.",'Rebased on upstream 1.3.0-beta.9; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'animeheaven-v2-1': [
    "Tune exact-size probe to 20s/8s/5s; version 4.1.1-beta.7.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 4.1.1-beta.6.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 4.1.1-beta.5.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 4.1.1-beta.4.",
    "Live stream audit fixes; version 4.1.1-beta.3.",'Rebased on upstream 4.1.1-beta.1; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'animeworld-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 1.0.0-beta.8.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 1.0.0-beta.7.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 1.0.0-beta.6.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 1.0.0-beta.5.",
    "Live stream audit fixes; version 1.0.0-beta.4.",'Rebased on upstream 1.0.0-beta.2; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'dw-live-v1': [
    "Live stream audit fixes; version 0.1.0-beta.6.",'Rebased on upstream 0.1.0-beta.4; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'documentaryarea-v1': [
    "Clean picked title to match the real title and year; version 1.0.0-beta.9.",
    "Tune exact-size probe to 20s/8s/5s; version 1.0.0-beta.8.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 1.0.0-beta.7.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 1.0.0-beta.6.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 1.0.0-beta.5.",
    "Live stream audit fixes; version 1.0.0-beta.4.",'Rebased on upstream 1.0.0-beta.2; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'dramacool-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 1.0.5-beta.8.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 1.0.5-beta.7.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 1.0.5-beta.6.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 1.0.5-beta.5.",
    "Search now strips an episode suffix and year, so \"Family Register (2026) Episode 113\" finds the show; version 1.0.5-beta.4.",'Rebased on upstream 1.0.5-beta.1; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'dramafun-v3': [
    "Tune exact-size probe to 20s/8s/5s; version 4.0.8.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 4.0.7.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 4.0.6.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 4.0.5.",
    "Catalogue search now sends a full browser User-Agent so the site search endpoint answers; version 4.0.4.",'Rebased on upstream 4.0.2; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'justanime-v1': ['Rebased on upstream 1.0.2; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'megakino-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 1.1.6-beta.10.",
    "Tune exact-size probe timeouts; version 1.1.6-beta.9.",
    "Refresh exact sizes and quality labels; version 1.1.6-beta.8.",
    "New live-domain fix: uses megakino34.com with the yg_token session first, labels the VOE master by its real 720p height, and adds exact host-reported sizes; version 1.1.6-beta.7."],
  'meowtv-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 1.1.10.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 1.1.9.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 1.1.8.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 1.1.7.",
    "New MeowTV per-source stream API, fresh single-use ticket, pure-JS asset decryptor, Acme multi-stream list and multi-source retries; robust JSON extraction from the decryptor; version 1.1.6.",'Removed the destructive title filter and poster fallback; search ranks and keeps all rows; Unicode-safe normalization; TMDB identity kept on cards. Query year is stripped before TMDB search and used as a tie-breaker.'],
  'moviedb-wiki-v1': [
    "Raise size probe to 30s, try HEAD then range GET, return unknown size on failure; version 0.1.0-beta.36.",
    "Tune exact-size probe to 20s/8s/5s; version 0.1.0-beta.35.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 0.1.0-beta.34.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 0.1.0-beta.33.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 0.1.0-beta.32.",
    "Live stream audit fixes; version 0.1.0-beta.31.",'Search ranking fix: a year mismatch now adds a stronger penalty, so "Continuum (2012)" puts the 2012 TV series first and keeps junk and the 1987 film below it. Home loads each row on its own and reports the short real reason; metadata falls back to the TMDB mirror when the site is blocked; version 0.1.0-beta.30.'],
  'castletv-v1': ['New module ported from the Vega Castle TV provider: public API, no login, HLS streams in 480p and 720p; quality range kept in the name.'],
  'rareanimes-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 1.0.4.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 1.0.3.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 1.0.2.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 1.0.1.",'New module ported from the Vega RareAnimes provider: public WordPress site, no login, direct Pixeldrain/CF Storage links from the site zipper and HubCloud chain.'],
  'moviezz-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 1.2.9.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 1.2.8.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 1.2.7.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 1.2.6.",
    "Live stream audit fixes; version 1.2.5.",'Removed the destructive title filter and poster fallback; search ranks and keeps all rows; Unicode-safe normalization; TMDB identity kept on cards. Query year is stripped before TMDB search and used as a tie-breaker.'],
  'movy-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 0.1.0-beta.17.",
    "Tune exact-size probe timeouts; version 0.1.0-beta.16.",
    "Raise exact-size probe to 40 workers and 24 seconds; version 0.1.0-beta.15.",
    "Raise the exact-size probe to 40 workers and 24 seconds so every quality gets its host-reported size on first open; version 0.1.0-beta.14.",
    "Show true exact byte sizes for each quality: sum the host's Content-Range/Content-Length for every HLS segment and init map, with a 6-hour cache; version 0.1.0-beta.13.",
    "Live stream audit fixes; version 0.1.0-beta.12.",'Home loads each row on its own with longer catalogue timeouts and proper headers; metadata uses the TMDB mirror fallback; version 0.1.0-beta.11.'],
  'plaviohd-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 1.2.8.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 1.2.7.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 1.2.6.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 1.2.5.",
    "Live stream audit fixes; version 1.2.4.",'Home loads each row on its own, reports short real reasons, and falls back to the TMDB mirror; version 1.2.3.'],
  'public-sports-live-v1': [
    "Live stream audit fixes; version 0.1.0-beta.7.",'Rebased on upstream 0.1.0-beta.5; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'public-tv-live-v1': [
    "Live stream audit fixes; version 0.1.0-beta.7.",'Rebased on upstream 0.1.0-beta.5; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'raptor-v1': ['Home loads each row on its own, reports short real reasons, and falls back to the TMDB mirror; version 1.2.4.'],
  'shahiid-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 2.1.3-beta.11.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 2.1.3-beta.10.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 2.1.3-beta.9.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 2.1.3-beta.8.",
    "Live stream audit fixes; version 2.1.3-beta.7.",'Rebased on upstream 2.1.3-beta.5; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'toontales-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 4.0.0-beta.7.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 4.0.0-beta.6.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 4.0.0-beta.5.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 4.0.0-beta.4.",
    "Live stream audit fixes; short items keep their range/size checks; version 4.0.0-beta.3.",'Rebased on upstream 4.0.0-beta.1; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'tubi-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 1.2.7.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 1.2.6.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 1.2.5.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 1.2.4.",
    "Live stream audit fixes; version 1.2.3.",'Removed the destructive title filter, the year-deleting filter and the poster fallback; search ranks and keeps all rows; Unicode-safe normalization.'],
  'world-tv-live-v1': [
    "Live stream audit fixes; version 0.1.0-beta.7.",'Rebased on upstream 0.1.0-beta.5; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking.'],
  'xstream-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 1.3.5-beta.15.",
    "Tune exact-size probe timeouts; version 1.3.5-beta.14.",
    "Raise exact-size probe to 40 workers and 24 seconds; version 1.3.5-beta.13.",
    "Show true exact byte sizes for each quality: sum the host's Content-Range/Content-Length for every HLS segment and init map, with a 6-hour cache; version 1.3.5-beta.12.",
    "Live stream audit fixes; version 1.3.5-beta.11.",'Search ranking fix: a year mismatch now adds a stronger penalty, so "Continuum (2012)" puts the 2012 TV series first and keeps junk and the 1987 film below it. Home loads each row on its own, reports short real reasons, and falls back to the TMDB mirror; version 1.3.5-beta.10.'],
  'yastream-v1': [
    "Tune exact-size probe to 20s/8s/5s; version 1.0.6.",
    "Tune exact-size probe timeouts and filter tiny placeholders; version 1.0.5.",
    "Refresh exact sizes: fallback headers and Auto quality labels; version 1.0.4.",
    "Add built-in exact byte sizes for each quality from the host's Content-Range/Content-Length, with a 6-hour cache; version 1.0.3.",
    "Live stream audit fixes; version 1.0.2.",'Rebased on upstream 1.0.0; removed the destructive title filter and poster fallback; non-destructive Unicode-safe search ranking; name and description say Asian drama only.'],
};

// Modules included in the repository. Zips are unmodified files from the
// kas021/Synthetiq-Modules catalogue (MovieDB 0.1.0-beta.27 is the last
// published zip from that repository's modules/ folder; it is no longer in
// the active catalogue). `presentation` mirrors the source catalogue entry and
// `icon` is a file under assets/module-icons.
const MODULES = [
  {
    "zip": "AniKoto-5.0.6-beta.10.zip",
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
    "zip": "Anime-Sama-1.1.10.zip",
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
    "zip": "AnimeAV1-1.3.0-beta.15.zip",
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
    "zip": "AnimeHeaven-4.1.1-beta.7.zip",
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
    "zip": "AnimeWorld-1.0.0-beta.8.zip",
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
    "zip": "DW-Live-0.1.0-beta.6.zip",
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
    "zip": "DocumentaryArea-1.0.0-beta.9.zip",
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
    "zip": "DramaCool-1.0.5-beta.8.zip",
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
    "zip": "DramaFun-4.0.8.zip",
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
    "zip": "MeowTV-1.1.10.zip",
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
    "zip": "MegaKino-1.1.6-beta.10.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "MegaKino Deutsch 720p",
      "language": "German"
    },
    "changelog": [
      "New module on the current megakino34.com host with token session and VOE/GXPlayer sources."
    ]
  },
  {
    "zip": "MovieDB-0.1.0-beta.36.zip",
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
    "zip": "Moviezz-1.2.9.zip",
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
    "zip": "Movy-0.1.0-beta.17.zip",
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
    "zip": "PlavioHD-1.2.8.zip",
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
    "zip": "Public-Sports-Live-0.1.0-beta.7.zip",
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
    "zip": "Public-TV-Live-0.1.0-beta.7.zip",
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
    "zip": "RareAnimes-1.0.4.zip",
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
    "zip": "Shahiid-2.1.3-beta.11.zip",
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
    "zip": "ToonTales-4.0.0-beta.7.zip",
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
    "zip": "Tubi-1.2.7.zip",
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
    "zip": "World-TV-Live-0.1.0-beta.7.zip",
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
    "zip": "X-Stream-1.3.5-beta.15.zip",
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
    "zip": "YASTREAM-1.0.6.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "Yastream 480p",
      "language": "English"
    },
    "changelog": [
      "Rewritten to follow the Synthetiq working system; strict title matching and stream guards."
    ]
  },

  {
    "zip": "NetflixMirror-1.0.1.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "Netflix Mirror 480p-1080p",
      "language": "English"
    },
    "changelog": [
      "New module from the NetMirror mobile API; requires in-app Cloudflare clearance."
    ]
  },
  {
    "zip": "PrimeMirror-1.0.1.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "Prime Video Mirror 480p-1080p",
      "language": "English"
    },
    "changelog": [
      "New module from the NetMirror mobile API; requires in-app Cloudflare clearance."
    ]
  },
  {
    "zip": "DisneyMirror-1.0.1.zip",
    "presentation": {
      "category": "Movies & TV",
      "purpose": "Disney+ Mirror 480p-1080p",
      "language": "English"
    },
    "changelog": [
      "New module from the NetMirror mobile API; requires in-app Cloudflare clearance."
    ]
  },

  {
    "zip": "Alpha-Movies-0.2.0-beta.6.zip",
    "presentation": { "category": "Movies & TV", "purpose": "Alpha Movies 2160p", "language": "English" },
    "changelog": ["Rebased on upstream 0.2.0-beta.5; removed destructive title filter."]
  },
  {
    "zip": "Castle-TV-1.0.0.zip",
    "presentation": { "category": "Movies & TV", "purpose": "Castle TV 480p-720p", "language": "English" },
    "changelog": ["New module ported from the Vega Castle TV provider."]
  },
  {
    "zip": "FibWatch-1.0.1.zip",
    "presentation": { "category": "Movies & TV", "purpose": "FibWatch", "language": "English" },
    "changelog": ["New module."]
  },
  {
    "zip": "Goojara-1.0.1.zip",
    "presentation": { "category": "Movies & TV", "purpose": "Goojara", "language": "English" },
    "changelog": ["New module."]
  },
  {
    "zip": "Internet-Archive-1.0.0.zip",
    "presentation": { "category": "Movies & TV", "purpose": "Internet Archive", "language": "English" },
    "changelog": ["New module."]
  },
  {
    "zip": "JustAnime-1.0.3.zip",
    "presentation": { "category": "Anime", "purpose": "JustAnime 1080p", "language": "English" },
    "changelog": ["Rebased on upstream 1.0.2; removed destructive title filter."]
  },
  {
    "zip": "Plex-Free-1.1.0.zip",
    "presentation": { "category": "Movies & TV", "purpose": "Plex Free", "language": "English" },
    "changelog": ["New module."]
  },
  {
    "zip": "Raptor-1.2.4.zip",
    "presentation": { "category": "Movies & TV", "purpose": "Raptor 2160p", "language": "English" },
    "changelog": ["Home loads each row on its own; reports short real reasons."]
  },
  {
    "zip": "Synthetiq-Anime-1.0.5-beta.12.zip",
    "presentation": { "category": "Anime", "purpose": "Synthetiq Anime", "language": "English" },
    "changelog": ["Rebased on upstream 1.0.5-beta.12."]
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


const repositoryId = 'max-modules';
const signingJwkRaw = process.env.MODULE_REPOSITORY_SIGNING_JWK ||
  (fs.existsSync(path.join(root, 'scratchpad', 'max-modules-signing-jwk.json'))
    ? fs.readFileSync(path.join(root, 'scratchpad', 'max-modules-signing-jwk.json'), 'utf8')
    : '');
if (!signingJwkRaw) throw new Error('MODULE_REPOSITORY_SIGNING_JWK is required (or scratchpad/max-modules-signing-jwk.json)');
const privateJwk = JSON.parse(signingJwkRaw);
if (!privateJwk.d) throw new Error('Signing key must be a private P-256 JWK');
const privateKey = crypto.createPrivateKey({ key: privateJwk, format: 'jwk' });
const publicKeyJwk = { kty: privateJwk.kty, crv: privateJwk.crv, x: privateJwk.x, y: privateJwk.y };
const existingIndex = fs.existsSync(path.join(root, 'repository.json'))
  ? JSON.parse(fs.readFileSync(path.join(root, 'repository.json'), 'utf8')) : null;
const existingPublishedAtMs = Number(existingIndex?.publishedAtMs || 0);
const publishedAtMs = Number(process.env.PUBLISHED_AT_MS || Math.max(Date.now(), existingPublishedAtMs + 1));
function signMessage(message) {
  return crypto.sign('sha256', Buffer.from(message, 'utf8'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64');
}
const ids = new Set();
const identities = new Set();
const identityNumbers = new Set();
const modules = MODULES.map((item) => {
  const zipPath = path.join(root, 'modules', item.zip);
  if (!fs.existsSync(zipPath)) throw new Error(`Missing modules/${item.zip}`);
  if (fs.statSync(zipPath).size > 15 * 1024 * 1024) throw new Error(`${item.zip} exceeds 15 MB`);
  const manifest = readManifest(zipPath);
  const moduleId = text(manifest.id) || text(manifest.moduleId);
  const version = text(manifest.moduleVersion) || text(manifest.version);
  const moduleFamilyId = text(manifest.moduleFamilyId ?? manifest.config?.moduleFamilyId);
  const moduleIdentity = text(manifest.moduleIdentity ?? manifest.config?.moduleIdentity);
  const rawNumber = manifest.moduleIdentityNumber ?? manifest.config?.moduleIdentityNumber;
  const moduleIdentityNumber = rawNumber == null ? null : Number(rawNumber);
  const contentType = (text(manifest.contentType) || 'video').toLowerCase();
  if (!moduleId || !version) throw new Error(`${item.zip} lacks id or version`);
  if (!['video', 'image', 'text', 'music'].includes(contentType)) throw new Error(`${item.zip} has invalid contentType`);
  if (ids.has(moduleId)) throw new Error(`Duplicate module id: ${moduleId}`);
  ids.add(moduleId);
  if (moduleIdentity && identities.has(moduleIdentity)) throw new Error(`Duplicate identity: ${moduleIdentity}`);
  if (moduleIdentity) identities.add(moduleIdentity);
  const numberKey = moduleIdentityNumber == null ? null : `${contentType}:${moduleIdentityNumber}`;
  if (numberKey && identityNumbers.has(numberKey)) throw new Error(`Duplicate identity number: ${numberKey}`);
  if (numberKey) identityNumbers.add(numberKey);
  if ((manifest.contractVersion ?? 4) !== 4) throw new Error(`${item.zip} is not contract v4`);

  const presentation = { ...(manifest.presentation || {}), ...(item.presentation || {}) };
  delete presentation.iconUrl;
  if (item.icon) {
    const iconPath = path.join(root, 'assets', 'module-icons', item.icon);
    if (!fs.existsSync(iconPath)) throw new Error(`Missing icon assets/module-icons/${item.icon}`);
    presentation.iconUrl = `${RAW_BASE}/assets/module-icons/${item.icon}`;
  }
  const digest = sha256(zipPath);
  const packageRelative = `modules/${item.zip}`;
  const packagePath = `/maxlander2004/max-modules/main/${packageRelative}`;
  const presentationKeys = ['category', 'purpose', 'recommended', 'language', 'languages', 'iconUrl'];
  const entryPresentation = Object.fromEntries(
    presentationKeys.filter((k) => presentation[k] !== undefined).map((k) => [k, presentation[k]]),
  );
  const changelog = CHANGELOGS[moduleId] || item.changelog;
  const compatibility = manifest.compatibility && typeof manifest.compatibility === 'object' && !Array.isArray(manifest.compatibility)
    ? { ...manifest.compatibility } : {};

  const signedMessage = [moduleId, version, moduleFamilyId ?? '', moduleIdentity ?? '',
    moduleIdentityNumber == null ? '' : String(moduleIdentityNumber), contentType, MIN_APP_VERSION,
    String(publishedAtMs), packagePath, digest].join('\n');

  return {
    moduleId,
    ...(text(manifest.name) ? { name: text(manifest.name) } : {}),
    moduleFamilyId,
    moduleIdentity,
    moduleIdentityNumber,
    contentType,
    version,
    minAppVersion: MIN_APP_VERSION,
    packageUrl: `${RAW_BASE}/${packageRelative}`,
    packagePath,
    sha256: digest,
    signature: signMessage(signedMessage),
    publishedAtMs,
    changelog,
    presentation: entryPresentation,
    compatibility,
  };
});

const defaultModules = { video: modules[0].moduleId };
const defaultModulesMessage = [repositoryId, String(publishedAtMs),
  defaultModules.video ?? '', '', ''].join('\n');

// Bundle: a zip of all module zips, as in the official catalogue.
const BUNDLE_VERSION = 13;
const bundleRelative = `bundles/Max-Modules-Bundle-${BUNDLE_VERSION}.zip`;
const bundlePath = `/maxlander2004/max-modules/main/${bundleRelative}`;
const bundleAbsolute = path.join(root, bundleRelative);
fs.mkdirSync(path.dirname(bundleAbsolute), { recursive: true });
fs.rmSync(bundleAbsolute, { force: true });
execFileSync('zip', ['-q', '-X', '-j', bundleAbsolute,
  ...MODULES.map((item) => path.join('modules', item.zip))], { cwd: root });
const bundleHash = sha256(bundleAbsolute);
const bundleMessage = ['bundle', String(BUNDLE_VERSION), MIN_APP_VERSION,
  String(publishedAtMs), bundlePath, bundleHash].join('\n');
const bundle = {
  version: BUNDLE_VERSION,
  minAppVersion: MIN_APP_VERSION,
  packageUrl: `${RAW_BASE}/${bundleRelative}`,
  packagePath: bundlePath,
  sha256: bundleHash,
  signature: signMessage(bundleMessage),
};

const repository = {
  schemaVersion: 1,
  repositoryId,
  name: 'Max Modules',
  enabled: true,
  publishedAtMs,
  publicKeyJwk,
  bundle,
  modules,
  defaultModules,
  defaultModulesSignature: signMessage(defaultModulesMessage),
  metadataProviders: [],
};
const indexMessage = [String(repository.schemaVersion), repository.repositoryId, repository.name,
  String(repository.enabled), String(repository.publishedAtMs), repository.bundle.signature,
  ...repository.modules.map((module) => module.signature)].join('\n');
repository.signature = signMessage(indexMessage);

// catalogue.json is a local build input for the next run; extra status notes live here,
// not in repository.json, so the app only sees official fields.
const catalogue = {
  schemaVersion: 1,
  repositoryId,
  name: 'Max Modules',
  enabled: true,
  publishedAtMs,
  bundleVersion: BUNDLE_VERSION,
  bundleFile: bundleRelative,
  minAppVersion: MIN_APP_VERSION,
  defaultModules,
  metadataProviders: [],
  modules: modules.map((m, i) => {
    const zip = MODULES[i].zip;
    return {
      file: `modules/${zip}`,
      presentation: m.presentation,
      compatibility: m.compatibility,
      changelog: m.changelog,
      status: MODULE_STATUS[m.moduleId] || 'healthy',
      lastChecked: publishedAtMs,
      notes: MODULE_NOTES[m.moduleId] || 'No known issues reported.',
    };
  }),
};

fs.writeFileSync(path.join(root, 'repository.json'), `${JSON.stringify(repository, null, 2)}\n`);
fs.writeFileSync(path.join(root, 'catalogue.json'), `${JSON.stringify(catalogue, null, 2)}\n`);
fs.writeFileSync(
  path.join(root, 'SHA256SUMS'),
  [
    `${bundleHash}  ${bundleRelative}`,
    ...modules.map((m, i) => `${m.sha256}  modules/${MODULES[i].zip}`),
  ].join('\n') + '\n',
);
console.log(`Built signed repository.json with ${modules.length} modules, bundle ${BUNDLE_VERSION}, publishedAtMs=${publishedAtMs}`);
