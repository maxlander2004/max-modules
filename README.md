# Max Modules

Module repository for Vesper Player.

## Add this repository

Add this repository as a module source in Vesper Player:

https://github.com/maxlander2004/max-modules

The app reads `repository.json` from the `main` branch
(`https://raw.githubusercontent.com/maxlander2004/max-modules/main/repository.json`),
then downloads each module zip from `modules/` and checks it against the
`sha256` in `repository.json` and `SHA256SUMS`.

## Contents

- `repository.json` - release list (module id, version, zip URL, sha256)
- `catalogue.json` - display metadata and changelogs
- `modules/*.zip` - Contract V4 modules (`module.json` + `index.js`)
- `SHA256SUMS` - checksums for every zip
- `scripts/build_repository.mjs` - rebuilds the three index files above
- `check.cjs`, `flow.cjs` - test harnesses (`node check.cjs <name>`,
  `node flow.cjs <name> "<query>"`; the harness reads `mods/<name>/index.js`)

## Notes

- Releases are not signed. Vesper Player accepts modules without a `signature`
  field when the zip sha256 is present and correct.
- Module code is reused unchanged from the `kas021/Synthetiq-Modules`
  catalogue, with the original attribution and comments kept in each file.
- Rebuild after changing zips: `node scripts/build_repository.mjs`.
