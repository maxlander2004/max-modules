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

- `repository.json` - release list (module id, version, zip URL, sha256)
- `catalogue.json` - display metadata and changelogs
- `modules/*.zip` - Contract V4 modules (`module.json` + `index.js`)
- `SHA256SUMS` - checksums for every zip
- `assets/module-icons/` - icons for the modules
- `scripts/build_repository.mjs` - rebuilds the three index files above
- `check.cjs`, `flow.cjs` - test harnesses (`node check.cjs <name>`,
  `node flow.cjs <name> "<query>"`; the harness reads `mods/<name>/index.js`)


## Schema

`repository.json` and `catalogue.json` carry `contractVersion: "V4"` and
`minAppVersion`. Each module entry carries `status` (`healthy`/`degraded`/
`offline`), `lastChecked` (unix ms) and `notes` (short note on known
problems such as DRM, region block, unstable chains). Existing fields are
kept so the current app still reads them.

## Signing (optional)

Set `MODULE_REPOSITORY_SIGNING_JWK` to a JWK JSON string (GitHub secret or
env var) to sign `repository.json`. Unsigned local builds still work and
print a clear warning:

```
MODULE_REPOSITORY_SIGNING_JWK not set; writing unsigned repository.json
```

## Rebuild

```
node scripts/build_repository.mjs
node scripts/validate_zips.mjs
node check.cjs <module>
```

## Notes

- Releases are not signed. Vesper Player accepts modules without a `signature`
  field when the zip sha256 is present and correct.
- Rebuild after changing zips: `node scripts/build_repository.mjs`.
