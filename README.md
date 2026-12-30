# Max Modules

Module repository for Vesper Player.

## Add this repository

Add this repository as a module source in Vesper Player:

https://github.com/maxlander2004/max-modules

## Add links

- Repository source: `https://github.com/maxlander2004/max-modules`
- Repository index: `https://raw.githubusercontent.com/maxlander2004/max-modules/main/repository.json`
- Catalogue (display metadata): `https://raw.githubusercontent.com/maxlander2004/max-modules/main/catalogue.json`
- Checksums: `https://raw.githubusercontent.com/maxlander2004/max-modules/main/SHA256SUMS`

The app reads `repository.json` from the `main` branch, then downloads each
module zip from `modules/` and checks it against the `sha256` in
`repository.json` and `SHA256SUMS`.

## Contents

- `repository.json` - release list (module id, version, zip URL, sha256, status, notes)
- `catalogue.json` - display metadata and changelogs
- `modules/*.zip` - Contract V4 modules (`module.json` + `index.js`)
- `SHA256SUMS` - checksums for every zip
- `assets/module-icons/` - icons for the modules
- `scripts/build_repository.mjs` - rebuilds the three index files above
- `scripts/validate_zips.mjs` - checks zip contents, versions and hashes
- `shared/search_rank.js` - shared non-destructive search ranking
- `tests/search_rank.test.mjs` - mocked-network search tests
- `check.cjs`, `flow.cjs` - live test harnesses (`node check.cjs <name>`,
  `node flow.cjs <name> "<query>"`; the harness reads `mods/<name>/index.js`)

## Search and matching

The old shared title filter is removed. Search no longer deletes results
because the title differs, and it no longer fetches posters from another
title. `shared/search_rank.js` only ranks and fills missing fields. Rank order:
exact TMDB/IMDb id, exact title or alternative title, prefix, contains, then
source order. Normalization uses Unicode `NFKD` and keeps letters and numbers
from every script.

Posters and backdrops come only from the item's own row. If no image exists,
the field stays empty.

## Tests

```
node --test tests/search_rank.test.mjs
node scripts/validate_zips.mjs
node check.cjs <module>
```

The mocked tests run search ranking for all 25 shipped modules and full mocked
TMDB search for the seven TMDB-based modules. Live checks depend on the remote
site and can fail because of region blocks or rate limits.

## Schema

`repository.json` and `catalogue.json` carry `contractVersion: "V4"` and
`minAppVersion`. Each module entry carries `status` (`healthy`/`degraded`/
`offline`), `lastChecked` (unix ms) and `notes` (short note on known
problems such as DRM, region block, unstable chains). `status` is set from the
latest live test results, not set to `healthy` for every module.

## Signing (optional)

Set `MODULE_REPOSITORY_SIGNING_JWK` to a JWK JSON string (GitHub secret or
env var) to sign `repository.json`. Unsigned local builds still work and
print a clear warning:

```
MODULE_REPOSITORY_SIGNING_JWK not set; writing unsigned repository.json
```

## Rebuild

```
node scripts/inject_search_rank.mjs
node scripts/build_repository.mjs
node scripts/validate_zips.mjs
node check.cjs <module>
```

## Notes

- Releases are not signed. Vesper Player accepts modules without a `signature`
  field when the zip sha256 is present and correct.
- Synthetiq-derived modules come from https://github.com/kas021/Synthetiq-Modules
  (author: kas021). That repository has no license file at the time of this
  release and no permission to redistribute has been recorded.
- Old zip files and scratch files are still in the tree; they are not part of
  the current repository index. See the release report for the clutter list.
