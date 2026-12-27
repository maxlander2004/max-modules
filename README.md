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

## Modules

- `Plex Free` 1.0.0 - the Plex free on-demand library, read with an anonymous
token. Written for this repository. It plays the HLS master (Auto), because
Plex keeps audio in a separate rendition, and lists the master variants with
their real resolution and bandwidth (720p, 540p, 360p, 270p). Titles that need
a Widevine licence return a short message instead of playing.
- `MeowTV` 1.0.0 - movies and TV from the meowtv.ru stream API with a
single-use ticket, decrypted through enc-dec.app, with TMDB for search and
catalog. One 720p HLS quality per title. The signed video link lasts about 2
hours; the module asks for a new link on every play.

The owner dropped the other 15 modules. Old zips stay in the git history.
The MeowTV icon is pinned to an older commit because its file was deleted
from the tip; the link still works.

## Notes

- Releases are not signed. Vesper Player accepts modules without a `signature`
  field when the zip sha256 is present and correct.
- Rebuild after changing zips: `node scripts/build_repository.mjs`.
