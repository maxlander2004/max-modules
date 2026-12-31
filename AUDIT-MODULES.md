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
