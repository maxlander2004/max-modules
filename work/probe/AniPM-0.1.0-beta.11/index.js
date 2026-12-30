'use strict';
/*
 * AniPM (ani.pm) — Synthetiq Player module
 *
 * 100% ani.pm-native pipeline (no third-party scraping):
 *
 *  Catalogue / metadata (ani.pm API — reachable from every client):
 *    GET /api/anime/home-bootstrap                          -> { hero[], trending[], top[], latest[] }
 *    GET /api/anime/search?q=<query>                        -> { items[] }
 *    GET /api/anime/series/<id>?phase=core                  -> series meta + episodes[] { number, sub, dub, subExact, dubExact, routeId, runtimeSeconds }
 *    GET /api/anime/catalog?page=<n>&limit=30[&sort=...|&genre=...]
 *                                                            -> { items[], page, lastPage, total, hasNextPage } (8,900+ titles)
 *
 *  Playback — two independent engines, composed per request:
 *
 *  1) "AniPM" route — settlar embed service (via ani.pm):
 *     GET /api/anime/playback-bootstrap/<source>/<id>?ep=<n>&lang=<sub|dub>&backup=1
 *                                                            -> { availability{sub,dub}, settlarSelection, skip{op,ed}, backupEmbed, ... }
 *     GET /api/anime/settlar/session?selection=<sel>&provider=anipm&ep=<n>&channel=<sub|dub>&telemetry=0
 *                                                            -> { embedUrl: https://embed.settlar.io/embed/v1?t=<token> }
 *     GET https://embed.settlar.io/api/embed/session?t=<token> -> { source: <master m3u8 on media.settlar.io>, kind:"hls", subtitles[] }
 *     NOTE: embed.settlar.io / media.settlar.io sit behind Cloudflare protection that
 *     only admits browser-class TLS stacks (NSURLSession, browsers). The app's iOS
 *     CupertinoClient passes; dart:io (macOS/Windows/Android/Linux) and the Node test
 *     harness receive a 403 challenge page. The module detects that challenge, marks the
 *     settlar engine unavailable for this app run (settlarBlockedUntil) and relies on the
 *     MegaPlay engine below. Never retry-loop into the challenge.
 *
 *  2) "MegaPlay" route — backup embed named by ani.pm's bootstrap (backupEmbed):
 *     GET <backupEmbed.url>            (https://megaplay.buzz/stream/s-2/<id>/<sub|dub>)
 *                                      -> HTML with data-id
 *     GET https://megaplay.buzz/stream/getSourcesNew?id=<dataId>&id=<dataId>&type=<lang>
 *         (fallback: /stream/getSources?id=...) 
 *                                      -> { tracks[], intro{start,end}, outro{start,end}, enc }
 *     `enc` is AES-CBC (key "i?LMTAx0Q6,:}50U" zero-padded to 32B, IV "W0;27ToaUpl_P%'c",
 *     base64url ciphertext, JSON plaintext { file: <master m3u8> }) — pure-Array AES, no
 *     typed arrays, ported from the qualified AniKoto module (same site-published scheme).
 *     Media host: fetch.nexabloom.top (AniKage family) — REQUIRES Referer https://megaplay.buzz/
 *     on playlists, segments and caption files (403 without it). Segments use the AniKage
 *     8-class name rotation (.jpg/.html/.js/.css/.txt/.png/.webp/.ico), genuine MPEG-TS.
 *     On Apple/Windows the app's session HLS proxy maps every class except `.html` into the
 *     working /segment.ts sniff path; `.html` refs (1-in-8) hit the released app's /segment.mp4
 *     dispatch defect (app-side fix exists; not module-fixable). Android (ExoPlayer direct)
 *     and the app runtime are unaffected.
 *
 *  3) AniKage backup (last resort, only when 1 and 2 produce nothing):
 *     GET https://anikage.cc/api/media/anime/slugs?ids=<anilistId>  -> { "<id>": slug }  (browse/title match fallback)
 *     GET .../anime/<slug>/episodes/<n>/servers -> providers; tries "koto" then "rai"
 *     GET .../sources?provider=<p>&lang=<sub|dub> -> opaque tokens expanded on og.bakayaro.live
 *     (muxed single-variant HLS; captions are tokens on the same proxy, Referer anikage.cc).
 *
 *  0.1.0-beta.11 note (Dec 2026): ani.pm's bootstrap now carries `anipmPackages`
 *  (per-episode key + sub/dub/subhard flags). On ani.pm those flags only pick the
 *  settlar channel (sub|subhard|dub|dubhard) for the same Cloudflare-gated embed; the
 *  site's "Ani.pm · Direct" HLS route (/api/anime/anipm-server/<path>.m3u8) is used only
 *  when a package carries master paths, which none currently do. Nothing new to add.
 *
 *  Skip markers: prefer the bootstrap `skip` (settlar), else the MegaPlay intro/outro.
 *  Language: sub/dub decided from bootstrap availability; a mismatch serves the
 *  available channel labelled as what it is (never silently substituted).
 *
 *  Home: discovery_v1 — Featured hero + poster rows + an endless "All Anime" grid
 *  driven by catalogue pagination. Legacy search('') home preserved as the
 *  fallback path for hosts without discovery support.
 *  Captions: the MegaPlay caption set (reachable host + per-track gate headers) is
 *  preferred and mirrored onto the settlar route — media.settlar.io caption URLs
 *  answer non-NSURLSession clients with a 403 and the app's cue loader is dart:io
 *  on every platform, so settlar-only caption sets never render in the player.
 */

var BASE = 'https://ani.pm';
var EMBED = 'https://embed.settlar.io';
var MEDIA_HOST = 'media.settlar.io';
var MEGAPLAY_HOST = 'megaplay.buzz';
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

var SERIES_TTL = 10 * 60 * 1000;
var STREAM_TTL = 3 * 60 * 1000;
var NEG_TTL = 25 * 1000;
var SETTLAR_BLOCK_TTL = 30 * 60 * 1000;

var seriesCache = {};
var streamCache = {};
var settlarBlockedUntil = 0;

/* ------------------------------------------------------------------ */
/* Fetch handling                                                       */
/* ------------------------------------------------------------------ */

function jsonHeaders() {
  return {
    'User-Agent': UA,
    'Accept': 'application/json, text/plain, */*',
    'Origin': BASE,
    'Referer': BASE + '/'
  };
}

function embedHeaders(referer) {
  return {
    'User-Agent': UA,
    'Accept': 'application/json',
    'Origin': EMBED,
    'Referer': referer && referer.indexOf(EMBED) === 0 ? referer : EMBED + '/'
  };
}

/* The bridge delivers JSON bodies either as text or as a parsed json()
 * payload with an EMPTY body string — read defensively, in that order. */
async function readPayload(res) {
  if (!res) return '';
  var text = '';
  try {
    if (typeof res.text === 'function') text = await res.text();
  } catch (e) { text = ''; }
  if (!text && typeof res.body === 'string' && res.body) text = res.body;
  if (!text && typeof res.json === 'function') {
    try {
      var parsed = await res.json();
      if (parsed !== undefined && parsed !== null) text = JSON.stringify(parsed);
    } catch (e2) { /* no json payload */ }
  }
  return text;
}

var providerCooldowns = {};

function retryDelay(res) {
  var headers = res && res.headers;
  var raw = headers && typeof headers.get === 'function' ? headers.get('retry-after') : '';
  if (!raw && headers && typeof headers === 'object') {
    var key = Object.keys(headers).find(function (name) { return name.toLowerCase() === 'retry-after'; });
    if (key) raw = headers[key];
  }
  var seconds = Number(raw);
  if (raw && isFinite(seconds) && seconds >= 0) return seconds * 1000;
  var date = Date.parse(raw || '');
  return isFinite(date) ? Math.max(0, date - Date.now()) : 60000;
}

async function fetchRaw(url, headers) {
  var host = hostOf(url);
  if (providerCooldowns[host] > Date.now()) return { status: 429, text: '' };
  var attempts = 2;
  var last = { status: 0, text: '' };
  for (var i = 0; i < attempts; i += 1) {
    try {
      if (typeof fetchv2 !== 'function') throw new Error('fetchv2 unavailable');
      var res = await fetchv2(url, headers, 'GET', null);
      var status = res && typeof res.status === 'number' ? res.status : 0;
      var text = await readPayload(res);
      last = { status: status, text: text };
      if (status === 429) {
        providerCooldowns[host] = Date.now() + retryDelay(res);
        return last;
      }
      if (status === 403) {
        providerCooldowns[host] = Date.now() + 30 * 60 * 1000;
        return last;
      }
      if (status >= 200 && status < 300 && text) return last;
    } catch (e) {
      last = { status: last.status, text: '' };
    }
  }
  return last;
}

async function getJson(url, headers) {
  var res = await fetchRaw(url, headers);
  if (res.status < 200 || res.status >= 300 || !res.text) throw new Error('http ' + (res.status || 'error'));
  return JSON.parse(res.text);
}

function isCloudflareChallenge(res) {
  if (!res || (res.status !== 403 && res.status !== 503)) return false;
  var text = String(res.text || '');
  if (text.indexOf('<') !== 0) return false;
  return /cloudflare|attention required|just a moment|cf-error/i.test(text.slice(0, 4000));
}

/* ------------------------------------------------------------------ */
/* Small string helpers (no URL/URLSearchParams in the app runtime)     */
/* ------------------------------------------------------------------ */

function clean(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function absolute(url) {
  var u = clean(url);
  if (!u) return '';
  if (u.indexOf('http://') === 0 || u.indexOf('https://') === 0) return u;
  return BASE + (u.charAt(0) === '/' ? u : '/' + u);
}

function hostOf(url) {
  var s = String(url || '');
  var i = s.indexOf('://');
  if (i < 0) return '';
  var rest = s.slice(i + 3);
  var slash = rest.indexOf('/');
  var host = slash < 0 ? rest : rest.slice(0, slash);
  var at = host.indexOf('@');
  if (at >= 0) host = host.slice(at + 1);
  var colon = host.indexOf(':');
  if (colon >= 0) host = host.slice(0, colon);
  return host.toLowerCase();
}

function queryParam(url, name) {
  var s = String(url || '');
  var qi = s.indexOf('?');
  if (qi < 0) return '';
  var parts = s.slice(qi + 1).split('&');
  for (var i = 0; i < parts.length; i++) {
    var eq = parts[i].indexOf('=');
    if (eq < 0) continue;
    if (parts[i].slice(0, eq) === name) {
      var raw = parts[i].slice(eq + 1);
      try { return decodeURIComponent(raw.replace(/\+/g, '%20')); } catch (e) { return raw; }
    }
  }
  return '';
}

function safeJsonParse(text) {
  try { return JSON.parse(text); } catch (e) { return null; }
}

/* href scheme: series `anipm:<id>`, episode `anipm:<id>:e<number>`.
 * The app may hand these back URL-wrapped (e.g. https://ani.pm/anipm:1642:e1) —
 * parse from the LAST scheme occurrence and accept both forms. */
function parseRef(href) {
  var s = String(href == null ? '' : href).trim();
  var occurrences = s.match(/anipm:/gi) || [];
  if (occurrences.length > 1) return null;
  var m = occurrences.length ? /anipm:(?:[a-z0-9_-]{1,24}:)?(\d{1,9})(?::e(\d{1,6}))?(?=$|[/?#&])/i.exec(s) : /^(\d{1,9})(?::e(\d{1,6}))?$/i.exec(s);
  if (!m) return null;
  return { id: Number(m[1]), ep: m[2] ? Number(m[2]) : null };
}

/* ------------------------------------------------------------------ */
/* Catalogue                                                            */
/* ------------------------------------------------------------------ */


/* ------------------------------------------------------------------ */
/* Adult (hentai) filter — catalogue lists only.                        */
/* Hides titles AniList marks isAdult (explicit hentai). Ecchi/fan-     */
/* service and violent shows are NOT affected. Playback is untouched.   */
/* ------------------------------------------------------------------ */
// Shared title normaliser: used by the generator and embedded verbatim in modules.
function __sxAdultKey(t) {
  var s = String(t == null ? '' : t);
  try { s = s.normalize('NFKC'); } catch (e) {}
  s = s.toLowerCase()
    .replace(/[؀-ۿ]+/g, ' ')
    .replace(/\((?:uncensored|censored|tv|tv ver\.?|movie|film|ona|ova|dub|sub)\)/g, ' ')
    .replace(/\b(?:the animation|recap|uncensored|version|ver)\b/g, ' ')
    .replace(/[^a-z0-9぀-ヿ一-鿿]+/g, '');
  return s;
}

var __SX_ADULT_NAMES = "10chikanassociation|12femaleteachers|15bishoujohyouryuuki|15美少女漂流記|1ldkjkikinaridoukyomicchakuhatsuecchi|1ldkj系いきなり同居密着初エッチ|1punkandakefuretemoiiyosharehousenohimitsurule|1分間だけ挿れてもいいよシェアハウスの秘密ルール|21jinoonnanewscasterkatsuragimiki|21時の女ニュースキャスター桂木美紀|23yearoldfemaleteacher|25sainojoshikousei|25yearoldhighschoolgirliwouldntdothiswithakid|25歳の女子高生|2limitover|300ennootsukiaianimeedition|300yennootsukiai|300円のおつきあい|3byougoyajuugoukondesuminiitakarewamidarananikushokudeshita|3piece|3pingloversippunisainosekaieyoukoso|3pinglovers一夫二妻の世界へようこそ|3secondslaterheturnedintoabeast|3秒後野獣合コンで隅にいた彼は淫らな肉食でした|5card|69itsuwarinobishou|69pinkriders|69pinkriders2|69ピンクライダース|69ピンクライダーズ2|69偽りの微笑|8shaku8wakerakumeguriigyoukaikitan|9oclockwoman|abandon100nukishinaitoderarenaifushiginakyoushitsu|abandon100ヌキしないと出られない不思議な教室|abnormalerotica|aboyandhismistresshikaruandayanassecretcollection|absoluteobedience|accelerandodatenshitachinosasayaki|accidentdanslebain|adamssweetagony|adultsdunnohowtolove|advancertina|adventureduo|adventurekid|aforbiddentime|after|afterclasslesson|afterschoolhonorstudent|afterschoolmaniaclub|afterschoolromanceclub|aftersummerbreaksheturnedintoadelinquentlovingtangyalslut|afterthesummerbreakshewas|agemantofukuchin|aggaruta|aggarutta|aheatforallseasons|ahometutor|ahotnightwithmybossinacapsulehotel|ahousewifeshealingtouch|aibeya|aidoll|aihakaginokazudakefuuzokumansion|aikacaprichosprohibidos|aikagi|aikyanjoukan|ailmaniaxinmaseifukugarimajogarinoyoruni|ainokatachidoyouhatehornygirls|ainokatachiecchinaonnanokowakiraidesuka|aisainikki|aiseitenshilovemaryakuseijutai|aishimai2futarinokajitsu|aishimaifutarinokajitsu|aishimaitsubomi|aishimaitsubomikegashitekudasai|aiwakaginokazudakefuuzokumansion|ajingaosukinandesune|ajisainochirukoroni|akaneispickedanddyed|akanesinapinch|akanewatsumaresomerareru|akebinohana|akebinohanamaho|akibagirls|akibakeikanojo|akibakeikanojyo|akiko|akikomaestrasdelvicio|akikoschwanzwlfeiminternat|akinatoonsendehshiyo|akirasaga|akisora|akisorainadream|akisorayumenonaka|akissforthepetalsjoinedinlovewithyou|akite|akiteinternational|akitespecialedition|akogarenoonnajoushigaaibeyashucchounotonarinobeddezetsurinotokoninetorareteiru|akunoonnakanbu|akunoonnakanbufullmoonnight|akunoonnakanbufullmoonnightr|akuryoutaisanonegaiirogamisama|akuryoutaisanonegaiirokamisama|akuryoutaisanonegaishikigamisama|alendadodemnio|alicedoll|aliceinthelandofdreamprison|aliceinthelandofdreams|aliceinthenightmareland|alienfromthedarkness|alignmentyouyou|allargando|allyoucaneatcowtits|alobaquerserdevorada|alpsandthedangerousforest|alpstokikennamori|amaichoubatsuwatashiwakanshusenyoupet|amaiijiwaru|amakano|amaneetomodachinchidekonnakotoninarunante|amarriedwomanslipstastelikecannedchuhai|amarriedwomanslipstastelikecannedchuhaiova|ambercoloredhunterspacehuntadventure|ambivalentlove|amidsummerntrdream|amispecials|amiticline|amytoyobanaide|analmaniaotakutoananiedaisukinaojousamakisekinomatching|analsanctuary|ananookunoiitokoro|anatadakekonbanwa|anatanoshiranaikangofu|anatanoshiranaikangofuseitekibyoutou24ji|anatawawatashinomonodoskanojotodomkareshi|androidwakeikenninzuunihairimasuka|androidwakeikenninzuunihairimasuka5kakantsuzukete|androidwakeikenninzuunihairimasukaepisode9|anechijomaxheart|anehameorenohatsukoigajisshinawakeganai|aneharamix|aneimo|aneimoutokimochiiikotoshitekudasai|anejiru2shirakawashimainiomakase|anejirushirakawasanshimainiomakase|anejiyokutsukushi|anekimysweeteldersister|anekinokounaikaikinbi|anekoisukikiraidaisuki|anekyunjoshigaienikita|anemone|anetoboin|anettesantolilianasan|anewayanmamajunyuuchuu|aneyomequartet|angel|angelblade|angelbladecutscene|angelbladepunish|angelbladespecial|angelcore|angelgirljun|angelium|angelofdarkness|angelsinthecourt|angelsinthecourt2|anikinoyomesannaraorenihameraretehiihiiitterutokorodayo|animekazamamana|animenoaiawaawahour|aniyome|aniyomewaijippari|annetliliana|anodanchinotsumatachiwa|anoivadotit|anokonokawarinisukinadake|anokotoiikoto|anotherladyinnocent|anothermanswifehoneymeat|antidemonhunters|antidemonninjaasagi|anyoneyoucandoicandobetter|aoharusnatch|aoikokuhaku|aoitaiken|aoiyousei|apeephole|apredatorinaskirt|araiyasanoretoaitsugaonnayude|arbeitshiyou|aridoll|arisa|arisugawarenttehontowaonnanandayone|armoredknightiris|armoredknightirisbonusvideo|arousingafternoon|artificialgirl|artisticlovefxxkingcrazylicenceofchikan|asakarazusshirimilkpot|asamadeshirudakuoyakodon|aschoolwhereloveisunnecessary|asgaldhthedistortiontestament|asgaldhwaikyokunotestament|ashitanoyukinojou|ashitanoyukinojoui|asizedclassmate|asizedclassmateanimeedition|assistedmating|astoryabouthowsomeyasanagirlfrommycollegeseminarturnedouttobeanavactress|astoryofhowarussiangirlsuddenlybecameapartofmybackcountryhouseholdandofhowlotsofsexensued|atekuse|ateumacharanokuseshitesupadarioujinichouaisareteimasu|athousandonenights|atimetoscrew|atruestoryimmoralconfessionofamarriedwoman|atumpaitemvontade|auctionbeautifulslave|auctionbijodorei|autumnsky|awolfinwomensclothing|ayatsuriharamasedreamnote|ayatsuriningyou|ayuricannotreleaseherheadphones|aカイト|aサイズクラスメイト|babuka|babukagokudounotsuma|babukaimmoralwife|babuka極道の妻|backstageatoushunacademy|backwasherherandiinthewomensbath|badboss|badend|bakadakedochinchinshaburunodakewajouzunachiichan|bakanaimoutoworikounisurunowaorenodakenakennitsuite|bakuane2otoutoippaishibocchauzo|bakuaneotoutoshibocchauzo|bakuanewellmilkourbrother|bakuhatsu|bakuhatsusunzentenshinocountdown|bakunyuubomb|bakunyuumaidgari|bakunyuumaidkari|bakunyuuoyako|bakunyuushimai|balgwanghaneunhyeondaesa|balkwang|balthustianokagayaki|balthustiasradiance|bangablegirltrainsex|battlecan2|battlecancan|battleteamlakersex|beastcity|beatangelescalayer|beatbladesharuka|beatshot|beautifulgirlhunter|beautifullandladymie|beginnerssyndrome|behindcloseddoors|behindthesmallbuds|belifesizedmylovermechanicminamivshumanminami|belladonnaofsadness|belovedmother|bestofkitty11|bestofkitty13|bestofkitty21|bestofkitty22|bestofkitty23|bestofkitty31|bestofkitty32|bestofkitty43|betsuniantanotameniookikunattanjanaindakarane|betweentherealmsofdesireenvy|beyond|bibleblack|bibleblackgaiden|bibleblackimarirape|bibleblackimarirapescene|bibleblackimariryoujokugenba|bibleblacknewtestament|bibleblacknewtestamentcompleterestoredsamsara|bibleblacknewtestement|bibleblacknightofthewalpulgiss|bibleblackonly|bibleblackonlyimarirape|bibleblackonlyimarirapescene|bibleblackorigins|bibleblackrevival|bichikubeachnangokunyuujokusatsueikai|bigbreastedjkeagerlyslurpsojisanscck|bigbreastsbigfamilyhypnosis|bigbrotherkeephuggingmetightuntilmorningcomes|bigsisterhumiliation|bigsisters2weregonnasqueezeoutlotsofourlittlebrotherssemen|bigtittiedbigfamilyhypnotism|biindoushimiijainjokunogakuen|bijukubo|bikyakuseidokaichouai|binetsuhimezangenoshou|binetsukko37c|binetsukkoflat37|binetsushoukougun|binetsuyakusokunotoki|binkanathlete|bireiokamimie|bishokukanorule|bishokukenorule|bishoujoanimeramagokkundollchoujigenpicochantoujou|bishoujoanimeramamanaminomichitonosounyuu|bishoujoanimeramaminaminowatashinoheartnitacchishite|bishoujoanimeramamiyukichansoshshichauzo|bishoujocomiclolikonangelmitsunoaji|bitchgakuengaseijunnahazuganai|bitchnainanesama|blackdogsnobleandholywomentaintedmilkywhite|blackgatekaninnogakuen|blackwidow|blindnight|bloodroyale|bloodroyaleprincesses|bloodshadow|bloodshadowguren|bloodsinrakunoketsuzoku2|bloods淫落の血族2|bodyjacktanoshiiyutairidatsu|bodytransfer|boiledsandplanet|boinlecture|boinレクチャー|bokudakenohentaikanojo|bokudakenohentaikanojomotto|bokuniharemsefrigadekitariyuu|bokuniharemsefuregadekitariyuu|bokuniharemsexfriendgadekitariyuu|bokunisefrigadekitariyuu|bokunisefuregadekitariyuu|bokunisexfriendgadekitariyuu|bokunopico|bokunopicoova1mypico|bokunopicoova3|bokunopiko|bokunopikoova2|bokunorisounoisekaiseikatsu|bokunosekuhara|bokunosexualharassment|bokunoyayoisan|bokunoyayoisan2|bokuranosex|bokutojoinoshinsatsunisshi|bokutomisakisensei|bokutonursenokenshuunisshi|bokutosenseitotomodachinomama|bokuwachiisanasuccubusnoshimobe|bombmilkmomanddaughter|bombmilksisters|bondage101|bondagegame|bondagegameshinsounoreijoutachi|bondagegameshinsounoreijoutachishinsounodoreitachi|bondagegameshinsounoreijoutachispecial|bondagehouse|bondagemansion|bondagemansionplunderorrape|bondagequeenkate|bonyuuchanwadashitai|boobalicious|boobsacademymarchingbandclub|boobylife|boukenshitemoiikoro|boymeetsharem|brandish|bravealchemistcolette|brideofdarkness|bubbledehousede|bubbledehousedemarumarumaru|bubbledehousedeofuromakernoshowroomgasharehousede|bubbledehousedeoooofuromakernoshowroomgasharehousede|bubbledehousedexxx|bulliedrevengehypnosis|busoushoujotaibladebriders|busttobust|busttobustchichiwachichini|busttobustちちはちちに|bustyfamilyhypnosis|bustyloveorderrefill|bustymomanddaughter|bustynaughtyacademy|bustytrial|bustytry|butahimesama|butanogotoki|butanogotokisanzokunitorawareteshojowoubawarerukyonyuuhimekishionnasenshizettaichinponankanimaketarishinai|butanogotokisanzokunitorawareteshojowoubawarerukyonyuuhimekishionnasenshizettaichiponankanimaketarishinai|cafejunkie|cage|cambrian|camillacoloredprison|campus|campusschemeofshame|canarywakagononaka|cancanbunny|cancanbunnyextra|cancanbunnyextralucky7|cancanbunnyextrasummerfun|candidateforbride|cantaloupecollector|canvasmotifofsepia|canvassepiaironomotif|canvasセピア色のモチーフ|caressingthenipplesofmyhibernatingbear|cartagradiseaseofmoonconfusion|cartagratsukiguruinoyamai|cartagratsukikuruinoyamai|castlefantasia|castlefantasiaholydemonwars|castlefantasiaseimataisen|casualromanceclub|catplaypunishment|catueaheriikishussanshin|celekano|certainwivesoftheapartmentbloc|chainsoflust|chainsoftheslaves|changedecorps|changedecouples|changingmoralhazard|chantoshiyouyo|charmpoint1sistersrondo|charmpoint1シスターズ輪舞|cheatitemkanrikyokunooshigotoexsanzanyararetaatodashidousezenbuwasurerukarahigaishatsumamiguishitemoiiyone|cherryandgals|cherrygals|chibo|chicchanaonaka|chichiirotoiki|chierisdumbbutshesaworldclassdcksucker|chiichankaihatsunikki|chiichanmaybeanidiotbutatleastshegivesgoodhead|chiichansdevelopmentdiary|chiisanatsubominosonookuni|chijokukankin|chijokunoseifuku|chijokushinsatsushitsu|chikagentougekigashoujotsubaki|chikandensha|chikanjunintai|chikanjuunintai|chikanmonogatari|chikannolicence|chikanrail|chikanshathomas|chikanshitajoshikouseitosonogomusaboriauyounadoerojunai|chikanshitajoshiseitosonogomusaboriauyounadoerojunai|childbirthislandsevenweekpregnancies|childhoodfriendisafuckbuddy|childstime|chimera|chimeratargetidatenshikourin|chimimouryou|chinetsukartethedevilishcherry|chizuruchankaihatsunikki|chobatsuyobiko|choisuji|choromesudays|choubatsuyobikou|choudomnahentaimesutachiotokotonchoukyouitashimasu|choujindensetsuurotsukidouji|choujindensetsuurotsukidouji2|choujindensetsuurotsukidouji3|choujindensetsuurotsukidouji4infernoroad|choujindensetsuurotsukidouji5kanketsuhen|choujindensetsuurotsukidoujimovie|choukousenninharuka|choukoutenshiescalayer|chounouryokushoujobarabanba|chu2|chuhailipscannedflavorofmarriedwomen|chuhailipscannedflavorofmarriedwomenintheaftermathofyuikoriyama|chuhailipscannedflavorofmarriedwomenova|chushiteagechauoshikakeoneesannoseikouchiryou|chu治癒してあげちゃう押しかけお姉さんの性交恥療|circle|circumstancesofloveforworkingadults|cityofsin|classdeotokowabokuhitorikawaiianokotachinikakomarete|classdeotokowabokuichinin|classicalsexzone|classmate|classmatenookaasan|classmatenookasan|classmateremake|classmates2|classreunionagain|classreunionyesterdayoncemore|classroomofatonement|cleavage|cleopatra|cleopatraensknhistoria|cleopatraenskonhistoria|cleopatraqueenofsex|closinghospital|closingward|cocolo|coedaffairs|colegialaos25|colettethealcumist|colettethecumcollectingalchemist|collector|collegegirlseikochan|colorofsky|colosseumnosenkianotherstory|comeheremizuryuukeiland|comeonoverprivatesexschool|comeontoogenkiclinic|comfortstation|comingtogether|compensateddatinghighschlbitchgalsdailylifeofrawsexwithanoldman|concerto|confessionsintimes|consentingadultery|consolidatedsystem|coolbeautycollapse|cooldem|cooldevices|cornelica|corruptionrpgholyknightruvyrias|cosplaycafe|cosplaychangepurekeijoshidaiseinokikennaseiheki|cosplayexposeresearch|cosplayparadise|cosplayrakuen|cosplayroshutsukenkyuukai|cosplaysexmachine|countdownakiracomplex|countdownconjoined|countdowncontinued|countdowntodelight|courtnonakanotenshitachi|crazybitchayurisnonstopbeggingheadphonespermanentlyequipped|crazyoverhisfingers|creamlemon|creamlemonmakosexysymphony|creamlemonseries|creampiesinanypussiesyoulikeonaresortisland|creamypie|crimsonclimax|crimsongirlschikanshihai|crimsonlotus|crimsonwolf|crisetchtiments|crossdresserandprincess|cummingcummingfailedsuccubusretrainingforeignstudyprogram|curtainofthepink|customreido|customslave|d1scode|daiakujithexenabuster|daiakujithexenabusterspecials|dainijiuranyuugakushiken|daishikkinhelena|daisukinahaha|daisukinamama|dakaretaionna|damekonnaninacchaunowayumenonakadakenano|daraku|darakuonnakyoushihakai|darakureijouhakoiriojousamanetorarechoukyoukiroku|darcrows|dark|darkblue|darkchapel|darkchapeltheforbiddensin|darkfuture|darkhouracademyfertilizationarc|darklove|darklovekuroai|darkshelllustinthecage|darkshellorinonakanonamameki|darktours|darling|darlingpage|datenshitachinokyouen|dcolletslubriques|dearestblue|debtsisters|debtsofdesire|decoxdeco|dedostravessos|deepvoice|defiledangel|degeneration|dekakuteecchinaorenoane|dekichaumadekon|deliverychikowotanomitaioneesan|deliverychinkootanomitaioneesan|demonbeastinvasion|demonbeastresurrection|demonbustersecchinaecchinademontaiji|demonessofdreams|demonfather|demonfatherrebirth|demonfatherreborn|demoniongaiden|demonsterfamilyhousethenightmareoflivingwithfamilywhorapemygirlfriend|demonwarriorkoji|denkimusoubanaelectricfullflowergarden|denkimusouhana|depravitydestructionofafemaleteacher|desertislandstoryx|desertislandstoryxx|desiresbazooka|desperatecarnalhousewives|destinedforlove|detectivefile1kindannoai|detectivegoddess|diaboluskikoku|diabolus鬼哭|diesklavinderlust|dirtybythedozen|dirtylaundry|dirtythoughts|discipline|disciplinerei|disciplinethehentaiacademy|disciplinetherecordofacrusade|disciplinezero|discipline零|discode|discodeijouseiai|discode異常性愛|disgracereturnplay|dishonorstudent|districtwelfareofficewoman|dnahunter|dnaハンター|docecastigosouacadelinhadoguarda|dochinpira|docteurrhirazakagynecologue|doctorshameless|doesitcountifyouloseyourinnocencetoanandroid|doesitcountifyouloseyourinnocencetoanandroidepisode9|doesitcountifyouloseyourinnocencetoanandroidfivedaysrunning|doesitcountifyouloseyourvirginitytoanandroid|doityasujispornorama|dokidokihahamusumelessonoshietenaobenkyou|dokidokilittleooyasan|dokidokioyakolessonoshietehnaobenkyou|dokidokiりとる大家さん|dokusen|dokushinapartmentdokudamisou|dokyusei|dolceforvampire|dollhouse|dollsaaya|donburikazoku|dontstaygold|dontyouwannalearnsomethingnew|dora|doreiichiba|doreikaigo|doreimaidprincess|doreiusagitoanthony|dosnamainakaichousamagamnotenishihaisaremashita|dosnapet|dosnaseitokaichousamagamnotenishihaisaremashita|doubledutynurses|doukyosuruneneki|doukyuusei2|doukyuuseiclimax|doukyuuseinatsunoowarini|doukyuuseiremake|doura|dousoukai|dousoukaiagain|douteikawaiya|doyouknowthemilfingman|doyoulikebiggirls|dragonknight|dragonknight4|dragonknight4ever|dragonknightanotherknightonthetown|dragonknightgaiden|dragonknightthewheeloftime|dragonpink|dragonpinktaleofthreekitties|dragonrider|dreamhazard|dreamhazardakumanoprogram|dreamhunterremremtoujou|dreamhunter麗夢麗夢登場|dressupbattleteamkildian|driftingstory|dropout|dropoutcumdumpreikashichijo|dropoutpublictoiletshizukawatarai|dsirsobscurs|dspray|dulcecastigolamascotapersonaldelguardia|dumbgirlsinpuberty|dvineluv|dvineluvディヴァインラヴ|dyogrammaton|ebenbourgnokaze|ebichumindsthehouse|ecchidehappypinpinpin|ecchies|ecchinaoneechannishiboraretai|ecchinashintaisokutei|ecchinashintaisokuteianimeedition|ecchiwitharuralrussianhousewife|echoesofsilence|eisaikyoiku|elclubdelaspervertidas|elderbrotherswife|elderbrotherswifeijippari|electricfullflowergarden|elfeana|elfenlaid|elfhimenina|elfina|elfinaservantprincess|elfniinmonwotsukeruhon|elfnofutagohimewillantoarsura|elfnooshiegotosensei|elfnowakaokusama|elfprincessnina|ellayyoenelbaodemujeres|elle|elprncipeperfectomeamaelpersonajesecundario|elseorloboquieresercomido|elvesstudentsandteachers|emitoyobanaide|enbi|enbo|endlessserenade|endofsummer|endofsummer2|endsky|energykyouka|energykyoukagettingoffedition|enjokouhai|enjyokouhai|enkoujkbitchgalojisantonamapakoseikatsu|enkoujkbitchgyaruojisantonamapakoseikatsu|enkoushoujorikujoubuyukkinobaai|enprepaalos25|enshounihonmukashibanashi|enspelled|enyoku|enyokucautivatinglust|enzai|episode1002|equationoftheimmoral|erodoctor|erogedesubetehakaiketsudekiru|erogedesubetewakaiketsudekiru|erogehmogamemokaihatsuzanmai|erogesexandgamedev|erogesexgamemakesexygames|eroishi|erokonbinitenchou|eromame|eromangahmomangamostepup|eromangamitainakoishiyoletsfallinlovetheeromanga|eroriman|eroriman2|eroscenereplaybonus|erosemiecchiniyarukiniabc|eroticencounterofthealienkind|eroticheartmother|eroticjkandthepublicrepresentativehetakesjkashisloverandhashiswaywithher|erotictorturechamber|erozemiecchiniyarukiniabc|esperbishoujomanami|estounoivadomeualunoproblema|etches|eternityelamorosoyhmedocanaldemedianoche|eternityshinyanonurekoichannel|etiz|etsurakunotane|euphoria|evenadadstillwantsit|everythingfordemonkingevelogia|evilsbegonepleaseerogod|evilwomanexecutive|evilwomanexecutivefullmoonnight|evilwomanexecutivefullmoonnightr|evocation|explodingtitsbomb|explosivebustmotheranddaughter|extra|extrememolestersterminus3rdfinger|f3franticfrustratedfemale|fairyforestremichan|fairyintheforest|fairyoftheforest|fairytaletag|faithfulandunfaithful|fallenparttimewifesuccumbingtoanaffairwithayoungerman|fallinggirlsagirlcomesfallingfromthesecondfloor|familybondsmoansofmotherandsisters|familyofdebauchery|famiresusenshipurin|fault|faultservicearatanarurival|fechikano|felapure|fellahamelips|fellapuremitarashisanchinojijou|femalecompaniontightlyhugme|femaleninjabotan|femaletrooperbrainjacker|femininefamily|fencerofminerva|fetikano|fforce|fieldtriptothebeach|fightingofecstasy|fireinhisfingertips2myboyfriendisafireman|fireinhisfingertipsmychildhoodfriendisafireman|firstlove|firstloves|firstnight|fivecard|flamingimpregnatingtransferstudent|flashback|flashbackgame|fleshdance|fleur|floatingmaterial|floatingmaterialフローティングマテリアル|flowerandsnake|flowergirlnewscasteretsuko|flowerslave|flowersnake|flutterofbirds|flutterofbirds2|flutterofbirdsiitenshitachinotsubasa|flutterofbirdsii天使たちの翼|flutterofbirdstoritachinohabataki|flutterofbirds鳥達の羽ばたき|fobia|forbiddenlove|forbiddenloveclub|forbiddenloveplentyofprettysisters|fourforforeplay|fourplay|foxgirlsnaughtyinn|foxylady|foxynudes|fragilehearts|fragilepoupeesclave|freefriends2|freezone|frombehind|fromthefront|fromyounggirlsintowhores|frontinnocentmouhitotsunoladyinnocent|fruits|fruitscup|fuckedbymybestfriend|fuckgirlnextdoor|fuckingirlnextdoor|fuegoensusdedos|fuegoensusdedosparte2|fujuniseikouyuutaisetsunakimie|fujuniseikouyuutaisetsunakimihe|fukaininemuruoujonoabaddon|fukubikitrianglefutabawaatafuta|fukubikitrianglemiharuafter|furachi|furifure|furifure2|furuerukuchibiruepisode0|furuerukuchibirufuzzylips0|furuerukuchibirufuzzylips1|furyounihameraretejuseisurukyonyuuokaasan|fushiginokuninosuccubus|futabu|futabumixfutanariworld|futaclub|futagonoboseihonno|futagonohahaseihonnou|futanarijinjawaotomeochinposoudansho|futariecchi|futariecchi2014|futariecchitheoneandonlystepuplovestory|futarih|futarih2014|futarinoaniyome|futeiwithhitozumananpantronsenryokousakidenakayokutanetsukesaremashita|futsumajocharlotte|futsumashoujocharlotte|fuufukoukanmodorenaiyoru|fuufukoukanottoyorisugoikongaisex|fuukiiintofuuzokukatsudou|fuurinkanzan|fuzzylips|fuzzylips0|fuzzylips1|gakinimodotteyarinaoshi|gakuen2|gakuen3|gakuen3kareinaruetsujoku|gakuenchijokunozushiki|gakuendejikanyotomare|gakuenmariabakunyuuteachers|gakuennanafushigi|gakuennoikenienagusamimonotokashitakyonyuufuryoushoujohakudakuniokasarerukasshokudanikunokyouen|gakuennoshuryousha|gakuennosyuryousya|gakuensaiminreido|gakuenshimai|gakuenshinshokuofthedead|gakuensodom|galsfiction|gameworldreincarnation|gameworldreincarnationsexonthefirstnight|gangrapeschool|garden|gardentakaminekenonirinka|gardenthetwoflowersofthetakaminefamily|garden高嶺家の二輪花|gattsu|gedougakuen|gekkabijin|gendougakuen|genkakucoolnasenseigaaheboteochi|genmukanaiyokutoryoujokunointsumi|genmukanaiyokutoryoujokunoinzai|genmukanthesinofdesiredisgrace|genmukanthesinofdesireshame|genzaibyoto|ghoststoryeightstoriesofhachishakupleasureabound|gibo|gibomai|gibonotoikihaitokukokoronitadayouhahanoiroka|gimmethatsemen|gimmethatsemenspecial|gingateikokunometsubougaidenaokiookamitachinodensetsu|ginnootoko|girlinthelibrarythecorruptionofapuregirl|girlnextdoor|girlseducation|girlseducationre|girlsgame|girlslockerroomlust|girlsrush|gishiwayanmamajunyuuchuu|gitaisaimin|gloria|gloriakindannoketsuzoku|gloriaprivatelesson|gloriousmangataleofoldedo|glo・ri・a禁断の血族|gobakumoemamatsurezure|goblinburrow|goblinnosuana|gogonokouchoujunaimellowyori|goldthrobber|gomuwotsuketetoiimashitayone|gosenzosane|graduationmolesterstrain|graduationxxtrain|greeneyes|greeneyesanekyunyori|greengreen13|greengreenillusions|greengreenthirteenerolutions|grimoireofthedivinecomedy|gropelittlebirdsinthedarkness|gropertrain|gropeyaminonakanokotoritachi|grope闇の中の小鳥達|gspotexpress|gtaste|gtrgcupteacherrei|guardianknightelfinafalls|guerillahunting3|guiltyhole|guiltyholeoshiegoshikashimeidekinaimise|guiltyholeroomofguiltypleasure|guren|guyawakeningofthedevil|guydoubletarget|guysecondtarget|guyyoumaawakening|guyyoumakakusei|gwahoheup|gwahoheupspecial|gyakutenmajosaibanchijonamajonisabakarechau|gyaruhareminvasion|habiterdansunechambredebaise|hachishakuhachiwakerakumeguriigyoukaikitan|hahasange|hainuweleshuukakunoyoru|haitokunokyoukai|haitokunoshoujo|haitokunoshoujyo|haitokutsuma|haitokuzuma|haji|hajimetenohitozuma|hajimetenoorusuban|hajirusu|hakoirishoujovirginterritory|hamehara|hametsunoyuuwaku|hanadorei|hananojoshiananewscasteretsuko|hananojoshiannouncernewscasteretsuko|hanappebazooka|hanatohebi|handlewithcare|hanisuka|happinessisameatexplosion|happyday|haramaseteseiryuukun|haramaseya|hardcorehospital|hardknotshinpa|haremcamp|haremcultsideharem|hareminthefantasyworlddungeon|hareminthelabyrinthofanotherworld|hareminthelabyrinthofanotherworldova|haremofthehellspawn|haremshimaeyoukoso|haremtime|haremtoueyoukoso|harenchikoumonmanyuuki|haritsuke|harukoiotome|harumichannooita|harumisbadplay|hasandeageru|hastaunpadremerece|hatarakuotonanorenaijijou|hatsuinu|hatsuinu2strangekindofwomanagain|hatsujoswitch|hatsujouswitchotosaretashoujotachi|hatsukoi|hatsukoijikan|hatsukoitime|heartfulcafe|heartfulmaman|heartmarkoome|heartthrobbinglittlelandlady|heartworkloveguns|heartworksymphonyofdestruction|hebitokumo|heisabyouin|heisabyoutou|heiseiharenchigakuen|heiseijogakuenkagailesson|hellangelgabriel|hellknightingrid|helterskelterhakudakunomura|henboumoralhazard|hentaiexpress|hentaiexpresslusttrain|hereticalcampus|heritagefromfather|heritagetsubakiironoprigione|heroicprincessmilia|heyletsdoit|hhhtripleecchi|hhhtripleecchibonusepisode|hhhトリプルエッチ|hiddenconceptionisland|hiddendovey|hiddenislandofconception|hideseek|higekigaukiyoesenyaichiya|hiironokoku|hikaruthechairmanoftheintraschoolorganization|hikaryoujokuthelustofshame|hikaryoujokuwananihamattafutari|himawariwayorunisaku|himedorei|himekishiangelica|himekishililia|himekishiolivia|himesamagentei|himesamalovelife|himitsunokichi|hinadorinosaezuri|hinagikuvirginlostclubeyoukoso|hinindengauss|hinindengausu|hishokadrop|hissatsuchikannin|hitomegurirape1|hitoriga|hitorigacounseling|hitoritsuma|hitoumeguri|hitoumegurikakureyu|hitoumegurikakureyumaohen|hitozukiaiganigatenamiboujinnoyukionnasantonoroinoyubiwa|hitozumacosplaykissa|hitozumacosplaykissa2hitozumalovelovecosplayova|hitozumainranchoukyouetsukonohimitsu|hitozumakasumisan|hitozumakoukannikki|hitozumalifeonetimegal|hitozumalifeonetimegalprequel|hitozumamitsutoniku|hitozumanokuchibiruwakanchuhinoajigashite|hitozumanokuchibiruwakanchuhinoajigashitekouriyamayuisonoogo|hitozumanokuchibiruwakanchuhinoajigashiteova|hitozumaonapetyukinosanchounaikaionsenryokouzenrabusguide|hitozumaryoujokusankanbi|hitozumatonetorareryokou|hi・me・go・to|hnagishiseries|hokenshitsudeaimashou|holymaidacademy2|holysleazyschool|holyvirgins|homeguard|homeguard2ahaibarahouseholdkin|homesecurityofficer|honeyblonde2|honglang|honoonoharamasedoukyuusei|honoonoharamasemottohatsuikukaradasokutei2|honoonoharamaseoppaieroappligakuen|honoonoharamasepaidolmystargakuenz|honoonoharamasetenkousei|honoonoharamasetenkouseiue|honorstudentsafterschool|honounoharamasedoukyuusei|honran|hontouniattahitozumafurinkokuhaku|hontowaecchinaonnanoko|hooligan|hooliganquestforthesevenholydildos|hornyashell|hornyladiesandthenews|hotaruko|hotarukocrimsonclimax|hotforteacher|hotjuicyteacher|hotspacecowboys|houkago2|houkago2hajirauhanawamureteamaku|houkago2sayuri|houkagoinitiation|houkagomaniaclubkoinohoshiino|houkagonoyuutousei|houkagonuretaseifuku|houkagonyannyan|houkagorenaiclub|houkagorenaiclubkoinoeetude|houseof100tongues|howtobuildamagnificentnation|howtobuildawonderfulcountry|humiliatedwives|humiliation|humiliationii|humpbang|huntingforbakunyuumaids|hurigan|hyakki|hyakkithesecretofdevilsisland|hyakkiyakouwarashi|hyakkiyakowarashi|hyakujitsunobara|hyoudouibukikanpekiibukikaichougakousokudomnawake|hypershinobianimationshadow|hyperventilation|hyperventilationspecial|hypnolove|hypnosisacademy|hypnosishumiliationschool|hypnosissexguidance|hypnoticsexualcounseling|hな義姉シリーズ|iamapetdedicatedtotheguard|ibecameablackgalsoifuckedmybestfriend|ican|icantgetitupwithouttwopairsofbigbreastssomywifebroughtherfriend|icantreachyoufaraway|ichigoaikastrawberryelegy|ichigoaikazatsudenamaikinaimoutotowarikirenaiani|ichigochocolaflavor|ichigochocolatflavor|ichinenburino|idolkouhosei|idolkyouseisousa|idolmanipulation|idolofdarkness|idolsister|ienaikoto|ificallyourname|ifmykindandhonestgirlfriendwasswayedbytheworstsexgrouponthisearth|igivemyvirginitytosoushisazanaminowletstakeourtimetoloveher|igotcaughtfappingtomymomsfriend|ihavebeentreatednicely|ihavenomoney|iinarisaiminkanojo|iinchouwaapplioshinjiteru|iinchouwasaiminappliwoshinjiteru|iizukasenpaiblazeranekyunyori|ijirarefukushuusai|ijirarefukushuusaimin|ijoku|ijouchitaijikkendorei|ijustcantstandnotgettingbetweenthem|ijustcantstandnotgettingbetweenthembonus|ikenaiboy|ikenaiboyikasumaruhihandpower|ikenaikoto|ikenie|ikkyuunyuukon|ikokuirokoiromantan|ikokunaretro|ikuikusuccubussaikyouiku|ikumonogakari|ikusaotomesuvia|ikusaotomesuviabonusvideo|ikusaotomevalkyrie|ikusaotomevalkyrie2|ikusaotomevalkyrieg|ikusaotomevalkyrieshinshou|ikusaotomevalkyriespecials|ikusei|iloveyou|imaginationreal|imaizumibringsallthegyarustohishouse|imaizuminchiwadouyaragalnotamaribaninatterurashii|imaizumishouseisaplaceforgalstogather|imaizumishouseseemstobeagatheringplaceforgals|imakaraatashi|imakosystem|imamadedeichibanyokattasex|imaria|imbalancegirl|immayoujo|immayoujotheerotictemptress|immoral|immoralgamemaster|immoralgirls|immorality|immoralroutine|immoralsisters|immoralsisters2|immoralsisters3|immoralsisters3blossoming|immoralsistersblossoming|immoralwife|imouto|imouto2imoutotwins|imoutobitchnishiboraretai|imoutodeikou|imoutojiru|imoutojuice|imoutoparadise|imoutoparadise2|imoutoparadise3|imoutotosonoyuujingaerosugiteorenokokangayabai|imoutowagalkawaii|implicity|implicitydonorsmakehumanworldpeace|inakaniwakorekuraishikagorakuganai|inakanohitozumatachi|inbakugakuen|inbo|inchacouplegayougaltachitosextrainingsuruhanashi|indanohimekishijanne|indulginginsexwithaquietlykinkyrussianmotherinlawandyourstepsisters|infatuation|infinitesexualappetite|ingokubyoutou|ingokudanchi|ingokudanchideviantsapartmentcomplex|injokunoheya|injualien|injugakuenfukkatsu|injutsunoyakata|injuualien|injuudaikessen|injuugakuenex|injuugakuenlabluegirl|injuugakuenlabluegirlfukkatsuhen|injuukateikyoushi|injuukyoushi|injuunerawaretahanayome|injuunerawaretaidol|injuuonnakyoushi|injuuseisentwinangels|injuuseisenxx|injuuvsonnaspy|inko|inkoukyoushinosaiminseikatsushidouroku|inmadaitoshibeastcity|inmaseidenkuroai|inmaseidenthelegendofthebeastoflust|inmou|inmu2chijokunokanikumatsuri|inmu2fleshdreams|inmufeastofvictims|inmugakuen|inmugakueninyumenitorawaretabijinshimai|inmuikenienoutage|innocentblue|innocentblueclinicalrecords|innocentbluekarte|innocentmemoriesofagirl|innocentnurseacademy|innocentshoujomemoria|innohouteishiki|insatiable|inschooltriptothenudistbeach|inshitsuotakuniikarerukanojo|inshokuoudemar|internalmedicine|interspeciesreviewers|intheendthewitchandhercustomer|invasionoftheballbusters|invasionoftheboobysnatchers|invisibleman|inwaraukangofu|inyokuemakiyukiyonihimewaokasareru|inyokutokkyuuzetsurinou|inyokutokkyuzeturinoh|inyouchushoku|inyouchuuetsu|inyouchuuetsubonusvideo|inyouchuuetsukairakuhenkataimaroku|inyouchuuetsuspecial|inyouchuuryoushokugakuentaimaroku|inyouchuushokubonustsukishirotwins|inyouchuushokucompleteedition|inyouchuushokuharamiochirushoujotachianimeedition|inyouchuushokuryoushokutoutaimaroku|inyouchuushokuryoushokutoutaimarokukanzenhan|inyouchuushokuspecial|inyouchuushokuspecialedition|inyutsunoyakata|iqpsycho|iribitarigalnimakotsukawasetemorauhanashi|iribitarigalnimankotsukawasetemorauhanashianimation|isaku|isakucrimeandpunishment|isakurespect|isakutsumitobatsu|isekaiharemmonogatari|isekaikitanodesukebeskilldezenryokuoukashiyoutoomou|isekaimeikyuudeharemwo|isekaimeikyuudeharemwokaradawoarattaatowa|isekaimeikyuudeharemwoova|isekaimeikyuudeharemworoxannetosaigomade|isekaimeikyuudeharemwospecials|isekaiyaricir|isekaiyarisaa|ishuzokureviewers|isouroutengoku|isshoniecchi|isshonihshiyo|issunboushi|isummonedasuccubusandmymomappeared|itadakiseieki|itadakiseiekispecial|itazura|ithinkofyou|itoshinokotodama|itowoyoru|itsafamilyaffair|itsnotlikeigrewuplikethisjustforyou|itsnotlikeigrowupjustforyou|iturnedintoagyaruandtriedoutmybestfriend|iwannabejackedoffbyahighschoolslut|iwannabejerkedoffbymysluttylittlesister|iwanttobeeatenbyawolf|iwanttobehisprey|iyashiteagerunsaiyuki|iyashiteagerunsaiyuuki|izirarehukusyusaimin|izumo2003|izumoova|jashinshoukaninrankyonyuuoyakoikeniegishiki|jetblackshaga|jewelry|jfuuzokugakuensai|jgenkaikoubigouisounyuudebachibachinikuanaka|jiburirusecondcoming|jiburiruthedevilangel|jiburiruthedevilangel2|jiburiruthedevilangel3|jiitousaku|jiitousakuiihamestuenokairaku|jiitousakuiihametsuenokairaku|jiitousakukoukishin|jimihenjimikowokaechaujuniseikouyuu|jinkoushoujohenshinsexandroid|jinshinyugi|jinshinyuugi|jinsin|jisshusei|jisshuusei|jitakukeibiin|jitakukeibiin2|jitakukeibiin2019|jiyuantaiqihao|jkandtheorccorpstheassaultonseijoacademybyevildemonpigs|jkbitchnishiboraretai|jkfuuzokugakuensai|jkgenkaikoubigouisounyuudebachibachinikuanaka|jksandthepervertedcsm|jktoerogiinsensei|jktoerokonbinitenchou|jktoinkoukyoushi4dokumoseikanamaikimodelnoseikuhakusho|jktoinkoukyoushi4featjktoerogiinsensei|jktoorcheidanakubutaoniniryougyakusaretaseijogakuen|jkとエロコンビニ店長|jkとエロ議員センセイ|jkとオーク兵団悪豚鬼に凌虐された聖女学園|jkと淫行教師4読モ・静歌生意気モデルの性旬白書|jkビッチに搾られたい|jokeikazokuiiihimitsutheanime|jokeikazokuinbou|jokuana|jokutsuma|joleobban|jolupban|joohsamawamdorei|joousamawamdorei|joshidaiecchisoudanshitsu|joshidaiseiseikochan|joshikouseinokoshitsuki|joshiluck|joshiochi2kaikaraonnanokogafuttekita|jukujoshigankinbaku|junaimaniac|junjoudecamelon|junjoujuugekicosplayshoujo|junjoushoujoetcetera|junjoushoujoetceteraspecials|junkland|junkstorytetsukuzumonogatari|junkstory鉄屑物語|jutaijima|juunininnojokyoushi|juunininnojukyoushi|juunininnoonnakyoushi|juurinoukokuelfoukokuwakyodainaedokoni|juvenilepornography|jyoshiluck|jフーゾク学園祭|j限界交尾合意挿入でバチバチ肉穴化|kaachannotomodachinishikotterutokoromirareta|kaedetosuzu|kaettekitacourtnonakanotenshitachi|kafunshoujochuuihou|kagachisamaonagusametatematsurimasunetoraremurainyahanashi|kagakunayatsura|kageshadow|kagirohishakukei|kagirohishakukeianother|kagiroi|kagoshintarouanimesakuhinshuu|kaguyahimetaketorimonogatari|kaifukujutsushinoyarinaoshi|kaihoukuchikanharem|kairakunohouteishikilevelc|kairakusatsujinchousakankouji|kaishun|kaisokutanteimiko|kajitsu|kakudere|kakushidere|kakushiderebonus|kakushiderespecial|kakyuusei|kakyuusei22006|kakyuusei2kihanashiatsumarianthology|kakyuusei2sketchbook|kamasutra|kamasutrakyuukyokunosexadventure|kamasutratheultimatesexadventure|kamimachisanachan|kamyla|kanariyawakagononaka|kanashiminobelladonna|kandariverriveropeningfireworksyusuzumimanga|kangokuinjokunojikkentou|kangokusenkan|kanintokkyuumichishio|kanochixnetorarekazokuanatayurushitewatakushitachiuwakisexnihonkidehamacchattano|kanojoface|kanojogamimainikonaiwake|kanojoganekomiminikigaetara|kanojogaseparatewomatouriyuu|kanojogayatsunidakaretahi|kanojokanojokanojo2013|kanojokanojokanojosanshimaitonodokidokikyoudouseikatsu|kanojosaimin|kanojowadaretodemosexsuru|kanojoxkanojoxkanojo|kanojoxkanojoxkanojofull|kanpekiojousamanowatakushi|kanpekiojousamanowatakushigadogezademazoochisuruchoroinnawakenaidesuwa|kansen2inzaitoshi|kansen3shutohoukai|kansen5thedaybreak|kansenballbuster|kanseninyokunorensa|kansensodom|kanzenmushuseisorezorenohoukago|kaononaitsuki|kaotsuki|karadadekaiketsuhyakkiyatanteijimushohyakkiyahikarinoyoukaijikenbo|karakarasamanohimitsu|karakarasamassecretthegoddessfromheaven|karakurininjagirl|karanonakanokotori|karanoshoujo|karen|karenoshiranaihimitsuwoirete|karmasaiyuki|katainakanitotsuidekitarussiamusumetohshimakuruohanashi|katainakanitotsuidekitassiamusumetohshimakuruohanashi|kateikyoushibishounenkari|kateikyoushinooneesan2hnohensachiagechaimasu|kateikyoushinooneesanhnohensachiagechaimasu|kateikyoushix2|kateikyoushixsaimin2|katekanoidolsister|katekyonosense|katekyonosensei|kawarazakikenoichizoku|kawarazakikenoichizoku2|kazamamana|kazokuhahatoshimainokyousei|kazokutachinosumuiede|kedamonotachinosumuiede|kegareboshiaka|kegareboshiao|kegareboshikuro|kegareboshimurasaki|keibiin|keirakunohouteishikilevelc|kekkai|kemonokkotsuushinnekomusumenia|kemonokkotsuushintanukikopokora|kemonokkotsuushintorikorupia|kemonokkotsuushinushimusumebell|kenjataimunosukkirihitozumaboukenki|kenjatimenosukkirihitozumaboukenki|kenkivirgo|kenonibarugo|kerakunooh|kerakunoou|kibun2|kibunkibun|kichikuhahashimaichoukyounikki|kichikuoyakochoukyuunikki|kigurumisentaiquiltian|kijokuprincessdoublekari|kijutsushimajutsushiosakatanteibunojikenbo|kikennamorionigokko|kimeiraangelofdeath|kimekoi|kimekoitakanenohanatoosananajimigakimattariyuu|kimigasuki|kimihagu|kiminomanawarinawitch|kiminonawoyobeba|kimiomoukoi|kimitoisshounoasa|kimiwayasashikunetorareru|kinbakunoyakataryakudatsu|kindannobyoutou|kingofboobs|kingofbreasts|kingofpleasure|kiniittachitsuniikinarinakadashioknaresortshima|kininarufeeling|kininarukimochi|kininaruroommate|kiramekinokyoudaiimoutosexcrime|kiriyahakushakukenorokushimai|kisaku|kisakureiwaban|kisakuspirit|kisakuspirittheletchlives|kisakutheletchiii|kisshug|kissyori|kissより|kite|kiteremastered|kiteremasteredspecialedition|kitsunemusumenoecchinaoyado|kittypleasurepack21|knightoferin|knightoferinerinandnighthawk|koakumakanojo|kohakuironohunter|koihime|koihime2|koiitokinenbi|koikishipurelykiss|koikura|koimaguwai|koinakakoinakadehatsukoinakadashisexuallife|koisurubokun|koisuruboukun|kojinjugyou|kojinjugyouschoolgirlreadyforaprivatelesson|kojintaxi|kokoro|kokudohoh|kokudooh|kokudoou|kokudouou|kokudououcharmstone|kokuhaku|konbinishoujoz|konbiniz|konnaniyasashikusaretano|konokaishananikaokashii|konokoinikizuite|konomijanaikedomukatsukuanetoaishoubatsugunecchi|korashime|korashime2kyouikutekidepagashidou|korettenaani|kosuroken|kotowarenaihaha|kotowarikiminokokoronokoboretakakera|kouhai|kouintenshihaitokunolycenne|koukaibenjo|koumijimashuu7deumerumesutachi|kounaideichibankawaikuteichibanoppaigadekakuteichibanokazunisareteruichibansukebenaetousan|kounaishasei|koushokuichidaiotoko|koushokunochuugikunoichibotan|koutetsunomajoannerose|kowakunotoki|kowaremono|kowaremonofragilehearts|kowaremonoheaven|kowaremonoii|kowaremonorisa|kowaremonorisaplus|kozukurininkatsubu|kugutsuaidouragaiden|kunoichibakumatsukitan|kunoichibotan|kunoichidenajisai|kunoichigakuennimpocho|kunoichigakuenninpouchou|kunoichiryoujokudenajisai|kunoichisakuya|kuraibito|kuraimirai|kuroai|kuroaihitoyozumakaninkourannyuuroku|kurochannoyuuutsu|kurochansdepression|kurogalalacarte|kurogalninattakarashinyuutoshitemita|kurogalninattakarashinyuutoyattemita|kurohimeshikkokunoyakata|kuroinu2|kuroinu2inyokunisomaruhaitokunomiyakofutatabi|kuroinuii|kuroinukedakakiseijowahakudakunisomaru|kuroinutheproudsaintisstainedwithwhitefilth|kuronodanshou|kuronokyoushitsu|kuruttakyoutoudanzainogakuen|kussetsu|kutsujoku|kutsujoku2|kyojinzokunohanayome|kyokugenchikantokuiten3|kyokugentokuiten3|kyonyuudaikazokusaimin|kyonyuudosukebegakuen|kyonyuuelfoyakosaimin|kyonyuufantasy|kyonyuuga2nininaitobokkishinaiottonotamenitomodachiwotsuretekitatsuma|kyonyuugafutariinaitobokkishinaiottonotamenitomodachiwotsuretekitatsuma|kyonyuuhitozumaonnakyoushisaimin|kyonyuujgaojisanchinpotojupojupoiyarashiisexshitemasu|kyonyuujkgaojisanchipotojupojupoiyarashiisexshitemasu|kyonyuukazokusaimin|kyonyuuonnasenshidogezasaimin|kyonyuuonnashikan|kyonyuuonnashikansennousaimin|kyonyuuprincesssaimin|kyonyuureijoumcgakuen|kyonyuutrytankishuuchuuchichimomilesson|kyouhaku2kizunisakuhanasenketsunokurenai|kyouhakuiimouhitotsunoashita|kyouhakuowaranaiashita|kyouhakuowaranaiashitaspecialstage|kyouhakusecondmouhitotsunoashita|kyouhakuspecialstagedaregatamenikanehanaru|kyouhakutorawaretaashita|kyouikushidou|kyouwayubiwawohazusukara|kyukiokunosexadventurekamasutra|kyuuketsuki|kyuukyokunochefwaoishinbopapa|kyuukyokunosexadventurekamasutra|labluegirl|labluegirl5|labluegirl6|labluegirlex|labluegirlreturns|labluegirlreturnsdemonlust|labluegirlreturnsdemonseed|laclinicadellamore|lacliniquedelhumiliation|ladyblue|lamourfoudelautomate|lanoviadeltitn|laprisonauxcamlias|lareglasecretadelacasacompartida|larglesecrtedelacoloc|lastwaltzhakudakumamirenonatsugasshuku|lastwaltz白濁まみれの夏合宿|laughingnurse|launderershinchan|lavenganzadelsanador|laveuve|laveuvemiboujin|learningthehardway|leatherman|lectureanddirtytalkchiefmisakitrainshersubordinates|legendoflyonflare|legendofreyonthegodofdarkness|legendoftheblackeye|legendofthebluewolf|legendofthedemonwomb|legendofthefourhorsemenoftheapocalypse|legendofthepervert|legendofthewolfwoman|lelotusrouge|lempereurdessens|leprinceparfaitmaimemoisonrival|leretourdelabluegirl|lesbianbyoutou|lesbianward|lesbianwardryokauniversityhospital|lescorpstatous|leseigneurdesgomorrhes|lesguerriresdasgard|lesprisonniresducampus|lessonofdarkness|letsarbeit|letshavesex|letshavesexakinamiyazawasstory|letshavesexharukatakaisstory|letshavesexhinanatsukawasstory|letshavesexsuzurantsujisstory|letshavesexwithakinainthehotspringsakinamiyazawasstory|letshavesexyuihamadaaoifukunagasstory|levelcpleasureequation|lewdroom|lezbyoutou|lfsugardaddygirls|lifeofamarriedwomanonetimegyaru|likeadoujinsexwithmyotakufriend|likeamom|likemotherlikedaughter|lilitales|lilitalesリリテイルズ|lingerieoffice|lingeries|lingeriesenshipapillonrose|lingeriesoffice|lingeriesoldierpapillonrose|linkedhospitalward|littledevilgirlfriend|littlemonicamonogatari|littlemonicasstory|littlemonicastory|livinginafuckroom|livingsextoydelivery|livingwithsuccubus|lohiceconmimejoramigoymegust|loliconangel|lolikonangel|lolitaanime|lolitaanimenikkatsuvideo|loosenup|lorepakosukusukumizukichan|loreパコすくすくみずきちゃん|lostvillage|lotsahearts|love2police|love2quad|love2ポリス|lovebitchyasashiionna|lovecolon|lovedecisionthereasonwhyimgoingafteragirloutofmyleagueandmychildhoodfriend|lovedoll|loveesm|loveforever|loveisthenumberofkeys|lovelessons|lovely|lovelycation|lovelydaybokutokanojononanokakan|lovelyheart|lovelyseries|lovemachineanimaidshoufu23gou|lovemekaedeandsuzu|loverestrictionzone|loverinlaw|loveselection|loveslate|lovesm|lovewagalkarahajimaruunmei|lovexholicmiwakunootometohakudakukankei|luckydrawtrianglemiharuafter|lunaticnight|lustfullaughingnurse|lustyladiesofmayohiga|luvwave|machiguruminowanahakudakunimamiretashitai|madamwasonceaslut|madonnakanjukubodycollection|madonnakimochiiikotoshitekudasai|magaochiruyoru|magicalcanan|magicalgirlerena|magicalgirlisuka|magicalgirlmeruru|magicalkanandokidokisummercamp|magicalmoe|magicaltwilight|magicalvalkyrielyristia|magicalwitchacademybokutosenseinomagicallesson|magicalwitchacademyボクと先生のマジカルレッスン|magicalもえ|magicwomanm|mahoshojoai|mahounorougelipstick|mahounoshihochan|mahousenshisweetknightsheroineryoujokushirei|mahoushoujoai|mahoushoujoaisantheanime|mahoushoujoelena|mahoushoujoerena|mahoushoujoisuka|mahoushoujomeruru|mahoushoujonoblerose|mahoushoujosae|mahoushoujowakissshitekawaru|mahoutoukililustear|mahyatheservant|maidane|maideducation|maidendomain|maidenofdecadence|maidenofdeception|maidenofdeliverance|maidenofdesire|maidenofdestruction|maidenrose|maidforpleasure|maidinheaven|maidinheavensupers|maidkyouikubotsurakukizokururikawatsubaki|maidmeshimase|maidnoyakatazetsubouhen|maidsantoboindamashii|maidservice|maidsindream|maidsister|maidtoplease|maidtplease|mailordermaiden28|mailordermaiden28thedutchwife|maisonplaisir|majikaru|majimenakiminihamarukarada|majowakekkyokusonokyakuto|majuujoukashoujoutea|makaikishiingrid|makaikishiingridre|makaikishiingridremesubutadoreiniochitamakaikishi|makaitenshidjibril|makaitenshidjibril3|makaitenshidjibrilepisode2|makaitenshijibril|makaitenshijibril2|makennohimewaeroerodesu|makennohimewaeroerodesuhimekishinohiwainakousoku|makichantonau|makichantonow|makingacumbacktoearlydays|makochandevelopmentdiary|makochankaihatsunikki|mama|mamabokkui|mamahaha|mamakatsu|mamamia|mamapuri|mamapuritsu|mamaschange|mamaxholicmiwakunomamatoamaamakankei|manaminamisprite|mangacafmishaps|mangaedoerobanashi|maninbus|manindensha|mankitsuhappening|maouevelogianimiwosasageyo|maplecolors|maraudingmilf|marineagogo|markyourkiss|maronokanjawagatenkei|marriageblue|marriedcoupleswap|marriedcoupleswaphesbetterthanmyhusband|marriedinthebooniesmystoryofsexwitharussiangirl|marrymeillfuckyouuntilyourepregnant|marrymeletshaveababy|marshmallowimoutosuccubus|maru|maruhigekigaukiyoe1001nights|maruhigekigaukiyoesenyaichiya|masaru2|masaruashitanoyukinojou2|masaruあしたの雪之丞2|mashounokao|mashounonie3|mashounonie3bonusfeature|mashounonie3specials|masochisticmaryandthesadisticsalvadors|masomesusoapdeaimashou|masquerade|masquerade2|masterandman|masterpiece|masterpieceマスターピース|matokitanzankan|matoukitanzankan|mayamiyazakisencyclopediaerotica|mayohiganooneesan|mayonakanoyuuginora|mayshotnight|mebuki|mechagishirestanodaibouken|mechaneerrestasgrandadventure|mechiku|medicalhumiliation|megachu|megamikyouju|megamikyoujyu|megamisamachuuihou|megamitantei|megamitanteivinusfile|meganenomegami|meijou|meijou2|meijyou|meiking|meikokugakuenjutaihen|mejoku|meltingjuicelolisspaservicesletusdoslurpslurpmeltingcare|meltysquest|memlostvirginity|memyogosaretajunketsu|mem汚された純潔|menageatwins|menheraayurinoyamanaionedariheadphonewahazusenai|menkui|mentallytroubledayurisinsatiabledesirestheheadphonescantcomeoff|mesudachi|mesukyoshiinjokunokyoshitu|mesukyoushi4kegasaretakyoudan|mesukyoushiinjokunokyoushitsu|mesunochitorare|mesusagapersona|mesuwokarumura|methodofcoupling|metiku|meuchefeextragrande|mezzoforte|miboujinnikkiakogarenoanohitotohitotsuyanenoshita|miboujinnumeriaunikuyokutomidaraninurerumitsusubo|midara|midareuchi|midnightmilkparty|midnightmischiefnora|midnightpanther|midnightproposalnora|midnightsleazytrain|midnightsleazytraintrack2|midnightstrikeforce|midori|mignon|mihitsunokoi|mija|mijabeautifuldemon|mikaguradetectiveagency|mikaguratanteidan|mikaguratanteidankatsudoushashin|miladyisobsessedwithsex|milfassaultmode|milfmansion|milfpark|milfsdesirebondage|milkjunkies2|milkjunkieshimaihen|milkjunkyshimaihen|milkjunkysisterscompilation|milkmoney|milkygalcatsai|milkyway|milk・ジャンキー姉妹編|minervanokenshi|minervanokenshitheemergence|minervanokenshithetempest|miniskirtgakuen|miniskirtjogakuen|miprometidoesmiestudiante|miraichoujuufobia|misatochannoyumenikki|missionofdarkness|missnextdoor|misswasherherandiinfemalebath|misterhappy|misterhappyijegoszef|mistreatedbride|misuzuikenaikoto|misuzuイケナイコト|mitamanin|mitamashiinin|mitamashinobi|mitasaretemezameruasanijiminachoushokuwo|miyabinasenpai|miyazakimayadaizukan|mizugikanojo|mizuhoekusasaizu|mizuiro|mizuiroova1|mi・da・ra|modaeteyoadamkun|modernerashamelessschool|modernlovessilliness|mofukutsuma|mofukuzuma|mogitatemarinachan|moguilastorder|mokemoketaishoudendomusumearisa|mokemoketaishoudendoumusumearisa|mokkaishiyo|mokuilastorder|molestergroup|molesterlicence|momiji|momoirobouenkyouanimeedition|momoiromilk|momoko|momone|momone桃音|monmusuquest|monopoly|monstergirlquest|moonflower|moonlightlady|moonlightsonata|moralhazard|morinokumasantouminchuu|motherfucker|motherinlove|motherknowsbreast|mothersotherside|motokaretowadekinakattasexshitemoiidesuka|mouhasamazuniwairarenaihoshinionegaishitarakonnaniokkikunacchatta|mouhasamazuniwairarenaihoshinionegaishitarakonnaniokkikunacchattabonus|mouichidoshitemitai|mourningwife|mouryounonie|mozunonie|mrarashisamazingfreakshow|mrhappyundseinsteiferfreund|mrsjunkie|muchimuchikyoseiseichoata|muchimuchikyouseiseichouchuu|muchuunotou|mugennokyoukai|mugokunokuninoalice|mujikakunaosananajimitokyoumihonideyattemitara|mujineki|mujintoumonogatarix|mujintoumonogatarixx|mumanomachicornelica|munekyunheartfulcafe|muramatasannoaijou|muramatasannohimitsu|musukonotomodachiniokasarete|muttsuridosukeberogiboshimainohonshitsuminuitesexzanmai|muttsuridosukeberussiagiboshimainohonshitsuminuitesexzanmai|mybigandhornysisters|mybigsisterisbreastfeeding|mybrotherhasareallybigthingwannacometoseeit|mybrotherswife|myclassmatesasexyactressandnowwelivetogether|myclassmatesmother|myfairmasseuse|myformerdelinquentsisterisbreastfeeding|myhonnyiscollegeschoolgal|myimoutokoakumanaacup|mylifeas|mylifeasachicken|mymaikoakumanaacup|mymarriagepartnerismystudentacockytroublemaker|mymatchmakingpartnerismystudentanaggressivetroublemaker|mynextdoorneighboranettesan|mypervertedgirlfriendmore|mypettyclassstudent|mypico|myprivatetutor|mysexualharassment|mysteryofnonomurahospital|mysteryofthenecronomicon|mystubbornsisterinlaw|mywifesmothersayuri|my妹小悪魔なaカップ|m男食いラストオーダー|nabbeunsangsa|nadeshikoprogramadaparaamar|naedokodemonsgroundfallenpregprincess|naedokodemonsgroundnarakunoharamihime|nagachichinagaisan|nagachichinagaisandietstruggleday|nagekinokenkouyuuryouji|nagekinokenkoyuryoji|naishonowakanasan|namaikikissuisoueyoukoso|namalorefurachimono|namalorenamakemono|namanakahyakupercent|nami|namisos|namisosfirstbattle|nanaandkaoru|nanaseren|nanatokaoru|nanjin28|nankyoku28gou|naokonotropicangelhyoryu|naokonotropicangelhyouryuu|nappeunsangsa|nariikishimai|nariyukipapakatsugirls|nastythoughtsdirtydeeds|natsugaowarumade|natsugaowarumadenatsunoowari|natsumushi|natsunogerowafuyunosakana|natsutohako|natsuyasumi|natsuyasumiakenokanojowa|natsuyasumiperiod|natsuzuma|natural|natural2duo|naturalanother|naturalobsessions2|naturalvacation|naughtynurses|necromancer|neechantoshiyouyo|neeshiyo|neesummer|nerawaretamegamitenshiangeltiamamottaningentachiniuragirarete|nessanowakusei|netokano|netorarefighteryaricchingu|netoraregirlfriend|netoraresister|netoraretabakunyuutsumatachi|netoraretabakunyuutsumatachi2|netoraretanabeyuukanodokuhaku|netorarezuma|netoraserare|netoshisu|netosis|newangel|newbibleblack|newcenturycreamlemon|newcreamlemon|newlabluegirl|newmanoidcam|newwifecalendar|nightmarecampus|nightmaredeathscythehangyakunoresonance|nightmaredeathscytheー前編ー叛逆のレゾナンス|nightmaredeathscythe叛逆のレゾナンス|nightmarexdeathscytheresonanceofrebellion|nightshiftnurserennanase|nightshiftnurses|nightshiftnurses2|nightshiftnurses3|nightshiftnursesexperiment|nightshiftnurseskranke|nightshiftnursesmanakazama|nightshiftnursesspecials|nightshiftnurseyagamiyu|nightshiftward|nighttail|nighttale|niidumakoyomi|niizumakoyomi|nijuusouwananiochitaonnatachi|nikakeruichi|nikuen|nikumesur30nikuyokuniochitamesutachi|nikutaiteni|nikuyokugangutakuhainin|nikuyometakayanagikenohitobito|nineoclockwoman|ningyotsukai|ningyounoyakata|ningyoutsukai|ninja|ninjagroup|ninpoumidarekarakuri|niplheimnokaryuudo|niplheimnokaryuudobrandedazel|niplheimshunter|no7cherrylane|nobleknightessduosvulgarificexhibitionhumiliatingslaveshowspectacle|nocturnal|nolovezone|nomoney|nonoharayukanohimitsunohaishin|nonomurabyouinnohitobito|nopenopenurses|noseicomomeaproximardosexooposto|nosewasureonnakyoushichuuzenjiayanonoinutsunakorekara|nosurfacemoon|noticemylove|notmuchelsetodointhecountryside|nottoobrightbutatleastshesucksdicklikeaprochiichan|nottosexaroideurie|nowaifunolife|nowayout|nowifenolife|nozokiana|nozokikanojo|no猥婦nolife|nsn2|nsn3|nsnspecials|ntrkishi|ntr騎士|nudistbeachnishuugakuryokoude|nudistbeachnishuugakuryokoudebonus|nudistbeachnishuugakuryokoudespecial|nudlnude|nudlnude2|nukidokirevolutiontenshitoakumanosakuseibattle|nukidokirevolutionthemilkingbattleofangelsanddemons|nukidokitenshitoakumanosakuseibattle|nukidokitenshitoakumanosakuseibattlerevolution|nukinukizupposism|nukitashi|nukitashiova|nuresukejamayadorirpe|nuresukejkamayadorirape|nurseme|nurseschool|nymphsofthestratosphere|obsceneprisonward|ocalordosseusdedos|ocalordosseusdedos2|ochimonorpgseikishiluvilias|ochiruparttsumatoshishitaotokotonojoujinioboretahateni|offbalancemenu|offeringmyvirginitytoagangster|officeaffairs|officeladyakinachan|offsidegirl|ogenkiclinic|ogenkiclinicadventures|ohmysexgoddess|oideyomizuryuukeiland|oideyoshiritsuyarimakurigakuen|oideyoshiritsuyarimarigakuen|ojisandeumeruana|ojousamawahgaosuki|ojousamayomeirikousou|okaneganai|okusamanokaifukujutsu|okusamawajoshikousei|okusamawamahoutsukai|okusamawamichael|okusamawamotoyariman|okusamawatenshi|omiaiaitewaoshiegotsuyokinamondaiji|ona2|onahokyoushitsujoshizeninninshinkeikaku|onaholeclassroom|onajizeminosomeyasangaavjoyuudattahanashi|onajizeminosomeyasangasexyjoyuudattahanashi|onalustfulnightminglingwithapriest|onanie|onax2|onekagayakukisetsuetruestories|oneshota|oneshotaone|onethousandandonearabiannights|onetothegloriousseason|one輝く季節へtruestories|onichichi|onichichi2|onichichi2harvest|onichichi2revenge|onichichi3|onichichi4|onichichiharem|onichichikakeeshon|onichichirebirth|onichichireborn|onichichirebuild|onichichirefresh|onichichivacation|onigyu|oniichanasamadezuttogyuteshite|oniichanasamadezuttogyutteshite|oniichankeephuggingmetightuntilmorningcomes|oniisanohitoridesuka|onitensei|onitenseilescorpstatous|onlyiknowsheissexy|onlymyoppaisoul|onmyouji|onmyoujiayakashinomegamiinranjubaku|onmyoujiyouenemaki|onmyoujiyoukashinomegamiinranjubaku|onnakyoushi|onnakyoushinijuusansai|onnakyoushinikutaijugyou|onnakyoushiyuminohoukago|onnamaoumelissanohnaboukenkiseiekioatsumerueromaou|onnaspygaumont|onnaspygoumontekinoajitowajotaigoumonsho|ooedofortyeight|ooedoshijuuhachite|ooedoshijuuhatte|ookamisanwataberaretai|ookiionnanokowasukidesuka|oopartsoman|opartsoman|oppaigakuenmarchingbandbu|oppaiheartkanojowakedamonohatsujouki|oppaiinfinity|oppailife|oppainfinity|oppainoouja48nanimokangaezumenomaenooppaizenbushabure|oppaiライフ|oprncipeencantadoseapaixonoupormimummerocoadjuvante|orchidemblem|oredakegashitteruaitsunohimitsu|oregakanojowookasuwake|oregakanojowosuwake|oregameikanojoookasuwake|orenoyubidemidareroheitengofutarikirinosalonde|orewakanojowoshinjiteru|orgasmrocket|originalvideoromanceanimation|oruchubanebichu|osadultosnosabemamar|osananajimitodokyusei|osananajimitodoukyuusei|oshaburiannouncer|oshieteremaid|oshikakebakunyuugalharemseikatsu|oshiokigakuenreijoukouseikeikaku|otakuniyasashiigaltokakyonyuunoosananajimitoka|otakunobokugaichigungaltotsukiaerumadenohanashi|otakutomodachitonosexwasaikounikimochiii|otenkioneesan|otenkionesan|otherworldharemstory|otodeli|otogibanashinoonigokko|otokonokodelivery|otokonokoojousama|otokonokoojousamahikarutoayananohimitsucollection|otomechibakuyuugi|otomedomain|otomedori|otomehime|otomejuurinyuugimaideninfringementplay|otomewabokunikoishiterumittsunokiraboshi2022|otonanyakoinoshikatagawakaranee|otonarinonie|oujinohonmeiwaakuyakureijou|oujoonnakishiwdogehinroshutsuchijokunomisemonodorei|oushunjogakuennodanyuu|outcomepapactivitygirls|outofplaceartifactsoman|outrageous|overflow|overflowdesbordndose|overflowtransbordando|oyakodonoppaitokumoribonyuutsuyudakude|oyakorankan|oyasumisex|oyomesamahoneydays|paidlaid|paihamekazoku|paizuricheerleadervssakunyuuouendan|pakomanewatashikyoukarameimonyakyuubunoseishorigakarininarimasu|panchirateacher|pandemic|pandrashirokiyokuboukuronokibou|pandrawhitedesiresblackhopes|pandrawhitelustblackhope|pandra白き欲望黒の希望|pantyflashteacher|pantymonium|papadatteshitai|papakatsu|papalove|papalovepapatoichaeroshitaimusumetachitohitotsuyanenoshitade|papillonrose|paradeparade|passionofimpregnabletitspervertedappacademy|peacehame|pendant|peopleofthenonomurahospital|perdnamequehepecado|peroperocandy|peroperoteacher|perverseinvestigations|pervertedjksandtheconveniencestoremanager|pervertedthomas|pervertsapartmentcomplex|pervsonatrain|pervsonatrainfreezone|pervsonatrainpleasurecommute|petlife|phantomalchemiasylvianodokidokisakuseitoshikeikaku|phantomalchemysilviasdynamicurbanplanning|phantomhuntermiko|piacarroteyoukoso|piacarroteyoukoso2|pianist|piaキャロットへようこそ|piaキャロットへようこそ2|picochico|picococochico|picotochico|picturesfromhighschool|pigeonblood|pikkomannokichikumichimayonakanomilkparty|pinkcurtain|pinkerton|pinknocurtain|pinkriders|pisuhame|plaisirscarlates|playplayplay|pleaserapeme|pleaserpeme|plentyofheartmarks|plentyofprettysisters|plumpinnocentandforciblygrownup|pogodynka|pousemoijetebaiseraijusqucequetutombesenceinte|prettycation|prettycation2|prettycationbonus|prettyslave|prettyslavehuanuli|primadonnamai|princess69|princess69midnightgymnastics|princessburstkikenbinotanetsukeharamaseshuuchibattle|princessedemonia|princessholidaykorogaruringoteisenyaichiya|princessholiday転がるりんご亭千夜一夜|princessknightcatue|princessknightcatuebonus|princessknightcatuedvdboxspecial|princessknightcatuespecial|princessknightlilia|princesslimited|princessloverova|princessmemory|princessroadbaratodokuronomonshou|prisonbattleship|privateemotion|privatepsycholesson|privatesessions|privatesessions2|privatesessions3slg|professorpain|professorpaintheguiltyparty|professorshinosclassesinseduction|projectboobs|pssaroquecantanovoa|publictoilet|punishment|punkyfunkybaby|puppetmasters|pureandinnocentetcetera|pureheartedgirletcetera|pureheartedgirletceteraspecials|pureheartshootinggirl|pureheterosexualintercoursethattransformsaplaingirl|purelove|purelovemaniac|purelykiss|puremail|purenursingschool|purepureperoperoprincess|purexholicjunketsuotometokoninkankei|puttsunmakelove|queenandslave|rabbitearchronicle|radiantprincessponiceres|raikoushinkiigismagiapandrasaga3rdignition|rakuenshinshokuislandofthedead|rance01hikariwomotomete|rance01hikariwomotometebonusvideo|rance01hikariwomotometeeizoutokutenleazasnoyami|rance01thequestforhikari|rance01thequestforhikariexclusivevideothedarknessofleazas|rance01thequestforhikariextra|rancesabakunoguardian|rancethedesertguardian|rancouchokyoorgytraining|rancouchoukyo|rankouchoukyoumaidninattashoujo|ransemhakudakudelmotsumanomiiratori|ransemthecloudywhitemodelwifegotcaught|ransem白濁デルモ妻のミイラ捕り|rapegohouka|rapegouhouka|rapelegalization|raperaperape|raperaperapedvdboxspecial|rasenkairou|rasensokounodystopia|raunchyroleplay|realanimesituation2|realerogamesituation|realerogesituation|realerogesituation2|rebiya|reborngladiatorofthebabymakingcolosseumharemcolosseo|redlotus|redoofhealer|reginettasannobouken|reiandfuko|reiandfukospecialdutyagents|reijokunoyakata|reijoucasteringyakunowana|reijuacademy|reijugakuen|reikawakareinabokunojoou|reilan|reilanorchidemblem|reincarnatedintodemonkingevelogiasworld|reinoutanteimiko|reipureipureipu|reireimissionaryoflove|reireithesensualevangelist|reizero|rejuvenation|renaifuyougakuha|renarisugawaisactuallyagirl|renketsuhoushiki|rennyuorder|rennyuuorderokawari|rennyuutales|rensabyotoh|rensabyoutou|renseijutsushicolettenohnasakuseimonogatari|renzufutarinokyori|renzuthedistancebetweenthetwo|requiem|requiemレクイエム|rescueme|residence|residenceofobsceneart|resortboin|resortofcumpiefantasies|resurrection|returnoftheoverfiend|reunion|reversewitchtrialtrialbyhornywitch|reyondensetsuflair|rhythmicgymnastics|rhythmicgymnasticstruth|rhythmkoinoritsudou|rhythm恋の律動|rideofthevalkyrie|rideofthevalkyrieg|rideofthevalkyries2|rideofthevalkyrieshinshou|riginettasannobouken|rignettasadventure|rignettasannobouken|rijinettasannobouken|rikujoubujoshiwaorenonamaonaho|ringetsu|ringofwhiteangels|rinkanbiyakuchuudokunigebanashi1428ninnoseitozeninnisexsarerureijousayaka|rinkanclub|rinkangakuenyameteokaasanminaide|rinsenhakudakuonnakyoushitoyaroudomo|rinsenransemcrossmixharuurarauragiritozetsubounokisetsuhen|rinsenransemcrossmix春うらら裏切りと絶望の季節編|rinsen白濁女教師と野郎ども|robosex|roidestentaculesobscnesdemar|romanceisintheflashoftheswordii|romancewatsuruginokagayakiii|roshutsukeimahoujoshidaiseichristhea|rpehasbeenlegalized|ruinarmsbrainjacker|ruinarmssouleater|ruinsseeker|runespharmacy|runespharmacytiarajimanookusuriyasan|runespharmacytiaraspharmacist|rxxxprescriptionforpain|ryojokuguerrillakari3|ryojokunorensa|ryokanshirasagi|ryoujokufamiresuchoukyoumenu|ryoujokuguerrillakari3|ryoujokuhitozumaonsen|ryoujokujoshigakuen|ryoujokunomachikyouennoceremony|ryoujokunorensa|ryoukinooridai2shou|ryouseibaigakuenbishoujoseisaihiroku|ryuseitenshiprimaveil|ryuudoujishimonnoinbou|ryuudoujishimonsobsceneplot|ryuuseitenshiprimaveil|sacredprostitutes|sacrilege|saezurutoriwahabatakanaidontstaygold|saezurutoriwahabatakanaiova|saezurutoriwahabatakanaithecloudsgather|sagurareotome|sailorfukushinryoutsumaka|sailorsenshivenusfive|saiminclassjoshizeninshiranaiuchinininshinshitemashita|saimingakuen|saimingakuen2018|saiminjutsu2|saiminjutsu2nd|saiminjutsuzero|saiminjutsuzerospecial|saiminryoujokugakuen|saiminseishidou|saintdoreigakuen2|saintslaveacademy2|saintslutacademydatingdiary|saishuuchikandensha|saishuuchikandenshanext|saisyutikandensya|sakuramiyashimainonetorarekiroku|sakuranomori|sakurasakuchiruhanabira|sakuseibyoutou|sakyubamisutostory|salvatorekenitotsuidamaryjounonichijou|samayoumidaranalunatics|samuraihormone|samuraixxx|sanshamendanrensasuruchijokuchoukyounogakuen|saretsumawaubawaretai|satanika|sayurithemotherinlaw|sazanamisoushinishojowosasagusaajikkurimedemashouka|school|schoolcampusviolation|schoolgirlninjaharlem|schoolgirlspeciallesson|schoolofbondage|schoolofdarkness|schoolofmasochists|schoolova|schoolyardsketches|secondundergroundentranceexamination|secretanimaseries9love2police|secretdesirespassionsofthemidara|secretjourney|secretmissionsennyuusousakanwazettainimakenai|secretmissionundercoveragentsneverbackdown|secretof|secretofahousewife|secretofdevilsisland|secretofteleclub|secretsexstories|secretwakana|securityguardathome|seducedbymybestfriend|seeinao|seeingthetruehiddensexualnatureofmyrussianstepmotherandsisters|seein青シーンao|sefrinosenpai|sefuregakuen|sefurenosenpai|seibrunehildegakuenshoujokishidantojunpakunopanty|seidoreigakuen2|seifukushojo|seifukuwakitamamade|seihoushoukasaintlimevnveastubeeroerohaishinedition|seijunkangogakuinshinjinnurseyumichigyakunokangojisshuu|seijuudentwindolls|seikajogakuinkouninsaoojisan|seikajogakuinkoutoubukouninsaoojisan|seikatsushidouanimeedition|seikatsushuukan|seikojoshidaiseiseikochan|seikonnoaria|seikoujohaitokunobidendorei|seikoujyo|seikouloseavirginforthefirstterm|seikousenkiponyceles|seimataisencastlefantasia|seimichaelagakuenhyouriyuuki|seimichaelagakuenhyouriyuuki2|seisai|seisengakuin|seisentwinangels|seishidouinnooshigoto|seishoujogangualicedoll|seishoujoseidoikuseigakuen|seishoujosentailakersex|seisodemajimenakanojogasaikyouyaricirnikanyuusaretara|seitokaichouhikaru|seiyarimangakuenenkounikki|seiyarimansisterspakopakonikki|seiyokutsuyotsuyo|semechichi|semenextractionward|sensitivepornograph|sentakuyashinchan|sentimentdfendu|senyaichiyamonogatari|seoulbijinkishaaiyokuinsider|septemcharmmagicalkanan|septemcharmmagicalkananspdokidokisummercamp|septemcharmsummercamp|septemcharmまじかるカナン|septemcharmまじかるカナンspどきどきサマーキャンプ|sequelnobleknightessduosvulgarificexhibitionhumiliatingslaveshowspectacle|sequeltheprincessandthefemaleknightsdoublevulgarexposurehumiliatingexhibitslaves|servingthelittlesuccubus|sexanimalr30whoresdrownedintheircarnaldesires|sexbomb|sexcraft|sexdemonmetropolis|sexdemonqueen|sexexchange1|sexexchange2|sexfighter|sexfriend|sexfriendgakuen|sexfriendnosenpai|sexfriendosananajimishojotodouteiwahazukashiitteminnagaiukara|sexfriends|sexfriendsconvenience|sexfriosananajimishojotodouteiwahazukashiitteminnagaiukara|sexgasukidesukidedaisukinaclassmatenoanoko|sexispartofundercoveragentsjob|sexjudge|sexlovingfamily|sexmachine|sexmanagerfromnowonilltakecareofourteamssexualurges|sexmurderinvestigationofficerkoji|sexonthetrainwithhornysluts|sexorcist|sexsalon|sexstudies|sextaxi|sextracredit|sexualconquest|sexualpursuit|sexualpursuit2|sexualsacrifice|sexward|sexwarriorpudding|sexwithmyotakufriendisincredible|sexwithyourotakufriendismindblowing|sexyanimerama1|sexyanimerama2|sexyanimerama3|sexyanimerama4|sexychroniclesofdemonqueenmelissa|sexyfightermanami|sexymagicalgirl|sexymagicalgirlai|sexysailorsoldiers|sflolitafantasyome1|sfロリータファンタジーome1|shaburarentalecchinaoneesantonoeroerorentalobenkyou|shachikucinderella|shachikukurumanonakadekattemasu|shadow|shakkinshimai|shakuennoellis|shakuennoeris|shameshrineandorora|shapeoflovedoyouhategirlswithdirtyminds|sharonnoteryourivsmewnocosplayvsninanokiseijijitsumitsudomoenokessen|shesapervertedgirlfriendandshesallmine|shiawasenaranikuwomorou|shidoukandayafter|shigokareecchinajoshidaiseitodoki2lovelesson|shihainokyoudan|shiibasannouranokaowithimoutolip|shiikukanojo|shiikuxkanojotenshinokousokuhen飼育彼女天使の拘束編|shijokuzukushi|shikatteingomisakishuninnobukakyouikuhen|shikijoukyoudan|shikiyokuinfinite|shikkakuishi|shikkokunoshaga|shikoyakanarutokimohamerutokimo|shimaiijiri|shimainingyou|shimaitsumashimaitsuma3|shimaizumashimaizuma3|shinangel|shinbanmegamitanteivinusfile|shinbibleblack|shinbibleblackkanzenbanrestoredrinne|shinchoujindensetsuurotsukidoujimataiden|shinhitoumeguri|shiningmay|shininjuugakuenlabluegirl|shinjintourconductorrina|shinkyokunogrimoire|shinkyokunogrimoirebeachspecial|shinkyokunogrimoireomakeeizou|shinkyokunogrimoirespecial|shinkyokunogrimoireunicononatsuyasumi|shinkyouhaku2kizunisakuhanasenketsunokurenai|shinobiseduction|shinosenseinoyuuwakujugyou|shinosenseinoyuwakujugyo|shinosenseinoyuwakujyugyou|shinreyondensetsumouhitorinoflair|shinreyondensetsushikkokunomajin|shinringetsu|shinriyondensetsushikkokunomajin|shinruriironoyuki|shinsaishuuchikandensha|shinseifutanariidoldekatamakei|shinseikicreamlemon|shinseikiinmaseiden|shinseikourindacryonlunadaseibotanjou|shinseiyarimangakuenenkounikki|shinshogenmukan|shinshougenmukan|shintaisoukari|shintaisoukariyouseitachinorondo|shintaisoushin|shintasoukari2|shiofukimermaid|shion|shionalternateending|shionbonusvideo|shionspecial|shirakigihotel|shiranaikotoshiritaino|shirasagiinnfirstnight|shirokitenshitachinorondo|shiroutokurabu|shishunkinoobenkyou|shishunkisex|shishunkishoujo|shishunkishoujokarikari|shitaioarau|shitaiwoarau|shitsurakuen|shockingpink|shockingpinkgirlmomoko|shojoauction|shojosect|shojyokoakumakeithewrithingwomen|shokuzainokyoushitsu|shortanimationofshintarokago|shoujoauction|shoujokarashoujoe|shoujokoakumakei|shoujokyouiku|shoujokyouikure|shoujoramune|shoujosect|shoujosectinnocentlovers|shoujosenkibrainjacker|shoujosenkisouleater|shoujotachinosadism|shoujoxshoujoxshoujo|shoujoyuugi|shoukoujo|shounengaotonaninattanatsu|shounenmaidkurokuntenshinouta|shounenmaidkuurokun|shownoidmakochan|shownoidmakotochan|showtime|showtime2|showtime2utanooneesandatteshitai|showtimeutanooneesandatteshitai|shoyavirginnight|shoyonoidmakottchan|shoyonoidomakochan|shoyonoidomakotochan|shroudedinmist|shujiinoinbou|shukaku|shunga|shunkashuutou|shusaku|shusakuliberty|shusakureplay|shusakutheletch|shusakutheletchliberty|shuuchuuchiryoushitsu|shuudanchikandensha|shuudengocapsulehoteldejoushinibinetsutsutawaruyoru|shuudengocapsulehoteldejoushinibinetsuutawaruyoru|shuumatsuhospital|shuumatsunoharem|shuusaku|siblingsecretshesthetwistedsister|silentchaserkagami|silentchaser狩神|simpleyetsexy|sinceeveryonesaysbeingavirginisembarrassingmychildhoodfriendismysexfriend|sinfulsis|singleappartmentdokudamisou|sinisistar|sinkan|sinkanシンカン|sinnersparadise|sinsoftheflesh|sinsofthesisters|sinsorority|sion|sisterbreeder|sistermarina|sizzlingsiblings|skenitotsuidamjounonichijou|skirtnonakawakedamonodeshita|skyofconnection|slavedoll2|slavedollmaidtoorder|slavemaidprincess|slavemarket|slavenurses|slaveryacademy|slavesisters|slavestopassion|sleazydaughter|sleazymother|sleeplessamidsummernightsdream|sleeplessnocturne|slightfeversyndrome|sluttyprincessdiaries|smnosusume|smuniversity|smノススメ|snatchayouthtime|snownightstories|soapnomokochan|soapのmokoちゃん|soikanogyuttodakishimete|solosex|solow|someyasan|songofthebabybird|sonohanabiranikuchizukeoanatatokoibitotsunagi|sonohanabiranikuchizukewoanatatokoibitotsunagi|sonokeisatsukantokidokiyajuu|sonokeisatsukantokidokiyajuukitaetakaradanimamorareosowareruzetsurinseikatsu|soppingwethighschoolgirlrainyrapeover|soppingwetjkrainyrpeover|soranoiromizunoiro|soranoiromizunoiroerobonus|soredemotsumaoaishiteru|soredemotsumaoaishiteru2|soredemotsumawoaishiteru|soredemotsumawoaishiteru2|soreyukemarinchan|soshitewatashiwaojisanni|soshitewatashiwasenseini|soshitsukyo|sotsugyouchikandensha|sotsugyoudensha|sotsugyouxxdensha|soukanrensa|soukanyuugi|soukanyuugi2|soukoukijoiris|soukoukijoirisbonusvideo|soukouseikiysphereingyakunosennoukaizou|soulinsert|souryotomajiwarushikiyokunoyoruni|soushisouaijunaimellowyori|soushisouainote|soushitsukyou|spacebanditsarah|spacebanditsarahbonusvideo|spaceoferaaggaruter|spaceoferaアッガ・ルター|spacepiratesara|spacepiratesarabonusvideo|spacepiratessala|spacepiratessalabonusvideo|spaceshipaggareuter|spaceshipaggaruter|spaoflove|sparklingsiblingssexcrime|special1imarihen|specialexpressmithishio|specialhospitalward|specialsexuationexperimentalslave|specialstagedaregatamenikanehanaru|specialstage誰がために鐘はなる|spiralover|spiritboundthegoddesssquest|spocon|sportswearcomplex|spotlight|spritebetweentwoworlds|spyofdarkness|squareofthemoonthenightiscoming|squaresisters|stainlessnight|stairshoukagonoalbum|starjewel|starjewelgaidennatsumioblivion|starjewelspecial|starjewelなつみオブリビオン|starjewelスタージュエル|starless21stcenturynymphomaniacs|starofdavidbeautyhunting|stepmilf|stepmotherssin|stepsister|stepuplovestory|stigmaaria|stmichaelaschoolii|stmichaelschooldriftingstory|stopbytimeattheschool|stprostitutesexschooleducationacademy|strangekindofwoman|stratospheranoyousei|stratospherenoyosei|strawberrychocolateflavor|stretta|stringendo|stringendoaccelerandoultimatumsera|stringendoangeltachinoprivatelesson|stringendoangeltachinoprivatelessoncoremixmegamoriokazudesuyo|strippinganimationmidnightproposalnora|studyabroad|studyabroad2|studyabroadepisode1|studyabroadepisode2|studyabroadpt2|suashinohoukago|subarashikikokkanokizukikata|submissioncentral|succubamiststorynonhumanlife|succubusappligakuensai|succubusappligakuensaimin|succubusconnect|succubusinwonderland|succubusstayedlife|succubusyondarahahagakita|suckerannouncer|sugardatinggirlsslutshavebarebacksexwitholdermen|suika|suikamanatsunookurimono|suikaspecial|suishounoyoruaoikokuhakuyori|sukebanshoukaicutielemon|sukebeelftanbouki|sukettosanjou|sukidayo|sukidesukidesukide|sumiboat|summercountrysidesexlife|summerinakanoseikatsu|summerspukeiswintersdelight|summervacation|summer田舎の性活|sunflowersarebloomingatnight|superbambola28|supereroticanime|supernaturalbeastbattlefront|supersadisticstudentcouncilpresidentmainasamagetscontrolledbythemnote|supersexyandroid|surprisefukamiestunobsdaulit|suzumibune|swallowtailinn|swampstampanimeedition|sweetandhot|sweetdreamsiwastreatednicely|sweethomehnaoneesanwasukidesuka|sweethomehなお姉さんは好きですか|sweetladyamanee|sweetpunishmentimtheguardspersonalpet|sweetseraphlovemaryunholyconception|sweetsweetvirgin|swingoutsisters|swingoutsisters2014|synphonyyumemonogatari|syuusaku|syuusakureplay|s家に嫁いだm嬢の日常|taboocharmingmother|tailoftwosisters|taimaninasagi|taimaninasagi2|taimaninasagi3|taimaninasagibonusvideo|taimaninasagitorawarenonikuningyou|taimaninmurasaki|taimaninshiranuiinyokunodoreishoufu|taimaninyukikaze|taimaninyukikazebonusvideo|taishfalsebridemariedesubstitution|taishoeracontractmarriagethesubstitutebrideandasoldiersfiercelove|taishomarriageblanc|taishouitsuwaribridalmigawarihanayometogunpukunomouai|takumigaseitenkanshitefucksaremakuru|taleofoldedo|talesofahareminanotherworld|talesofharem|talesoflittlemonica|talesofmisbehavior|talesofseduction|talesofsintillation|talesoftitillation|tamashiiinsert|tanabeyuukanodokuhaku|tanetsukeojisantontrhitozumasex|tanetsukeojisantopapakkojdsaiminseikatsu|tanetsukeojisantopapakkojdseikatsu|tateacher|tayutayu|teacherscarnalcourses|teacherspet|teacherspet2|teakamamirenotenshi|teleclubnohimitsu|telepathistaiq315saiko|temptation|tenioha2heyshallwedolotsoflewderstuff|tenioha2limitovermadamadaippaiecchishiyo|tenioha2limitovershallwekeepdoinglotsoflewdstuff|tenioha2neemottoecchinakotoippaishiyo|teniohaonnanokodattehontowaecchidayo|tenkousei|tennenkoiiroalcohol|tenseikendonoharemcolosseo|tenseikendonoharemcolosseum|tenshinohabatakijun|tentacleandwitches|terrastory|thatsthereasonwhyimgoingtorapemynieceher|the25yearoldhighschoolgirl|thearchangeloflovelovemarymalignantcorruption|thebizarrecage|theblackmail|theblackmail2|theblackmailii|theblackmailtomorrowneverends|theblackmailtomorrowneverendsspecialstage|theblackmailtorawaretaashita|theblackprincess|theboundarybetweendreamandreality|thebustyhighschoolgirlsareallsquishyandarehavingakinkysexwithmiddleagedmensdicks|thecolosseum|theconveniencestoregirlz|thecougartrap|thedarkknightingrid|thedaymysisterletmeusehermouth|thedaythatguyembracedher|thedesertislandstoryx|thedesertislandstoryxx|thedestroyerofdarkness|thedevilsvirgins|theduchessofbustymounds|theeldersistersfreeoralday|theelvenbride|theeroticadventuresoftomthumb|thefallenknight|thefemalehouseholdiiisecretcarnalfluids|thegigolodochinpira|thegirlinthelibraryfallofpurity|thegirlsanusbreakingbyvampire|theguts|theharvestnight|thehaughtyjkandherhornyboss|thehexfiles|thehillshavesize|thehonorstudentsafterschool|thehouseof5lusts|theimmorals|theimportplayersentry|theinvisiblestud|theinvisiblestudreturns|thekarmasaiyuki|thelastkunoichi|thelastmolestertrainnext|thelastmolestortrain|thelasttraintogropesville|thelegendofthebluewolves|thelewdboat|thelifeofanamorousman|thelimitedexpresstrainoflustmatchlessking|thelittlelandlady|thelonelysnowwidowandthecursedring|themaidendiaries|themolestationthatbecameavidhypereroticlove|themysteryofnonomurahospital|thenaturalcoloroflovealcohol|thenaughtyadventuresofdemonqueenmelissacumcollectinghornydemonqueen|theneglectednymphothesoccerstud|thenewblackmail2|thenightwhenevilfalls|thenightwhenmeandmybossspentthenightatthecapsulehotelafterthelasttrainandhepassedhisfevertome|theninjarpelegendajisai|theofferingoftheshrike|thepantyflashingteacher|theperfectprincelovesmehisrival|theperfectprincelovesmethesidecharacter|thepianist|thepinktelescope|thepolicemansometimesthebeast|thepollinicgirlsattack|theprincessandthefemaleknightsdoublevulgarexposurehumiliatingexhibitslaves|theprincessknightjanne|thequeenisamasochist|therapeman|therapemananime|thereasonbehindherbeauty|thereasonirapemyniece|theressomethingwrongwiththiscompany|therewasabeastinsidetheskirt|therightsideandthewrongsideofhonorstudentayaka|theromantictaleofaforeignloveaffair|theroommate|thesalaciouscityheadtotoeharassment|thesatisfaction|theseniorclass|thesensualist|theshapeoflove|thesharehousessecretrule|theshysnowwomanandthecursedring|thesleazyfamily1|thesleazyfamily2|thesorrowofaperfectlyhealthygirl|thestoryof15beautifulgirlsadrift|thestoryoflittlemonica|thesupersadistpresidentmainaisdominatedbythemnote|thetalestrilogy|thetelepathistaiqsaiko|thetimecoloredscarlet|thetitansbride|thetownentrenchedtrapbodiesstainedinwhite|thetrackteamgirlsaremycumdumps|thetragedyofbelladonna|thetruelegendofthedemongodurotsukidoujiconnectionswiththedevil|thetwofacialsofeve|thetyrantfallsinlove|theurotsuki|thevenusfiles|thewardoforiginalsin|theworshipoffemaleikusei|theガッツ|thisherogirlsadventureisover|thosesciencefreaks|threepiece|tillsummerends|timeforkids|tinderbox|tinyevil|titfuckfamily|todonotsumari|toiletghosthanakovsbrawnyexorcist|toiletghosthanakovsmuscularexorcist|toiletnohanakosanvskukkyoutaimashi|tokineiro|tokiokidoupolice|tokioprivatepolice|tokioprivatepolicepoliziotterobottonipistoni|tokio機動ポリス|tokubetsubyoutou|tokubetsujugyou|tokubetsujugyou2|tokubetsujugyou3slg|tokumusousakanreiandfuko|tokumusousakanreifuko|tokyorequiem|toloveru2017|toloverumultiplicationmaekaraushirokara|toloverutroublemultiplication|toloveるとらぶるmultiplication前から後ろから|tomeiningen|tomorrowsyukinojou|tonarinoienoanettesan|tonarinokanojo|tonarinooneesan|tonightonlyjustforyou|tonysheroineserieskanojowahanayomekouhoseicinderellacollection|tonysヒロインシリーズ彼女は花嫁候補生シンデレラ・コレクション|toohotforteacher|tooikiminibokuwatodokanai|torikohimehakudakumamirenoreijou|torikonochigiri|torikonokusarishojotachioyogosumidaranakusabi|torikonoshizukunatsunogoukakyakusendekegasareruotometachi|torokaseorgasm|toromitsumusumenohitouservicetorottorochuruchurugohoushisasetekudasai|toshidensetsuseries|toshintoshi2|toshintoshiii|toshoshitsunokanojoseisonakimigaochirumade|tougijounosenkianotherstory|toumeiningen|toumeiningenr|tournamentofthegodstitlematch|toushindaimyloverminamitaimechaminami|toushintoshiii|towerofetruria|townofsuccubi|tragicsilence|tragicsilenceshoujoyugi|tragicsilence少女遊戯|transferstudent|travelingfantasies|tresmarias3ninnoseishoujo|triangle|triangleblue|triangleheart|triangleheartsazanamijoshiryo|triangleheartsazanamijoshiryou|tributetokagachisama|tripleecchihhh|tripleecchihhhbonusepisode|tropicalkiss|troubleevocation|trueblue|truebluegaiden|tryallmymighttoenjoyitwithmyeroticskillsinadifferentworld|tryingtobreakupwithsex|tryz|tsfmonogatari|tsf物語|tsubakiironoprigione|tsubakiironopurijioone|tsubakiiroprigeorne|tsugounoyoisexfriend|tsugunai|tsuinosora|tsukikagerou|tsumagakireininattawake|tsumagaonsendecirclenakamanonikubenkininattanodesugaanimeedition|tsumamigui|tsumamigui3|tsumanetori3kairakuniochitainjirukyoushitachi|tsumanetorikanbijutsukyoushinobaai|tsumanetorireibokunoayamachikanojonosentaku|tsumanetoriryoujokurinne|tsumanidamattesokubaikainiikunjanakatta|tsumanohahasayuri|tsumashibori|tsumatomamatoboin|tsumatsumahitodumahitoduma|tsumatsumahitodumaxhitoduma|tsumawodousoukainiikasetara|tsundereinranshoujosukumi|tsunderemasochisttightlytiemeupandcoachme|tsundereprincess|tsunderoseries|tsunmgyuttoshibatteshidoushite|tsunpri|tsunpuri|tsuntsunmaidwaeroerodesu|tsurupetashugokishielfinaochiru|tsuukinkairakuchikandego|tudopeloreidemnioevelogia|twinangels1|twinangels2|twindolls|twindollslegendoftheheavenlybeasts|twinelfprincesseswillanarsura|twitteringbirdsneverflydontstaygold|twitteringbirdsneverflyova|twitteringbirdsneverflythecloudsgather|uchinootoutomajidedekaindakedominikonai|uchiyamaaki|uchuukaizokusara|uchuukaizokusarabonusvideo|uhourenka|ujinbrand|umanoitepecaminosa|umanoitequentecommeuchefenumhotelcpsula|umasentadadasalturas|umlobodesaias|unanocheardienteconmijefeenunhotelcpsula|unavenidadealtura|unbalance|underworld|unexpectedlynaughtyfukami|unforgivable|unikossummervacation|universitygirlsspecialcounseling|unmannedstation|unsweetnetorareochitaonnatachijokyoushikurosekatsukohen|urajutaijima|ura・jutaizima|urbanlegendsseries|urotsukidjiiilegendofthedemonwomb|urotsukidoji3|urotsukidojiiiireturnoftheoverfiend|urotsukidojiiilegendofthedemonwomb|urotsukidojiivinfernoroad|urotsukidojilegendoftheoverfiend|urotsukidojilegendoftheoverfiendmovie|urotsukidojinewsaga|urotsukidojivthefinalchapter|usamimiboukentansekuharashinagarasekaiosukue|usamimiboukentansekuharashinagarasekaiwosukue|ushichichitabehoudai|utsukushikiemonotachinogakuen|utsukushikiseinodendoushireirei|uwakitohonki|valkyriechoukyousementanknoikusaotome10ninshimai|valkyriehazard|vampire|vampires|vampirevixen|vampirevixenspecial|variablegeoneo|venus5|venusbloodbrave|vgneo|vicious|victorianmaidmarianohoushi|vinusfile|violencegekigadavidnohoshi|violencegekigashindavidnohoshiinmadensetsu|violencejackeviltown|violencejackjigokugai|vipergts|vireiumagarotaepegueimeumelhoramigo|virginauction|virginintheschooluniform|virgintouch|virgintouchwellneverfeelthesame|virtuacall|virtuacall2|virtualcall|visionary|vixens|voyeursdigest|wagayanolilianasan|waisetsumissile|wakarerutameniirojikakeshitemita|wakeup|wakeuparia|wakeupariamajokkovirginkikiipatsu|wakeupアリア|wanahakudakumamirenohoukago|wannaspartansexspermax|waraukangofu|watashigatorikoninatteyaru|watashinoshiranaimesunokao|watashiwakairakuizonshou|watchmesinkmyputz|waver|waverウェーバー|weatherreportgirl|welcometohinagikuvirginlostclub|welcometoogenkiclinic|welcometoparadiseisland|welcometopiacarrot|welcometopiacarrot2|welcometothecourtesanspalaceofmystics|welcometotheforestoflewdelves|welcometotheghostbrothel|welcometothesluttyelfvillage|welcometothesukebeelfforest|wetsummerdays|whathappensifrapeislegalized|whatshefellonwasthetipofmydick|whenisummonedasuccubusmymothershowedup|whenthehydrangeasarefalling|whiteblue|whiteheroninn|wickedlessons|wickedwhorehousebustymotherdaughtersacrifice|widow|widowdiariesunderonehousewiththatpersoniadmire|wifediaries|wifeeater|wifeeater3|wifeexchangediary|wifestealingendlessindecency|wifestealingikumiandshizuka|wifeswapdiaries|wifewithwife|willyoumakelove|windofebenbourg|witchofsteelannerose|withmakichan|wivescosplaycafe|wizardgirlambitious|womanizingprivatetutorscuckoldryreportindecentandbustymotherdaughterthreesome|womanizingprivatetutorscuckoldryreportsluttybustymotherdaughter|womanwolfmania|womenatwork|wondermagazineseries|wordsworth|wordsworthgaiden|wordsworthomake|wordsworthouterstory|wordsworthspecial|worldsendharem|wtailscatastrangepresence|w・tailscatastrangepresence|xlboss|xljoushi|xl上司|xpresstrain|xtracredit|yabaifukushuuyamisite|yagamiyuu|yakatajukujo|yakatakannoukitan|yakinbyoutou|yakinbyoutou2|yakinbyoutou3|yakinbyoutouepisode105|yakinbyoutouepisode55|yakinbyoutoukranke|yakinbyoutoukrankekodamaai|yakinbyoutouni|yakinbyoutousan|yakinbyoutouspecials|yamahimenojitsu|yamahimenomi|yamahimenosane|yamiichibabijodorei|yamitsukimurameltylimit|yamitsukipheromone|yarakashi|yarerukodenshaecchi|yariagari|yaribeyakurashi|yarichinbitchbu|yarichinbitchbuova|yarichinbitchclub|yarichinkateikyoushinetorihoukoku|yarichinkateikyoushinetorihoukokudosukebekyonyuuoyakodon|yarimanfudousan|yarimaqueen|yarimokubeachnishuugakuryokoude|yarukimanman|yasujinopornoramayacchimae|yasujispornoramahowaboutthatmovie|yatarayarashiifukamikun|yayoi|yeonaejehanguyeok|yesterdayoncemore|yispheretheastroarmedprincesseslewdbrainwashing|yoasobigurashi|yobaisurushichininnoharame|yogoretakanojo|yogoretashirosawonantoyobu|yokanoken|yokorenboimmoralmother|yokujoubazooka|yorugakuru|yorugakurusquareofthemoon|yosuganosora|yosuganosorainsolitudewhereweareleastalone|youbishoujomirukuchan|youcaninsertitforonlyoneminutesharehousessecretrules|youjuukyoushitsu|youjuukyoushitsugaiden|youjuusensenadventurekid|youkanoken|youkososukebeelfnomorie|youkounoken|youmashoukaneyoukoso|youngersisterjuice|yourmagicalnameisrinawitch|youshou|yubisakiannaininshirudakusettaiokawarisanhaime|yubisakikarahonkinonetsujou2koibitowashouboushi|yubisakikarahonkinonetsujouosananajimiwashouboushi|yuenihitozumawanetorareta|yugusettai|yukanonoharassecretlivestream|yukatanabesinnerthoughts|yukiyoichiyamonogatari|yukiyoruichiyamonogatari|yumegokunokuninoalice|yumekuitsurumikushikigameseisaku|yumemiruotome|yuno|yunyunparadise|yuugao|yuuguusettaikotounogokurakueyoukoso|yuukanmadamclub|yuushachannoboukenwaowatteshimatta|yuushahimemilia|yuushahimemiria|yuutouseiayakanouraomote|yuuwaku|yuuwakucountdown|yuuwakucountdownkagamiakira|zecchourocket|zeronomono|zerosumgame|zerosumgamesexcrime|zettaijunshukyouseikozukurikyokashou|zokugosenzosane|zokukoihime|zokuoujoonnakishiwdogehinroshutsuchijokunomisemonodorei|zokutsumanetoriikumitoshizuka|ztonjingaianimationabeautifulgreednulunulu|zuttosukidatta|zトン人外アニメーションabeautifulgreednulunulu|あいきゃん|あきそら|あきそら夢の中|あげまんと福ちん|あしたの雪之丞|あなたの知らない看護婦性的病棟24時|あねいも|あねきmysweeteldersister|あねちじょマックスハート|あねよめカルテット|あの団地の妻たちは|あらいめんとゆーゆー|いいなり催眠彼女|いくものがかり|いただきっセーエキ|いちごショコラふれーばー|いっしょにエッチ|いまりあ|いもうとはgalかわいい|うさみみボウケンタンセクハラしながら世界を救え|うしちち食べ放題ジ・アニメーション|えっちな身体測定animeedition|えっちーず|えなじぃキョーカ|えろげーhもゲームも開発三昧|えろまめ|えろまんがhもマンガもステップアップ|えろゼミエッチにヤルきにabc|おいでよ水龍敬ランド|おいでよ私立ヤリまり学園|おくさまは天使ミカえる|おしえてreメイド|おしかけ爆乳ギャルハーレム性活|おしゃぶりアナウンサー|おじさんで埋める穴|おっぱいの王者48何も考えず目の前のおっぱい全部しゃぶれ|おっぱいハート彼女はケダモノ発情期ッ|おっぱい学園マーチングバンド部|おっぱインフィニティ|おとぎばなしの鬼ごっこ|おにちちハーレム|おにギュ|おねショタおね|おやすみせっくす|およめさまhoneydays|おるちゅばんエビちゅ|おーばーふろぉ|お元気クリニック|お兄さんおひとりですか|お兄ちゃん朝までずっとギュッてして|お天気お姉さん|お嬢様はhがお好き|お嬢様嫁入り抗争|お見合い相手は教え子強気な問題児|お金がないっ|お隣の贄|かがち様お慰め奉ります寝取られ村淫夜噺|かぎろひ勺景|かぎろひ勺景another|かくしデレ|かくれんぼ|かぐや姫竹取物語|がーるずらっしゅ|きつね娘のエッチなお宿|きみはぐ|きゃんきゃんバニーエクストラ|くのいち・咲夜|くりぃみぃパイ|くりいむレモン|くノ一伝紫陽花|くノ一学園忍法帖|くノ一幕末奇譚|くノ一牡丹|くノ一陵辱伝紫陽花|けものっ娘通信牛娘ベル|けものっ娘通信狸娘ポコラ|けものっ娘通信猫娘ニア|けものっ娘通信鳥娘ルピア|けらく快楽の王|こいなか小田舎で初恋中出しセクシャルライフ|こどもの時間|この会社なにかおかしい|この会社なにかおかしいっ|この恋に気づいて|これってナニ|こわれもの|こわれものii|こんなに優しくされたの|ごっくんドール超次元ピッコちゃん登場|さきゅばみすと・すとーりーのんひゅーまあんらいふ|さくら裂ク散ル花びら|しおふきマーメイド|しくれみ|しごカレエッチな女子大生とドキ2ラブレッスン|しじょくずくし|しゃぶらレンタルエッチなおねえさんとのエロエロレンタルお勉強|しょうたいむ2歌のお姉さんだってしたい|しょうたいむ歌のお姉さんだってしたい|しーくれっとみっしょん潜入捜査官は絶対に負けない|じみへんっ地味子を変えちゃう純異性交遊|じょしおちっ2階から女の子が降ってきた|じょしラク|すぽコン|すヾみ舟|ずっと好きだった|せいかつ指導animeedition|せいこうloseavirginforthefirstterm|せめ・ちち|ぜったい遵守強制子作り許可証|そしてわたしはおじさんに|そしてわたしはセンセイに|その花びらにくちづけをあなたと恋人つなぎ|その警察官ときどき野獣|その警察官ときどき野獣鍛えたカラダに守られ襲われる絶倫生活|そらのいろみずのいろ|それでも妻を愛してる|それでも妻を愛してる2|それゆけまりんちゃん|たゆたゆ|ちっちゃなおなか|ちゅっ2|ちょいすじ|ちょろ・めす・でいず|ちーちゃん開発日記|つまつま人妻人妻|つるぺた守護騎士エルフィナ堕ちる|てにおはっ2ねぇもっとえっちなコトいっぱいしよ|てにおはっ2リミットオーバーまだまだいっぱいエッチしよ|てにおはっ女の子だってホントはえっちだよ|とどの妻り|となりのお姉さん|となりの家のアネットさん|とらいあんぐるblue|とらいあんぐるハートさざなみ女子寮|とらぶるevocation|とろかせおるがずむ|どんぶり家族|どチンピラ|ながちち永井さん|なちゅらるばけーしょん|なまloreなまけもの|なまloreふらちもの|なまイキ生粋荘へようこそ|なりゆきパパ活girls|ぬきたし|ぬきたしova|ねぇしよ|のせわすれ女教師中善寺綾乃の淫鬱なこれから|のぞき彼女|のっと・せくさろいど・エウリィ|はさんであげる|はじめてのおるすばん|はじるす|はとふるママン|はにすか|はるみちゃんのおいた|はーとまーく多め|ばくあね2弟いっぱいしぼっちゃうぞ|ばくあね弟しぼっちゃうぞ|ぱいずりチアリーダーvs搾乳応援団|ひみつのきち|びんかんアスリート|ぴこcocoちこ|ぴことちこ|ぴっちり隙間なくエッチな思い出|ふぇちかの|ふくびきトライアングル双葉はあたふた|ふくびきトライアングル美晴アフター|ふたなり神社は乙女おチポ相談所|ふたりの兄嫁|ふたりエッチ|ふたりエッチtheoneandonlystepuplovestory|ふた部mixふたなりワールド|ぷッつんメイクlove|ぺろぺろてぃーちゃー|ぼくのぴこ|まこちゃん開発日記|ましゅまろいもうとさっきゅばす|まなみの未知との遭入|みさとちゃんの夢日記|みずいろ|みだれうち|みなみの私のハートにタッチして|みやびな先輩|むち無知ッ強制成長中っ|むっつりドスケベロシア義母姉妹の本質見抜いてセックス三昧|めい・king|めがちゅ|めじょく|めんくい|もう一度してみたい|もう挟まずにはいられない星にお願いしたらこんなにおっきくなっちゃった|もう挟まずにはいられない星にお願いしたらこんなにおっきくなっちゃったbonus|もぎたてマリナちゃん|もけもけ大正電動娘arisa|もっかいしよ|ももいろみるく|もんむす・くえすと|やたらやらしい深見くん|やみつきフェロモン|やらかし|やりマン不動産|やる気まんまん|ゆんゆんパラダイス|よあそびぐらしっ|ようこそスケベエルフの森へ|らぶ2quad|らぶりー|らぶコロン|りんかん倶楽部|りユニオン|れすきゅーme|アイカギ|アイドルシスター|アイドル候補生|アイドル強制操作|アイベヤ|アイルmaniax淫魔制服狩り魔女狩りの夜に|アオハルスナッチ|アカイト|アキバ系彼女|アスガルド歪曲のテスタメント|アッチェレランド堕天使たちの囁き|アドバンサー・ティナ|アナルマニアオタクとアナニー大好きなお嬢様奇跡のマッチング|アニメ愛のあわあわアワー|アネキの口内解禁日|アネットさんとリリアナさん|アネハメ俺の初恋が実姉なわけがない|アノコトイイコト|アマカノ|アマネェトモダチンチでこんな事になるなんて|アラルガンド|アルバイトしよっ|アルプスと危険な森|アンジェリウム|アンスイート寝取られ堕ちた女たち|アンスイート寝取られ堕ちた女たち女教師黒瀬勝子編|アンドロイドは経験人数に入りますか|アンドロイドは経験人数に入りますか5日間続けて|アンドロイドは経験人数に入りますか第9話|アンバランス|アンバランスガール|イエナイコト|イクイクサキュバス再教育|イクイクサキュバス再教育落第淫魔の交姦留学日誌|イケナイboy|イケナイboyイカす秘ハンドパワー|イケナイコト|イジラレ復讐催|イジラレ復讐催眠|イチゴ哀歌雑で生イキな妹と割り切れない兄|イノセント少女メモリア|イマコシステム|インゴクダンチ|インモラルーティーン|ウィザードガール・アンビシャス|ウチの弟マジでデカイんだけど見にこない|エイミーと呼ばないでっ|エスパー美少女まなみ|エタニティ深夜の濡恋ちゃんねる|エッチでハッピーピンピンピン|エッチなお姉ちゃんに搾られたい|エルフに淫紋を付ける本|エルフの双子姫ウィランとアルスラ|エルフの教え子と先生|エルフの若奥様|エルフィーナ淫夜ヨルへと売られた王国で|エルフ姫ニィーナ|エロゲで全ては解決できる|エロコンビニ店長|エロマンガみたいな恋しようletsfallinlovetheeromanga|エロリーマン|エロリーマン2|エロ医師|エンコjビッチギャルオジサンとなまパコ性活|エンジェル|エンジェルブレイドパニッシュ|エンジェル・ブレイド|エンゼル・コア|エンドレスセレナーデ|エーベンブルグの風|オオカミさんは食べられたい|オタクに優しいギャルとか巨乳の幼なじみとか|オタクの僕が一軍ギャルと付き合えるまでの話|オタク友達とのセックスは最高に気持ちいい|オトコのコデリバリー|オトコの娘お嬢様っ光と綾奈の秘密コレクション|オトメドメイン|オトメドリ|オトメヒメ|オナホ教室女子全員妊娠計画|オフサイドガール|オリジナルビデオロマンスアニメーション|オーキッドエンブレム|オーパーツオーマン|カガクなヤツら|カスタム隷奴|カチュアアヘりイキ出産シーン|カテキョのセンセ|カテキョのセンセイ|カナリヤは籠の中|カフェ・ジャンキー|カミイラ|カラカラ様のひみつ|カルタグラツキ狂イノ病|カンブリアン|ガイ妖魔覚醒|ガキにもどって犯りなおしっ|ガーデン|キスハグ|キニナルキモチ|キミの名を呼べば|キミはやさしく寝取られる|キメ恋高嶺の華と幼なじみがキマった理由|キャッスルファンタジア聖魔大戦|キャンパス|ギャルズフィクション|ギルティホール|ギルティホール教え子しか指名できない店|クライミライ|クラスで男は僕一人可愛いあの子達に囲まれて|クラスメイトのお母さん後編|クリムゾンガールズ痴漢支配|クレイヴィジ|クレオパトラ|クロイヌ|クールdem|クールディバイシス|グリーングリーンthirteenエロリューションズ|グリーン・アイズ姉キュンより|ケガレボシ・赤|ケガレボシ・青|ケガレボシ紫|ケガレボシ黒|ケダモノたちの住む家で|コスプレチェンジピュア系女子大生の危険な性癖|コスプレ楽園|コスプレ露出研究会|コワレモノ璃沙|コワレモノ璃沙plus|コンビニz|コンビニ少女z|コ・コ・ロ・・・|コートの中の天使達|ゴブリンの巣穴|ゴムをつけてといいましたよね|サキュバスアプリ学園催眠|サキュバスコネクト|サキュバステードライフ|サキュバス喚んだら義母が来た|サグラレ堕メ|サタニカ|サムライホルモン|サレ妻は奪われたい|ザ・サティスファクション|シコやかなるときもハメるときも|シスターブリーダー|シニシスタ|シャイニング・may|ショッキングピンク|ショーヨノイド真琴ちゃん|シークレット・ジャーニー|ジオグラマトン|ジュヴナイルポルノグラフィ|スウィングアウトシスターズ|スカートの中はケダモノでした|スケベエルフ探訪記|スケ番商会キューティレモン|スタイアー放課後のアルバム|ステンレス・ナイト|ストラトスフェラの妖精|ストリンジェンド|ストリンジェンドアッチェレランドultimatumsera|ストリンジェンドエンジェルたちのプライベートレッスンコアmixメガ盛りオカズですよ|ストレッタ|スパイラル・オーヴァ|スポットライト|スリーピース|スーパーエロティックアニメ|セクフレ幼馴染処女と童貞は恥ずかしいってみんなが言うから|セックスが好きで好きで大好きなクラスメイトのあの娘|セックスフレンド|セフレのセンパイ|セフレ学園|セレ・カノ|センシティブ・ポルノグラフ|セーラー戦士ヴィーナスファイブ|セーラー服心療妻科|ゼロの者|ソウル美人記者愛欲インサイダー|タワーオブエトルリア|ダーク・シェル檻の中の艶|ダーリン|チェリー・レイン7番地|チートアイテム管理局のお仕事ex散ヤラれた後だしどうせ全部忘れるから被害者つまみ食いしてもいいよね|ツグナヒ|ツンえむぎゅっと縛って指導して|ツンツンメイドはエロエロです|ツンデレ淫乱少女すくみ|ツンデロシリーズ|ツンプリ|ティンダーボックス|テラストーリー|テレクラの秘密|テレパシスト愛q315サイコ|テンタクルアンドウィッチーズ|ディアレストブルー|ディシプリン|ディテクティブfile1禁断の愛|ディープボイス|デカくてエッチな俺の姉|デキちゃうまで婚|デコデコ|デモニオン外伝|デリバリーちこを頼みたいお姉さん|デーモンバスターズえっちなえっちなデーモン退治|トイレの花子さんvs屈強退魔師|トゥルーブルー|トゥルーブルー外伝|トナリノカノジョ|トライゼット|トレス・マリアス3人の聖処女|トロみつ娘の秘湯サービスとろッとろちゅるちゅるご奉仕させてください|トロピカルkiss|ドsなペット|ドsなマイナ会長サマがmノートに支配されました|ドキドキ母娘レッスン教えてhなお勉強|ドラゴンナイト|ドラゴンナイト4|ドラゴンナイト外伝|ドラゴンピンク|ドラゴン・ライダー|ドリームハザード悪魔のプログラム|ドリームハンターレム麗夢登場|ドリームハンター麗夢麗夢登場|ドロップアウト|ドール沙綾|ナイショの若菜さん|ナイトオブエリン|ナイトテール|ナチュラル|ナチュラル2デュオ|ナチュラルanother|ナツヤスミ|ナナとカオル|ナリイキ姉妹|ニプルへイムの狩人|ニューマノイドキャム|ヌきヌきずっぽしイズム|ヌキどきッrevolution天使と悪魔の搾精バトル|ヌキどきッ天使と悪魔の搾精バトル|ヌーディストビーチに修学旅行で|ヌードルヌード|ヌードルヌード2|ネトカノ|ネトシス|ネトラセラレ|ネトラレヅマ|ネトラレ田辺優香の独白|ノ・ゾ・キ・ア・ナ|ハイヌウェレ収穫の夜|ハニーブロンド2|ハメツの誘惑|ハメハラ|ハレンチ紅門マン遊記|ハンプバング|ハーレムきゃんぷっ|ハーレムタイム|ハーレム・カルトsideharem|ハーレム島へようこそ|バイオレンスジャック地獄街|バイオレンス劇画堕靡泥の星|バイオレンス劇画新・堕靡泥の星淫魔伝説|バイブルブラック|バイブルブラック・オンリー版|バイブルブラック伊万里凌辱現場|バイブルブラック外伝|バカだけどチンチンしゃぶるのだけはじょうずなちーちゃん|バカな妹を利口にするのは俺のだけな件について|バトルキャン2|バブルdeハウスde|バブルdeハウスdeお風呂メーカーのショールームがシェアハウスで|バルテュスティアの輝き|バーチャコール2|パイハメ家族|パコマネわたし今日から名門野球部の性処理係になります|パパだってしたい|パパラブパパとイチャエロしたい娘達と一つ屋根の下で|パパ喝ッ|パレードパレード|パンキーファンキーベイビー|パンチラティーチャー|パンデミック|ヒトヅマライフワンタイムギャル|ヒトリ妻|ヒナギクヴァージンロストクラブへようこそ|ビッチな淫姉さまぁ|ビッチ学園が清純なはずがないっ|ビ・ヨンド|ビーチクビーチ南国乳辱撮影会|ビートショット|ピアニスト|ピジョンブラッド|ピスはめ|ピッコマンの鬼畜道真夜中のみるくパーティー|ピュアピュアぺろぺろプリンセス|ピュアホリック純潔乙女と婚姻カンケイ|ピュアメール|ピンクのカーテン|ファイブカード|ファミレス戦士プリン|ファントム・アルケミアシルヴィアのドキドキ搾精都市計画|フェアリーフォレストレミちゃん|フェラハメりっぷす|フェラピュア御手洗さん家の事情|フォルト|フォルトsサービス新たなる恋敵ライバル|フラッシュバックゲーム|フリフレ|フリフレ2|フルエルクチビルfuzzylips0|フルエルクチビルfuzzylips1|フルーツバージョン|フルール|フロントイノセントもうひとつのレディイノセント|フーリガン|ブラインドナイト|ブラックゲート姦淫の学園|ブラッドロイヤル|プライベートエモーション|プリマドンナ舞|プリンセスナイトカチュア|プリンセスバースト危険日の種付け孕ませ羞恥バトル|プリンセスメモリー|プリンセスラバーova|プリンセス・ロード薔薇と髑髏の紋章|プリーズ・レプ・ミー|プレイプレイプレイ|ヘルタースケルター白濁の村|ペットライフ|ペロペロキャンデー|ペンダント|ホントはえっちな女の子|ボクとみさき先生|ボクと彼女ナースの研修日誌|ボクと彼女女医の診察日誌|ボクの弥生さん|ボクの弥生さん2|ボクの理想の異世界生活|ボディジャック楽しい幽体離脱|ボンデージ・ゲーム深窓の隷嬢達|ボーイ・ミーツ・ハーレム|マイライフアズ|マジカルもえ|マジカルトワイライト|マゾメスソープで逢いましょう|マドンナ完熟ボディcollection|ママぷりっ|ママぼっくい|ママホリック魅惑のママと甘カンケイ|ママ喝っ|マヨヒガのお姉さん|マリッジブルー|ミセスジャンキー|ミッドナイトパンサー|ミニスカ学園|ミネルバの剣士|ミルキィギャルキャッツ愛|ムーンライトソナタ|メイドさんとボイン魂|メイドの館絶望編|メイドインドリーム|メイド召しませ|メイド姉|メイド教育没落貴族瑠璃川椿|メイプルカラーズ|メカ技師リスタの大冒険|メガネnoメガミ|メスのちトラレ|メスダチ|メゾフォルテ|メルティス・クエスト|メンヘラ歩理のヤまないおねだりヘッドホンははずせない|ヤれる子電車エッチ|ヤスジのポルノラマやっちまえ|ヤバい復讐・闇サイト|ヤリチンビッチ部|ヤリチンビッチ部ova|ヤリチン家庭教師ネトリ報告ドスケベ巨乳母娘丼|ヤリモクビーチに修学旅行で|ヤリ上がり|ヤリ部屋暮らし|ヤーリマクィーン|ユーフォリア|ヨゴレタカノジョ|ヨスガノソラ|ラブesエム|ラブはギャルから始まる運命|ラブビッチ優しい女|ラブフォーエヴァー|ラブホリック魅惑の乙女と白濁カンケイ|ラブマシンアニマイド娼婦23号|ラブリディ僕と彼女の七日間|ラブリー・シリーズ|ランジェリーズ|ランジェリー戦士パピヨンローゼ|ランス01光をもとめて|ランス01光をもとめて映像特典リーザスの闇|ランス砂漠のガーディアン|ラヴウェーブ|リアルエロゲシチュエーション|リアルエロゲシチュエーション2|リジネッタさんの冒険|リゾートboin|リトルモニカ物語|リヨン伝説フレア|ルインズシーカー|ルナティックナイト|レイzero|レイカは華麗な僕の女王|レイプマンアニメ・バージョン|レイプレイプレイプ|レイプレイプレイプdvdbox特典映像|レイプ合法化っ|レザーマン|レジデンス|レズ病棟|ロマンスは剣の輝きii|ロリータアニメ|ワルキューレ調教・ザーメンタンクの戦乙女10人姉妹|ワーズ・ワース|ワーズ・ワース外伝|ヴァルキリーハザード|ヴァンパイア|ヴィクトリアメイドマリアの奉仕|ヴィシャス|ヴィジョナリィ|ヴィーナスブラッドブレイヴ|一寸法師|一年ぶりの|一求乳魂|一緒にhしよっ|七瀬恋アニメ|三射面談連鎖する恥辱・調教の学園|下級生2sketchbook|下級生2季花詞集anthology|不思議の国のサキュバス|不純異性交遊大切な君へ|不良にハメられて受精する巨乳お母さん|不貞with人妻ナンパntr温泉旅行先でナカよく種付けされました|世紀末麗魔伝キメイラ|主治医の淫謀|乙女恥曝遊戯|乙女蹂躙遊戯maideninfringementplay|乱交調教メイドになった少女|乳色吐息|二重奏罠に落ちた女たち|亜人がお好きなんですね|交淫天使背徳のリセエンヌ|人付き合いが苦手な未亡人の雪女さんと呪いの指輪|人妻かすみさん|人妻と寝取られ旅行|人妻の唇は缶チューハイの味がして|人妻の唇は缶チューハイの味がしてova|人妻の唇は缶チューハイの味がして郡山結その後|人妻オナペット幸乃さん町内会温泉旅行全裸バスガイド|人妻コスプレ喫茶|人妻コスプレ喫茶2人妻ラブラブ・コスプレova|人妻交姦日記|人妻凌辱参観日|人妻淫乱調教エツコの秘密|人妻蜜と肉|人工少女変身セックスアンドロイド|人形の館|人形使い|人心遊戯|今からアタシ|今までで一番良かったセックス|今日は指輪を外すから|今泉ん家はどうやらギャルの溜まり場になってるらしい|仕舞妻しまいづま姉妹妻3|保健室で逢いましょう|俺が姪かのじょをす理由わけ|俺が姪を犯す理由|俺の指で乱れろ閉店後二人きりのサロンで|俺は彼女を信じてる|個人授業|個人授業schoolgirlreadyforaprivatelesson|借金姉妹|傀儡哀瞳裸外伝|催眠クラス女子全員知らないうちに妊娠してました|催眠凌辱学園|催眠学園|催眠性指導|催眠術2nd|催眠術zero|働くオトナの恋愛事情|僕だけのヘンタイカノジョ|僕だけのヘンタイカノジョもっと|僕と先生と友達のママ|僕にセフレが出来た理由|僕にハーレムセフレが出来た理由|僕のセクシャルハラスメント|僕は小さな淫魔のしもべ|僕らのセックス|僧侶と交わる色欲の夜に|優等生綾香のウラオモテ|優遇接待孤島の極楽へようこそ|元カレとはできなかったセックスしてもいいですか|元カレとはできなかったセッスしてもいいですか|兄嫁はいじっぱり|兄貴の嫁さんなら俺にハメられてヒイヒイ言ってるところだよ|入り浸りギャルにまこ使わせて貰う話animation|八尺八話快樂巡り異形怪奇譚|八神優アニメ|公開便所|内山亜紀|円交少女陸上部ゆっきーの場合|冒険してもいい頃|冥刻學園受胎編|凌成敗学園美少女制裁秘録|凌辱の連鎖|凌辱の都市狂宴のセレモニー|凌辱ゲリラ狩り3|凌辱ファミレス調教メニュー|凌辱人妻温泉|凌辱女子学園|処女はお姉さまに恋してる三つのきら星|処女オークション|初めてのヒトヅマ|初夜ヴァージン・ナイト|初恋時間|初犬2ストレンジ・カインドオブウーマンズagain|別にアンタの為に大きくなったんじゃないんだからねっ|別れるために色仕掛けしてみた|制服は着たままで|制服処女|剣鬼バルゴ|助っ人参上|勇者ちゃんの冒険は終わってしまった|勇者姫ミリア|十二人の女教師|千夜一夜物語|千鶴ちゃん開発日記|午後の紅潮純愛メロウより|卑触家のルール|卑触家びしょくかのルール|卒業痴漢電車|卒業電車|南極28号|危険な森おにごっこ|原罪病棟|厳格クールな先生がアヘボテオチ|双子フタゴノ母ハハ性本能|叱って淫語三咲主任の部下教育編|同じゼミの染谷さんがセクシー女優だった話|同居する粘液|同窓会again|同級生2|同級生クライマックス|同級生リメイク|同級生夏の終わりに|向日葵ハ夜ニ咲ク|君が好き|君の魔名はリナ・ウィッチ|君想ふ恋|哀しみのベラドンナ|哀・奴隷あい・どーる|嘆きの健康優良児|囀る鳥は羽ばたかないdontstaygold|囀る鳥は羽ばたかないthecloudsgather|回复术士的重启人生|回復術士のやり直し|図書室ノ彼女清楚ナ君ガ堕チルマデ|地下幻燈劇画少女椿|堕ちるパート妻年下男との情事に溺れた果てに|堕ちモノrpg聖騎士ルヴィリアス|堕天使たちの狂宴原作ダーティ松本|堕落令嬢箱入りお嬢様寝取られ調教記録|堕落女教師破壊|変貌モラルハザード|夏が終わるまで|夏が終わるまで夏の終わり|夏のゲロは冬の肴|夏休み明けの彼女は|外道学園|夜が来る|夜勤病棟|夜勤病棟kranke|夜勤病棟・参|夜勤病棟・弐|夜勤病棟特別実験記録集|夜這いする七人の孕女|夢喰いつるみく式ゲーム製作|夢獄の国のアリス|夢現の境界|夢見ル乙女|夢魔の街コルネリカ|大きい女の子は好きですか|大人にゃ恋の仕方がわからねぇ|大失禁へレナ|大好きな母|大正偽りブラヰダル身代わり花嫁と軍服の猛愛|大江戸四十八手ふぉうてぃえいと|天使のはばたきjun|天然恋色アルコール|夫婦交歓戻れない夜|失格医師|奇術師魔術師王坂学園探偵部の事件簿|奈美sos|奥さまの回復術|奥様は元ヤリマン|奥様は女子校生|奥様は魔法使い|女スパイ拷問敵の基地は女体拷問所|女子大エッチ相談室|女子高生の腰つき|女教師・裕美の放課後|女教師二十三歳|女教師肉体授業|女狼狂濡|女王様はm奴隷|女神探偵|女神探偵vinusfile|女系家族iii秘密himitsu卑蜜theanime|女系家族淫謀|女魔王メリッサのhな冒険記精液を集めるエロ魔王|奴隷メイドプリンセス|奴隷介護|奴隷兎とアンソニー|奴隷市場|好きだよっ|好きで好きですきで|好みじゃないけどムカつく姉と相性抜群エッチ|好色の忠義くノ一ぼたん|好色一代男|妖獣戦線アドベンチャーkid|妖獣教室|妖獣教室外伝|妖香の剣|妖魔娼館へようこそ|妹でいこう|妹とその友人がエロすぎて俺の股間がヤバイ|妹はgalかわいい|妹ぱらだいす|妹ぱらだいす2|妹ぱらだいす3|妹ビッチに搾られたい|妻が温泉でサークル仲間の肉便器になったのですがanimeedition|妻が綺麗になったワケ|妻しぼり|妻とママとボイン|妻に黙って即売会に行くんじゃなかった|妻の母さゆり|妻みぐい|妻みぐい3|妻を同窓会にいかせたら|妻を同窓会に行かせたら|妻ネトリ3快楽に堕ちた淫汁教師たち|妻ネトリ凌辱輪廻|妻ネトリ姦美術教師の場合|妻ネトリ零僕の過ち彼女の選択|姉summer|姉ちゃんとしようよっ|姉とボイン|姉キュン女子が家に来た|姉妹いじり|姉孕みっくす|姉恋スキ・キライ・ダイスキ|姉汁2白川姉妹におまかせ|姉汁白川三姉妹におまかせ|委員長はアプリを信じてる|委員長は催眠アプリを信じてる|姦染2淫罪都市|姦染5thedaybreak|姦染ballbuster|姦淫特急満潮|姦獄淫辱の実験棟|姫様loveライフ|姫様限定|姫辱プリンセスダブル狩り|姫騎士アンジェリカ|姫騎士オリヴィア|姫騎士リリア|娘ワレモノ|子作り妊活部|子産み島週7で産めるメスたち|孕ませて青龍君|孕ませ屋|学園3華麗なる悦辱|学園で時間よ止まれ|学園の狩猟者|学園の生贄慰み者と化した巨乳不良少女白濁に侵される褐色堕肉の狂宴|学園まりあ爆乳ティーチャーズ|学園ソドム|学園侵触ofthedead|学園侵触xxofthedead|学園催眠隷奴|学園姉妹|学園恥辱の図式|学艶七不思議|宇宙海賊サラ|完全無修正それぞれの放課後|完堕ちx寝取られ家族アナタ許して私たち浮気セックスに本気でハマっちゃったの|完璧お嬢様の私が土下座でマゾ堕ちするちょろインなワケないですわ|実娘あの子の代わりに好きなだけ|宮崎摩耶大図鑑|家属母と姉妹の嬌声|家庭教師x2|家庭教師x催眠2|家庭教師のおねえさん2hの偏差値あげちゃいます|家庭教師のおねえさんhの偏差値あげちゃいます|家庭教師美少年狩り|寝取られた爆乳妻たち|寝取られた爆乳妻たち2|寝取られファイターヤリっちんぐ|対魔忍アサギ|対魔忍アサギ2|対魔忍アサギ3|対魔忍アサギ捕らわれの肉人形|対魔忍ユキカゼ|対魔忍不知火淫欲の奴隷娼婦|小さな蕾のその奥に|小女ラムネ|小悪魔カノジョ|少女x少女x少女|少女から娼女へ|少女セクト|少女小悪魔系蠢く女たち|少女戦機ソウルイーター|少女戦機ブレインジャッカー|少女教育|少女教育re|少女達の茶道ism|少年が大人になった夏|少年メイドクーロ君天使の歌|居候天国|山姫の実|山姫の花|巨乳jがオジさんチポとじゅぽじゅぽいやらしいセックスしてます|巨乳が2人いないと勃起しない夫のために友達を連れてきた妻|巨乳エルフ母娘催眠|巨乳トライ短期集中乳揉みレッスン|巨乳ドスケベ学園|巨乳ファンタジー|巨乳プリンセス催眠|巨乳人妻女教師催眠|巨乳令嬢mc学園|巨乳大家族催眠|巨乳女士官・|巨乳女士官・洗脳催眠|巨乳女戦士・土下座催眠|巨乳家族催眠|巨人族の花嫁|帰ってきたコートの中の天使達|平成ハレンチ学園|平成女学園課外レッスン|幸せなら肉を盛ろうジアニメーション|幻夢館愛欲と凌辱の淫罪|幼なじみと同級生|幼美少女みるくちゃん|异种族风俗娘评鉴指南|当て馬キャラのくせしてスパダリ王子に寵愛されています|影shadow|彷徨う淫らなルナティクス|彼の知らない秘密を入れて|彼女がセパレートをまとう理由|彼女がネコミミに着替えたら|彼女がヤツに抱かれたヒ|彼女が見舞いに来ない理由|彼女は誰とでもセックスする|彼女フェイス|彼女催眠|彼女彼女彼女三姉妹とのドキドキ共同生活|彼女彼女彼女完全版|御先祖賛江|御神楽探偵団|微・笑・女あにめラマミユキちゃんsoshしちゃうゾ|微熱っ娘フラット37c|微熱姫懺悔の章|微熱症候群|微熱約束のとき|必殺痴漢人|忍法乱れからくり|快楽の方程式levelc|快楽殺人調査官コージ|思春期のお勉強|思春期セックス|思春期少女|性指導員のお仕事|性欲つよつよ|性活週間|恋する暴君|恋まぐわい|恋乳ているず|恋乳オーダーおかわり|恋図ふたりの距離|恋愛不要学派|恋糸記念日|恋騎士purelykiss|恥宮のアンドローラ|恥熱カルテthedevilishcherry|恥辱の制服|恥辱監禁堕ちた天使たち|恥辱診察室|息子の友達に犯されて|悦楽の胤|悪の女幹部|悪の女幹部フルムーンナイト|悪の女幹部フルムーンナイトr|悪戯いたずら|悪霊退散おねがい色神様|悲花陵辱罠にはまった義兄妹ふたり|悶えてよアダムくん|愛しの言霊|愛のカタチエッチな女のコは嫌いですか|愛は鍵の数だけ風俗マンション|愛妻日記|愛姉妹2二人の果実|愛姉妹二人の果実|愛姉妹蕾汚してください|愛聖天使ラブメアリー悪性受胎|感染ソドム|感染淫欲の連鎖|憧れの女上司が相部屋出張の隣のベッドで絶倫男に寝取られている|懲らしめ|懲らしめ2狂育的デパガ指導|懲罰予備校|懲罰指導学園令嬢更性計画|我が家のリリアナさん|戦乙女スヴィア|戦乙女スヴィア特典映像|戦乙女ヴァルキリー|戦乙女ヴァルキリー2|戦乙女ヴァルキリーg|戦乙女ヴァルキリー真章|手垢塗れの天使|抱かれたい女|指先から本気の熱情2恋人は消防士|指先から本気の熱情幼なじみは消防士|指先案内人汁だく接待おかわり三杯目|指導姦dayafter|援助交配|搾精病棟|操り孕ませdreamnote|擬態催眠|支配の教壇|放課後2|放課後2紗由理|放課後2羞じらう百合姫はなはムレて甘く|放課後initiation|放課後にゃんにゃん|放課後の優等生|放課後マニア倶楽部濃いの欲しいの|放課後恋愛クラブ|放課後濡れた制服|故に人妻は寝取られた|教育指導|断れない母|新エンジェル|新バイブルブラック|新バイブルブラック完全版restored輪廻|新リヨン伝説もう一人のフレア|新リヨン伝説漆黒の魔神|新・最終痴漢電車|新・聖ヤリマン学園援交日記|新・脅迫2傷に咲く花鮮血の紅|新世紀くりいむレモン|新世紀淫魔聖伝|新人ツアーコンダクター里奈ツアーオプション添乗員強制乱交|新体操仮|新体操真|新妻こよみ|新生ふたなりアイドルでかたま系|旅館白鷺|旬花蒐陶|明菜と温泉でhしよっ|春恋乙女|最終痴漢電車|最終痴漢電車next|月花美人|有栖川煉ってホントは女なんだよね|有閑夫人倶楽部|朝からずっしり・ミルクポット|朝まで汁だく母娘丼|未亡人ぬめり合う肉欲と淫らに濡れる蜜壺|未亡人日記憧れのあの女ひとと一つ屋根の下|未必の恋|未来超獣フォビア|本当にあった人妻不倫告白|村又さんの愛情|村又さんの秘密|東京鎮魂歌|校内で一番可愛くて一番おっぱいがデカくて一番オカズにされてる一番スケベな江藤さん|校内写生|桃色望遠鏡animeedition|桜宮姉妹のネトラレ記録|桜春女学院の男優|森のくまさん冬眠中|椎葉さんのウラの顔withイモートリップ|椿色のプリジオーネ|極限特異点3|極限痴漢特異点3|楽園侵触islandofthedead|横恋母immoralmother|樱桃巷7号|欲情バズーカ|武想少女隊ぶれいどブライダーズ|死妹人形|殻の中の小鳥|殻ノ少女|母ちゃんの友達にシコってるところ見られた|母乳ちゃんは射したい|母娘丼おっぱい特盛母乳汁だくで|母娘乱館|気になるルームメイト|気に入った膣にいきなり中出しokなリゾート島|水夏suika真夏の贈り物|水晶の夜蒼い告白より|水着彼女|氷堂伊吹完璧伊吹会長が拘束ドmな理由|汚れた白さを何と呼ぶ|河原崎家の一族|河原崎家の一族2|洗い屋さん俺とアイツが女湯で|洗濯屋しんちゃん|流聖天使プリマヴェール|浮気と本気|淫の方程式|淫モラル・ゲームマスター|淫堕の姫騎士ジャンヌ|淫夢2恥辱の果肉祭|淫夢学園|淫夢生贄の宴|淫妖蟲・蝕凌触島退魔録|淫妖蟲凌触学園退魔録|淫妖蟲悦|淫妖蟲悦怪楽変化退魔録|淫妖蟲蝕凌触島退魔録完全版|淫妖蟲蝕孕ミ堕チル少女達animeedition|淫娘いんこ|淫欲特急ゼツリンオー|淫母いんぼ|淫獄団地|淫獄病棟|淫獣vs女スパイ|淫獣ねらわれたアイドル|淫獣ねらわれた花嫁|淫獣エイリアン|淫獣大決戦|淫獣女教師|淫獣学園ex|淫獣学園labluegirl|淫獣学園labluegirl復活篇|淫獣家庭教師|淫獣教師|淫獣聖戦xx|淫獣聖戦ツインエンジェル|淫笑う看護婦|淫縛学艶|淫行教師4featエロ議員センセイ|淫行教師の催眠セイ活指導録|淫術の館|淫触王デマール|淫辱の部屋|淫魔大都市beastcity|淫魔妖女|添いカノぎゅっと抱きしめて|清楚で真面目な彼女が最凶ヤリサーに勧誘されたら|清純看護学院新人ナース祐未恥虐の看護実習|満たされて目覚める朝に地味な朝食を|満淫電車|漆黒のシャガ|漣蒼士に処女を捧ぐさあじっくり愛でましょうか|漫喫ハプニング|漫画江戸艶えろばなし|濡れ透けj雨宿りレプ|灼炎のエリス|炎の孕ませおっぱいエロアプリ学園|炎の孕ませもっと発育っ身体測定2|炎の孕ませ乳パイドルマイスター学園z|炎の孕ませ同級生|炎の孕ませ転校生|無人島物語x|無人島物語xx|無自覚な幼馴染と興味本位でヤってみたら|煌きの姉弟妹sexcrime|熟女志願kinbaku|熱砂の惑星|燐月リンゲツ|爆乳bomb|爆乳メイド狩り|爆乳姉妹|爆乳母娘|爆発寸前天使のカウントダウン|片田舎に嫁いできたシア娘とhしまくるお話|牝を狩る村|牝性ペルソナ|牝教師4穢された教壇|牝教師淫辱の教室|特典映像シャロンの手料理vsミューのコスプレvsニーナの既成事実三つ巴の決戦|特別授業|特別授業2|特別授業3slg|特別病棟|特務捜査官レイ風子|狂った教頭断罪の学園|狙われた女神天使エンゼルティアー守った人間達に裏切られて|独身アパートどくだみ荘|猟奇の檻第2章|猥褻ミサイル|王女女騎士wド下品露出恥辱の見世物奴隷|王子の本命は悪役令嬢|理コトワリキミの心の零れた欠片|琥珀色のハンター|甘いイジワル|甘い懲罰私は看守専用ペット|生膣ひゃくぱぁせんと|田舎にはこれくらいしか娯楽がない|田舎の人妻たち|町ぐるみの罠白濁にまみれた肢体|異世界ハーレム物語|異世界ヤリサー|異世界来たのでスケベスキルで全力謳歌しようと思う|異世界迷宮でハーレムを|異世界迷宮でハーレムをova|異世界迷宮でハーレムをロクサーヌと最後まで|異世界迷宮でハーレムを体を洗ったあとは|異国なレトロ|異国色恋浪漫譚|異常痴態実験奴隷|異種族レビュアーズ|痴漢した女子生とその後むさぼり合うようなドエロ純愛|痴漢した女子高生とその後むさぼり合うようなドエロ純愛|痴漢のライセンス|痴漢十人隊|痴漢物語|痴漢者トーマス|痴漢電車|痴魅悶凌|癒してあげルン西遊記|発情スイッチ堕とされた少女達|白き天使達の輪舞|百喜夜行わらし|百日の薔薇|百舌鳥の贄|百鬼一ノ鬼鈴木宏美|監獄戦艦|直子のトロピックエンジェル漂流|相姦連鎖|相姦遊戯|相思相愛ノート|相関遊戯2|真・淫獣学園labluegirl|真・燐月|真・瑠璃色の雪|真・秘湯めぐり|真・超神伝説うろつき童子魔胎伝|真夜中の誘戯ノーラ|真奈美ナミスプライト|真希ちゃんとなう|真版女神探偵vinusfile|真章幻夢館|真面目なキミにハマるカラダ|着ぐるみ戦隊キルティアン|知らないこと知りたいの|社畜シンデレラ|祓魔女シャルロット|祓魔少女シャルロット|神待ちサナちゃん|神曲のグリモワール|神曲のグリモワールユニコの夏休み|神聖昂燐ダクリュオン・ルナ堕聖母誕生|禁断の病棟|私が虜になって犯る|私の知らない妻メスの貌|私は快楽依存症|秘劇画浮世絵千一夜|秘書課ドロップ|秘湯めぐりrape1若女将拉致る初回限定版|秘湯めぐり隠れ湯|秘湯めぐり隠れ湯舞桜編|種付おじさんとntr人妻セックス|種付おじさんとパパっ子jd催眠生活|種付おじさんとパパっ子jd生活|穴の奥のいい秘部ところ|究極のsexアドベンチャーカーマスートラ|究極のシェフは美味しんぼパパ|窓視相愛純愛メロウより|童貞かわいや|第二次裏入学試験|等身大マイラバーミナミ対メカミナミ|箱入少女virginterritory|糸を撚る|純情デカメロン|純情少女エトセトラ|純情銃撃コスプレ少女|純愛まにあっく|素人倶楽部ハメ撮りアニメ完全無修正|素晴らしき国家の築き方|紫陽花の散ル頃に|終末のハーレム|終末ホスピタル|終電後カプセルホテルで上司に微熱伝わる夜|絶頂ロケット|続・妻ネトリ郁美と静香|続・御先祖賛江|続・恋姫|続・王女女騎士wド下品露出恥辱の見世物奴隷|緊縛の館略奪|緋忍伝呀宇種ガウス|緋色の刻|繼園臺七號|继园台七号|美しき性の伝道師麗|美しき獲物たちの学園|美少女コミックロリコンエンジェル蜜の味|美脚性奴会長亜衣|美麗女将・美恵|羞中恥療室|義妹2いもうとツインズ|義妹いもうと|義姉はヤンママ授乳中|義母の吐息背徳心に漂う母の色香|義母散華|聖ブリュンヒルデ学園少女騎士団と純白のパンティ|聖ミカエラ学園漂流記|聖ミカエラ学園漂流記ii|聖ヤリマンシスターズパコパコ日記|聖ヤリマン学園援交日記|聖光閃姫ポニーセレス|聖奴隷学園2|聖娼女性奴育成学園|聖宝晶華セイントライムvnveastubeエロエロ配信edition|聖少・女玩具アリスドール|聖少女戦隊レイカーズex|聖徒会長ヒカル|聖操奴隷|聖泉学淫|聖獣伝ツインドールズ|聖痕のアリア|聖肛女背徳の美臀奴隷|聖華女学院公認竿おじさん|聖贄いけにえ|肉体転移|肉嫁高柳家の人|肉欲玩具宅配人|肉牝r30肉欲に堕ちた牝たち|股人タクシー|肢体を洗う|背徳の境界|背徳の少女|胸キュンはぁとふるcafe|脅迫iiセカンドもうひとつの明日|脅迫囚われた明日|脅迫終わらない明日|脱ぎ脱ぎアニメーション真夜中の誘戯ノーラ|腐界に眠る王女のアバドーン|自宅警備員|自宅警備員2|自宅警備員2019|自慰倒錯|臭作liberty|臭作replay|色情教団|色欲infinite|艶欲ゑんよく|艶笑日本昔ばなし|花の女子アナニュースキャスター・悦子|花平バズーカ|花粉少女注意報|苗床デモンズグラウンド奈落の孕姫|英才狂育|茜ハ摘マレ染メラレル|華・奴隷|蒼い告白|蒼い妖精|虜ノ鎖処女たちを穢す淫らな楔|虜ノ雫夏の豪華客船で穢される処女たち|虜姫白濁まみれの令嬢|蛇と蜘蛛|螺旋回廊|螺旋遡行のディストピア|蠱惑の刻|装煌聖姫イースフィア淫虐の洗脳改造|装甲騎女イリス|裏・受胎島|裸足の放課後|解放区痴漢ハーレム|詩乃先生の誘惑授業|誘惑countdown|誘惑カウントダウン鏡akira|誤爆萌えママ徒然|豚の如き山賊に捕らわれて処女を奪われる巨乳姫騎士女戦士絶対チポなんかに負けたりしない|貴方だけこんばんわ|貴方ハ私ノモノドs彼女とドm彼氏|賢者タイムのスッキリ人妻冒険記|贖罪の教室|超ドmなヘンタイ牝たちをとことん調教いたします縛られて身動きできねえのに腰だけ下から突上げてきやがる|超昂天使エスカレイヤー|超昂閃忍ハルカ|超神伝説うろつき童子|超神伝説うろつき童子完結編|超神伝説うろつき童子放浪篇インフェルノロード|超神伝説うろつき童子未来篇|超神伝説うろつき童子魔胎伝|超能力少女バラバンバ|蹂躙王国エルフ王国は巨大苗床に|身体で解決百鬼屋探偵事務所百鬼屋光の妖怪事件簿|車畜車の中で飼ってます|転生剣奴の子作り闘技場ハーレムコロッセオ|輪奸学園やめてっお母さん見ないで|輪姦媚薬中毒前編逃げ場無し1428人の生徒全員にsexされる令嬢沙也香|輪罠わな白濁まみれの放課後|逆転魔女裁判痴女な魔女に裁かれちゃう|透明人間|透明人間r|通勤快楽痴漢でgo|連結方式|連鎖病棟|遊人ブランド|遠い君に僕は届かない|遺作respect|遺作終劇罪と罰|邪娠娼館淫乱巨乳母娘生贄儀式|都合のよいセックスフレンド|都市伝説シリーズ|野原柚花のヒミツのハイシン|野村病院の人|銀河帝国の滅亡・外伝蒼き狼たちの伝説|鋼鉄の魔女アンネローゼ|錬精術士コレットのhな搾精物語|閉鎖病棟|閉鎖病院|閻魔國アンダーワールド|闇市場オークション美女奴隷|闇憑村めるてぃーりみっと|闘技場の戦姫anotherstory|闘神都市ii|陰キャカップルが陽ギャル達とsexトレーニングする話|陰湿オタクにイカれる妹彼女|陰陽師妖かしの女神淫乱呪縛|陰陽師妖艶絵巻|陸上部女子は俺の生オナホ|隷嬢キャスター淫虐の罠|隷従学園シリーズ|集団痴漢電車|雛鳥の囀|雨芳恋歌|雪夜一夜物語|雷光神姫アイギスマギアpandrasaga3rdignition|電気夢想花|電気夢想花electricfullflowergarden|霊能探偵ミコ|霧中ノ塔|霧谷伯爵家の六姉妹|露出系魔法女子大生クリスティア|青い体験|靡・淫導師美傀淫辱の学園|顔のない月|風紀委員とフーゾク活動|風輪奸山|風間愛アニメ|飯塚先輩ブレザー姉キュンより|飼育彼女|館官能奇譚|駕籠真太郎アニメ作品集|鬼作令和版|鬼父2harvest|鬼父2revenge|鬼父rebirth|鬼父reborn|鬼父rebuild|鬼父refresh|鬼父化ケーション|鬼畜母姉妹調教日記|魂インサート|魍魎の贄|魔が堕ちる夜|魔剣の姫はエロエロです姫騎士の卑猥な拘束っ|魔女は結局その客と|魔将の贄3|魔将の贄3待典映像|魔性の貌かお|魔法のルージュりっぷすてぃっく|魔法の詩保ちゃん|魔法少女えれな|魔法少女はキスして変身かわる|魔法少女アイ|魔法少女アイ参theanime|魔法少女イスカ|魔法少女ノーブル・ローズ|魔法少女メルル|魔法少女沙枝|魔法戦士スイートナイツヒロイン凌辱指令|魔法綺譚zankan斬奸|魔法闘姫リルスティア|魔獣浄化少女ウテア|魔王イブロギアに身を捧げよ|魔界天使ジブリール|魔界天使ジブリール3|魔界天使ジブリールepisode2|魔界騎士イングリッド|魔界騎士イングリッドre|魔界騎士イングリッドreメス豚奴隷に堕ちた魔界騎士|麗辱の館|麻呂の患者はガテン系|黒の教室|黒の断章|黒ギャルになったから親友としてみた|黒ギャルアラカルト|黒姫桎梏の館|黒愛一夜妻館・淫口乱乳録|黒獣クロイヌii|黒獣気高き聖女は白濁に染まる|龍堂寺士門の淫謀";
var __SX_ADULT_AL = "188,203,211,213,214,217,220,221,316,320,368,382,651,692,695,724,736,741,753,755,823,827,828,830,972,977,1038,1060,1113,1263,1272,1273,1274,1275,1331,1332,1339,1342,1353,1359,1360,1383,1385,1386,1387,1388,1389,1390,1401,1402,1403,1404,1405,1406,1407,1408,1499,1510,1511,1512,1513,1558,1595,1632,1633,1634,1635,1636,1639,1702,1763,1770,1779,1780,1781,1782,1783,1784,1785,1786,1787,1788,1791,1821,1834,1895,1896,1995,2007,2021,2070,2134,2135,2136,2137,2138,2139,2140,2145,2148,2185,2186,2187,2188,2189,2190,2191,2194,2195,2208,2209,2239,2240,2266,2275,2276,2315,2324,2325,2326,2327,2328,2329,2338,2339,2340,2341,2342,2343,2344,2345,2348,2349,2350,2351,2352,2353,2357,2359,2360,2368,2370,2371,2372,2373,2374,2375,2376,2377,2378,2379,2380,2394,2395,2396,2410,2411,2412,2413,2430,2431,2432,2433,2434,2435,2436,2437,2438,2439,2440,2441,2442,2443,2444,2445,2446,2447,2469,2479,2480,2505,2506,2507,2530,2531,2532,2533,2539,2540,2541,2551,2588,2590,2610,2681,2721,2755,2788,2794,2798,2821,2838,2841,2852,2858,2859,2861,2862,2863,2864,2866,2867,2868,2869,2870,2871,2872,2873,2874,2875,2883,2894,2896,2917,2935,2936,2943,2944,2945,2946,2955,2956,2957,2958,2959,2960,2977,2979,2981,2982,2988,2989,2990,2991,3034,3038,3039,3040,3046,3048,3050,3056,3058,3062,3063,3066,3074,3078,3082,3093,3094,3102,3105,3107,3108,3109,3140,3160,3171,3210,3211,3220,3239,3250,3254,3286,3300,3301,3302,3303,3307,3308,3309,3324,3329,3334,3350,3370,3377,3378,3379,3380,3382,3383,3384,3385,3393,3396,3402,3403,3411,3422,3427,3428,3439,3442,3452,3454,3478,3479,3526,3527,3529,3530,3531,3532,3534,3536,3537,3538,3539,3540,3541,3542,3543,3551,3553,3556,3557,3558,3559,3560,3562,3563,3564,3565,3566,3567,3569,3578,3580,3581,3582,3583,3584,3586,3587,3622,3628,3633,3635,3636,3639,3643,3644,3645,3648,3649,3679,3680,3681,3705,3706,3707,3711,3728,3729,3747,3771,3793,3795,3802,3824,3826,3833,3883,3888,3890,3895,3896,3902,3908,3910,3911,3912,3916,3917,3918,3919,3920,3921,3922,3939,3940,3941,3942,3944,3945,3950,3951,3953,3970,3976,3980,3981,3982,3983,3992,3995,3998,3999,4000,4004,4009,4010,4011,4017,4027,4034,4042,4057,4084,4127,4149,4157,4161,4164,4178,4260,4278,4304,4310,4340,4342,4350,4355,4356,4357,4358,4360,4363,4364,4365,4369,4378,4379,4399,4400,4463,4473,4479,4480,4487,4488,4489,4490,4491,4492,4493,4494,4495,4496,4497,4498,4502,4541,4555,4556,4557,4558,4560,4561,4562,4575,4590,4600,4601,4603,4604,4606,4607,4608,4638,4644,4645,4653,4675,4692,4693,4697,4698,4699,4700,4701,4714,4717,4729,4730,4731,4732,4763,4774,4775,4799,4802,4803,4813,4816,4817,4818,4819,4820,4821,4822,4824,4825,4832,4833,4834,4840,4841,4842,4848,4849,4852,4866,4867,4868,4946,5049,5054,5097,5101,5107,5108,5109,5117,5154,5159,5160,5172,5173,5190,5191,5194,5208,5209,5210,5211,5212,5213,5214,5259,5281,5285,5315,5316,5321,5324,5347,5383,5391,5393,5398,5399,5400,5401,5402,5403,5408,5411,5423,5424,5427,5439,5455,5464,5522,5540,5541,5542,5543,5544,5545,5546,5547,5548,5550,5551,5552,5553,5555,5556,5557,5558,5559,5560,5561,5563,5564,5565,5566,5567,5568,5569,5570,5571,5572,5573,5575,5576,5586,5587,5588,5589,5590,5603,5605,5606,5607,5608,5609,5610,5611,5612,5613,5614,5621,5643,5644,5645,5646,5648,5649,5651,5653,5663,5664,5665,5674,5686,5687,5733,5743,5762,5773,5890,5902,5924,5959,5993,6015,6025,6041,6090,6097,6120,6122,6133,6194,6220,6235,6286,6328,6337,6402,6422,6465,6531,6558,6590,6622,6635,6685,6686,6689,6690,6691,6692,6694,6891,6892,6893,6903,6986,6987,7053,7110,7154,7155,7162,7178,7179,7262,7264,7265,7266,7268,7276,7411,7455,7456,7458,7573,7581,7582,7583,7611,7612,7708,7712,7730,7748,7864,7908,7914,7969,8039,8110,8111,8275,8289,8290,8291,8292,8293,8294,8471,8523,8574,8577,8634,8651,8653,8654,8655,8837,8861,8918,8987,9006,9008,9009,9091,9211,9257,9270,9287,9304,9308,9309,9310,9311,9312,9316,9317,9322,9325,9326,9327,9328,9341,9352,9375,9434,9435,9442,9467,9486,9487,9499,9503,9504,9507,9542,9545,9588,9599,9638,9718,9721,9741,9778,9849,9851,9855,9887,9904,9939,9968,9970,10003,10043,10101,10106,10256,10280,10286,10325,10327,10368,10380,10392,10409,10419,10420,10421,10424,10429,10437,10443,10457,10458,10488,10546,10552,10553,10570,10575,10590,10668,10683,10694,10695,10697,10728,10764,10770,10779,10792,10827,10851,10906,10938,11031,11065,11067,11185,11321,11349,11465,11467,11469,11523,11745,11747,11749,11807,11815,11825,11827,11855,11879,11969,11997,12055,12057,12059,12061,12143,12373,12375,12397,12551,12563,12955,12957,12959,12961,12995,12997,13019,13051,13057,13217,13219,13221,13223,13325,13379,13559,13595,13643,13785,13917,13937,13959,14047,14127,14129,14207,14209,14379,14471,14539,14543,14621,14657,14659,14661,14991,14993,14995,15097,15391,15409,15537,15539,15541,15839,15841,15843,15845,15867,16059,16091,16187,16189,16472,16474,16476,16638,16642,16644,16914,17012,17157,17251,17371,17491,17537,17539,17541,17543,17745,17747,17823,17825,17833,17867,18039,18151,18197,18199,18455,18479,18481,18483,18525,18597,18653,18655,18691,18693,18695,18959,19051,19101,19103,19283,19523,19569,19629,19631,19633,19635,19747,19857,19859,20007,20177,20261,20377,20379,20783,20852,20860,20874,20933,20934,21026,21029,21030,21036,21060,21062,21063,21067,21073,21074,21076,21081,21082,21083,21084,21089,21090,21100,21101,21102,21105,21106,21109,21111,21117,21124,21130,21139,21141,21142,21143,21144,21145,21146,21147,21148,21149,21150,21151,21153,21159,21160,21161,21162,21163,21164,21165,21166,21167,21168,21169,21173,21176,21193,21195,21199,21211,21215,21217,21219,21222,21233,21240,21245,21257,21278,21280,21282,21333,21358,21369,21370,21371,21372,21373,21374,21375,21401,21402,21419,21420,21443,21466,21475,21478,21479,21480,21484,21503,21514,21515,21521,21522,21523,21524,21525,21526,21527,21529,21531,21532,21533,21535,21536,21537,21538,21539,21541,21542,21543,21545,21546,21547,21548,21549,21550,21551,21561,21562,21575,21576,21580,21581,21582,21583,21594,21607,21614,21615,21616,21617,21618,21619,21620,21621,21622,21628,21632,21633,21634,21656,21667,21668,21670,21693,21716,21754,21758,21762,21763,21785,21805,21819,21828,21866,21867,21868,21869,21870,21888,21889,87437,87456,87457,97621,97622,97623,97624,97773,97774,97775,97809,97810,97850,97851,97854,97892,97905,97906,97911,97912,97913,97914,98032,98058,98078,98079,98080,98081,98203,98212,98213,98306,98307,98308,98309,98432,98433,98434,98435,98480,98527,98528,98557,98623,98660,98766,98767,98768,98769,98790,98970,98971,98972,99268,99347,99348,99349,99441,99518,99555,99556,99685,99743,99817,99818,99819,99894,99911,99912,99964,100003,100004,100006,100108,100167,100288,100397,100436,100450,100479,100485,100486,100635,100641,100659,100667,100735,100741,100748,100911,100923,101015,101020,101021,101033,101124,101160,101210,101240,101301,101352,101374,101496,101593,101608,101859,101865,101902,101943,101981,102289,102313,102364,102426,102930,103054,103076,103077,103136,103148,103312,103365,103574,103611,103746,103925,104029,104038,104040,104041,104059,104117,104139,104351,104383,104451,104854,104949,104951,104952,104953,104954,104955,104956,104957,105066,105238,105562,105606,105901,105964,105970,106149,106165,106320,106322,106578,106579,107075,107076,107131,107132,107136,107444,107535,107974,108064,108113,108253,108263,108309,108331,108332,108411,108413,108742,108859,108983,109171,109299,109300,109304,109326,109382,109412,109621,110270,110336,110337,110347,110730,110736,111001,111188,111319,111320,111656,112190,112233,112356,112374,112375,112685,112908,112936,113220,113417,113425,113621,113705,113947,114242,114243,114947,114949,115077,115114,115115,115136,115138,115405,115567,115671,115685,115821,116181,116251,116400,116648,116697,116946,117647,117761,117773,118029,118166,118167,118465,118656,118860,119254,119350,119484,119491,119689,119810,119982,120506,121532,121645,121797,122199,122201,122442,122954,123081,123360,123383,123845,124396,124600,125067,125068,125183,125395,125425,125515,125516,125574,126242,126531,126571,126820,127090,127126,128077,128516,128623,128947,129115,129750,129801,129973,130058,130073,130074,130620,130653,130654,130692,130921,131826,132203,132209,133483,134116,134288,134469,134946,135513,135584,135848,136049,136190,136270,136459,136796,137264,137799,137821,138063,138360,138411,138658,138833,139142,139304,139375,139637,139883,140320,140321,140430,140431,140788,140883,141136,141368,142116,142117,142136,142229,143065,143118,143264,143286,143328,144506,144713,144996,145016,145069,145435,146282,146741,146742,146837,146951,147287,147430,147578,147622,147929,148112,148147,148148,148963,150157,151018,151072,151411,151414,151631,151632,152292,152556,152881,152964,153346,153553,153567,153632,154076,154650,154887,155154,155169,155170,155740,156017,156161,156162,157631,157664,157919,159076,159097,160701,160735,161312,161680,161970,162482,162923,163294,164239,164240,164292,164297,164298,165321,165439,165444,165599,166459,166461,166493,166609,166996,167473,167474,168196,168253,168538,168539,168808,168809,168810,168946,168947,169202,169682,169683,169693,169728,169941,170297,170514,170599,170913,170969,171016,171395,171397,172218,172398,172399,173240,173489,174181,174184,174186,174187,174188,174189,174633,174634,174916,175248,175250,175499,176328,176395,176396,176489,176707,176907,177128,177149,177255,177376,177678,177707,177789,177856,178445,178557,179333,179368,179677,179722,179820,179823,180533,180704,180747,180832,182094,182104,182531,183602,183741,183742,183743,183798,184765,184810,184815,184824,185001,185071,185166,185281,185506,185779,186058,186153,186307,186308,186619,186789,186827,186829,187304,187404,188928,188933,189113,189259,191451,191452,191491,191492,192452,192867,193347,193348,193607,193707,194087,194353,194712,195033,195034,195068,195360,196116,196540,196547,196722,196750,198044,198046,198048,198344,198511,198767,199162,199164,200228,200930,201153,201974,201975,202893,202894,202895,202896,203367,204319,204462,204463,204560,206003,206004,206166,206840,206915,206916,207035,208264,208314,208361,208517,208685,208749,209873,209981,209982,210116,211338,211557,212272,212574,212575,212617,212667,212960,213066,213067,213686,213732,213733,214261,214443,214551,215527,215989,216171,216617,216813,216926,217009,217458,217459,217941,218771,218798,218931,219080,220266,220267,220346";
var __SX_ADULT_MAL = "188,203,211,213,214,217,220,221,316,320,368,382,651,692,695,724,736,741,753,755,823,827,828,830,972,977,1038,1060,1113,1263,1272,1273,1274,1275,1331,1332,1339,1342,1353,1359,1360,1383,1385,1386,1387,1388,1389,1390,1401,1402,1403,1404,1405,1406,1407,1408,1499,1510,1511,1512,1513,1558,1595,1632,1633,1634,1635,1636,1639,1702,1763,1770,1779,1780,1781,1782,1783,1784,1785,1786,1787,1788,1791,1821,1834,1895,1896,1995,2007,2021,2070,2134,2135,2136,2137,2138,2139,2140,2145,2148,2185,2186,2187,2188,2189,2190,2191,2194,2195,2208,2209,2239,2240,2266,2275,2276,2315,2324,2325,2326,2327,2328,2329,2338,2339,2340,2341,2342,2343,2344,2345,2348,2349,2350,2351,2352,2353,2357,2359,2360,2368,2370,2371,2372,2373,2374,2375,2376,2377,2378,2379,2380,2394,2395,2396,2410,2411,2412,2413,2430,2431,2432,2433,2434,2435,2436,2437,2438,2439,2440,2441,2442,2443,2444,2445,2446,2447,2469,2479,2480,2505,2506,2507,2530,2531,2532,2533,2539,2540,2541,2551,2588,2590,2610,2681,2721,2755,2788,2794,2798,2821,2838,2841,2852,2858,2859,2861,2862,2863,2864,2866,2867,2868,2869,2870,2871,2872,2873,2874,2875,2883,2894,2896,2917,2935,2936,2943,2944,2945,2946,2955,2956,2957,2958,2959,2960,2977,2979,2981,2982,2988,2989,2990,2991,3034,3038,3039,3040,3046,3048,3050,3056,3058,3062,3063,3066,3074,3078,3082,3093,3094,3102,3105,3107,3108,3109,3140,3160,3171,3210,3211,3220,3239,3250,3254,3286,3300,3301,3302,3303,3307,3308,3309,3324,3329,3334,3350,3370,3377,3378,3379,3380,3382,3383,3384,3385,3393,3396,3402,3403,3411,3422,3427,3428,3439,3442,3452,3454,3478,3479,3526,3527,3529,3530,3531,3532,3534,3536,3537,3538,3539,3540,3541,3542,3543,3551,3553,3556,3557,3558,3559,3560,3562,3563,3564,3565,3566,3567,3569,3578,3580,3581,3582,3583,3584,3586,3587,3622,3628,3633,3635,3636,3639,3643,3644,3645,3648,3649,3679,3680,3681,3705,3706,3707,3711,3728,3729,3747,3771,3793,3795,3802,3824,3826,3833,3883,3888,3890,3895,3896,3902,3908,3910,3911,3912,3916,3917,3918,3919,3920,3921,3922,3939,3940,3941,3942,3944,3945,3950,3951,3953,3970,3976,3980,3981,3982,3983,3992,3995,3998,3999,4000,4004,4009,4010,4011,4017,4027,4034,4042,4057,4084,4127,4149,4157,4161,4164,4178,4260,4278,4304,4310,4340,4342,4350,4355,4356,4357,4358,4360,4363,4364,4365,4369,4378,4379,4399,4400,4463,4473,4479,4480,4487,4488,4489,4490,4491,4492,4493,4494,4495,4496,4497,4498,4502,4541,4555,4556,4557,4558,4560,4561,4562,4575,4590,4600,4601,4603,4604,4606,4607,4608,4638,4644,4645,4653,4675,4692,4693,4697,4698,4699,4700,4701,4714,4717,4729,4730,4731,4732,4763,4774,4775,4799,4802,4803,4813,4816,4817,4818,4819,4820,4821,4822,4824,4825,4832,4833,4834,4840,4841,4842,4848,4849,4852,4866,4867,4868,4946,5049,5054,5097,5101,5107,5108,5109,5117,5154,5159,5160,5172,5173,5190,5191,5194,5208,5209,5210,5211,5212,5213,5214,5259,5281,5285,5315,5316,5321,5324,5347,5383,5391,5393,5398,5399,5400,5401,5402,5403,5408,5411,5423,5424,5427,5439,5455,5464,5522,5540,5541,5542,5543,5544,5545,5546,5547,5548,5550,5551,5552,5553,5555,5556,5557,5558,5559,5560,5561,5563,5564,5565,5566,5567,5568,5569,5570,5571,5572,5573,5575,5576,5586,5587,5588,5589,5590,5603,5605,5606,5607,5608,5609,5610,5611,5612,5613,5614,5621,5643,5644,5645,5646,5648,5649,5651,5653,5663,5664,5665,5674,5686,5687,5733,5743,5762,5773,5890,5902,5924,5959,5993,6015,6025,6041,6090,6097,6120,6122,6133,6194,6220,6235,6286,6328,6337,6402,6422,6465,6531,6558,6590,6622,6635,6685,6686,6689,6690,6691,6692,6694,6891,6892,6893,6903,6986,6987,7053,7110,7154,7155,7162,7178,7179,7262,7264,7265,7266,7268,7276,7411,7455,7456,7458,7573,7581,7582,7583,7611,7612,7708,7712,7730,7748,7864,7908,7914,7969,8039,8110,8111,8275,8289,8290,8291,8292,8293,8294,8471,8523,8574,8577,8634,8651,8652,8653,8654,8655,8837,8861,8918,8987,9006,9008,9009,9091,9211,9257,9270,9287,9304,9308,9309,9310,9311,9312,9316,9317,9322,9325,9326,9327,9328,9341,9352,9375,9434,9435,9442,9467,9486,9487,9499,9503,9504,9507,9542,9545,9588,9599,9638,9718,9721,9741,9778,9849,9851,9855,9887,9904,9939,9968,9970,10003,10043,10101,10106,10256,10280,10286,10325,10327,10368,10380,10392,10409,10419,10420,10421,10424,10429,10437,10443,10457,10458,10488,10546,10552,10553,10570,10575,10590,10668,10683,10694,10695,10697,10728,10764,10770,10779,10792,10827,10851,10906,10938,11031,11065,11067,11185,11321,11349,11465,11467,11469,11523,11745,11747,11749,11807,11815,11825,11827,11855,11879,11969,11997,12055,12057,12059,12061,12143,12373,12375,12397,12551,12563,12955,12957,12959,12961,12995,12997,13019,13051,13057,13217,13219,13221,13223,13325,13379,13559,13595,13643,13785,13917,13937,13959,14047,14127,14129,14207,14209,14379,14471,14539,14543,14657,14659,14661,14991,14993,14995,15097,15391,15409,15537,15539,15541,15839,15841,15843,15845,15867,16059,16091,16187,16189,16472,16474,16476,16638,16642,16644,16914,17012,17157,17251,17371,17491,17537,17539,17541,17543,17745,17747,17823,17825,17833,17867,18039,18151,18197,18199,18455,18479,18481,18483,18525,18597,18653,18655,18691,18693,18695,18959,19051,19101,19103,19283,19523,19569,19629,19631,19633,19635,19747,19857,19859,20007,20177,20261,20377,20379,20589,20757,20801,20849,20959,20995,21001,21059,21069,21097,21349,21363,21393,21513,21521,21597,21751,21829,21925,22039,22069,22081,22119,22181,22347,22429,22543,22655,22815,22901,23033,23047,23101,23171,23247,23305,23475,23477,23479,23519,23665,23677,23719,23761,23985,24021,24271,24273,24317,24327,24357,24377,24453,24641,24743,24745,24849,24851,24911,24967,24987,25055,25345,25667,25669,25877,25923,26031,26059,26081,27363,27413,27603,27747,27879,27881,27909,28157,28169,28309,28311,28313,28517,28519,28779,28859,28961,29083,29085,29111,29261,29307,29573,29575,29703,29705,29730,29807,29808,29809,29852,29915,29916,29992,29994,30128,30132,30242,30243,30249,30269,30454,30460,30543,30583,30614,30658,30702,30741,30770,30812,30817,30891,30898,31101,31117,31118,31189,31331,31397,31400,31401,31403,31424,31518,31652,31687,31740,31788,31789,31810,31885,31886,31995,32016,32063,32195,32238,32239,32267,32355,32405,32423,32484,32518,32587,32620,32667,32833,32864,32872,32895,32982,32997,33104,33125,33138,33153,33165,33220,33231,33291,33322,33393,33505,33514,33515,33588,33750,33768,33769,33865,33960,33962,33979,33981,33993,34015,34030,34107,34168,34246,34311,34312,34361,34388,34399,34491,34492,34506,34529,34530,34638,34639,34659,34740,34747,34758,34759,34795,34821,34823,34895,34899,34937,34959,34963,35000,35028,35029,35178,35238,35343,35446,35498,35499,35512,35558,35573,35581,35592,35629,35726,35727,35780,35781,35827,35891,35926,35931,35936,36010,36021,36033,36051,36052,36109,36121,36122,36137,36198,36225,36254,36256,36461,36689,36720,36721,36737,36755,36840,36849,36876,36889,36895,36933,36956,37088,37089,37127,37222,37223,37224,37233,37281,37287,37320,37340,37360,37405,37474,37585,37659,37699,37771,37815,37939,38030,38031,38032,38033,38034,38035,38036,38037,38038,38039,38095,38107,38141,38212,38252,38260,38265,38330,38339,38453,38470,38513,38620,38621,38708,38732,38760,38775,38779,38797,38798,38831,38865,38866,38975,38994,38995,39042,39058,39068,39085,39299,39337,39365,39392,39466,39471,39526,39530,39640,39680,39731,39761,39794,39795,39800,39803,39842,39963,40010,40022,40023,40048,40131,40212,40217,40254,40305,40336,40337,40398,40399,40471,40472,40491,40519,40520,40521,40639,40658,40700,40746,40750,40801,40819,40855,40922,40941,40959,41200,41207,41211,41212,41235,41236,41260,41261,41282,41290,41332,41370,41375,41396,41397,41466,41512,41691,41793,41794,41795,41824,41848,41946,42031,42048,42141,42223,42224,42324,42383,42414,42517,42591,42592,42714,42756,42757,42848,43013,43015,43016,43426,43465,43466,43467,43791,43793,44044,44192,44193,44194,44211,44524,46701,47591,47792,48178,48392,48421,48422,48449,48450,48467,48468,48513,48568,48626,48651,48652,48654,48697,48698,48755,48843,48880,48889,49020,49095,49222,49223,49295,49329,49335,49353,49430,49460,49524,49580,49637,49734,49752,49760,49762,49922,49943,49944,49945,49948,49987,49989,50051,50156,50161,50192,50208,50237,50251,50336,50434,50435,50436,50469,50487,50488,50622,50634,50654,50804,50958,51065,51088,51217,51294,51338,51463,51594,51662,51663,51664,51721,51722,51723,51736,51737,51988,52104,52185,52197,52244,52245,52252,52281,52402,52561,52617,52717,52752,52904,53070,53204,53229,53257,53258,53425,53492,53506,53677,53678,53702,53724,53725,53946,53947,54015,54353,54622,54623,54629,54849,54912,55003,55145,55146,55161,55162,55181,55512,55524,55526,55547,55548,55616,55691,55849,55850,55902,56153,56154,56402,56497,56511,56512,56654,56778,56779,56800,56852,56905,57044,57198,57283,57470,57501,57660,57661,57662,57789,57860,57861,57936,57937,57969,58121,58122,58123,58148,58185,58215,58242,58278,58563,58564,58616,58638,58641,58642,58732,58776,58783,58873,58888,58890,58891,58892,58905,59118,59119,59120,59173,59185,59328,59403,59404,59407,59523,59697,59698,59706,59804,59840,60044,60147,60182,60216,60351,60390,60443,60470,60494,60495,60512,60553,60629,60642,60720,60784,60857,60980,60993,61023,61164,61165,61166,61232,61319,61353,61538,61539,61583,61599,61627,61628,61694,61742,61788,61789,61790,61909,61910,61935,61936,61937,62106,62145,62314,62315,62316,62328,62339,62349,62353,62369,62379,62380,62406,62537,62577,62578,62686,62689,62897,63026,63027,63046,63074,63084,63096,63158,63159,63232,63248,63310,63330,63345,63394,63520,63582,63619,63657,63765,63810,63846,64053,64070,64095,64128,64146,64250,64291,64292,64298,64373,64404,64405,64529,64530,64531,64542,64823,64884,64899,65020,65035,65038,65116,65117,65234,65269,65270,65281,65567";
var __sxAdultSets = null;
function __sxAdultLoad() {
  if (__sxAdultSets) return __sxAdultSets;
  var n = {}, a = {}, m = {}, i, p;
  p = __SX_ADULT_NAMES.split('|'); for (i = 0; i < p.length; i++) if (p[i]) n[p[i]] = 1;
  p = __SX_ADULT_AL.split(','); for (i = 0; i < p.length; i++) if (p[i]) a[p[i]] = 1;
  p = __SX_ADULT_MAL.split(','); for (i = 0; i < p.length; i++) if (p[i]) m[p[i]] = 1;
  __sxAdultSets = { n: n, a: a, m: m };
  return __sxAdultSets;
}
function __sxIsAdult(item) {
  try {
    if (!item || typeof item !== 'object') return false;
    if (item.isAdult === true || item.adult === true) return true;
    if (/^\s*rx\b/i.test(String(item.rating || ''))) return true;
    var g = item.genres;
    if (g && g.length) for (var i = 0; i < g.length; i++) if (/^hentai$/i.test(String(g[i] && (g[i].name || g[i])))) return true;
    var S = __sxAdultLoad();
    if (item.anilistId != null && S.a[String(item.anilistId)]) return true;
    if (item.malId != null && S.m[String(item.malId)]) return true;
    var names = [item.title, item.native, item.name, item.english, item.romaji].concat(item.providerTitles || [], item.synonyms || []);
    for (var j = 0; j < names.length; j++) {
      if (!names[j]) continue;
      var k = __sxAdultKey(names[j]);
      if (k.length >= 4 && S.n[k]) return true;
    }
  } catch (e) {}
  return false;
}

function cardFor(item) {
  if (!item || item.id == null) return null;
  if (__sxIsAdult(item)) return null;
  var title = clean(item.title || item.native || '');
  if (!title) return null;
  return {
    href: 'anipm:' + item.id,
    title: title,
    image: absolute(item.poster || item.banner || ''),
    id: String(item.id)
  };
}

function cardsFor(items, cap) {
  var seen = {};
  var out = [];
  if (!items || !items.length) return out;
  for (var i = 0; i < items.length && out.length < cap; i++) {
    var card = cardFor(items[i]);
    if (!card || seen[card.href]) continue;
    seen[card.href] = 1;
    out.push(card);
  }
  return out;
}

async function searchResults(query) {
  var q = typeof query === 'string' ? query.trim() : '';
  try {
    if (!q) {
      var home = await getJson(BASE + '/api/anime/home-bootstrap', jsonHeaders());
      var merged = [].concat(home.hero || [], home.trending || []);
      return cardsFor(merged, 30);
    }
    var res = await getJson(BASE + '/api/anime/search?q=' + encodeURIComponent(q), jsonHeaders());
    return cardsFor((res && res.items) || [], 40);
  } catch (e) {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Discovery v1 (config.capabilities.discovery_v1)                      */
/* ------------------------------------------------------------------ */

function feedPath(feed, page) {
  var p = Math.max(1, Math.min(5000, parseInt(page, 10) || 1));
  var base = '/api/anime/catalog?page=' + p + '&limit=30';
  var f = String(feed == null ? '' : feed).toLowerCase();
  if (f === 'romance') return base + '&genre=Romance&sort=trending';
  if (f === 'popular') return base + '&sort=popular';
  if (f === 'trending' || f === 'weekly') return base + '&sort=trending';
  return base;
}

async function discoveryFeed(feedId, page) {
  var p = Math.max(1, parseInt(page, 10) || 1);
  try {
    var data = await getJson(BASE + feedPath(feedId, p), jsonHeaders());
    var items = cardsFor(data && data.items, 30);
    var reported = data && Number(data.page) > 0 ? Number(data.page) : p;
    return {
      items: items,
      page: reported,
      hasMore: !!(data && data.hasNextPage === true) && items.length > 0
    };
  } catch (e) {
    return { items: [], page: p, hasMore: false };
  }
}

async function discoveryHome() {
  var sections = [];

  /* Row sources are independent — one failing call must never empty the home. */
  try {
    var boot = await getJson(BASE + '/api/anime/home-bootstrap', jsonHeaders());
    var hero = cardsFor(boot && boot.hero, 8);
    if (hero.length) {
      sections.push({ id: 'featured', title: 'Featured', style: 'hero', items: hero });
    }
    var weekly = cardsFor(boot && boot.trending, 30);
    if (weekly.length) {
      sections.push({
        id: 'weekly', title: 'Top Weekly', style: 'poster', items: weekly,
        viewAll: { mode: 'feed', feedId: 'trending' }
      });
    }
    var latest = cardsFor(boot && boot.latest, 30);
    if (latest.length) {
      sections.push({ id: 'latest', title: 'Latest Episodes', style: 'poster', items: latest });
    }
  } catch (eBoot) { /* bootstrap rows are optional */ }

  var rows = [
    { id: 'romance', title: 'Top Romance', feed: 'romance' },
    { id: 'popular', title: 'Most Popular', feed: 'popular' }
  ];
  for (var i = 0; i < rows.length; i++) {
    try {
      var d = await getJson(BASE + feedPath(rows[i].feed, 1), jsonHeaders());
      var items = cardsFor(d && d.items, 30);
      if (items.length) {
        sections.push({
          id: rows[i].id, title: rows[i].title, style: 'poster', items: items,
          viewAll: { mode: 'feed', feedId: rows[i].feed }
        });
      }
    } catch (eRow) { /* skip this row only */ }
  }

  /* The LAST poster section with a feed becomes the app's vertical grid — the
   * one that keeps loading as the user scrolls. All Anime is the endless one:
   * ani.pm's catalogue carries 8,900+ titles over ~299 source pages. */
  try {
    var cat = await getJson(BASE + feedPath('all', 1), jsonHeaders());
    var all = cardsFor(cat && cat.items, 30);
    if (all.length) {
      sections.push({
        id: 'all-anime', title: 'All Anime', style: 'poster', items: all,
        viewAll: { mode: 'feed', feedId: 'all' }
      });
    }
  } catch (eAll) { /* grid is optional too */ }

  return { sections: sections };
}

async function loadSeries(id) {
  var key = String(id);
  var hit = seriesCache[key];
  if (hit && (Date.now() - hit.at) < SERIES_TTL) return hit.value;
  var data = await getJson(BASE + '/api/anime/series/' + encodeURIComponent(key) + '?phase=core', jsonHeaders());
  if (!data || typeof data !== 'object' || Number(data.id) !== Number(id)) throw new Error('AniPM series identity mismatch');
  seriesCache[key] = { at: Date.now(), value: data };
  if (Object.keys(seriesCache).length > 60) seriesCache = {};
  return data;
}

async function extractDetails(href) {
  var ref = parseRef(href);
  if (!ref || !ref.id) return { title: '', description: '' };
  var s = await loadSeries(ref.id);
  return {
    title: clean(s.title || ''),
    description: typeof s.synopsis === 'string' ? s.synopsis : '',
    image: absolute(s.poster || ''),
    author: Array.isArray(s.studios) ? s.studios.join(', ') : '',
    status: clean(s.status || ''),
    genres: Array.isArray(s.genres) ? s.genres : [],
    year: s.year
  };
}

async function extractEpisodes(href) {
  var ref = parseRef(href);
  if (!ref || !ref.id) return [];
  var s = await loadSeries(ref.id);
  var eps = Array.isArray(s.episodes) ? s.episodes : [];
  var out = [];
  for (var i = 0; i < eps.length; i++) {
    var e = eps[i];
    if (!e || !(Number(e.number) > 0)) continue;
    out.push({
      number: e.number,
      href: 'anipm:' + ref.id + ':e' + e.number,
      title: clean(e.title) || ('Episode ' + e.number),
      subAvailable: e.sub === true,
      dubAvailable: e.dub === true
    });
  }
  out.sort(function (a, b) { return a.number - b.number; });
  return out;
}

/* ------------------------------------------------------------------ */
/* AES-CBC payload decryption (megaplay `enc` field)                    */
/* Scheme published by the host's own newclient.min.js; pure ES5,       */
/* no typed arrays — ported from the qualified AniKoto module.          */
/* ------------------------------------------------------------------ */

const PLAYER_PAYLOAD_KEY = 'i?LMTAx0Q6,:}50U';
const PLAYER_PAYLOAD_IV = "W0;27ToaUpl_P%'c";
const AES_SBOX = [
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16
];
var AES_INV_SBOX = null;
function aesInvSbox() {
  if (AES_INV_SBOX) return AES_INV_SBOX;
  var inv = new Array(256);
  for (var i = 0; i < 256; i += 1) inv[AES_SBOX[i]] = i;
  AES_INV_SBOX = inv;
  return inv;
}
const AES_RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36, 0x6c, 0xd8, 0xab, 0x4d];
function aesExpandKey256(keyBytes) {
  const Nk = 8;
  const total = 60;
  const w = new Array(total);
  for (let i = 0; i < Nk; i += 1) {
    w[i] = (((keyBytes[4 * i] & 255) << 24) | ((keyBytes[4 * i + 1] & 255) << 16) | ((keyBytes[4 * i + 2] & 255) << 8) | (keyBytes[4 * i + 3] & 255)) >>> 0;
  }
  for (let i = Nk; i < total; i += 1) {
    let t = w[i - 1];
    if (i % Nk === 0) {
      t = ((t << 8) | (t >>> 24)) >>> 0;
      t = ((AES_SBOX[(t >>> 24) & 255] << 24) | (AES_SBOX[(t >>> 16) & 255] << 16) | (AES_SBOX[(t >>> 8) & 255] << 8) | AES_SBOX[t & 255]) >>> 0;
      t = (t ^ ((AES_RCON[(i / Nk) - 1] & 255) << 24)) >>> 0;
    } else if (i % Nk === 4) {
      t = ((AES_SBOX[(t >>> 24) & 255] << 24) | (AES_SBOX[(t >>> 16) & 255] << 16) | (AES_SBOX[(t >>> 8) & 255] << 8) | AES_SBOX[t & 255]) >>> 0;
    }
    w[i] = (w[i - Nk] ^ t) >>> 0;
  }
  return w;
}
function gfMul(a, b) {
  let p = 0;
  for (let i = 0; i < 8; i += 1) {
    if (b & 1) p ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 255;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p & 255;
}
function aesDecryptBlock(block16, w) {
  const inv = aesInvSbox();
  const s = block16.slice(0);
  let i;
  const addRoundKey = function (round) {
    const base = 4 * round;
    for (let j = 0; j < 16; j += 1) s[j] ^= (w[base + (j >> 2)] >>> (24 - 8 * (j & 3))) & 255;
  };
  addRoundKey(14);
  for (let round = 13; round >= 0; round -= 1) {
    let t = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t;
    t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
    t = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t;
    for (i = 0; i < 16; i += 1) s[i] = inv[s[i]];
    addRoundKey(round);
    if (round > 0) {
      for (let c = 0; c < 4; c += 1) {
        const a0 = s[4 * c]; const a1 = s[4 * c + 1]; const a2 = s[4 * c + 2]; const a3 = s[4 * c + 3];
        s[4 * c] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
        s[4 * c + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
        s[4 * c + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
        s[4 * c + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);
      }
    }
  }
  return s;
}
const B64URL_LOOKUP = (function () {
  const table = {};
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  for (let i = 0; i < alphabet.length; i += 1) table[alphabet.charAt(i)] = i;
  return table;
})();
function base64UrlBytes(value) {
  const s = String(value || '').replace(/\+/g, '-').replace(/\//g, '_');
  const out = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charAt(i);
    if (c === '=') break;
    const v = B64URL_LOOKUP[c];
    if (v === undefined) continue;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 255);
    }
  }
  return out;
}
function bytesToText(bytes) {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b < 0x80) { out += String.fromCharCode(b); i += 1; }
    else if (b >= 0xc0 && b < 0xe0 && i + 1 < bytes.length) {
      out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f)); i += 2;
    } else if (b >= 0xe0 && b < 0xf0 && i + 2 < bytes.length) {
      out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f)); i += 3;
    } else if (b >= 0xf0 && i + 3 < bytes.length) {
      const cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12) | ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f);
      const adj = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (adj >> 10), 0xdc00 + (adj & 0x3ff)); i += 4;
    } else { out += String.fromCharCode(b); i += 1; }
  }
  return out;
}
function playerPayloadKeyBytes() {
  const bytes = [];
  for (let i = 0; i < 32; i += 1) bytes.push(i < PLAYER_PAYLOAD_KEY.length ? PLAYER_PAYLOAD_KEY.charCodeAt(i) & 255 : 0);
  return bytes;
}
function decryptPlayerPayload(enc) {
  try {
    if (!enc || typeof enc !== 'string') return null;
    const bytes = base64UrlBytes(enc);
    if (!bytes.length || bytes.length % 16 !== 0) return null;
    const iv = [];
    for (let i = 0; i < 16; i += 1) iv.push(PLAYER_PAYLOAD_IV.charCodeAt(i) & 255);
    const w = aesExpandKey256(playerPayloadKeyBytes());
    const plainBytes = [];
    let prev = iv;
    for (let off = 0; off + 16 <= bytes.length; off += 16) {
      const block = bytes.slice(off, off + 16);
      const dec = aesDecryptBlock(block, w);
      for (let i = 0; i < 16; i += 1) plainBytes.push(dec[i] ^ prev[i]);
      prev = block;
    }
    // PKCS#7 unpad (only when the padding is well formed).
    let outBytes = plainBytes;
    const pad = outBytes.length ? outBytes[outBytes.length - 1] : 0;
    if (pad > 0 && pad <= 16 && pad <= outBytes.length) {
      let ok = true;
      for (let k = 0; k < pad; k += 1) if (outBytes[outBytes.length - 1 - k] !== pad) { ok = false; break; }
      if (ok) outBytes = outBytes.slice(0, outBytes.length - pad);
    }
    const text = bytesToText(outBytes).trim();
    const json = safeJsonParse(text);
    if (json && typeof json === 'object') return json;
    if (/^https?:\/\//i.test(text)) return { file: text };
    return null;
  } catch (e) {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Playback helpers                                                     */
/* ------------------------------------------------------------------ */

function pairRange(range) {
  if (!range || typeof range !== 'object') return null;
  if (range.start == null || range.end == null || typeof range.start === 'boolean' || typeof range.end === 'boolean' ||
      String(range.start).trim() === '' || String(range.end).trim() === '') return null;
  var a = Number(range.start);
  var b = Number(range.end);
  if (!isFinite(a) || !isFinite(b) || a < 0 || b <= a) return null;
  return [a, b];
}

function skipFromRanges(op, ed) {
  var out = {};
  var o = pairRange(op), e = pairRange(ed);
  if (o) { out.introStart = o[0]; out.introEnd = o[1]; }
  if (e) { out.outroStart = e[0]; out.outroEnd = e[1]; }
  if (o || e) {
    out.skip = {};
    if (o) out.skip.op = { start: o[0], end: o[1] };
    if (e) out.skip.ed = { start: e[0], end: e[1] };
  }
  return out;
}

function skipFromBootstrap(skip) {
  if (!skip || typeof skip !== 'object') return {};
  return skipFromRanges(skip.op, skip.ed);
}

function mapSubtitles(list) {
  var out = [];
  if (!Array.isArray(list)) return out;
  for (var i = 0; i < list.length && out.length < 20; i++) {
    var t = list[i];
    if (!t || typeof t.url !== 'string' || t.url.indexOf('https://') !== 0) continue;
    var code = clean(t.srclang || t.lang || t.language || '').toLowerCase();
    var item = {
      url: t.url,
      label: clean(t.label || t.name || code || 'Subtitle') || 'Subtitle',
      language: code
    };
    if (t.headers && typeof t.headers === 'object' && !Array.isArray(t.headers)) {
      var cleanHeaders = {};
      Object.keys(t.headers).forEach(function (key) {
        var value = t.headers[key];
        if (typeof value === 'string' && !/[\r\n]/.test(key + value)) cleanHeaders[key] = value;
      });
      if (Object.keys(cleanHeaders).length) item.headers = cleanHeaders;
    }
    if (t.default === true) item.default = true;
    out.push(item);
  }
  return out;
}

function mapMegaTracks(tracks) {
  var out = [];
  if (!Array.isArray(tracks)) return out;
  /* The caption host (hiddenvertex.top) enforces the same megaplay referer gate
   * as the media host — carry it on every track so any client that fetches a
   * track directly (without merging the route headers) still gets 200. */
  var trackHeaders = {
    'Referer': 'https://' + MEGAPLAY_HOST + '/',
    'Origin': 'https://' + MEGAPLAY_HOST
  };
  for (var i = 0; i < tracks.length && out.length < 20; i++) {
    var t = tracks[i];
    if (!t || typeof t.file !== 'string' || t.file.indexOf('https://') !== 0) continue;
    var label = clean(t.label || t.name || 'Subtitle') || 'Subtitle';
    var code = /^english/i.test(label) ? 'en' : clean(t.srclang || t.language || '').toLowerCase();
    var item = { url: t.file, label: label, language: code, headers: trackHeaders };
    if (t.default === true) item.default = true;
    out.push(item);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* settlar engine ("AniPM" route)                                       */
/* ------------------------------------------------------------------ */

async function trySettlarRoute(boot, num, channel, cacheKey) {
  var selection = boot && typeof boot.settlarSelection === 'string' ? boot.settlarSelection : '';
  if (!selection || selection.length < 16) return null;
  var session;
  try {
    session = await getJson(
      BASE + '/api/anime/settlar/session?selection=' + encodeURIComponent(selection) +
        '&provider=anipm&ep=' + encodeURIComponent(String(num)) +
        '&channel=' + encodeURIComponent(channel) + '&telemetry=0',
      jsonHeaders()
    );
  } catch (e) { return null; }
  var embedUrl = session && typeof session.embedUrl === 'string' ? session.embedUrl : '';
  if (embedUrl.indexOf(EMBED + '/') !== 0) return null;
  var token = queryParam(embedUrl, 't');
  if (!token) return null;
  var res = await fetchRaw(EMBED + '/api/embed/session?t=' + encodeURIComponent(token), embedHeaders(embedUrl));
  if (res.status === 403 || isCloudflareChallenge(res)) {
    settlarBlockedUntil = Date.now() + SETTLAR_BLOCK_TTL;
    return null;
  }
  if (res.status < 200 || res.status >= 300 || !res.text) return null;
  var embedSession = safeJsonParse(res.text);
  if (!embedSession || typeof embedSession !== 'object') return null;
  var mediaUrl = typeof embedSession.source === 'string' ? embedSession.source : '';
  if (!mediaUrl || mediaUrl.indexOf('https://') !== 0 || hostOf(mediaUrl) !== MEDIA_HOST) return null;
  if (embedSession.kind && embedSession.kind !== 'hls') return null;
  return {
    label: 'AniPM · ' + (channel === 'dub' ? 'Dub' : 'Sub'),
    server: 'AniPM',
    url: mediaUrl,
    lang: channel,
    subtitles: mapSubtitles(embedSession.subtitles)
  };
}

/* ------------------------------------------------------------------ */
/* MegaPlay engine ("MegaPlay" route)                                   */
/* ------------------------------------------------------------------ */

function megaPlayPageMeta(html) {
  var source = String(html || '');
  var playerId = (source.match(/data-id=["'](\d{1,12})["']/i) || [])[1] || '';
  var typeMatch = source.match(/type:\s*['"](sub|dub|hsub)['"]/i);
  return {
    playerId: clean(playerId),
    type: typeMatch ? typeMatch[1].toLowerCase() : ''
  };
}

function megaSourceUrl(decrypted) {
  if (!decrypted) return '';
  var candidate = '';
  if (typeof decrypted.file === 'string') candidate = decrypted.file;
  else if (typeof decrypted.url === 'string') candidate = decrypted.url;
  else if (Array.isArray(decrypted.sources) && decrypted.sources.length) {
    var first = decrypted.sources[0] || {};
    candidate = first.file || first.url || '';
  } else if (decrypted.sources && typeof decrypted.sources === 'object') {
    candidate = decrypted.sources.file || decrypted.sources.url || '';
  }
  candidate = clean(candidate);
  if (!candidate || candidate.indexOf('https://') !== 0) return '';
  return candidate;
}

async function tryMegaPlayRoute(backupEmbed, channel, cacheKey) {
  var pageUrl = backupEmbed && typeof backupEmbed.url === 'string' ? backupEmbed.url : '';
  if (!pageUrl || pageUrl.indexOf('https://') !== 0) return null;
  if (hostOf(pageUrl) !== MEGAPLAY_HOST) return null;

  var page = await fetchRaw(pageUrl, {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Referer': BASE + '/'
  });
  if (page.status < 200 || page.status >= 300 || !page.text) return null;
  var meta = megaPlayPageMeta(page.text);
  if (!meta.playerId || !meta.type) return null;
  if ((meta.type === 'dub' && channel !== 'dub') ||
      ((meta.type === 'sub' || meta.type === 'hsub') && channel !== 'sub')) return null;

  var type = meta.type && meta.type !== 'hsub' ? meta.type : channel;
  var headers = {
    'User-Agent': UA,
    'Referer': 'https://' + MEGAPLAY_HOST + '/',
    'Origin': 'https://' + MEGAPLAY_HOST,
    'Accept': 'application/json, text/javascript, */*; q=0.01'
  };
  var idParam = 'id=' + encodeURIComponent(meta.playerId);
  var sourceData = null;
  try {
    sourceData = await getJson('https://' + MEGAPLAY_HOST + '/stream/getSourcesNew?' + idParam + '&' + idParam + '&type=' + encodeURIComponent(type), headers);
  } catch (e) {
    if (providerCooldowns[MEGAPLAY_HOST] > Date.now()) return null;
    try {
      sourceData = await getJson('https://' + MEGAPLAY_HOST + '/stream/getSources?' + idParam + '&' + idParam + '&type=' + encodeURIComponent(type), headers);
    } catch (e2) { sourceData = null; }
  }
  if (!sourceData || typeof sourceData !== 'object') return null;

  var mediaUrl = megaSourceUrl(sourceData);
  if (!mediaUrl && sourceData.enc) {
    mediaUrl = megaSourceUrl(decryptPlayerPayload(sourceData.enc));
  }
  if (!mediaUrl) return null;

  var route = {
    label: 'MegaPlay · ' + (channel === 'dub' ? 'Dub' : 'Sub'),
    server: 'MegaPlay',
    url: mediaUrl,
    lang: channel,
    headers: {
      'Referer': 'https://' + MEGAPLAY_HOST + '/',
      'Origin': 'https://' + MEGAPLAY_HOST
    },
    subtitles: mapMegaTracks(sourceData.tracks)
  };
  return { route: route, intro: sourceData.intro, outro: sourceData.outro };
}

/* ------------------------------------------------------------------ */
/* extractStreamUrl                                                     */
/* ------------------------------------------------------------------ */

async function anikageFetch(url, headers) {
  var host = hostOf(url);
  if (providerCooldowns[host] > Date.now()) return null;
  try {
    var res = await fetchv2(url, headers, 'GET', null);
    var status = Number(res && res.status || 0);
    if (status === 403 || status === 429) {
      providerCooldowns[host] = Date.now() + (status === 403 ? 30 * 60 * 1000 : retryDelay(res));
      return null;
    }
    if (status < 200 || status >= 300) return null;
    return await readPayload(res);
  } catch (e) { return null; }
}

function anikageChildUrl(base, child) {
  var origin = 'https://og.bakayaro.live';
  var value = String(child || '').trim();
  if (value.charAt(0) === '?') return String(base).split(/[?#]/)[0] + value;
  if (/^https:\/\/og\.bakayaro\.live\//i.test(value)) return value;
  if (!value || /^(?:\/\/|[a-z]+:)/i.test(value) || /(?:^|\/)\.\.(?:\/|$)/.test(value)) return '';
  if (value.charAt(0) === '/') return origin + value;
  return String(base).split('?')[0].replace(/[^/]*$/, '') + value;
}

function anikageTrackList(value, wanted) {
  if (Array.isArray(value)) return value;
  return value && typeof value === 'object' && Array.isArray(value[wanted]) ? value[wanted] : [];
}

var ANIKAGE_LANG_CODES = {
  english: 'en', arabic: 'ar', chinese: 'zh', french: 'fr', german: 'de', indonesian: 'id', italian: 'it',
  japanese: 'ja', korean: 'ko', malay: 'ms', polish: 'pl', portuguese: 'pt', russian: 'ru', spanish: 'es',
  thai: 'th', turkish: 'tr', vietnamese: 'vi', hindi: 'hi'
};

function anikageTracks(list, defaults, allowDefault) {
  var out = [], seen = {};
  if (!Array.isArray(list)) return out;
  for (var i = 0; i < list.length && out.length < 20; i += 1) {
    var track = list[i];
    var url = track && (track.url || track.file || track.src);
    /* Newer AniKage payloads (rai) carry an opaque proxy token instead of a URL;
     * the site's own player expands it on the same og.bakayaro.live proxy. */
    if (typeof url === 'string' && /^[A-Za-z0-9_.-]{16,4096}$/.test(url)) url = 'https://og.bakayaro.live/' + url;
    if (typeof url !== 'string' || url.indexOf('https://') !== 0 || seen[url]) continue;
    seen[url] = true;
    var label = clean(track.label || track.name || 'Subtitle') || 'Subtitle';
    var language = clean(track.srclang || track.lang || track.language || '').toLowerCase() ||
      ANIKAGE_LANG_CODES[label.toLowerCase().replace(/\s*\d+$/, '')] || 'und';
    var item = { url: url, label: label, language: language,
      headers: Object.assign({}, defaults, track.headers || {}) };
    if (track.default === true && allowDefault !== false) item.default = true;
    out.push(item);
  }
  /* English first (the player's first track is the usual pick), original order otherwise. */
  return out.filter(function (t) { return t.language === 'en'; }).concat(out.filter(function (t) { return t.language !== 'en'; }));
}

function mergeAnikageMarkers(markers, route) {
  var fallback = skipFromRanges(route && route.intro, route && route.outro);
  if (!pairRange({ start: markers.introStart, end: markers.introEnd }) && fallback.introStart != null) {
    markers.introStart = fallback.introStart; markers.introEnd = fallback.introEnd;
    markers.skip = markers.skip || {}; markers.skip.op = fallback.skip.op;
  }
  if (!pairRange({ start: markers.outroStart, end: markers.outroEnd }) && fallback.outroStart != null) {
    markers.outroStart = fallback.outroStart; markers.outroEnd = fallback.outroEnd;
    markers.skip = markers.skip || {}; markers.skip.ed = fallback.skip.ed;
  }
  return markers;
}

var ANIKAGE_PROVIDERS = ['koto', 'rai'];
var ANIKAGE_PROVIDER_LABELS = { koto: 'AniKage Koto', rai: 'AniKage Rai' };

/* Exact AniList -> AniKage slug lookup (the site's own `lookupSlugs` call):
 * one request, no fuzzy title matching. Falls back to the browse/title match. */
var anikageSlugCache = {};

async function anikageSlug(origin, apiHeaders, id, title) {
  var cachedSlug = anikageSlugCache[String(id)];
  if (cachedSlug && Date.now() - cachedSlug.at < SERIES_TTL) return cachedSlug.slug;
  var slug = await anikageSlugUncached(origin, apiHeaders, id, title);
  if (slug) {
    anikageSlugCache[String(id)] = { at: Date.now(), slug: slug };
    if (Object.keys(anikageSlugCache).length > 60) anikageSlugCache = {};
  }
  return slug;
}

async function anikageSlugUncached(origin, apiHeaders, id, title) {
  var lookup = safeJsonParse(await anikageFetch(origin + '/api/media/anime/slugs?ids=' + encodeURIComponent(String(id)), apiHeaders));
  var direct = lookup && typeof lookup === 'object' ? lookup[String(id)] : '';
  if (typeof direct === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(direct)) return direct;
  if (providerCooldowns[hostOf(origin)] > Date.now()) return '';
  var browse = safeJsonParse(await anikageFetch(origin + '/api/media/anime/browse?q=' + encodeURIComponent(title), apiHeaders));
  var matches = (browse && Array.isArray(browse.data) ? browse.data : []).filter(function (item) {
    return item && Number(item.anilistId) === id;
  });
  if (matches.length !== 1 || !/^[A-Za-z0-9_-]+$/.test(String(matches[0].slug || ''))) return '';
  return matches[0].slug;
}

async function tryAnikageProvider(origin, apiHeaders, endpoint, slug, episode, wanted, provider) {
  var data = safeJsonParse(await anikageFetch(endpoint + '/sources?provider=' + provider + '&lang=' + wanted, apiHeaders));
  if (!data || (data.slug != null && String(data.slug) !== slug) ||
      (data.number != null && Number(data.number) !== episode) ||
      (data.subType != null && String(data.subType).toLowerCase() !== wanted)) return null;
  var entries = Array.isArray(data.sources) ? data.sources : [];
  for (var i = 0; i < entries.length && i < 4; i += 1) {
    var entry = entries[i];
    if (!entry || entry.isM3U8 === false || !/^[A-Za-z0-9_.-]+$/.test(String(entry.url || ''))) continue;
    if (entry.type && String(entry.type).toLowerCase() !== wanted &&
        !(wanted === 'sub' && /^(softsub|hardsub)$/.test(String(entry.type).toLowerCase()))) continue;
    var headers = Object.assign({ 'User-Agent': UA, 'Referer': origin + '/', 'Origin': origin }, data.headers || {}, entry.headers || {});
    var media = 'https://og.bakayaro.live/' + entry.url;
    var playlist = await anikageFetch(media, headers);
    if (!playlist || playlist.indexOf('#EXTM3U') < 0) continue;
    var variants = (playlist.match(/#EXT-X-STREAM-INF:/gi) || []).length;
    if (variants === 1 && !/#EXT-X-MEDIA:/i.test(playlist)) {
      var lines = playlist.split(/\r?\n/).map(function (line) { return line.trim(); });
      var index = lines.findIndex(function (line) { return /^#EXT-X-STREAM-INF:/i.test(line); });
      var next = index + 1;
      while (next < lines.length && (!lines[next] || (lines[next].charAt(0) === '#' && !/^#EXT-X-STREAM-INF:/i.test(lines[next])))) next += 1;
      var child = anikageChildUrl(media, lines[next] && lines[next].charAt(0) !== '#' ? lines[next] : '');
      if (!child) continue;
      var childText = await anikageFetch(child, headers);
      if (!childText || childText.indexOf('#EXTM3U') < 0 || !/#EXTINF:/i.test(childText)) continue;
      media = child;
    } else if (!variants && !/#EXTINF:/i.test(playlist)) continue;
    var captionHeaders = { 'User-Agent': UA, 'Referer': origin + '/', 'Origin': origin };
    /* Dub audio is already English: offer the captions but never force one on. */
    var tracks = anikageTracks([].concat(anikageTrackList(data.subtitles, wanted), anikageTrackList(entry.subtitles, wanted)),
      captionHeaders, wanted !== 'dub');
    var label = ANIKAGE_PROVIDER_LABELS[provider] || 'AniKage';
    return { label: label, server: label, url: media, headers: headers, streamType: 'hls', lang: wanted,
      subtitles: tracks, intro: data.intro, outro: data.outro };
  }
  return null;
}

async function tryAnikageBackup(series, episode, wanted) {
  var id = Number(series && series.anilistId);
  var title = clean(series && series.title);
  if (!Number.isSafeInteger(id) || id <= 0 || !title) return null;
  var episodes = Array.isArray(series.episodes) ? series.episodes : [];
  var matchedEpisodes = episodes.filter(function (item) { return item && Number(item.number) === episode; });
  if (matchedEpisodes.length !== 1 || matchedEpisodes[0][wanted] !== true) return null;
  var origin = 'https://anikage.cc';
  var apiHeaders = { 'User-Agent': UA, 'Accept': 'application/json', 'Referer': origin + '/', 'Origin': origin };
  var slug = await anikageSlug(origin, apiHeaders, id, title);
  if (!slug) return null;
  var endpoint = origin + '/api/media/anime/' + encodeURIComponent(slug) + '/episodes/' + encodeURIComponent(episode);
  var serverData = safeJsonParse(await anikageFetch(endpoint + '/servers', apiHeaders));
  if (!serverData || (serverData.slug != null && String(serverData.slug) !== slug) ||
      (serverData.number != null && Number(serverData.number) !== episode)) return null;
  var rows = Array.isArray(serverData.servers) ? serverData.servers : [];
  for (var p = 0; p < ANIKAGE_PROVIDERS.length; p += 1) {
    var provider = ANIKAGE_PROVIDERS[p];
    var servers = rows.filter(function (row) {
      return row && String(row.id || '') === provider && (!row.providerId || String(row.providerId) === provider) &&
        Array.isArray(row.subTypes) && row.subTypes.some(function (mode) { return String(mode).toLowerCase() === wanted; });
    });
    if (servers.length !== 1) continue;
    if (providerCooldowns[hostOf(origin)] > Date.now()) return null;
    var route = await tryAnikageProvider(origin, apiHeaders, endpoint, slug, episode, wanted, provider);
    if (route) return route;
  }
  return null;
}

function markFail(cacheKey) {
  if (!cacheKey) return;
  streamCache[cacheKey] = { at: Date.now(), ok: false };
}

async function extractStreamUrl(episodeHref, lang) {
  var ref = parseRef(episodeHref);
  if (!ref || !ref.id || !ref.ep) return null;
  var id = ref.id;
  var num = ref.ep;
  var wanted = String(lang == null ? 'sub' : lang).toLowerCase().indexOf('dub') === 0 ? 'dub' : 'sub';
  var cacheKey = '';

  try {
    var source = 'settlar';
    var series = await loadSeries(id);
    var matchingEpisodes = (Array.isArray(series.episodes) ? series.episodes : []).filter(function (item) { return item && Number(item.number) === num; });
    if (matchingEpisodes.length !== 1 || matchingEpisodes[0][wanted] !== true) return { streams: [] };
    if (typeof series.source === 'string' && /^[a-z0-9_-]{1,24}$/.test(series.source)) source = series.source;

    cacheKey = source + ':' + id + ':' + num + ':' + wanted;
    var cached = streamCache[cacheKey];
    if (cached) {
      var age = Date.now() - cached.at;
      if (cached.ok && age < STREAM_TTL) return cached.value;
      if (!cached.ok && age < NEG_TTL) return { streams: [] };
    }

    function bootUrl(forLang) {
      return BASE + '/api/anime/playback-bootstrap/' + encodeURIComponent(source) + '/' +
        encodeURIComponent(String(id)) + '?ep=' + encodeURIComponent(String(num)) +
        '&lang=' + encodeURIComponent(forLang) + '&backup=1';
    }

    var boot = await getJson(bootUrl(wanted), jsonHeaders());
    if (!boot || (boot.id != null && Number(boot.id) !== id) ||
        (boot.episode != null && Number(boot.episode) !== num) ||
        (boot.source != null && String(boot.source) !== source) ||
        (boot.requestedLanguage != null && String(boot.requestedLanguage).toLowerCase() !== wanted) ||
        (boot.effectiveLanguage != null && String(boot.effectiveLanguage).toLowerCase() !== wanted)) return { streams: [] };

    var availability = (boot && boot.availability) || {};
    var channel = wanted;
    if (availability[wanted] !== true) {
      markFail(cacheKey);
      return { streams: [] };
    }

    var settlarRoute = null;
    if (Date.now() >= settlarBlockedUntil) {
      try { settlarRoute = await trySettlarRoute(boot, num, channel, cacheKey); } catch (eS) { settlarRoute = null; }
    }

    var mega = null;
    if (boot && boot.backupEmbed && boot.backupEmbed.available === true) {
      try { mega = await tryMegaPlayRoute(boot.backupEmbed, channel, cacheKey); } catch (eM) { mega = null; }
    }

    var routes = [];
    /* Default-route policy (0.1.0-beta.4): MegaPlay first. The app's default
     * stream is ALSO the stream its downloader fetches, and that downloader
     * (dart:io) only understands STREAM-INF variants - never EXT-X-MEDIA audio
     * renditions - and the settlar media host answers non-NSURLSession clients
     * with a Cloudflare 403 (see the caption note below). Making the muxed,
     * dart-reachable engine the default keeps downloads audible and removes
     * A/V drift; the AniPM (settlar) engine stays as the alternate server. */
    if (mega && mega.route) routes.push(mega.route);
    if (settlarRoute) routes.push(settlarRoute);
    if (!routes.length && series) {
      var anikage = await tryAnikageBackup(series, num, wanted);
      if (anikage) routes.push(anikage);
    }
    if (!routes.length) {
      markFail(cacheKey);
      return { streams: [] };
    }

    var result = { streams: routes, streamType: 'hls' };

    /* Caption reachability: media.settlar.io answers every non-NSURLSession client
     * with a Cloudflare 403, and the APP's cue loader is dart:io on ALL platforms
     * including iOS — so settlar-hosted caption URLs can never load in the player.
     * Prefer the MegaPlay caption set (dart-reachable host, per-track gate headers)
     * and mirror it onto the settlar route as well, so the caption menu works
     * whichever engine the player ends up using. */
    var megaTracks = (mega && mega.route && mega.route.subtitles) || [];
    var settlarTracks = (settlarRoute && settlarRoute.subtitles) || [];
    var subtitles = megaTracks.length ? megaTracks : settlarTracks.length ? settlarTracks : (anikage && anikage.subtitles) || [];
    if (settlarRoute && megaTracks.length) settlarRoute.subtitles = megaTracks;
    if (subtitles.length) result.subtitles = subtitles;

    var markers = skipFromBootstrap(boot.skip);
    if (mega) markers = mergeAnikageMarkers(markers, mega);
    if (anikage) markers = mergeAnikageMarkers(markers, anikage);
    for (var key in markers) {
      if (Object.prototype.hasOwnProperty.call(markers, key)) result[key] = markers[key];
    }

    streamCache[cacheKey] = { at: Date.now(), ok: true, value: result };
    if (Object.keys(streamCache).length > 80) streamCache = {};
    return result;
  } catch (e) {
    markFail(cacheKey);
    return { streams: [] };
  }
}

/* ------------------------------------------------------------------ */

globalThis.searchResults = searchResults;
globalThis.extractDetails = extractDetails;
globalThis.extractEpisodes = extractEpisodes;
globalThis.extractStreamUrl = extractStreamUrl;
globalThis.discoveryHome = discoveryHome;
globalThis.discoveryFeed = discoveryFeed;
