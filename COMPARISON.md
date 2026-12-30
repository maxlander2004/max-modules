# Module comparison: max-modules vs Synthetiq-Modules

For each shipped module, the original Synthetiq module it came from and what changed in this release.

Upstream source: https://github.com/kas021/Synthetiq-Modules (author: kas021). The upstream repository has no license file and GitHub reports no license. Permission to redistribute its code has not been given; keep this in mind before public distribution.

| Our module | Original Synthetiq module | Base | Notes |
|---|---|---|---|
| Alpha Movies 2160p | Alpha-Movies-0.2.0-beta.5 | Upstream | Rebased on upstream; kept provider retry and busy message. |
| Anikoto 1080p | AniKoto-5.0.6-beta.4 | Upstream | Rebased on upstream. |
| Anime-Sama 1080p | Anime-Sama-1.1.4 | Upstream | Rebased on upstream. |
| AnimeAV1 720p | AnimeAV1-1.3.0-beta.9 | Upstream | Rebased on upstream. |
| AnimeHeaven 720p | AnimeHeaven-4.1.1-beta.1 | Upstream | Rebased on upstream. |
| AnimeWorld 480p | AnimeWorld-1.0.0-beta.2 | Upstream | Rebased on upstream. |
| DocumentaryArea 720p | DocumentaryArea-1.0.0-beta.2 | Upstream | Rebased on upstream. |
| DramaCool 1080p | DramaCool-1.0.5-beta.1 | Upstream | Rebased on upstream. |
| DramaFun 480p | DramaFun-4.0.2 | Upstream | Rebased on upstream. |
| DW Live | DW-Live-0.1.0-beta.4 | Upstream | Rebased on upstream. Live TV, name unchanged. |
| JustAnime 1080p | JustAnime-1.0.2 | Upstream | Rebased on upstream. |
| MovieDB 2160p | MovieDB-0.1.0-beta.27 | Upstream | Rebased on upstream; kept type/mediaType tags and TMDB href identity support. |
| Movy 1080p | Movy-0.1.0-beta.9 | Upstream | Updated to newest upstream (beta.9). |
| Public Sports Live | Public-Sports-Live-0.1.0-beta.5 | Upstream | Rebased on upstream. Live TV, name unchanged. |
| Public TV Live | Public-TV-Live-0.1.0-beta.5 | Upstream | Rebased on upstream. Live TV, name unchanged. |
| Shahiid Anime 480p | Shahiid-2.1.3-beta.5 | Upstream | Rebased on upstream. |
| ToonTales 480p | ToonTales-4.0.0-beta.1 | Upstream | Rebased on upstream. |
| World TV Live | World-TV-Live-0.1.0-beta.5 | Upstream | Rebased on upstream. Live TV, name unchanged. |
| X-Stream 1080p | X-Stream-1.3.5-beta.7 | Upstream | Updated to newest upstream (beta.7); kept TMDB id on cards. |
| Yastream 480p | YASTREAM-1.0.0 | Upstream | Rebased on upstream; name and description say Asian drama only. |
| MeowTV 720p | none | Original | Removed old wrapper; search ranks and keeps all rows; TMDB id on cards. |
| Moviezz 2160p | none | Original | Removed old wrapper; search ranks and keeps all rows; TMDB id on cards. |
| PlavioHD 2160p | none | Original | Removed old wrapper; search ranks and keeps all rows; TMDB id on cards. |
| Raptor 2160p | none | Original | Removed old wrapper; search ranks and keeps all rows; TMDB id on cards. |
| Tubi 1080p | none | Original | Removed old wrapper and title/year filter; search ranks and keeps all rows. |

## What the old wrapper did (removed)

The previous shared wrapper was added to every module. It:
- filtered results with `__titleMatch` and could delete valid results;
- rejected titles with more than one extra word, so partial and long queries failed;
- stripped all characters outside `a-z` and `0-9`, so Arabic, Japanese and Cyrillic titles became empty;
- called TMDB with title text only, then fell back to the first TMDB row with a poster, which could show another title's poster;
- made one TMDB request per result that lacked a poster.

## What search does now

- The old filter and poster fallback are gone.
- `shared/search_rank.js` is added to each module as a non-destructive ranking wrapper. It never deletes results and never fetches posters.
- Normalization uses `NFKD` and keeps `\p{L}` and `\p{N}`.
- Rank order: exact TMDB/IMDb id, exact title or alternative title, prefix, contains, then the source order.
- A year in the query is only a tie-breaker inside the same rank.
- Missing `type`, `year` and `tmdbId` are filled from fields already on the item or from its href. No image is borrowed from another title.
- `pickBestCandidate` can choose a result for an identity (TMDB id, type, year within 1, animation status) and returns null when nothing passes. It never falls back to the first row.

## What is still not checked automatically

- Most modules do not expose a separate "open by text search" step. They open the site href or TMDB id returned by search, so no extra title matching runs at open time.
- Non-TMDB modules do not get a TMDB id when their source does not provide one. Their card keeps `type` and `year` from the source where present.
- `COMPARISON.md` earlier claimed year, type and ID checks that the code did not perform. That claim is removed.
