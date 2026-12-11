# StreamSutra (स्ट्रीम सूत्रा)

> **Open-Source Bring-Your-Own-Content (BYOC) Hybrid Media Player for Android (`arm64-v8a`)**
>
> *Hybrid LibVLC + Artplayer/HLS • Stremio v3 BYOC • Multi-View • TV Ergonomics*

[![CI](https://github.com/githubuser45566/streamsutra/actions/workflows/ci.yml/badge.svg)](https://github.com/githubuser45566/streamsutra/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/Code%20License-MIT-blue.svg)](LICENSE)
[![Third-Party Notices](https://img.shields.io/badge/Third--Party-LGPL--2.1%2B%20%7C%20Apache--2.0%20%7C%20MIT-informational.svg)](THIRD_PARTY_NOTICES.md)
[![Android](https://img.shields.io/badge/Android-5.0%2B%20(API%2021--34)-green.svg)](AndroidManifest.xml)
[![ABI](https://img.shields.io/badge/ABI-arm64--v8a-lightgrey.svg)](libs/jni/arm64-v8a/)
[![Version](https://img.shields.io/badge/Version-1.4.0-orange.svg)](AndroidManifest.xml)
[![APK Size](https://img.shields.io/badge/APK%20Size-~20%20MB-success.svg)](#building-from-source)

---

## 📖 Overview

**StreamSutra** is an ad-free, open-source Android media player built strictly around the **Bring-Your-Own-Content (BYOC)** model.

It pairs an Android native shell (**WebView + `HttpProxy` + embedded LibVLC `3.0.21 Vetinari`**) with an in-app HTML/CSS/JS player & discovery interface (**Artplayer `v5.2.5` + `hls.js v1.7.4` + Stremio Addon Protocol v3 client**) to play your own Live IPTV playlists, Xtream Codes accounts, XMLTV guides, local `.m3u` files, and user-installed Stremio VOD addons.

---

## 📱 Device Support, Requirements & Scope

### Supported Devices
- **OS:** Android `5.0` to Android `14` (`minSdkVersion 21`, `targetSdkVersion 34`)
- **CPU Architecture (ABI):** **`arm64-v8a` only**. The bundled native libraries in [libs/jni/arm64-v8a/](libs/jni/arm64-v8a/) target 64-bit ARM devices; older 32-bit `armeabi-v7a` devices and `x86`/`x86_64` emulators without ARM64 translation are not supported by this APK.
- **Hardware / Input:** Touch phones/tablets and Android TV / remote D-Pad (`0–9` numpad zapping supported).

### Built-In vs. User-Provided (BYOC) Features
| Capability | Out-of-the-Box (Built-In) | User-Provided / External Setup Required |
|---|---|---|
| **Sample Channels & Films** | Starter [assets/playlist.m3u](assets/playlist.m3u) + `Open Cinema` CC-BY shorts | Your personal M3U/M3U8 URL, local `.m3u` file, Xtream Codes credentials, or XMLTV EPG URL |
| **VOD Catalogs & Metadata** | `Cinemeta` catalog metadata (`v3-cinemeta.strem.io`) | Optional personal **TMDb v3 API key** for TMDb discovery/episode metadata |
| **Movie & Series Streams** | Legal `Open Cinema` CC-BY sample streams only | Your own **Stremio v3 addon** manifest URLs or local **TorrServe** server (`http://<host>:8090`) |
| **Subtitles & Multi-Audio** | LibVLC embedded SPU/multi-audio + HLS tracks + `OpenSubtitles v3` lookup | None (OpenSubtitles v3 works publicly; local `.srt`/`.vtt` depends on stream/addon) |
| **Skip Intro / Recap / Credits** | Embedded LibVLC chapters + **TheIntroDB v4** anonymous lookups + heuristic fallback | Optional personal **TheIntroDB API key** for higher request limits |

---

## ✨ Key Features

### 📡 1. Hybrid Playback Router (Artplayer + LibVLC `3.0.21`)
- **Pre-Flight Routing (`shouldUseNativeVlcPlayer`):** Live standard `.m3u8` HLS streams run via Artplayer + `hls.js`, while VOD streams, `.mkv`/`.ts`/`.mpd`, extensionless IPTV proxies, and custom-header (`User-Agent`/`Referer`) or non-CORS streams route directly to native **LibVLC** on a dedicated background `ExecutorService` (`mVlcEngineExecutor`) to avoid UI freezes.
- **Hot-Handover & Watchdog Profiles:** Live HLS failures automatically hand over to native LibVLC; LibVLC adapts between `fast-zap` and `jitter-shield` buffering profiles with PTS stall watchdogs (`4.5s` Live / `15s` VOD).
- **Local `HttpProxy` & Native HTTP Bridge:** Bypasses WebView CORS and mixed-content restrictions for remote M3U/XMLTV/Stremio manifests and custom-header streams.

### 🎬 2. Movies, Series & Stremio v3 BYOC Discovery
- **Stremio Protocol v3 Client:** Supports `/manifest.json`, `/catalog`, `/meta`, `/stream`, and `/subtitles` plus `stremio://` deep links and `AndroidBridge` fallback.
- **Hotstar-Inspired Title Detail UI:** 16:9 hero backdrop, crisp primary `Resume` CTA with bottom progress fill, **`Watch from Beginning S1 E1`**, underlined season tabs (`#seasonTabs`), compact episode list with per-episode progress bars, and direct stream/torrent picker (`⚡`).
- **Continue Watching & Timestamp-Safe Source Switching:** Tracks movies and per-episode Series progress (`episodesProgress`), opens Series Detail directly from Continue Watching, preserves live playback timestamps across server/source switches (including TorrServe), and stays docked cleanly across Live/Movies/Series tabs without startup auto-play.

### ⏭ 3. Skip Intro / Recap / Preview / Credits & Same-Source Next Episode
- **TheIntroDB v4 + LibVLC Chapters:** Fetches community timestamps from `https://api.theintrodb.org/v4/media` (`imdb_id` → `tvdb_id` → `tmdb_id` with HTTP `429` backoff and local caching) and reads embedded LibVLC chapters (`intro`/`credits`), surfacing **`Skip Recap` / `Skip Intro` / `Skip Preview`** and **`Up Next`** overlays (`#vodSkipIntroBtn`, `#vodNextEpisodeCard`).
- **Same-Source Episode Rollover:** `selectBestMatchingStream()` matches the next episode from the same `bingeGroup`, addon, CDN host, and quality profile while filtering out duplicate URLs and mismatched episode tags.

### 🎮 4. Live TV Ergonomics, Multi-View & PiP
- **BYOC Live IPTV:** Remote `.m3u`/`.m3u8`/`.m3u.gz` URLs, local storage `.m3u` files, Xtream Codes API, and compressed XMLTV EPG schedules with IndexedDB caching.
- **Custom Fullscreen HUD:** Swipe surfing, fullscreen channel drawer, dynamic Category/Language/Quality/Country cascading filters, `0–9` keypad + D-Pad TV remote navigation, Quick-Flip recents, and Sleep Timer (`15m`–`120m`).
- **Dual Multi-View Split Screen:** Simultaneous 2-channel live playback with 1-tap audio focus switching.
- **Picture-in-Picture & Diagnostics:** Native Android PiP returning cleanly to the active tab, plus live diagnostic log console (`📋 Logs`) mirroring output to `/sdcard/Download/streamsutra_debug.log`.

---

## 🛠 Architecture & Tech Stack

```text
StreamSutra (org.streamsutra.app — API 21–34, arm64-v8a)
├── Native Android Shell (src/org/streamsutra/app/MainActivity.java, ~2,905 LOC)
│   ├── Fullscreen WebView serving https://streamsutra.app/index.html from assets/
│   ├── AndroidBridge (@JavascriptInterface) + native HttpURLConnection / CORS bypass
│   ├── Embedded LibVLC 3.0.21 Vetinari on serial ExecutorService (mVlcEngineExecutor)
│   ├── Localhost HttpProxy, PiP controller & ONC memory firewall (onTrimMemory)
│   └── File logger -> /sdcard/Download/streamsutra_debug.log
│
└── Web Application Layer (assets/)
    ├── index.html          # SPA tabs, HUD, Detail/Sources/Addons modals, Watch History, Overlays
    ├── stremio_addons.js   # Stremio v3 client, same-source matcher, TheIntroDB v4 client
    ├── sources_engine.js   # Stream resolution aggregator
    ├── tmdb_engine.js      # Optional user-key TMDb v3 client
    ├── artplayer.js        # Artplayer v5.2.5 (MIT)
    ├── hls.min.js          # hls.js v1.7.4 (Apache-2.0)
    ├── webtor_sdk.js       # Webtor Embed SDK v0.2.19 (MIT)
    ├── media_catalog.js / epg_data.js / playlist.m3u / hrtfs/
```

---

## 🚀 Building from Source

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

1. **JS Unit, Protocol & UI Regression Suite (27 tests):**
   ```bash
   node tests/test_stremio_addons.js
   ```
   Covers legal defaults, Stremio v3 normalization/CORS fallback, LibVLC routing/profiles/ANR threading invariants, M3U/XMLTV parsing, UI layout/PiP contracts, same-source matching, episode resume, Hotstar Detail UI, and TheIntroDB v4 client behavior (using mocked HTTP responses).
2. **4-Tier E2E Test Suite (207 tests across Tiers 1–4):**
   ```bash
   node tests/run_e2e_tests.js
   ```
3. **Headless Android APK Build Check (CI pinned `build-tools;34.0.0`):**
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
- **Log File on Device:** `/sdcard/Download/streamsutra_debug.log` (mirrored natively by `MainActivity.java`).
