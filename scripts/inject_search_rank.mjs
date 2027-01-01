// Adds the shared non-destructive search ranker to each mods/<name>/index.js.
// It wraps searchResults to rank and fill fields only. It never filters and
// never fetches posters. Safe to run more than once.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const helper = fs.readFileSync(path.join(root, 'shared', 'search_rank.js'), 'utf8')
  .replace(/^\s*if \(typeof module.*$/m, '');
const marker = '/* max-modules search rank (non-destructive) */';
const wrapper = `\n${marker}\n(function () {\n${helper}\n  try {\n    var __api = globalThis.__searchRank;\n    var __orig = globalThis.searchResults;\n    if (typeof __orig === 'function') {\n      globalThis.searchResults = async function (q) {\n        var r = await __orig.apply(this, arguments);\n        return __api ? __api.rankResults(r, q) : r;\n      };\n      if (typeof module !== 'undefined' && module.exports && module.exports.searchResults === __orig) {\n        module.exports.searchResults = globalThis.searchResults;\n      }\n    }\n  } catch (_) {}\n})();\n`;

const SHIPPED = [
  'alphamovies', 'anikoto', 'animesama', 'animeav1', 'animeheaven', 'animeworld',
  'dwlive', 'documentaryarea', 'dramacool', 'dramafun', 'justanime', 'meowtv',
  'moviedb', 'moviezz', 'movy', 'plaviohd', 'publicsports', 'publictv', 'raptor',
  'shahiid', 'toontales', 'castle', 'tubi', 'worldtv', 'xstream', 'yastream',
  'netflixmirror', 'primemirror', 'disneymirror',
];
const modsDir = path.join(root, 'mods');
let count = 0;
for (const dir of SHIPPED) {
  const file = path.join(modsDir, dir, 'index.js');
  if (!fs.existsSync(file)) continue;
  let src = fs.readFileSync(file, 'utf8');
  // Remove an older copy of this non-destructive wrapper.
  const start = src.indexOf(`\n${marker}`);
  if (start >= 0) src = src.slice(0, start);
  fs.writeFileSync(file, src.replace(/\s*$/, '') + '\n' + wrapper);
  count += 1;
}
console.log(`Injected search rank wrapper into ${count} modules`);
