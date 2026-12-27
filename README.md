# StreamSutra (स्ट्रीम सूत्रा)

> **Open-Source Bring-Your-Own-Content (BYOC) Hybrid Media Player for Android (`arm64-v8a`) & Desktop Linux (`Electron`)**
>
> *Hybrid LibVLC + Artplayer/HLS • Stremio v3 BYOC • WebTorrent P2P (Desktop) • Franchise Sagas • OTA Updates • PiP & Multi-View*

[![CI](https://github.com/githubuser45566/streamsutra/actions/workflows/ci.yml/badge.svg)](https://github.com/githubuser45566/streamsutra/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/Code%20License-MIT-blue.svg)](LICENSE)
[![Third-Party Notices](https://img.shields.io/badge/Third--Party-LGPL--2.1%2B%20%7C%20Apache--2.0%20%7C%20MIT-informational.svg)](THIRD_PARTY_NOTICES.md)
[![Android](https://img.shields.io/badge/Android-5.0%2B%20(API%2021--34)-green.svg)](AndroidManifest.xml)
[![Linux](https://img.shields.io/badge/Desktop-Linux%20Electron-blue.svg)](package.json)
[![ABI](https://img.shields.io/badge/ABI-arm64--v8a%20%7C%20x64-lightgrey.svg)](libs/jni/arm64-v8a/)
[![Version](https://img.shields.io/badge/Version-1.5.6-orange.svg)](AndroidManifest.xml)
[![APK Size](https://img.shields.io/badge/APK%20Size-~20%20MB-success.svg)](#building-from-source)

---

## 📖 Overview

**StreamSutra** is an ad-free, open-source multi-platform media player built strictly around the **Bring-Your-Own-Content (BYOC)** model for both **Android (`arm64-v8a`)** and **Desktop Linux (`Electron`)**.

It pairs either an Android native shell (**WebView + `HttpProxy` + bounded chunked `VodRangeProxy` + detached LibVLC `3.0.21 Vetinari` lifecycle**) or a Desktop Electron bridge (**`desktop/http_fetcher.js` + `desktop/epg_parser.js` + `desktop/ota_updater.js` + WebTorrent P2P + single-instance IPC & system VLC handoff**) with a shared HTML/CSS/JS player & discovery interface (**Artplayer `v5.2.5` + `hls.js v1.7.4` + Stremio Addon Protocol v3 client + `SourceRanker` + `FranchiseEngine` + `MediaServerEngine` + `SyncEngine` + SHA-256 OTA web-bundle updater**) across **Live TV**, **Movies**, **TV Series**, and **My Library** to play your own Live IPTV playlists, Xtream Codes accounts, Stalker Portals, XMLTV guides, local `.m3u` files, LAN media servers (Jellyfin/Emby/WebDAV), and user-installed Stremio VOD addons.

---

## 📱 Device & Platform Support, Requirements & Scope

### Supported Platforms
- **Android:** Android `5.0` to Android `14` (`minSdkVersion 21`, `targetSdkVersion 34`), **`arm64-v8a` only** ([libs/jni/arm64-v8a/](libs/jni/arm64-v8a/)). Touch phones/tablets and Android TV / remote D-Pad (`0–9` numpad zapping supported).
- **Desktop Linux (Electron):** Any modern x86_64/arm64 Linux distribution with Node.js `>= 18` (Debian/Ubuntu/Fedora/Arch) and optional system **VLC** (`vlc` on PATH) for MKV/AVI/custom-header streams. Runs the exact same shared `assets/` frontend with top-bar navigation, keyboard shortcuts, fixed local port `127.0.0.1:47821` persistence, SHA-256 OTA updates, and built-in **WebTorrent (`⚡ Stream P2P`)**.

### Built-In vs. User-Provided (BYOC) Features
| Capability | Out-of-the-Box (Built-In) | User-Provided / External Setup Required |
|---|---|---|
| **Sample Channels & Films** | Starter [assets/playlist.m3u](assets/playlist.m3u) + `Open Cinema` CC-BY shorts | Your personal M3U/M3U8 URL, local `.m3u` file, Xtream Codes credentials, or XMLTV EPG URL |
| **VOD Catalogs & Metadata** | `Cinemeta` catalog metadata (`v3-cinemeta.strem.io`) & curated franchise timelines (`FranchiseEngine`) | Optional personal **TMDb v3 API key** for TMDb discovery, `/collection` IDs & episode metadata |
| **Movie & Series Streams** | Legal `Open Cinema` CC-BY sample streams only | Your own **Stremio v3 addon** manifest URLs or local **TorrServe** server (`http://<host>:8090`) |
| **Subtitles & Multi-Audio** | LibVLC embedded SPU/multi-audio + HLS tracks + `OpenSubtitles v3` lookup | None (OpenSubtitles v3 works publicly; local `.srt`/`.vtt` depends on stream/addon) |
| **Skip Intro / Recap / Credits** | Embedded LibVLC chapters + **TheIntroDB v4** anonymous lookups + heuristic fallback | Optional personal **TheIntroDB API key** for higher request limits |

---

## ✨ Key Features

### 📡 1. Hybrid Playback Router (Artplayer + LibVLC `3.0.21`)
- **Pre-Flight Routing (`shouldUseNativeVlcPlayer`):** Live standard `.m3u8` HLS streams run via Artplayer + `hls.js`, while VOD streams, `.mkv`/`.ts`/`.mpd`, extensionless IPTV proxies, and custom-header (`User-Agent`/`Referer`) or non-CORS streams route directly to native **LibVLC** on a dedicated background `ExecutorService` (`mVlcEngineExecutor`) to avoid UI freezes.
- **Hot-Handover & Chunked `VodRangeProxy`:** Live HLS failures automatically hand over to native LibVLC; LibVLC adapts between `fast-zap` and `jitter-shield` (`vod-shield` `25s` handshake) profiles with PTS stall watchdogs (`4.5s` Live / `15s` VOD), while `VodRangeProxy` splits long HTTP VOD streams into fast `4 MiB` range chunks with automatic CDN redirect/token refresh.
- **Top-Left Stream Network HUD & Native HTTP Bridge:** Displays live rolling download speed and `%` downloaded/buffered (`#streamNetworkBadge`), while `HttpProxy` + `AndroidBridge` bypass WebView CORS and mixed-content restrictions for remote M3U/XMLTV/Stremio manifests.

### 🎬 2. Movies, TV Series, Franchises & Stremio v3 BYOC Discovery
- **Stremio Protocol v3 Client:** Supports `/manifest.json`, `/catalog`, `/meta`, `/stream`, and `/subtitles` plus `stremio://` deep links and `AndroidBridge` fallback.
- **Hotstar-Inspired Title Detail UI:** 16:9 hero backdrop, crisp primary `Resume` CTA with bottom progress fill, **`Watch from Beginning S1 E1`**, underlined season tabs (`#seasonTabs`), compact episode list with per-episode progress bars, and direct stream/torrent picker (`⚡`).
- **Franchise & Universe Management (`FranchiseEngine`):** Connects movies and TV spin-offs chronologically across TMDb collections and zero-key Cinemeta search (e.g. *Dune: Part One → Dune: Part Two → Dune: Prophecy*). Includes timeline rails inside `#detailModal` with internal `← Back` stack (`detailNavStack`), Search Universe Banners above results, an **Iconic Franchises & Sagas** rail, and **My Library → Franchises & Universes** custom/pinned sagas with reordering (`↑`/`↓`) and backup export/import.
- **Continue Watching & Timestamp-Safe Source Switching:** Tracks movies and per-episode Series progress (`episodesProgress`), opens Series Detail directly from Continue Watching, preserves live playback timestamps across server/source switches (including TorrServe), and stays docked cleanly across all four tabs without startup auto-play.

### ⏭ 3. Skip Intro / Recap / Preview / Credits & Manual Up Next
- **TheIntroDB v4, Chapters & Sync Controls:** Fetches community timestamps from `https://api.theintrodb.org/v4/media` (`imdb_id` → `tvdb_id` → `tmdb_id` with HTTP `429` backoff and caching), combines embedded LibVLC chapters + skip markers into seekbar dots and an interactive Chapters modal (`#chaptersModal`), includes **Subtitle Sync (`-2s`..`+2s`)** & **Skip Timing Sync (`-5s`..`+5s`)**, and surfaces manual **`Skip Recap` / `Skip Intro` / `Skip Preview`**, **`Up Next`**, and movie **`Next in Saga`** overlays (`#vodSkipIntroBtn`, `#vodNextEpisodeCard`) — never auto-advancing without user confirmation.
- **Fast Next Episode & Smart Source Ranker:** Per-addon timeout deadlines & dead-addon host cooldown stop slow addons from blocking rollover, `SourceRanker` filters/ranks quality/HDR/audio/No-CAM profiles, and `selectBestMatchingStream()` matches `bingeGroup`, addon, CDN host, and quality across episodes.
- **Cloud Sync & Personal Media Servers:** Includes optional **AES-256-GCM GitHub Gist sync + Trakt Device-Code OAuth** (`SyncEngine`) and direct **Jellyfin / Emby / WebDAV** LAN browsing & playback (`MediaServerEngine`).

### 🔄 4. In-App Instant OTA Updates, Security Hardening & Live TV Ergonomics
- **Dual Self-Updater:** `About & Updates` checks `assets/ota_manifest.json` on `main` to pull SHA-256 + byte-length verified HTML/JS/CSS bundle updates in-app without reinstalling the APK (with boot-failure rollback protection and GitHub-pinned update URLs/redirects), and uses Android `FileProvider` for full APK release upgrades when native changes ship.
- **WebView Bridge & Network Hardening:** Gates `AndroidBridge` behind a per-session 256-bit `SecureRandom` closure token injected only in top-level `index.html`, sandboxes `#embedPlayerFrame` (`X-Frame-Options: DENY` / `Cross-Origin-Resource-Policy: same-origin` on app assets), validates cross-origin requests + DNS-resolved SSRF destinations (blocking cloud metadata `169.254.169.254`/link-local and external→loopback redirects while preserving BYOC LAN access) in `HttpProxyHelper` and `VodRangeProxy`, redacts secrets/presigned query signatures from diagnostic logs (`AppLogger` / Desktop `writeLog`), and tightens Desktop Electron local server/navigation boundaries (`main.js` / `desktop/http_fetcher.js`).
- **BYOC Live IPTV:** Remote `.m3u`/`.m3u8`/`.m3u.gz` URLs, local storage `.m3u` files, Xtream Codes API, and compressed XMLTV EPG schedules with IndexedDB caching.
- **Custom Fullscreen HUD:** Swipe surfing, fullscreen channel drawer, dynamic Category/Language/Quality/Country cascading filters, `0–9` keypad + D-Pad TV remote navigation, Quick-Flip recents, and Sleep Timer (`15m`–`120m`).
- **Dual Multi-View Split Screen:** Simultaneous 2-channel live playback with 1-tap audio focus switching.
- **Picture-in-Picture & Diagnostics:** Native Android PiP returning cleanly to the active tab, plus live diagnostic log console (`📋 Logs`) mirroring output to `/sdcard/Download/streamsutra_debug.log`.

---

## 🛠 Architecture & Tech Stack

```text
StreamSutra (org.streamsutra.app — Android API 21–34 arm64-v8a + Desktop Linux Electron)
├── Native Android Shell (src/org/streamsutra/app/)
│   ├── MainActivity.java         # Token-gated WebView bridge, OTA/APK updater, LibVLC, PiP, watchdog
│   ├── HttpProxyHelper.java      # Origin-checked WebView HTTP & custom-header stream proxy
│   ├── VodRangeProxy.java        # 4 MiB chunked VOD HTTP proxy + CDN redirect/range session handler
│   └── EpgParser.java            # Streaming XMLTV parser for Android
│
├── Desktop Linux Shell (Electron)
│   ├── main.js                   # Fixed-port static server (:47821), IPC, VLC spawner, PiP, wake lock
│   ├── preload.js                # StreamSutra AndroidBridge emulator & keyboard shortcuts
│   ├── streamsutra.sh / .desktop # Portable Linux launcher script & XDG desktop entry
│   └── desktop/
│       ├── http_fetcher.js       # CORS-free HTTP/HTTPS fetcher (gzip/deflate/br, redirects, headers)
│       ├── epg_parser.js         # Streaming XMLTV (.xml / .xml.gz) parser matching Android
│       ├── ota_updater.js        # SHA-256 Desktop OTA web-bundle manager with boot rollback
│       └── torrent_streamer.js   # WebTorrent sequential HTTP streamer for magnet playback
│
└── Shared Web Application Layer (assets/)
    ├── index.html                # SPA (Live TV / Movies / TV Series / My Library), HUD, modals
    ├── styles/app.css            # Responsive mobile/desktop-landscape theme & Franchise UI
    ├── stremio_addons.js         # Stremio v3 client, same-source matcher, TheIntroDB v4 client
    ├── discovery_engine.js       # Filtering, sorting, BYOC/TMDb rail & grid orchestration
    ├── franchise_engine.js       # Cross-format Universe resolution & custom saga CRUD
    ├── sources_engine.js         # Stream resolution aggregator
    ├── tmdb_engine.js            # Optional user-key TMDb v3 client & collection fetcher
    ├── ota_manifest.json         # SHA-256 web-bundle manifest (scripts/generate_ota_manifest.js)
    ├── artplayer.js              # Artplayer v5.2.5 (MIT)
    ├── hls.min.js                # hls.js v1.7.4 (Apache-2.0)
    ├── webtor_sdk.js             # Webtor Embed SDK v0.2.19 (MIT)
    └── epg_data.js / playlist.m3u / icon.png / hrtfs/
```

---

## 🖥️ Running on Desktop Linux

### Prerequisites
- **Node.js `>= 18`** & `npm`
- **VLC** (`vlc` on `PATH`, optional) — recommended for `.mkv`/`.avi` and streams requiring custom HTTP headers (`--http-user-agent`, `--http-referrer`)

### Install & Launch
```bash
git clone https://github.com/githubuser45566/streamsutra.git
cd streamsutra
npm install
npm start        # or ./streamsutra.sh
```

- **Desktop Navigation & Shortcuts:** Top-bar segmented tabs (`📺 Live TV`, `🎬 Movies`, `🍿 TV Series`, `📁 My Library`), plus keyboard controls: `F`/`F11` (Fullscreen), `Esc` (Exit/Close), `Space` (Play/Pause), `M` (Mute), `P` (PiP mini-player), `V` (Open in VLC), `↑`/`↓` (Volume).
- **WebTorrent P2P & Persistent Origin:** Embeds a local HTTP server on `http://127.0.0.1:47821` so addons, playlists, and history persist across restarts, and adds **`⚡ Stream P2P`** on torrent results (in-app playback for `.mp4`/`.webm`, VLC streaming for `.mkv`/`.avi`).
- **Instant Desktop OTA:** Checks `assets/ota_manifest.json` and installs SHA-256 verified web updates cleanly into Electron `userData` with boot-failure rollback.

---

## 🚀 Building from Source (Android APK)

StreamSutra uses a **headless shell build (`build_apk.sh`)** with **no Gradle wrapper**, supporting **Termux (on Android)** as well as **Linux / macOS** workstations with Android SDK build-tools.

### Prerequisites
- **On Android (Termux):**
  ```bash
  pkg update
  pkg install openjdk-17 aapt d8 apksigner zipalign nodejs
  ```
- **On Linux / macOS:**
  - JDK 17 (`javac`, `keytool`), Node.js `>= 18`, and Android SDK **Build-Tools `34.0.0`** (`aapt`, `d8`, `zipalign`, `apksigner`) either on `PATH` or pointed to by `ANDROID_HOME` / `ANDROID_BUILD_TOOLS_DIR`.

### Build a Debug-Signed APK (Local Testing & Sideloading)
```bash
git clone https://github.com/githubuser45566/streamsutra.git
cd streamsutra

bash build_apk.sh
```
By default, `build_apk.sh` signs with a standard local `debug.keystore` (password `android`, alias `androiddebugkey`).
- **APK Output:** `./StreamSutra.apk` (`~20 MB`, 4-byte zipaligned, v1/v2/v3 signed).
- **Termux Copy:** When `/sdcard/Download` exists and is writable, also copies to `/sdcard/Download/StreamSutra/StreamSutra.apk` and cleans up any legacy `/sdcard/Download/StreamSutra.apk`.

### Production Release Signing (Maintainers)
Do **not** distribute debug-signed builds as public releases. Supply your private release keystore via environment variables:
```bash
export STREAMSUTRA_KEYSTORE="/path/to/release.keystore"
export STREAMSUTRA_KEY_ALIAS="streamsutra-release"
export STREAMSUTRA_KS_PASS="your-keystore-password"
export STREAMSUTRA_KEY_PASS="your-key-password"
bash build_apk.sh
```

---

## 🧪 Automated Testing & CI Verification

GitHub Actions CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs automatically on pushes and pull requests to `main`:

1. **JS Unit, Protocol & UI Regression Suite (44 tests):**
   ```bash
   node tests/test_stremio_addons.js
   ```
   Covers legal defaults, Stremio v3 normalization/CORS fallback, dead-addon cooldown, `SourceRanker`, `SyncEngine`, `MediaServerEngine`, LibVLC routing/profiles/detached ANR-free teardown, AudioFocus/media-key bridge, `VodRangeProxy` + network HUD, M3U/XMLTV parsing, Subtitle Sync + Chapters UI, TheIntroDB v4 behavior, OTA manifest integrity, `FranchiseEngine`, Android WebView bridge/iframe/proxy security, and SSRF/log-redaction invariants (with mocked HTTP responses).
2. **Desktop Linux Bridge Suite (12 tests):**
   ```bash
   node --test tests/test_desktop_bridge.js
   ```
   Covers `http_fetcher.js` scheme/header/gzip/SSRF guards, `epg_parser.js` gzip XMLTV offsets & chronological sorting, `DesktopOtaManager` SHA-256 path/rollback checks, `AndroidBridge` async IPC & `Escape` parity, single-instance lock & window-state persistence, keyboard shortcuts, fixed-port persistence, Live TV manual pause/log assertions, and MKV/extensionless VLC handoff + PiP pause (`D8`).
3. **4-Tier E2E Test Suite (207 tests across Tiers 1–4):**
   ```bash
   node tests/run_e2e_tests.js
   ```
4. **Headless Android APK Build Check (CI pinned `build-tools;34.0.0`):**
   Validates `bash -n build_apk.sh`, compiles Java + `d8` dex + `libvlc` native packaging cleanly into a debug-signed APK, and verifies alignment and v1/v2/v3 signatures.

> [!NOTE]
> CI verifies the Node.js suites (with mocked WebView/network bridges) and confirms that the APK compiles, packages, aligns, and signs cleanly. **Interactive video playback, PiP, and native LibVLC runtime behavior still require manual on-device testing on an `arm64-v8a` Android device.**

---

## ⚖️ Legal & Third-Party Licenses

> [!IMPORTANT]
> **StreamSutra does NOT host, scrape, provide, or distribute copyrighted movies, TV series, or commercial broadcasts.**

- **First-Party Code:** Licensed under the **MIT License** ([LICENSE](LICENSE)).
- **Third-Party Libraries & Sample Content:** StreamSutra embeds **LGPL-2.1+**, **Apache-2.0**, **Apache-2.0 WITH LLVM-exception**, and **MIT** libraries alongside **CC-BY 3.0** sample Blender Open Movies (`Big Buck Bunny`, `Tears of Steel`, `Sintel`). Starter TV URLs in [assets/playlist.m3u](assets/playlist.m3u) point to third-party public/free-to-air broadcasters under their own terms.
- Read **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)** for complete component versions, copyright attributions, and external BYOC service disclaimers before redistributing binaries.

---

## 🐞 Diagnostic Logs

- **In-App Terminal:** Open `📋 Logs` in the top navigation bar to filter (`ERROR`, `LibVLC`, `Bridge`, `TheIntroDB`) and copy traces.
- **Log File on Device:**
  - **Android:** `/sdcard/Download/streamsutra_debug.log` (mirrored natively by `MainActivity.java`).
  - **Desktop Linux:** `./streamsutra_debug.log` in the app root directory.
