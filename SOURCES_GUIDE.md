# StreamSutra Sources & Compatibility Guide

A practical, test-verified guide to what sources work in StreamSutra, what needs extra setup (BYOC), and what is unsupported or broken.

---

## Quick Status Matrix

| Source / Protocol | Status | How to Use / Setup | Notes & Verified Limits |
| :--- | :--- | :--- | :--- |
| **Stremio Addons (Direct HTTP/HLS/MKV)** | ✅ **Works** | **⚙️ Sources → 🧩 Stremio Addons** (`https://.../manifest.json` or `stremio://...`) | Supports `catalog`, `meta`, `stream`, `subtitles`, `proxyHeaders` (`__hdrs`), CORS bypass via `AndroidBridge`, LibVLC multi-audio/chapters, and `bingeGroup` same-source next episode. |
| **Cinemeta (`v3-cinemeta.strem.io`)** | ✅ **Works** | Pre-installed by default | Provides Movies/Series catalogs and IMDb `tt...` metadata (`HTTP 200`, verified live). Does **not** provide video streams. |
| **OpenSubtitles v3 (`opensubtitles-v3.strem.io`)** | ✅ **Works** | Tap preset chip in **🧩 Stremio Addons** (or used as public fallback) | Verified `HTTP 200` with English-first sorting and UTF-8 / ISO-8859-1 subtitle decoding. |
| **TheIntroDB v4 (`api.theintrodb.org/v4`)** | ✅ **Works** | Built in automatically (optional key in **Sources**) | Verified `HTTP 200`. Shows exact Skip Intro / Recap / Credits only when community timestamps exist; titles without submissions return `404`. |
| **Stremio P2P / Torrents (`infoHash`)** | ⚠️ **Needs TorrServe or External App** | Configure **TorrServe URL** in **⚙️ Sources**, or tap **Flud / VLC / Copy** | StreamSutra has no built-in BitTorrent engine inside WebView/LibVLC; playback requires an active local/LAN TorrServe server or an external torrent client. |
| **Stremio `ytId` Streams** | ⚠️ **Partial** | Returned by addons using `{ ytId }` | Plays inside an embedded YouTube `<iframe>` (`youtube.com/embed/...`). Videos with embed restrictions (`Error 150/153`) fail, and LibVLC tracks/resume/skip do not apply. |
| **Stremio `externalUrl` Streams** | ⚠️ **External Only** | Tap **↗ Open**, **🎬 VLC**, or **📋 Copy** | Cannot play inside the in-app player; opens in Android browser / external player. |
| **IPTV-Org M3U / M3U8 Playlists** | ✅ **Works** | Tap preset chips in **⚙️ Sources** (`India`, `Global FTA`, `News`, `Movies`) or paste any `.m3u` / `.m3u8` URL | Verified `HTTP 200`. Parses `tvg-id`, `tvg-name`, `tvg-logo`, `tvg-chno`, `group-title`, `url-tvg`, and routes `.ts`/extensionless/custom-header feeds to native LibVLC. |
| **Local `.m3u` / `.m3u8` Files** | ✅ **Works** | **⚙️ Sources → Load Local File** | Loaded offline inside WebView without external hosting. |
| **XMLTV EPG Guides (`.xml` / `.xml.gz`)** | ✅ **Works** | Paste URL or tap **Samsung TV / Pluto TV** presets | Native `XmlPullParser` streams huge feeds (14 MB–66 MB) safely without WebView OOM. Large guides (e.g. Pluto TV 66 MB) take ~15–20s to download; conservative matching avoids false attaches. |
| **Xtream Codes (`player_api.php`)** | ⚠️ **Partial** | **⚙️ Sources → Xtream Codes Login** (Server, User, Pass) | Loads Live, VOD, and Series lists (`HTTP`). However, Series items map directly to a single `.m3u8` URL (`.../series/user/pass/{id}.m3u8`) rather than expanding per-season episodes. |
| **Stalker Portal (`portal.php` / MAC)** | ✅ **Works (MAC Cookie + `create_link`)** | **⚙️ Sources → Stalker Portal** | Sends `Cookie: mac=<MAC>`, `X-User-Agent`, `Bearer <token>`, loads `get_genres` category names, resolves `action=create_link`, and forwards `__ua` + `__hdrs` to native LibVLC. |
| **Built-in Starter Playlist (`assets/playlist.m3u`)** | ✅ **Works (Verified Live)** | Loaded automatically on first launch | All 12 starter FTA & Blender CC-BY entries verified `HTTP 200` / `206` (NASA TV, DW English, France 24 EN, Al Jazeera EN, Euronews EN, Red Bull TV, DD News, DD National, Sansad TV, Big Buck Bunny, Tears of Steel, Sintel). |
| **CloudStream (`.cs3`) & Kodi Addons** | ❌ **Not Supported** | — | StreamSutra supports **Stremio Addon Protocol v3** (`manifest.json`), M3U/M3U8, XMLTV, Xtream, and optional TMDb v3 — not `.cs3` extensions or Kodi zip plugins. |

---

## 1. Recommended Setup for Ready-to-Stream Use

1. **Live TV (Free-to-Air Channels):**
   - Open **⚙️ Sources**, then tap **🇮🇳 IPTV-Org India**, **🌍 IPTV-Org Global (FTA)**, or **📰 World News (FTA)** (or paste your personal IPTV M3U URL).
   - For TV Guide data, tap **📡 Samsung TV XMLTV** or paste your provider's XMLTV `.xml` / `.xml.gz` URL.
2. **Movies & TV Series Catalogs:**
   - **Cinemeta** (`Popular`, `New`, `Top Rated`) works immediately with no keys.
   - *(Optional)* Add your personal **TMDb v3 API key** in **⚙️ Sources** to unlock Trending, Bollywood, South Dubbed, Dual Audio, Korean, Anime, Language/Genre filters, and full Season/Episode lists.
3. **Playable Streams (BYOC Stremio Addons):**
   - Open **⚙️ Sources → 🧩 Stremio Addons**.
   - Paste any Stremio v3 manifest URL (`https://.../manifest.json` or `stremio://...`). If the addon needs configuration (like debrid tokens or language filters), open the addon's **⚙️ Configure** page first, copy the generated manifest URL, and install that URL.
   - Tap **💬 OpenSubtitles v3** preset if you want subtitle search enabled across movies and episodes.
4. **P2P / Magnet Streams (Optional):**
   - If your Stremio addon returns torrent `infoHash` results, install/run **TorrServe** on your phone or LAN (`http://127.0.0.1:8090` or `http://192.168.x.x:8090`) and save that URL under **TorrServe** in **⚙️ Sources** for in-app playback.

---

## 2. How Playback Routing Works (What Happens Under the Hood)

- **Artplayer + `hls.js`:** Standard CORS-friendly `.m3u8` Live HLS streams (automatically switches over to native LibVLC after 2 consecutive fatal HLS errors).
- **Native LibVLC (`3.0.21 Vetinari`, `arm64-v8a`):** Used automatically for all VOD files (`.mkv`, `.mp4`, `.avi`), `.ts` / `.mpd` streams, extensionless IPTV proxies, and streams needing custom HTTP headers (`User-Agent`, `Referer`, `Cookie` via `proxyHeaders.request`). Supports multi-audio track switching, embedded subtitles, chapters, and exact timestamp resume.
- **Same-Source Next Episode (`SxxEyy`):** When watching a series episode, tapping **Next Episode** automatically picks the matching addon + `bingeGroup` / provider / quality from your previous episode before falling back to `#sourcesModal`.

---

## 3. Troubleshooting Common Failures

- **"No Direct Addon Streams Found"**: Only `Cinemeta` (metadata) and `Open Cinema` (3 Blender CC-BY demo titles) are active out of the box. Install at least one enabled Stremio addon that provides the `stream` resource.
- **Stream buffers or fails immediately in Live TV**: Tap another mirror or switch from Built-in Starter (`assets/playlist.m3u`) to **IPTV-Org** or your own M3U URL if an upstream broadcaster temporarily goes offline.
- **TMDb filters show empty or fallback rows**: Confirm a valid **TMDb v3 API key** is saved in **⚙️ Sources** and tap **↺ Reset**.
- **Torrent tab shows results, but nothing plays in-app**: Enter a reachable **TorrServe** URL in **⚙️ Sources**, or use **⚡ Stream in Flud** / **🎬 Play in VLC**.
- **Built-in Open Cinema films**: `Big Buck Bunny` streams adaptive HLS from `test-streams.mux.dev`, while `Tears of Steel` and `Sintel` stream CC-BY MP4 files via `archive.org` (all 3 verified working).
