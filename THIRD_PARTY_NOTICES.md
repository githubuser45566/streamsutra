# Third-Party Notices & Attributions

StreamSutra's first-party application code (`src/org/streamsutra/app/MainActivity.java`, `assets/index.html`, `assets/stremio_addons.js`, `assets/sources_engine.js`, `assets/tmdb_engine.js`, `assets/media_catalog.js`, `build_apk.sh`, and `tests/`) is licensed under the **MIT License** ([LICENSE](LICENSE)).

The MIT License applies **only** to StreamSutra's original code. The third-party libraries and sample assets bundled inside this repository are governed by their own licenses, listed separately below from external network services.

---

## 1. Bundled Dependencies (Included in Repo & Built APK)

### Native Libraries & Android Runtime (`libs/` & `android.jar`)
| Component | Bundled Artifact(s) | Version / Distribution | Attribution / Upstream | License |
|---|---|---|---|---|
| **LibVLC & JNI Bindings** | `libs/libvlc.jar`, `libs/jni/arm64-v8a/libvlc.so`, `libs/jni/arm64-v8a/libvlcjni.so` | VLC `3.0.21 Vetinari` (`arm64-v8a`) | Copyright (C) VideoLAN VLC media player developers (`videolan.org`; includes FFmpeg `libavcodec`, `libavutil`, `libavformat`, `libswscale`) | **LGPL-2.1-or-later** |
| **VLC Binaural HRTF Profile** | `assets/hrtfs/dodeca_and_7channel_3DSL_HRTF.sofa` | Distributed with VLC `3.x` | VideoLAN (`share/hrtfs/`) | **LGPL-2.1-or-later** |
| **Android NDK C++ Shared Runtime** | `libs/jni/arm64-v8a/libc++_shared.so` | Android NDK / LLVM `libc++` | LLVM / Android NDK | **Apache-2.0 WITH LLVM-exception** |
| **AndroidX Core** | `libs/androidx-core.jar` | `1.9.0` | Android Open Source Project (AOSP) | **Apache-2.0** |
| **AndroidX LiveData Core** | `libs/androidx-livedata-core.jar` | `2.5.1` | Android Open Source Project (AOSP) | **Apache-2.0** |
| **AndroidX Annotation & Collection** | `libs/androidx-annotation.jar`, `libs/androidx-collection.jar` | AndroidX prebuilts | Android Open Source Project (AOSP) | **Apache-2.0** |
| **Android SDK Platform Stubs** | `android.jar` | Android API 34 compile stubs | Android Open Source Project (AOSP) | **Apache-2.0** |

### Bundled Web Libraries (`assets/`)
| Component | Bundled Artifact | Version Verified in File | Attribution / Upstream | License |
|---|---|---|---|---|
| **Artplayer** | `assets/artplayer.js` | `v5.2.5` | Copyright (c) 2017–2025 Harvey Zack (`github.com/zhw2590582/ArtPlayer`) | **MIT** |
| **hls.js** | `assets/hls.min.js` | `v1.7.4` | video-dev / Dailymotion (`github.com/video-dev/hls.js`) | **Apache-2.0** *(also embeds `regenerator-runtime`, MIT, Facebook/Meta)* |
| **Webtor Embed SDK** | `assets/webtor_sdk.js` | `v0.2.19` | Webtor (`@webtor/embed-sdk-js`, `github.com/webtor-io/embed-sdk-js`) | **MIT** |

---

## 2. Bundled Starter Sample Content (`assets/playlist.m3u` & Built-In `Open Cinema`)

1. **Blender Foundation Open Movies (`Big Buck Bunny`, `Tears of Steel`, `Sintel`):**
   - Referenced in `assets/playlist.m3u` (`Open Cinema (CC-BY)` group) and `assets/stremio_addons.js` (`builtin://open-cinema/manifest.json`).
   - Licensed by the **Blender Foundation** under **Creative Commons Attribution 3.0 (CC-BY 3.0)**. StreamSutra claims no ownership over these works.
2. **Sample Starter Live Broadcaster URLs (`assets/playlist.m3u`):**
   - `assets/playlist.m3u` also references public/free-to-air broadcaster stream URLs (`NASA TV`, `DW English`, `France 24 English`, `Al Jazeera English`, `Euronews English`, `Red Bull TV`, `DD News`, `DD National`, `Sansad TV`) solely as sample starter entries.
   - StreamSutra does **not** host these feeds and does **not** claim public-domain status or MIT licensing over third-party broadcasts; each stream remains subject to its broadcaster's terms and regional availability.

---

## 3. External Services & User-Provided BYOC Integrations (Not Bundled)

The following remote APIs, endpoints, or local servers are queried only at runtime over the network when enabled or configured by the user. They are **not** bundled into the repository or APK:

- **Stremio Addon Protocol v3 & Official Cinemeta Catalog** (`https://v3-cinemeta.strem.io`): Metadata catalog ecosystem by Smart Code OOD.
- **OpenSubtitles v3 Stremio Addon** (`https://opensubtitles-v3.strem.io`): External `.srt`/`.vtt` subtitle lookups.
- **TheIntroDB v4 API** (`https://api.theintrodb.org/v4/media`): Community-contributed intro, recap, preview, and credits timestamps (anonymous mode or optional personal TIDB API key).
- **The Movie Database (TMDb v3 API):** Optional metadata/artwork/episodes when the user configures a personal API key. *This product uses the TMDb API but is not endorsed or certified by TMDb.*
- **Third-Party Stremio Addons, IPTV / Xtream / XMLTV Providers, and Local TorrServe:** Completely user-supplied under Bring-Your-Own-Content (BYOC).
