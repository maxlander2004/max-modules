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

## Notes

- Releases are not signed. Vesper Player accepts modules without a `signature`
  field when the zip sha256 is present and correct.
- This repository ships five modules: `Plex Free`, `MeowTV`, `Cinejoy`, `1Waves`, and `Bingr`.
- `Plex Free` streams from Plex's own public free on-demand API and keeps
  the site attribution in `index.js`. It mints a fresh anonymous token on every
  call, lists every season and episode, keeps audio on the `Auto` stream, and
  reports DRM-protected and region-blocked titles with a short message.
- `MeowTV` streams from the meowtv.ru stream API with a single-use ticket and
  enc-dec.app decrypt; TMDB catalogue. Verified end to end.
- `Cinejoy` streams from cinejoy.pk via wing.st and enc-dec.app into HLS on
  lightspeed.st (qualities 360p/720p/1080p/2160p, English audio, subtitles).
- `1Waves` streams from 1waves.gd via api.wecollege.net and enc-dec.app into
  HLS on moon.goldenkite.top.
- `Bingr` streams from bingr.st via the rousav.tech HLS endpoint (qualities
  1080p/720p/480p, audio English + Hindi, subtitles English). Segments live on
  simp.rousav.tech with fake extensions (.png/.js) but real media bytes.
- Rebuild after changing zips: `node scripts/build_repository.mjs`.
