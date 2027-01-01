# Live audit of published modules

Live run from the sandbox against every module in repository.json (27 modules), using each module own catalogue or a real title from its search. Headers and Referer come from module.json streamHeaders and the stream entry, like the app sends them.

| module | title tested | search | meta | episodes | stream | content type | size | download link (quality, size) | result |
|---|---|---|---|---|---|---|---|---|---|
| Alpha Movies 2160p (`alphamovies`) | Scene / Scenes from a Mall (1991) | 3 items | ok movie 1991 | ok 1 | error | - | - | - | **FAIL** stream error (Provider is busy, try again.) |
| Anikoto 1080p (`anikoto`) | Urban Miracle Doctor / Urban Miracle Doctor | 41 items | ok | ok 234 | 3 entries | application/vnd.apple.mpegurl | - | [hls sub 1080p](https://fetch1.nexabloom.top/anime/dac93510ac39e8de79609f5f0792c1f9/cf2f467b8a8a9c88f1c320758ca851b7/index-f1.m3u8) status 200 | **PASS** |
| AnimeAV1 720p (`animeav1`) | Battle Spirits [Re]: Zekkai no Kuu / Battle Spirits [Re]: Zekkai no Kuu | 20 items | ok | ok 12 | 2 entries | application/vnd.apple.mpegurl | - | [direct ](function link() { [native code] }) status 0 | **PASS** |
| AnimeHeaven 720p (`animeheaven`) | Black Clover 2nd Season / Black Clover 2nd Season | 1 items | ok | ok 13 | 2 entries | video/mp4 | 329.5 MB | [direct ](function link() { [native code] }) status 0 | **PASS** |
| Anime-Sama 1080p (`animesama`) | The Reincarnated Elf Left On A Journey To Master His Magic And With His Extra Lifespan Became A Living Legend / The Reincarnated Elf Left On A Journey To Master His Magic And With His Extra Lifespan Became A Living Legend | 1 items | ok | ok 1 | 4 entries | application/vnd.apple.mpegurl | - | [direct ](function link() { [native code] }) status 0 | **PASS** |
| AnimeWorld 480p (`animeworld`) | One Piece / One Piece | 24 items | ok | ok 1180 | 2 entries | - | - | [direct ](function link() { [native code] }) status 0 | **FAIL** probe HTTP 0 |
| Castle TV 480p-720p (`castle`) | King / King | 20 items | ok movie 2026 | ok 1 | 1 entries | application/vnd.apple.mpegurl | - | [hls 1080p](https://img1.hscow.com/hls_mps/a59c0e499dba4c8dcd0b16af89113fefbc70ee9e/480/index_preview_287.m3u8?Expires=1798691647&KeyName=Signature&Signature=Ki79) status 200 | **PASS** |
| DocumentaryArea 720p (`documentaryarea`) | The Model Trap: Exposing Jeffrey Epstein Network / The Model Trap: Exposing Jeffrey Epstein Network | 1 items | ok movie | ok 1 | 2 entries | - | - | [direct ](function link() { [native code] }) status 0 | **FAIL** probe HTTP 0 |
| DramaCool 1080p (`dramacool`) | Beyond Time’s Gaze Episode 28 / Beyond Time’s Gaze (2026) Episode 28 | 0 items | ok | ok 24 | 1 entries | image/jpeg | - | [hls 1080](https://hls.vidbasic.top/968c0d1a-65e6-aa1a-4165-22e7e6b2bdc3/index.m3u8) status 200 | **PASS** |
| DramaFun 480p (`dramafun`) | Continuum /  | error | - | - | - | - | - | - | **FAIL** no catalogue/search item |
| DW Live (`dwlive`) | Continuum /  | 0 items | - | - | - | - | - | - | **FAIL** no catalogue/search item |
| JustAnime 1080p (`justanime`) | ONE PIECE / ONE PIECE | 24 items | ok  1999 | ok 1180 | ok | application/vnd.apple.mpegurl | - | [hls auto](https://fetch1.nexabloom.top/anime/f899139df5e1059396431415e770c6dd/61b87186ab260d05003427e16ccf5657/master.m3u8?token=MTgwMTAyOTM2MXxmODk5MTM5ZGY1ZTE) status 200 | **PASS** |
| MeowTV 720p (`meowtv`) | Avatar / Avatar (2009) | 19 items | ok movie 2009 | ok 1 | 1 entries | application/vnd.apple.mpegurl | - | [hls 720p](https://img1.hscow.com/hls_mps/112a7b8f77ea0bfe5df6012324e2e94f/720/index_287.m3u8?Expires=1798692182&KeyName=Signature&Signature=8aR1HTS2goUVOa10MrAW) status 200 | **PASS** |
| MovieDB 2160p (`moviedb`) | Continuum / Continuum | 20 items | ok  2012 | ok 42 | 1 entries | application/vnd.apple.mpegurl | - | [hls Auto](https://sun1.warmsquare.top/b3f8c21a/ma9yIsUHLd1oEUKmveBRD5a05Aukh74-pZamIXxAGLuYyNwaVxh-QeiIQVYHn_7lCZ75pjEmNVvKrEgmspyeq88xpIuDeHNTzaChXP2CKr-XEeacn) status 200 | **PASS** |
| Moviezz 2160p (`moviezz`) | Avatar / Avatar (2009) | 19 items | ok movie 2009 | ok 1 | 9 entries | text/html; charset=UTF-8 | 3742 B | [direct 2160p](https://hubcloud.mov/drive/zd/znUWPAXuzeaA0bWDohN5fxqAsM16maZlWgvd_JmbFZVy4H4HU2a553hSQ5PT) status 200, 60210000000 | **PASS** |
| Movy 1080p (`movy`) | Harry Potter / Harry Potter (2026) | 19 items | ok tv 2026 | ok 2 | 2 entries | application/vnd.apple.mpegurl | - | [hls 1080p](https://moon.goldenkite.top/vd/OXdhLTVQcW5xazRVZFJaOFpFSzhkdzpVaERTRDFMQ05IUFl6RDQ1cTNwT0xvS1E4cmNvUzUyNUhuRlpSSHU3Vml3/index-s1080p-v1-a1.m3u8?s=s1.1) status 200 | **PASS** |
| PlavioHD 2160p (`plaviohd`) | Harry Potter / Harry Potter (2026) | 19 items | ok tv 2026 | ok 8 | error | - | - | - | **FAIL** stream error (Provider is busy, try again.) |
| Public Sports Live (`publicsports`) | Continuum /  | 0 items | - | - | - | - | - | - | **FAIL** no catalogue/search item |
| Public TV Live (`publictv`) | Continuum /  | 0 items | - | - | - | - | - | - | **FAIL** no catalogue/search item |
| Raptor 2160p (`raptor`) | Harry Potter / Harry Potter (2026) | 19 items | ok tv 2026 | ok 8 | 2 entries | application/vnd.apple.mpegurl | - | [direct 1080p](https://lazurs.cfd/x/AePvOwQt5RoEQwVvfPP-rYdVZ8eMeR0FhjfJz2FVbAznYH-0YYhscPlnejI_vT5CW0KjKUbQLq60dBFfneAwH6YJunVcBJcxoFhnkRlkR8mkTpiVtABKsudbAcc-hzGde) status 200 | **PASS** |
| RareAnimes 480p-1080p (`rareanimes`) | Naruto / Naruto Shippuden Season 19 – Episodes Hindi Dubbed Download HD | 36 items | ok tv | ok 20 | 3 entries | video/matroska | 222.8 MB | [Pixeldrain Hindi 480p-1080p](https://pixeldrain.dev/api/file/QSruybqM?download) status 200, 222.8 MB | **PASS** |
| Shahiid Anime 480p (`shahiid`) | Isekai Tensei Soudouki مترجم / Isekai Tensei Soudouki مترجم | 2 items | ok | ok 0 | error | - | - | - | **FAIL** stream error (Shahiid: no playable stream could be extracted for /series/isekai-tensei-soudouki/ — every server on this episode failed validation) |
| ToonTales 480p (`toontales`) | Peppa Pig / Sheep Ahoy | 0 items | ok Short | ok 1 | 2 entries | - | - | [direct ](function link() { [native code] }) status 0 | **FAIL** probe HTTP 0 |
| Tubi 1080p (`tubi`) | A Working Man / A Working Man (2025) | 40 items | ok movie 2025 | ok 1 | 5 entries | application/x-mpegURL | - | [hls 536p · 1819 kbps · H.264](https://nc-fa.tubi.video/6454502c-aab4-4f9b-a6ea-98a55562d63a/3lkvcjeh.m3u8?token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjZG5fcHJlZml4IjoiaHR0cHM6Ly9) status 200 | **PASS** |
| World TV Live (`worldtv`) | Continuum /  | 0 items | - | - | - | - | - | - | **FAIL** no catalogue/search item |
| X-Stream 1080p (`xstream`) | Continuum / Continuum | 20 items | ok tv 2012 | ok 42 | 1 entries | application/vnd.apple.mpegurl | - | [hls Auto](https://sun1.warmsquare.top/b3f8c21a/ma9yIsUHLd1oEUKmveBRD5a05Aukh74-pZamIXxAGLuYyNwaVxh-QeiIQVYHn_7lCZ75pjEmNVvKrEgmspyeq88xpIuDeHNTzaChXP2CKr-XEeacn) status 200 | **PASS** |
| Yastream (Asian Drama) (`yastream`) | Park Hanhoo's Manager / Park Hanhoo's Manager (2026) | 1 items | ok series 2026 | ok 3 | 1 entries | application/vnd.apple.mpegurl | - | [hls Auto](https://hls08.cdnvideo11.shop/hls08/14246/Ep1.v143_index.m3u8) status 200 | **PASS** |

Notes:
- PASS means search returned rows, details resolved, the stream answered HTTP 200/206 with real content, and the first download candidate was probed with the module headers.
- The audit uses the home catalogue first. Live TV modules (publicsports, publictv, worldtv) have no home catalogue or search rows, so they show as FAIL with no catalogue item here.
- alphamovies and plaviohd answered with the module own busy message from this cloud IP.
- animeworld, documentaryarea and toontales returned stream URLs that did not answer from the sandbox (HTTP 0).
- shahiid and dramafun returned no playable stream for the picked title. dwlive had no catalogue or search rows.
- moviezz stream URL answered 200 but with text/html content type, not video; treat as suspect.


## Final live audit - 2027-01-01

Harness: `audit/live-audit.mjs`. Full results: `audit/live-audit-results.json` and `audit/live-audit-results.log`. Before results: `audit/live-audit-before.json` and `audit/live-audit-before.log`.

All published modules were tested for search result, details, episodes, resolved stream, first video bytes over HTTP with module headers, range support and full size. Working streams answer in about 0.9 to 21 seconds. 23 modules stay published and 4 are unpublished with a reason below.

| module | title tested | stream probes ok/total | fallback hosts ok/tested | action | what was wrong and how fixed |
|---|---|---|---|---|---|
| anikoto-v4 | One Piece | 1/2 | 0/1 | kept, v5.0.6-beta.6 | Home first title uses a dead 403 playlist. One Piece plays with real HLS bytes and full size. Version 5.0.6-beta.6. |
| anime-sama-v1 | The Reincarnated Elf Left On A Journey To Master His Magic And With His Extra Lifespan Became A Living Legend | 1/1 | 0/0 | kept, v1.1.6 | Stream plays from prx-fr-t-2.vmptp.online. Version 1.1.6. |
| animeav1-v1 | Battle Spirits [Re]: Zekkai no Kuu | 1/2 | 0/1 | kept, v1.3.0-beta.11 | Primary host plays. Alternate player.zilla-networks.com returns HTML segment, not video. Version 1.3.0-beta.11. |
| animeheaven-v2-1 | Black Clover 2nd Season | 3/3 | 2/2 | kept, v4.1.1-beta.3 | Three animeheaven hosts play, two alternates worked. Version 4.1.1-beta.3. |
| animeworld-v1 | Aoki Denshou Welsh & Shedar | 1/1 | 0/0 | kept, v1.0.0-beta.4 | Stream plays from srv16-suisen.sweetpixel.org. Version 1.0.0-beta.4. |
| dw-live-v1 | DW English | 1/1 | 0/0 | kept, v0.1.0-beta.6 | Live channel plays from dwamdstream102.akamaized.net. Version 0.1.0-beta.6. |
| documentaryarea-v1 | The Model Trap: Exposing Jeffrey Epstein Network | 1/1 | 0/0 | kept, v1.0.0-beta.4 | Direct MP4 plays with range support. Version 1.0.0-beta.4. |
| dramacool-v1 | Family Register (2026) Episode 113 | 1/1 | 0/0 | kept, v1.0.5-beta.4 | Search now strips an episode suffix and year, so Family Register (2026) Episode 113 finds the show. Stream plays from kisskh.megaplay.su. Version 1.0.5-beta.4. |
| dramafun-v3 | El Señor De Los Cielos 9 | 2/2 | 1/1 | kept, v4.0.4 | Search sent a short UA and got 403. Full browser UA now works. Two hosts play, alternate tested. Version 4.0.4. |
| meowtv-v1 | Avatar (2009); A Working Man (2025); Continuum (2012) | 2/4 | 0/1 | kept, v1.1.6 | Old ticket/enc-dec path was dead. Now uses per-source stream API, fresh single-use ticket, pure-JS asset loader and wasm decryptor, Acme multi-stream list and multi-source retries. Avatar (2009) and A Working Man (2025) play from cdn2.ngcloud.app. Continuum (2012) S1E1: site peak source resolves but planetaryodyssey.xyz returns a 72-byte webp placeholder for every segment from this cloud IP, even in a real browser, so no working video byte was seen. Version 1.1.6. |
| moviedb-wiki-v1 | Avengers: Doomsday | 1/2 | 0/1 | kept, v0.1.0-beta.31 | Search ranking year fix. moon.goldenkite.top plays. Alternate sun2.warmsquare.top returns PNG segments, not video. Version 0.1.0-beta.31. |
| moviezz-v1 | Harry Potter (2026) | 1/2 | 0/1 | kept, v1.2.5 | Harry Potter (2026) plays from pixeldrain.dev with 7.4 GB full size and range. Alternate gofile.io is an HTML page. Version 1.2.5. |
| movy-v1 | Avengers: Doomsday (2026) | 2/3 | 1/2 | kept, v0.1.0-beta.12 | moon.goldenkite.top and sun1.warmsquare.top play. Alternate sun2.warmsquare.top returns PNG segments. Version 0.1.0-beta.12. |
| plaviohd-v1 | Avengers: Doomsday (2026) | 1/3 | 0/2 | kept, v1.2.4 | hd.plavio.site plays. Alternate pixeldrain hosts answer 451/403 from this IP. Version 1.2.4. |
| public-sports-live-v1 | FIFA+ Women | 1/1 | 0/0 | kept, v0.1.0-beta.7 | Live stream plays from cffda8ff.wurl.com. Version 0.1.0-beta.7. |
| public-tv-live-v1 | M Sports | 1/1 | 0/0 | kept, v0.1.0-beta.7 | Live stream plays from cdn.rabta.stream. Version 0.1.0-beta.7. |
| rareanimes-v1 | Naruto | 1/2 | 0/1 | kept, v1.0.0 | Naruto plays from pixeldrain.dev. Alternate workers.dev returns 403 from this IP. Version 1.0.0. |
| shahiid-v1 | أونا Xing Men مترجمة | 2/2 | 1/1 | kept, v2.1.3-beta.7 | Two hosts play, alternate tested. Version 2.1.3-beta.7. |
| toontales-v1 | Sheep Ahoy | 1/1 | 0/0 | kept, v4.0.0-beta.3 | Sheep Ahoy Short plays with range and full size. Harness was wrongly failing Short items on the 50 MB rule, now fixed. Version 4.0.0-beta.3. |
| tubi-v1 | A Working Man (2025) | 1/1 | 0/0 | kept, v1.2.3 | A Working Man (2025) plays from nc-aka.tubi.video. Version 1.2.3. |
| world-tv-live-v1 | BBC News UK HD | 1/1 | 0/0 | kept, v0.1.0-beta.7 | Live stream plays from n-5-1.eu.cdn-redge.media. Version 0.1.0-beta.7. |
| xstream-v1 | Avengers: Doomsday | 2/3 | 1/2 | kept, v1.3.5-beta.11 | moon.goldenkite.top and sun1.warmsquare.top play. Alternate sun2.warmsquare.top returns PNG segments. Version 1.3.5-beta.11. |
| yastream-v1 | Park Hanhoo's Manager (2026) | 1/1 | 0/0 | kept, v1.0.2 | Stream plays from hls08.cdnvideo11.shop. Version 1.0.2. |

### Unpublished modules

Folders stay in `mods/`. They are removed from `repository.json`.

| module | removed version | reason |
|---|---|---|
| alpha-movies | 0.2.0-beta.6 | All stream providers are blocked or dead: vidrock.net asks Cloudflare challenge 403, api.wecollege.net seed says 403 forbidden, moviesapi.to does not resolve. Search also returns no real TMDb rows. Unpublished. |
| castletv-v1 | 1.0.0 | Castle API answers every getVideo2 call with inBlacklist true for all languages and qualities, returns no video URL. Unpublished. |
| justanime-v1 | 1.0.3 | Watch API requires a Cloudflare Turnstile pass token. Direct calls answer 403 pass_required. Unpublished. |
| raptor-v1 | 1.2.4 | Stream hosts fail: lazurs.cfd playlist has 39 fake segments (about 1.7 MB for a full movie), p2.vimeos.zip and dramiyos-cdn answer 403, Google Drive answers 429 without range. Unpublished. |

### MeowTV must-pass note

Continuum (2012) S1E1 search, details and episodes work. The site stream API answers with a Peak URL on planetaryodyssey.xyz, but every segment from that host is a 72-byte webp image for this cloud IP, in curl, Node and a real browser. Avatar (2009) and A Working Man (2025) resolve to real video bytes and pass download checks.

## Bundle 11 additions and unsupported notes
- Added mirror modules: netflix-mirror-v1, prime-mirror-v1, disney-mirror-v1 (require in-app Cloudflare clearance; not verified in cloud audit).
- Added other modules: alpha-movies, castletv-v1, fibwatch-v1, goojara-v1, internetarchive-v1, justanime-v1, plexfree-v1, raptor-v1, synthetiq-anime-v1.
- moviezz-v1: unsupported in cloud audit; the Stremio addon returns empty streams.
- shahiid-v1: unsupported in cloud audit; every server fails validation for the tested series.
- anikoto-v4: degraded; primary stream host rate-limits cloud IPs and the fallback host is not automatic yet.
- moviedb-wiki-v1: degraded; size probes are timing-sensitive on slow hosts.
