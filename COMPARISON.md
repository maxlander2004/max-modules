# Module comparison: max-modules vs Synthetiq-Modules

For each shipped module, the original Synthetiq module it came from and whether ours now uses the same system.

| Our module | Original Synthetiq module | Same system? | Notes |
|---|---|---|---|
| Alpha Movies 2160p | Alpha-Movies-0.2.0-beta.5 | Yes (rewritten) | Adopted Synthetiq index.js; quality suffix kept |
| Anikoto 1080p | AniKoto-5.0.6-beta.4 | Yes (rewritten) | Adopted Synthetiq index.js |
| AnimeAV1 720p | AnimeAV1-1.3.0-beta.9 | Yes (rewritten) | Adopted Synthetiq index.js |
| AnimeHeaven 720p | AnimeHeaven-4.1.1-beta.1 | Yes (rewritten) | Adopted Synthetiq index.js |
| Anime-Sama 1080p | Anime-Sama-1.1.4 | Yes (rewritten) | Adopted Synthetiq index.js |
| AnimeWorld 480p | AnimeWorld-1.0.0-beta.2 | Yes (rewritten) | Adopted Synthetiq index.js |
| DocumentaryArea 720p | DocumentaryArea-1.0.0-beta.2 | Yes (rewritten) | Adopted Synthetiq index.js |
| DramaCool 1080p | DramaCool-1.0.5-beta.1 | Yes (rewritten) | Adopted Synthetiq index.js |
| DramaFun 480p | DramaFun-4.0.2 | Yes (rewritten) | Adopted Synthetiq index.js |
| DW Live | DW-Live-0.1.0-beta.4 | Yes (rewritten) | Live TV, name unchanged |
| JustAnime 1080p | JustAnime-1.0.2 | Yes (rewritten) | Adopted Synthetiq index.js |
| MovieDB 2160p | MovieDB-0.1.0-beta.27 | Yes (rewritten) | Adopted Synthetiq index.js |
| Moviezz 2160p | none (no Synthetiq original) | Kept ours + matcher/guards | No original in Synthetiq-Modules |
| Movy 1080p | Movy-0.1.0-beta.8 | Yes (rewritten) | Adopted Synthetiq index.js |
| MeowTV 720p | none (no Synthetiq original) | Kept ours + matcher/guards | No original in Synthetiq-Modules |
| PlavioHD 2160p | none (no Synthetiq original) | Kept ours + matcher/guards | No original in Synthetiq-Modules |
| Public Sports Live | Public-Sports-Live-0.1.0-beta.5 | Yes (rewritten) | Live TV, name unchanged |
| Public TV Live | Public-TV-Live-0.1.0-beta.5 | Yes (rewritten) | Live TV, name unchanged |
| Raptor 2160p | none (no Synthetiq original) | Kept ours + matcher/guards | No original in Synthetiq-Modules |
| Shahiid Anime 480p | Shahiid-2.1.3-beta.5 | Yes (rewritten) | Adopted Synthetiq index.js |
| ToonTales 480p | ToonTales-4.0.0-beta.1 | Yes (rewritten) | Adopted Synthetiq index.js |
| Tubi 1080p | none (no Synthetiq original) | Kept ours + matcher/guards | No original in Synthetiq-Modules |
| World TV Live | World-TV-Live-0.1.0-beta.5 | Yes (rewritten) | Live TV, name unchanged |
| X-Stream 1080p | X-Stream-1.3.5-beta.6 | Yes (rewritten) | Adopted Synthetiq index.js |
| Yastream 480p | YASTREAM-1.0.0 | Yes (rewritten) | Adopted Synthetiq index.js |

## System comparison

Synthetiq modules (CloudStream-style) expose `searchResults`, `discoveryHome`, `extractDetails`, `extractEpisodes`, `extractStreamUrl`. Our modules use the same contract. Ours previously differed by using results[0] fallback and weaker title checks. Rewritten modules now follow Synthetiq's search -> item id -> loadLinks/episode resolution, with required headers.

Shared title matcher: `shared/title_matcher.js` (also injected into every module as `__titleMatch`/`__normTitle`). Order: exact external id wins; media type must match; release year within one year (unless remake); then title similarity. Titles normalised (lowercase, drop punctuation and leading articles) but format tags (animated vs live-action) are kept. Rejects gross runtime mismatch. Never falls back to results[0]; returns nothing with a clear reason.

Stream guards: headers (Referer/Origin/User-Agent) carried; per-request timeout, bounded retries with backoff on 429/5xx, cooldown, short errors for DRM/region/dead route; resolved URL/manifest checked for HTML error pages, Cloudflare challenges, empty playlists.
