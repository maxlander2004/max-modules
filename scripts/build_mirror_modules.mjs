// Builds mods/<name>/index.js for the three NetMirror modules from
// shared/netmirror.js. Run after editing the engine, then run
// scripts/inject_search_rank.mjs, zip, and scripts/build_repository.mjs.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const engine = fs.readFileSync(path.join(root, 'shared', 'netmirror.js'), 'utf8');

const MODULES = [
  {
    dir: 'netflixmirror',
    prefix: '',
    ott: 'nf',
    service: 'Netflix',
    provider: 'netflixmirror',
    tag: 'NetflixMirror',
    label: 'Netflix Mirror 480p-1080p',
  },
  {
    dir: 'primemirror',
    prefix: 'pv',
    ott: 'pv',
    service: 'Prime Video',
    provider: 'primemirror',
    tag: 'PrimeMirror',
    label: 'Prime Mirror 480p-1080p',
  },
  {
    dir: 'disneymirror',
    prefix: 'hs',
    ott: 'dp',
    service: 'Disney+',
    provider: 'disneymirror',
    tag: 'DisneyMirror',
    label: 'Disney Mirror 480p-1080p',
  },
];

for (const m of MODULES) {
  const mjPath = path.join(root, 'mods', m.dir, 'module.json');
  if (!fs.existsSync(mjPath)) {
    console.log(`skip ${m.dir}: no module.json`);
    continue;
  }
  const cfg = JSON.stringify({
    prefix: m.prefix,
    ott: m.ott,
    service: m.service,
    provider: m.provider,
    tag: m.tag,
  });
  const body = `/*
 * ${m.label} - movies and series from the NetMirror mobile API.
 * Engine ported from Zenda-Cross/vega-providers netMirrorCommon.ts.
 * Cloudflare clearance uses window.solveSite (hidden WebView bridge) when present.
 * Built from shared/netmirror.js by scripts/build_mirror_modules.mjs.
 */
(function () {
  'use strict';
${engine}
  var api = globalThis.__netMirror(${cfg});
  globalThis.searchResults = api.searchResults;
  globalThis.extractDetails = api.extractDetails;
  globalThis.extractEpisodes = api.extractEpisodes;
  globalThis.extractStreamUrl = api.extractStreamUrl;
  globalThis.discoveryHome = api.discoveryHome;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
`;
  fs.writeFileSync(path.join(root, 'mods', m.dir, 'index.js'), body);
  console.log(`wrote mods/${m.dir}/index.js`);
}
