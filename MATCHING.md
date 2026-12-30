# Title matching and stability release

Merged from branch `fix/title-matching-and-stability` (commit `fa9d076`) into `main`.
Previous `main` fixes stay in place: Tubi Home sections, honest "Provider is busy, try again."
messages, animeworld stream fix, yastream Asian-drama name, moviedb type tags.

Test commands:

- `node scripts/validate_zips.mjs` — Validation OK
- `node --test tests/search_rank.test.mjs` — 34 passed, 0 failed
- `node check.cjs <module>` for every module — all 25 load without errors

| Module | Old version | New version | What changed | Live test result |
| --- | --- | --- | --- | --- |
| alpha-movies | 0.2.0-beta.5 | 0.2.0-beta.6 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking; kept provider retry and busy message. | Pass: search OK (3), home OK (3 sections). |
| anikoto-v4 | 5.0.6-beta.4 | 5.0.6-beta.5 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: search OK (60), home OK (4 sections). |
| anime-sama-v1 | 1.1.4 | 1.1.5 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: search OK (16), home OK (3 sections). |
| animeav1-v1 | 1.3.0-beta.9 | 1.3.0-beta.10 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: search OK (20), home OK (4 sections). |
| animeheaven-v2-1 | 4.1.1-beta.1 | 4.1.1-beta.2 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: search OK (4), home OK (3 sections). |
| animeworld-v1 | 1.0.0-beta.2 | 1.0.0-beta.3 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking; kept stream fix. | Pass: search OK (24), home OK (4 sections). |
| dw-live-v1 | 0.1.0-beta.4 | 0.1.0-beta.5 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: loads; search OK (0 results for "one piece"); no discoveryHome function. |
| documentaryarea-v1 | 1.0.0-beta.2 | 1.0.0-beta.3 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: search OK (1), home OK (10 sections). |
| dramacool-v1 | 1.0.5-beta.1 | 1.0.5-beta.2 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: search OK (7), home OK (3 sections). |
| dramafun-v3 | 4.0.2 | 4.0.3 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: search OK (1), home OK (2 sections). |
| justanime-v1 | 1.0.2 | 1.0.3 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: search OK (24), home OK (4 sections). |
| meowtv-v1 | 1.1.3 | 1.1.4 | Removed destructive title filter and poster fallback; search ranks and keeps all rows; Unicode-safe normalization; TMDB identity kept on cards. | Pass: search OK (20), home OK (5 sections). |
| moviedb-wiki-v1 | 0.1.0-beta.27 | 0.1.0-beta.28 | Rebased on upstream; removed destructive title filter and poster fallback; kept type/mediaType tags and TMDB href identity; non-destructive Unicode-safe ranking. | Pass: search OK (20), home OK (2 sections). |
| moviezz-v1 | 1.2.3 | 1.2.4 | Removed destructive title filter and poster fallback; search ranks and keeps all rows; Unicode-safe normalization; TMDB identity kept on cards. | Pass: search OK (20), home OK (5 sections). |
| movy-v1 | 0.1.0-beta.8 | 0.1.0-beta.10 | Updated to upstream 0.1.0-beta.9; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: search OK (20), home OK (5 sections). |
| plaviohd-v1 | 1.2.1 | 1.2.2 | Removed destructive title filter and poster fallback; search ranks and keeps all rows; Unicode-safe normalization; kept honest busy message; TMDB identity kept on cards. | Pass: search OK (20), home OK (5 sections). |
| public-sports-live-v1 | 0.1.0-beta.5 | 0.1.0-beta.6 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: loads; search OK (0 results for "one piece"); no discoveryHome function. |
| public-tv-live-v1 | 0.1.0-beta.5 | 0.1.0-beta.6 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: loads; search OK (0 results for "one piece"); no discoveryHome function. |
| raptor-v1 | 1.2.2 | 1.2.3 | Removed destructive title filter and poster fallback; search ranks and keeps all rows; Unicode-safe normalization; kept honest busy message; TMDB identity kept on cards. | Pass: search OK (20), home OK (5 sections). |
| shahiid-v1 | 2.1.3-beta.5 | 2.1.3-beta.6 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: search OK (21), home OK (4 sections). |
| toontales-v1 | 4.0.0-beta.1 | 4.0.0-beta.2 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: loads; search OK (0 results for "one piece", cartoon catalogue); home OK (9 sections). |
| tubi-v1 | 1.2.1 | 1.2.2 | Removed destructive title filter, year-deleting filter and poster fallback; search ranks and keeps all rows; Unicode-safe normalization; kept Home sections. | Pass: search OK (40), home OK (8 sections). |
| world-tv-live-v1 | 0.1.0-beta.5 | 0.1.0-beta.6 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking. | Pass: loads; search OK (0 results for "one piece"); no discoveryHome function. |
| xstream-v1 | 1.3.5-beta.6 | 1.3.5-beta.8 | Updated to upstream 1.3.5-beta.7; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking; TMDB id kept on cards. | Pass: search OK (20), home OK (6 sections). |
| yastream-v1 | 1.0.0 | 1.0.1 | Rebased on upstream; removed destructive title filter and poster fallback; non-destructive Unicode-safe ranking; kept Asian-drama-only name and description. | Pass: loads; search OK (0 results for "one piece", Asian-drama catalogue); home OK (3 sections). |

## Notes

- The shared ranker (`shared/search_rank.js`) ranks results and never deletes them.
- Posters and backdrops come only from the same TMDB id.
- No module uses the old destructive title matcher or the poster fallback.
- Licence note for Synthetiq-derived code stays in `README.md` and `COMPARISON.md`.
