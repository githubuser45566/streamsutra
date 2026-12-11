# StreamSutra — Contributor & Agent Handover Guide

For user-facing features, supported devices (`arm64-v8a`, Android API `21–34`), BYOC vs. built-in capabilities, and third-party license notices, see [README.md](README.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## 1. Repository Map & Runtime Architecture

```text
streamsutra/
├── AndroidManifest.xml              # App ID org.streamsutra.app, PiP, stremio:// scheme, versionCode/Name
├── build_apk.sh                     # Headless APK build script (Termux + Linux/macOS Android SDK)
├── .github/workflows/ci.yml         # CI: Node suites + bash -n + pinned build-tools;34.0.0 APK check
├── README.md / THIRD_PARTY_NOTICES.md
├── src/org/streamsutra/app/
│   ├── MainActivity.java            # Single Activity: WebView, AndroidBridge, HttpProxy, LibVLC executor, PiP
│   └── R.java                       # Generated during aapt step
├── libs/
│   ├── libvlc.jar / androidx-*.jar  # Java prebuilt libraries
│   └── jni/arm64-v8a/               # Native LibVLC 3.0.21 + libc++_shared.so
├── assets/
│   ├── index.html                   # SPA UI, HUD, Watch History, Detail/Sources/Addons modals, Overlays
│   ├── stremio_addons.js            # Stremio v3 client, same-source matcher, TheIntroDB v4 client
│   ├── sources_engine.js            # Unified stream aggregator
│   ├── tmdb_engine.js               # Optional user-key TMDb v3 metadata client
│   ├── webtor_sdk.js / media_catalog.js / epg_data.* / artplayer.js / hls.min.js / playlist.m3u / hrtfs/
└── tests/
    ├── test_stremio_addons.js       # Node unit & HTML/Java invariant suite
    └── run_e2e_tests.js             # 4-tier E2E runner (tests/tier1..tier4)
```

### Native Layer (`src/org/streamsutra/app/MainActivity.java`)
- Hosts a fullscreen WebView serving `https://streamsutra.app/index.html` locally from `assets/`, plus a localhost `HttpProxy` and `WebAppInterface` (`AndroidBridge`) exposing `fetchUrlWithHeaders()` / `getLastFetchHttpStatus()` for CORS-restricted feeds.
- Runs native **LibVLC (`3.0.21 Vetinari`)** lifecycle operations (`stop`, `setMedia`, `play`, `pause`, `setTime`, `setRate`, `release`) off the Android UI thread via serial `mVlcEngineExecutor` gated by monotonic sequence token `mVlcPlaySeq`.
- Handles `:start-time=` initial seeks (`> 2s`) + `maybeRetryPendingStartSeek()`, chapter forwarding (`emitVlcChaptersToJs()` → `window.onNativeVlcChapters()`), PTS stall watchdogs (`4500ms` Live / `15000ms` VOD), `onPause()` progress flushing (`window.flushVodWatchProgress()`), PiP synchronization, and `onTrimMemory()` cleanup.

### Web / JS Layer (`assets/`)
- **Playback Routing:** `shouldUseNativeVlcPlayer()` sends VOD, `.mkv`/`.ts`/`.mpd`, extensionless IPTV proxies, and custom-header/non-CORS streams to native LibVLC; `.m3u8` Live HLS plays via Artplayer + `hls.js` with hot-handover on consecutive fatal errors.
- **State & Persistence:** Watch progress is persisted in `livetv_watch_history` including per-episode `episodesProgress` (`S{season}E{episode}`). Source switching (`#streamServerBar`, `#sourcesModal`, TorrServe) preserves active timestamps (`startAt` / `position`).
- **UI & Overlays:** `#detailModal` uses Hotstar-style Resume CTA (`#detailPlayProgress`), `#detailWatchFromStartBtn` (`restart: true`), `#seasonTabs` synced with `#seasonSelect`, and Continue Watching series detail routing (`attachContinueCardEvents()`). `#vodSkipIntroBtn` & `#vodNextEpisodeCard` (`z-index: 85`) consume TheIntroDB v4 (`window.__tidbSegments`), LibVLC chapters (`window.__vodChapters`), and heuristics.

---

## 2. Build Mechanics (`build_apk.sh`)
- **No Gradle wrapper:** Builds via `aapt` → `javac` → `d8` (`--min-api 21`) → `aapt package` → `aapt add` → `zipalign` → `apksigner`.
- Works both on **Termux** and **Linux/macOS** (resolving SDK tools from `PATH` or `ANDROID_BUILD_TOOLS_DIR` / `ANDROID_HOME/build-tools`).
- Signs with local `debug.keystore` by default (**debug-signed APK**); uses `STREAMSUTRA_KEYSTORE` / `STREAMSUTRA_KEY_ALIAS` / `STREAMSUTRA_KS_PASS` / `STREAMSUTRA_KEY_PASS` env vars when production release signing.

---

## 3. Code & Test Invariants (Do Not Break)
- **Preserve DOM IDs checked by tests & JS handlers:** `#detailModal`, `#detailSheet`, `#detailPlayBtn`, `#detailPlayLabel`, `#detailPlayProgress`, `#detailWatchFromStartBtn`, `#detailWatchlistBtn`, `#detailSourcesBtn`, `#detailTrailerBtn`, `#seasonSelect`, `#seasonTabs`, `#episodesList`, `#vodSkipIntroBtn`, `#vodNextEpisodeCard`, `#tidbApiKeyInput`, `#btnSaveTidbKey`.
- **Playback Behavior:** Never auto-play a channel on startup; keep active playback docked during Back navigation across tabs until explicitly changed or stopped.
- **Legal / BYOC Boundary:** Keep `assets/playlist.m3u` and built-in default addons limited to legal CC-BY/open-source/FTA starter references (`Open Cinema`, `Cinemeta`, `OpenSubtitles v3`, `TheIntroDB`). Maintain attribution accuracy in `THIRD_PARTY_NOTICES.md`.
- **UI / Manifest Version Sync:** Keep `AndroidManifest.xml`, `build_apk.sh` banner, `APP_VERSION` in `assets/index.html`, and `#aboutModal` / `#changelogModal` badges aligned on version bumps.

---

## 4. Contributor Verification Workflow
After editing JS, HTML, Manifest, or Java files:
1. Inspect diff with `git diff` / `git status` (preserve intentional work in progress).
2. Run both Node suites:
   ```bash
   node tests/test_stremio_addons.js
   node tests/run_e2e_tests.js
   ```
3. Validate the build script and produce/verify a clean debug-signed APK:
   ```bash
   bash -n build_apk.sh
   bash build_apk.sh
   ```
4. Ensure CI in `.github/workflows/ci.yml` passes (note: on-device native LibVLC playback and PiP still require manual verification on an `arm64-v8a` Android device).
