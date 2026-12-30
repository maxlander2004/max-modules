# Report: max-modules republish (Plex Free only) + Plex Free unlimited upgrade

## What is in the repository now

- Repository: `maxlander2004/max-modules`, branch `main`, public.
- Exactly one module: `Plex Free` (`plexfree-v1`, 1.0.0, contract v4).
- Remote tree contains one zip (`modules/PlexFree-1.0.0.zip`) and one icon (`assets/module-icons/plexfree.png`).
- `repository.json` / `catalogue.json` / `SHA256SUMS` all list 1 module; `signature` field absent.
- `publishedAtMs`: 1798359051484 (new, newer than the previous publish).
- `packageUrl` returns HTTP 200; sha256 of the downloaded zip matches the index and `SHA256SUMS`.
- The other 16 modules (X-Stream, Movy, MovieDB, DramaFun, DramaCool, Drama Direct, ToonTales, Anikoto, JustAnime, AnimeHeaven, Anime-Sama, AnimeAV1, Shahiid Anime, Tubi, MeowTV, Internet Archive) and their zips/icons are removed.
- README updated to state the single-module repository.

## What changed in the Plex Free module

- Token: removed the cross-call token cache. Every top-level call (`searchResults`, `extractDetails`, `extractEpisodes`, `extractStreamUrl`, `discoveryHome`, `discoveryFeed`) mints a fresh anonymous token via `POST plex.tv/api/v2/users/anonymous`. `plexGet` re-mints and retries once on HTTP 401/403. The master URL also carries the token as `?X-Plex-Token=` so playback survives hosts that drop custom headers.
- Search: uses the `discover` provider (best ranking, exact titles first), then resolves each candidate on `vod.provider.plex.tv` and keeps only resolvable titles; results are reordered by exact/prefix/contains title match before resolution. Non-Plex titles returned by discover are filtered out. Direct `plex:...` / `watch.plex.tv/...` links still resolve directly.
- Episodes: removed the 6-season cap; all seasons are fetched; children endpoints are paginated (200 per page, up to 2000). Shows that list episodes directly under the show (no season nodes) are handled. Capped at 500 episodes per show. Hell's Kitchen now returns 360 episodes across 23 seasons (was ~96 across 6).
- Discovery: hubs paginated/sliced to 20 items per section; 451/403 handled per hub without crashing.
- DRM: returns a short message `DRM-protected on Plex (Widevine). It cannot play here.` and no stream. Verified on Apocalypse Now (1979) and on sample titles (19/30 movies, 7/14 shows in the survey were DRM).
- Region: HTTP 451 and 403 produce short messages (`Plex does not offer this title in your region (HTTP 451).`, `Plex refused this request (HTTP 403). Try again on mobile data.`) instead of a crash, in token minting, search, details, episodes, stream resolve, and discovery.
- Quality: the module returns the `Auto` master stream plus a `variants` ladder with real heights and bandwidths (720p, 540p, 480p, 360p, 270p). Each variant entry carries `videoOnly: true` and its resolved `audioUrl` (from the separate audio rendition group). Subtitles parsed from the master are returned.
- Downloads: variant playlists and segments on `vod-content.plexvideos.com` need no token and return HTTP 206 with `Content-Range` and `Accept-Ranges: bytes` on `Range` requests. A fresh URL/token can be minted by re-calling `extractStreamUrl`. Verified end to end (Life, Animated master 200, segment 206 `bytes 0-99/700607`).

## Remaining limits and why

- Quality with sound in playback: Plex's master playlist contains video-only variants plus a separate audio rendition group; there is no muxed variant and no direct MP4. The app plays the master URL directly, so `Auto` (master) is the only option that keeps audio during playback. The real quality choices (720p/540p/...) are video-only and are usable in the app's download sheet, where the app resolves and muxes the audio itself. This is a Plex-side limitation, not a module bug.
- DRM: not bypassed. DRM-protected titles (Widevine/FairPlay) cannot play in this app and are reported plainly.
- Region: Plex free VOD is available in almost every country; 14 countries are hard-blocked (Bahrain, Cuba, Egypt, Iran, North Korea, Qatar, Russia, Saudi Arabia, South Africa, Sudan, Syria, Turkey, Turkmenistan, UAE) and datacenter/VPN IPs get HTTP 451. The module reports this clearly but cannot circumvent it. Individual titles may also be region-restricted.
- Search resolution cost: up to 30 metadata calls per search to filter discover results to Plex-resolvable titles. This keeps result quality high but adds latency (a few seconds) on slow networks.
- Episode cap: 500 episodes per show to stay under the app's 4 MB response limit.
- Anonymous tokens have no published expiry; legacy tokens tested valid at ~77 minutes. The module does not rely on any expiry and re-mints per call.
- No sign-in/account features: only the anonymous free catalogue; rentals/store titles return `This is a Plex rental, not a free title.`

## What could not be tested from a cloud server

- Playback in the real app (UI, quality picker, download muxing) - only the module's HTTP contract was exercised.
- Region-blocked (HTTP 451) paths - the cloud server is in the US (Oregon) and is not blocked; the 451 handling is code-reviewed and unit-reachable via mocked responses but not exercised against a real blocked IP.
- Token-expiry retry - anonymous tokens showed no expiry in testing (valid at ~77 minutes), so the 401/403 retry path could not be triggered with a real expired token; it is exercised by the code path and by simulating with bad tokens.
- DRM playback rejection in the player - only the module's `drm_protected` error message was verified.
- Subtitle rendering in the player.

## What is needed from the owner

- Save the `CONVEX_DEPLOY_KEY` (if a Convex deploy is desired) in Freebuff project secrets; not needed for this repository work.
- Optional: real-device smoke test of playback (Auto), download of a 720p variant with audio, and a DRM title to confirm the messages.
- Optional: if broader search recall is wanted, raise the candidate cap (currently 30 resolved-checked / 20 returned) at the cost of more latency.
- Nothing else is required; the repository is live and verified.