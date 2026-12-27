const test = require('node:test');
const assert = require('node:assert');

function createStorage() {
    const store = new Map();
    return {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) { store.set(k, String(v)); },
        removeItem(k) { store.delete(k); },
        clear() { store.clear(); }
    };
}

global.window = global;
global.localStorage = createStorage();

const StremioAddons = require('../assets/stremio_addons.js');
const SourcesEngine = require('../assets/sources_engine.js');

test('1. Legal built-in default addons contain only Open Cinema & Cinemeta with respectful credits', () => {
    global.localStorage.clear();
    const addons = StremioAddons.getAddons();
    const ids = addons.map(a => a.id);
    assert.deepStrictEqual(ids, ['org.streamsutra.opencinema', 'com.linvo.cinemeta']);
    assert.ok(!JSON.stringify(addons).toLowerCase().includes('torrentio'), 'No pirate indexers pre-installed');
    assert.ok(StremioAddons.OPEN_SOURCE_CREDITS.some(c => c.name.includes('Stremio')));
    assert.ok(StremioAddons.OPEN_SOURCE_CREDITS.some(c => c.name.includes('Artplayer')));
    assert.ok(StremioAddons.OPEN_SOURCE_CREDITS.some(c => c.name.includes('Blender Foundation')));
});

test('2. Manifest URL normalization handles stremio://, configured paths, and LAN HTTP', () => {
    assert.strictEqual(
        StremioAddons.normalizeManifestUrl('stremio://v3-cinemeta.strem.io/manifest.json'),
        'https://v3-cinemeta.strem.io/manifest.json'
    );
    assert.strictEqual(
        StremioAddons.normalizeManifestUrl('https://addon.example.org/cfgBase64/'),
        'https://addon.example.org/cfgBase64/manifest.json'
    );
    assert.strictEqual(
        StremioAddons.normalizeManifestUrl('http://127.0.0.1:7000/manifest.json'),
        'http://127.0.0.1:7000/manifest.json'
    );
    assert.throws(() => StremioAddons.normalizeManifestUrl('ftp://bad.host/manifest.json'));
});

test('3. Built-in Open Cinema addon resolves legal catalog, meta, and playable direct stream', async () => {
    global.localStorage.clear();
    const cat = await StremioAddons.fetchCatalog('org.streamsutra.opencinema', 'movie', 'open-cinema', {});
    assert.strictEqual(cat.length, 3);
    assert.strictEqual(cat[0].id, 'open:bbb');

    const meta = await StremioAddons.fetchMeta('movie', 'open:bbb');
    assert.ok(meta && meta.title.includes('Big Buck Bunny'));

    const res = await StremioAddons.fetchStreams({ type: 'movie', stremioId: 'open:bbb', title: 'Big Buck Bunny' });
    assert.strictEqual(res.directStreams.length, 1);
    assert.strictEqual(res.directStreams[0].streamType, 'direct');
    assert.ok(res.directStreams[0].url.includes('test-streams.mux.dev'));
});

test('4. Manifest installation falls back to AndroidBridge when WebView fetch hits CORS, then resolves streams + subtitles', async () => {
    global.localStorage.clear();

    const mockManifest = {
        id: 'org.example.legaladdon',
        name: 'Example Legal Archive',
        version: '2.1.0',
        resources: [
            { name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt'] },
            { name: 'subtitles', types: ['movie'], idPrefixes: ['tt'] }
        ],
        catalogs: [{ type: 'movie', id: 'archive', name: 'Open Archive', extra: [{ name: 'search' }] }]
    };
    const mockStreams = {
        streams: [
            {
                name: 'Archive HD',
                title: 'Feature Film 1080p HEVC Dual Audio Hindi Eng\n💾 1.4 GB',
                url: 'https://media.example.org/video.mp4',
                behaviorHints: {
                    proxyHeaders: {
                        request: { 'User-Agent': 'CustomUA/1.0', 'Referer': 'https://ref.example.org/' }
                    }
                }
            },
            {
                name: 'Archive P2P',
                title: 'Feature Film 2160p 4K UHD HDR\n👤 42 💾 4.2 GB ⚙️ Tracker',
                infoHash: '0123456789abcdef0123456789abcdef01234567',
                fileIdx: 0,
                sources: ['tracker:udp://tracker.opentrackr.org:1337/announce']
            }
        ]
    };
    const mockSubs = {
        subtitles: [
            { id: 'en1', lang: 'eng', url: 'https://subs.example.org/test.srt' }
        ]
    };
    const sampleSrt = '1\r\n00:00:01,500 --> 00:00:04,250\r\nHello World!\r\n';

    global.fetch = async () => { throw new Error('CORS blocked in WebView'); };
    global.AndroidBridge = {
        fetchUrlWithHeaders(url) {
            if (url === 'https://legal.example.org/manifest.json') return JSON.stringify(mockManifest);
            if (url === 'https://legal.example.org/stream/movie/tt9999999.json') return JSON.stringify(mockStreams);
            if (url === 'https://legal.example.org/subtitles/movie/tt9999999.json') return JSON.stringify(mockSubs);
            if (url === 'https://subs.example.org/test.srt') return sampleSrt;
            return '';
        }
    };

    const installed = await StremioAddons.installAddon('stremio://legal.example.org/manifest.json');
    assert.strictEqual(installed.id, 'org.example.legaladdon');

    const all = await SourcesEngine.getAllStreams({ type: 'movie', imdbId: 'tt9999999', title: 'Feature Film' });
    assert.strictEqual(all.directStreams.length, 1);
    assert.strictEqual(all.torrentStreams.length, 1);
    assert.strictEqual(all.directStreams[0].quality, '1080p');
    assert.ok(all.directStreams[0].hdrTags.includes('HEVC'));
    assert.ok(all.directStreams[0].isDualAudio);
    assert.ok(all.directStreams[0].playbackUrl.includes('__ua=CustomUA%2F1.0'));
    assert.ok(all.directStreams[0].playbackUrl.includes('__ref=https%3A%2F%2Fref.example.org%2F'));
    assert.strictEqual(all.torrentStreams[0].seeds, 42);
    assert.ok(all.torrentStreams[0].magnet.startsWith('magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567'));

    StremioAddons.setTorrServeUrl('http://127.0.0.1:8090/');
    assert.ok(
        StremioAddons.buildTorrServeStreamUrl(all.torrentStreams[0]).startsWith('http://127.0.0.1:8090/stream?link=magnet')
    );

    const subs = await StremioAddons.fetchSubtitles({ type: 'movie', imdbId: 'tt9999999' });
    assert.strictEqual(subs.length, 1);
    const vtt = StremioAddons.srtToVttText(sampleSrt);
    assert.ok(vtt.startsWith('WEBVTT'));
    assert.ok(vtt.includes('00:00:01.500 --> 00:00:04.250'));

    delete global.fetch;
    delete global.AndroidBridge;
});

test('5. VOD media type detector avoids XHR CORS errors on MKV/token extractor URLs', () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const html = fs.readFileSync(require('node:path').resolve(__dirname, '../assets/index.html'), 'utf8');
    const fnMatch = html.match(/function stripInternalProxyQuery[\s\S]*?function patchVideoElementForNativeVlc/);
    assert.ok(fnMatch, 'detectArtplayerMediaType, stripInternalProxyQuery, and shouldUseNativeVlcPlayer must exist');
    const sandbox = { window: {} };
    vm.createContext(sandbox);
    vm.runInContext(fnMatch[0].replace(/function patchVideoElementForNativeVlc$/, ''), sandbox);

    const mkvExtractorUrl = 'https://addon.example.org/cfg/extract/?index=0&url=https%3A%2F%2Fcdn.example%2Fvideo.mkv%3Ft%3Dabc';
    assert.strictEqual(sandbox.detectArtplayerMediaType(mkvExtractorUrl, false), 'mp4');
    assert.strictEqual(sandbox.detectArtplayerMediaType('https://cdn.example/live/playlist.m3u8?token=1', false), 'm3u8');
    assert.strictEqual(sandbox.detectArtplayerMediaType('http://streams.iptv-org.example/live/index.m3u8', true), 'm3u8');
    assert.strictEqual(
        sandbox.stripInternalProxyQuery('https://cdn.example/stream.m3u8?__proxy=1&foo=bar&__ua=test'),
        'https://cdn.example/stream.m3u8?foo=bar'
    );

    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer(mkvExtractorUrl, false), false);
    sandbox.window.AndroidBridge = { vlcPlay: () => {} };
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer(mkvExtractorUrl, false), true);
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('rtsp://live.example/stream', true), true);
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('http://streams.iptv-org.example/live/index.m3u8', true), false);
});

test('6. Multi-audio switcher renders all LibVLC audio and embedded subtitle tracks', () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const html = fs.readFileSync(require('node:path').resolve(__dirname, '../assets/index.html'), 'utf8');
    const fnMatch = html.match(/function createTrackOptionButton[\s\S]*?function openSleepModal/);
    assert.ok(fnMatch, 'openAudioModal block must exist');

    const audioBtns = [];
    const subBtns = [];
    const makeList = (bucket) => ({
        _innerHTML: '',
        set innerHTML(v) { this._innerHTML = v; bucket.length = 0; },
        get innerHTML() { return this._innerHTML; },
        appendChild(el) { bucket.push(el); }
    });
    const audioListEl = makeList(audioBtns);
    const subListEl = makeList(subBtns);
    const modalEl = { classList: { added: [], add(c) { this.added.push(c); }, remove() {} } };

    let switchedAudio = null;
    let switchedSub = null;
    const sampleTracks = {
        audio: [
            { id: 1, name: 'Hindi [HIN] • EAC3 5.1' },
            { id: 2, name: 'Tamil [TAM] • EAC3 5.1' },
            { id: 3, name: 'Telugu [TEL] • EAC3 5.1' },
            { id: 4, name: 'English [ENG] • DTS 5.1' }
        ],
        spu: [
            { id: 10, name: 'English Full [ENG]' },
            { id: 11, name: 'Hindi Forced [HIN]' }
        ],
        currentAudio: 1,
        currentSpu: -1
    };

    const sandbox = {
        window: {
            __vlcNativeState: { active: true, tracks: sampleTracks },
            AndroidBridge: {
                vlcGetTracksJson: () => JSON.stringify(sampleTracks),
                vlcSetAudioTrack: (id) => { switchedAudio = id; return true; },
                vlcSetSubtitleTrack: (id) => { switchedSub = id; return true; }
            }
        },
        hls: null,
        video: null,
        escapeHtml: (s) => String(s),
        showAspectToast: () => {},
        document: {
            getElementById: (id) => {
                if (id === 'audioTrackModal') return modalEl;
                if (id === 'audioTrackList') return audioListEl;
                if (id === 'subtitleTrackList') return subListEl;
                return null;
            },
            createElement: () => ({ className: '', innerHTML: '', onclick: null })
        }
    };
    vm.createContext(sandbox);
    vm.runInContext(fnMatch[0].replace(/function openSleepModal$/, ''), sandbox);

    sandbox.openAudioModal();
    assert.strictEqual(audioBtns.length, 4);
    assert.ok(audioBtns[0].className.includes('active'));
    assert.ok(audioBtns[3].innerHTML.includes('English [ENG]'));
    audioBtns[3].onclick();
    assert.strictEqual(switchedAudio, 4);

    assert.strictEqual(subBtns.length, 3); // Off + 2 embedded tracks
    subBtns[1].onclick();
    assert.strictEqual(switchedSub, 10);
});

test('7. Pre-Flight Engine Router sends .ts, .mpd, custom headers, and non-CORS streams directly to native LibVLC', () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const html = fs.readFileSync(require('node:path').resolve(__dirname, '../assets/index.html'), 'utf8');
    const fnMatch = html.match(/function stripInternalProxyQuery[\s\S]*?function patchVideoElementForNativeVlc/);
    assert.ok(fnMatch, 'shouldUseNativeVlcPlayer block must exist');

    const sandbox = {
        window: { AndroidBridge: { vlcPlay: () => {} } }
    };
    vm.createContext(sandbox);
    vm.runInContext(fnMatch[0].replace(/function patchVideoElementForNativeVlc$/, ''), sandbox);

    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('http://edge.example.org/live/ch1.ts', true), true);
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('https://cdn.example.org/dash/manifest.mpd?token=abc', true), true);
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('https://cdn.example.org/live/stream.m3u8?__ua=VLC', true), true);
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('https://cdn.example.org/live/stream.m3u8?__ref=https%3A%2F%2Fsite.test', true), true);
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('https://cdn.example.org/live/stream.m3u8?__proxy=1', true), true);
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('https://cdn.example.org/live/stream.m3u8', true, { nonCors: true }), true);
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('https://cdn.example.org/live/stream.m3u8', true, { userAgent: 'CustomUA' }), true);
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('http://streams.iptv-org.example/live/index.m3u8', true), false);
});

test('8. 3-Profile Dynamic Buffering escalates Fast-Zap -> Jitter-Shield on >=2 stalls in 60s and hot-handover preserves headers', () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const html = fs.readFileSync(require('node:path').resolve(__dirname, '../assets/index.html'), 'utf8');
    const blockMatch = html.match(/const STREAM_BUFFER_PROFILES =[\s\S]*?function attachHlsToVideo/);
    assert.ok(blockMatch, 'Dynamic buffer profiles and hotHandoverToNativeVlc block must exist');

    const playedCalls = [];
    let launchedOpts = null;
    const sandbox = {
        window: {
            __vlcNativeState: { active: false },
            AndroidBridge: {
                vlcPlay: (...args) => playedCalls.push(args),
                vlcPlayWithProfile: (...args) => playedCalls.push(args),
                vlcStop: () => {},
                setPlaybackKeepScreenOn: () => {}
            }
        },
        hls: { stopLoad() {}, detachMedia() {}, destroy() {} },
        art: null,
        video: { pause() {}, removeAttribute() {}, load() {} },
        deadStreamUrls: new Set(),
        attemptedFailovers: new Set(),
        currentChannel: null,
        activeStreamAbortController: null,
        stripInternalProxyQuery: (u) => String(u || '').replace(/([?&])__(ua|ref|proxy)=[^&]*&?/g, '$1').replace(/[?&]+$/, ''),
        stopNativeVlcPlayback: () => { sandbox.window.__vlcNativeState.active = false; },
        showAspectToast: () => {},
        showOverlay: () => {},
        launchArtplayerMedia: (opts) => { launchedOpts = opts; },
        playChannel: () => {},
        console,
        Date,
        Map,
        Set
    };
    vm.createContext(sandbox);
    vm.runInContext(blockMatch[0].replace(/function attachHlsToVideo$/, ''), sandbox);

    const url = 'https://live.example.org/ch1/index.m3u8?__ua=MyUA&__ref=https%3A%2F%2Fref.test';
    const p1 = sandbox.resolveStreamBufferProfile(true, url, 100000);
    assert.strictEqual(p1.name, 'fast-zap');
    assert.strictEqual(p1.hls.liveSyncDurationCount, 2);
    assert.strictEqual(p1.hls.maxBufferLength, 10);
    assert.strictEqual(p1.vlc.networkCaching, 750);
    assert.strictEqual(p1.vlc.liveCaching, 600);

    const pVod = sandbox.resolveStreamBufferProfile(false, url, 100000);
    assert.strictEqual(pVod.name, 'vod');
    assert.strictEqual(pVod.hls.maxBufferLength, 60);
    assert.strictEqual(pVod.vlc.networkCaching, 2500);
    assert.strictEqual(pVod.vlc.fileCaching, 1500);

    // 1 stall stays fast-zap; 2 stalls within 60s escalates to jitter-shield
    sandbox.recordStreamStallOrError(url, 105000);
    assert.strictEqual(sandbox.resolveStreamBufferProfile(true, url, 110000).name, 'fast-zap');
    sandbox.recordStreamStallOrError(url, 120000);
    const pEsc = sandbox.resolveStreamBufferProfile(true, url, 125000);
    assert.strictEqual(pEsc.name, 'jitter-shield');
    assert.strictEqual(pEsc.hls.maxBufferLength, 24);
    assert.strictEqual(pEsc.vlc.networkCaching, 2000);
    assert.strictEqual(pEsc.vlc.liveCaching, 1800);

    // Old stalls (>60s) expire back to fast-zap
    assert.strictEqual(sandbox.resolveStreamBufferProfile(true, url, 200000).name, 'fast-zap');

    // Hot-handover preserves URL and custom headers
    const ch = { title: 'Test Live', url };
    const handed = sandbox.hotHandoverToNativeVlc(sandbox.video, url, ch, null, '2 consecutive HLS fatal errors');
    assert.strictEqual(handed, true);
    assert.ok(launchedOpts);
    assert.strictEqual(launchedOpts.url, url);
    assert.strictEqual(launchedOpts.channel.__forceNativeVlc, true);
});

test('9. Tuner-Safe 350ms Zap Debounce updates OSD immediately and executes teardown before stream launch', async () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const html = fs.readFileSync(require('node:path').resolve(__dirname, '../assets/index.html'), 'utf8');
    const zapMatch = html.match(/const ZAP_DEBOUNCE_MS = 350;[\s\S]*?function hideHUD\(\) \{[\s\S]*?\}/);
    assert.ok(zapMatch, 'Debounced zapping and zero-overdraw HUD block must exist');

    const channels = [
        { title: 'Ch 1', group: 'News', url: 'http://ex/1.m3u8' },
        { title: 'Ch 2', group: 'Sports', url: 'http://ex/2.m3u8' },
        { title: 'Ch 3', group: 'Movies', url: 'http://ex/3.m3u8' }
    ];
    const events = [];
    const npTitleEl = { textContent: '' };
    const zapDigitsEl = { textContent: '' };
    const zapNameEl = { textContent: '' };
    const zapBadgeEl = { style: { display: 'none' } };

    const sandbox = {
        window: {},
        document: {
            body: { classList: { toggle() {} } },
            getElementById: (id) => {
                if (id === 'channelZapBadge') return zapBadgeEl;
                if (id === 'zapDigits') return zapDigitsEl;
                if (id === 'zapChannelName') return zapNameEl;
                return null;
            },
            querySelectorAll: () => [],
            querySelector: () => null
        },
        allChannels: channels,
        currentChannel: channels[0],
        npTitle: npTitleEl,
        npCategory: { textContent: '' },
        npLogo: null,
        fsChannelTitle: { textContent: '' },
        fsHud: null,
        art: null,
        video: null,
        isFullscreen: false,
        hudTimer: null,
        getFilteredChannelsList: () => channels,
        updateCurrentEPG: (ch) => events.push(`epg:${ch.title}`),
        showAspectToast: () => {},
        teardownActiveStreamSync: () => events.push('teardown'),
        playChannel: (ch) => {
            sandbox.currentChannel = ch;
            events.push(`play:${ch.title}`);
        },
        setTimeout,
        clearTimeout
    };
    vm.createContext(sandbox);
    vm.runInContext(zapMatch[0], sandbox);

    // Rapidly press Next twice within <50ms -> OSD updates immediately, zero playChannel calls yet
    sandbox.playNextChannel();
    assert.strictEqual(npTitleEl.textContent, 'Ch 2');
    assert.strictEqual(zapDigitsEl.textContent, '2');
    sandbox.playNextChannel();
    assert.strictEqual(npTitleEl.textContent, 'Ch 3');
    assert.strictEqual(zapDigitsEl.textContent, '3');
    assert.strictEqual(zapNameEl.textContent, 'Ch 3');
    assert.ok(!events.some(e => e.startsWith('play:')), 'Network stream must NOT launch during rapid D-Pad cycling');

    // Wait >350ms for debounce settle
    await new Promise(r => setTimeout(r, 420));
    assert.deepStrictEqual(events.filter(e => e === 'teardown' || e.startsWith('play:')), ['teardown', 'play:Ch 3']);
});

test('10. Subtitle UTF-8 + ISO-8859-1 fallback decodes international characters cleanly without garbled glyphs', () => {
    const latin1Text = '1\r\n00:00:01,000 --> 00:00:03,500\r\n¡Hola señor, café & naïve résumé - über!\r\n';
    const latin1Bytes = Uint8Array.from([...latin1Text].map(ch => ch.charCodeAt(0)));
    const vttFromLatin1 = StremioAddons.convertSrtToVtt(latin1Bytes);
    assert.ok(vttFromLatin1.startsWith('WEBVTT'));
    assert.ok(vttFromLatin1.includes('00:00:01.000 --> 00:00:03.500'));
    assert.ok(vttFromLatin1.includes('¡Hola señor, café & naïve résumé - über!'));
    assert.ok(!vttFromLatin1.includes('\uFFFD'), 'Must not contain Unicode replacement char');

    const utf8Text = '1\n00:00:02,000 --> 00:00:04,000\nनमस्ते दुनिया • 日本語 • Café\n';
    const utf8Bytes = new TextEncoder().encode(utf8Text);
    const vttFromUtf8 = StremioAddons.convertSrtToVtt(utf8Bytes.buffer);
    assert.ok(vttFromUtf8.includes('नमस्ते दुनिया • 日本語 • Café'));
    assert.ok(!vttFromUtf8.includes('\uFFFD'));
});

test('11. MainActivity.java implements ONC memory firewall, setKeepScreenOn, LibVLC profiles, PTS watchdog, and URL scheme security', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const javaSrc = fs.readFileSync(path.resolve(__dirname, '../src/org/streamsutra/app/MainActivity.java'), 'utf8');

    // Upgrade 1: 3-profile caching & PTS watchdog
    assert.ok(javaSrc.includes(':network-caching=750') && javaSrc.includes(':live-caching=600'));
    assert.ok(javaSrc.includes(':network-caching=2000') && javaSrc.includes(':live-caching=1800'));
    assert.ok(javaSrc.includes(':network-caching=6000') && javaSrc.includes(':file-caching=2500') && javaSrc.includes(':prefetch-buffer-size=49152'));
    assert.ok(javaSrc.includes('PTS_STALL_TIMEOUT_MS = 4500L'));
    assert.ok(javaSrc.includes('MediaPlayer.Event.TimeChanged'));

    // Upgrade 3: onTrimMemory & dynamic setKeepScreenOn (no static FLAG_KEEP_SCREEN_ON)
    assert.ok(javaSrc.includes('public void onTrimMemory(int level)'));
    assert.ok(javaSrc.includes('TRIM_MEMORY_RUNNING_LOW') && javaSrc.includes('TRIM_MEMORY_UI_HIDDEN'));
    assert.ok(!javaSrc.includes('getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)'));
    assert.ok(javaSrc.includes('setKeepScreenOn(keepOn)'));

    // Upgrade 4: URL scheme sanitization in @JavascriptInterface methods
    assert.ok(javaSrc.includes('ALLOWED_INTENT_SCHEMES = new HashSet<>(Arrays.asList("http", "https", "vlc", "stremio"))'));
    assert.ok(javaSrc.includes('Blocked openUrl with disallowed scheme'));
    assert.ok(javaSrc.includes('Blocked openExternalPlayer with disallowed scheme'));
    assert.ok(javaSrc.includes('Blocked fetchUrlWithHeaders with disallowed scheme'));
});

test('12. Zero-Overdraw HUD toggles hud-zero-overdraw, removes legacy TV clock chrome, and trims memory caches', () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const html = fs.readFileSync(require('node:path').resolve(__dirname, '../assets/index.html'), 'utf8');
    assert.ok(html.includes('body.hud-zero-overdraw .floating-exit-fs-btn'));
    assert.ok(html.includes('backdrop-filter: none !important'));
    assert.ok(html.includes('animation-play-state: paused !important'));
    assert.ok(!html.includes('id="toggleTvModeBtn"') && !html.includes('id="tvClock"'), 'TV mode button and clock removed');

    const classes = new Set();
    const fsHudClasses = new Set(['active']);
    const sandbox = {
        window: {},
        document: {
            body: {
                classList: {
                    toggle: (c, force) => force ? classes.add(c) : classes.delete(c)
                }
            },
            querySelector: () => null
        },
        fsHud: {
            classList: {
                add: (c) => fsHudClasses.add(c),
                remove: (c) => fsHudClasses.delete(c),
                contains: (c) => fsHudClasses.has(c)
            }
        },
        art: null,
        video: { paused: false, ended: false },
        isFullscreen: true,
        hudTimer: null,
        hls: { config: { backBufferLength: 60 } },
        deadStreamUrls: new Set(Array.from({ length: 105 }, (_, i) => `http://d/${i}`)),
        attemptedFailovers: new Set(Array.from({ length: 105 }, (_, i) => `http://a/${i}`)),
        streamStallHistory: new Map(),
        console,
        setTimeout,
        clearTimeout
    };
    const zeroMatch = html.match(/let isHudZeroOverdraw = false;[\s\S]*?function hideHUD\(\) \{[\s\S]*?\}/);
    const trimMatch = html.match(/window\.onAndroidTrimMemory = function\(level\) \{[\s\S]*?\n\s*\};/);
    assert.ok(zeroMatch && trimMatch);
    vm.createContext(sandbox);
    vm.runInContext(zeroMatch[0] + '\n' + trimMatch[0], sandbox);

    sandbox.hideHUD();
    assert.ok(classes.has('hud-zero-overdraw'), 'hideHUD while playing activates zero-overdraw mode');

    sandbox.showHUD();
    assert.ok(!classes.has('hud-zero-overdraw'), 'showHUD restores normal HUD mode');

    sandbox.window.onAndroidTrimMemory(10);
    assert.strictEqual(sandbox.hls.config.backBufferLength, 10);
    assert.strictEqual(sandbox.deadStreamUrls.size, 0);
});

test('13. resolveStreamTargetId prefers IMDb/external_ids over numeric TMDb ID for TV Series & Movies', async () => {
    global.localStorage.clear();
    const resolvedWithImdb = await StremioAddons.resolveStreamTargetId({
        type: 'series',
        stremioId: '84773',
        imdbId: 'tt1190634',
        tmdbId: 84773,
        season: 1,
        episode: 1
    });
    assert.strictEqual(resolvedWithImdb, 'tt1190634:1:1');

    // When imdbId is missing and TMDb key is set, resolve via external_ids even if numeric stremioId was passed
    global.window.TmdbEngine = { getApiKey: () => 'test-tmdb-key' };
    global.fetch = async (url) => ({
        ok: true,
        text: async () => url.includes('/tv/84773/external_ids') ? JSON.stringify({ imdb_id: 'tt1190634' }) : '{}'
    });
    const resolvedViaExternalIds = await StremioAddons.resolveStreamTargetId({
        type: 'series',
        stremioId: 84773,
        tmdbId: 84773,
        season: 2,
        episode: 4
    });
    assert.strictEqual(resolvedViaExternalIds, 'tt1190634:2:4');
    delete global.fetch;
    delete global.window.TmdbEngine;
});

test('14. Pre-Flight Router handles extensionless IPTV (Threadfin/Tvheadend/JioTV) & __hdrs while preserving standard .m3u8', () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const html = fs.readFileSync(require('node:path').resolve(__dirname, '../assets/index.html'), 'utf8');
    const fnMatch = html.match(/function stripInternalProxyQuery[\s\S]*?function patchVideoElementForNativeVlc/);
    assert.ok(fnMatch);

    const sandbox = { window: { AndroidBridge: { vlcPlay: () => {} } } };
    vm.createContext(sandbox);
    vm.runInContext(fnMatch[0].replace(/function patchVideoElementForNativeVlc$/, ''), sandbox);

    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('http://192.168.1.45:9981/stream/channelid/123?profile=pass', true), true);
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('http://192.168.1.45:34400/stream/101', true), true);
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('http://edge.example/rtp/239.0.0.1:5000', true), true);
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('https://cdn.example/live/playlist.m3u8?__hdrs=%7B%7D', true), true);
    assert.strictEqual(
        sandbox.stripInternalProxyQuery('https://cdn.example/stream.m3u8?__hdrs=abc&token=9&__ua=VLC'),
        'https://cdn.example/stream.m3u8?token=9'
    );
    assert.strictEqual(sandbox.shouldUseNativeVlcPlayer('http://streams.iptv-org.example/live/index.m3u8', true), false);
});

test('15. LibVLC buffering event preserves currentTime, error triggers mirror failover, and volume/muted bridge works', () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const html = fs.readFileSync(require('node:path').resolve(__dirname, '../assets/index.html'), 'utf8');
    const vlcPatchMatch = html.match(/function patchVideoElementForNativeVlc\(vid\) \{[\s\S]*?\n\s{8}function stopNativeVlcPlayback/);
    const vlcEventMatch = html.match(/window\.onNativeVlcEvent = function[\s\S]*?\n\s{8}\};/);
    const mirrorMatch = html.match(/function normalizeMirrorChannelName[\s\S]*?\n\s{8}function buildCatchupUrl/);
    assert.ok(vlcPatchMatch && vlcEventMatch && mirrorMatch);

    const bridgeCalls = [];
    const playedMirrors = [];
    class FakeEvent { constructor(type) { this.type = type; } }
    function FakeMediaEl() { this.events = []; this.dispatchEvent = (e) => this.events.push(e.type); }
    const vid = new FakeMediaEl();

    const chMain = { title: 'Sony MAX (1080p) [Geo-blocked]', tvgId: 'sonymax.in', url: 'http://bad/stream.ts' };
    const chBackup = { title: 'Sony MAX Backup', tvgId: 'sonymax.in', url: 'http://good/stream.m3u8' };

    const sandbox = {
        window: {
            __vlcNativeState: { active: true, time: 120.5, duration: 300, paused: false, ended: false, readyState: 4, rate: 1, volume: 1, muted: false },
            AndroidBridge: {
                vlcSetVolume: (v) => bridgeCalls.push(['vol', v]),
                vlcSetMute: (m) => bridgeCalls.push(['mute', m]),
                vlcPause: () => {},
                vlcSeekMs: () => {},
                vlcSetRate: () => {}
            }
        },
        HTMLMediaElement: { prototype: { play: () => Promise.resolve(), pause: () => {} } },
        Event: FakeEvent,
        art: { loading: { show: false }, video: vid },
        video: vid,
        allChannels: [chMain, chBackup],
        currentChannel: chMain,
        currentPlayUrl: chMain.url,
        deadStreamUrls: new Set(),
        attemptedFailovers: new Set(),
        updatePlayPauseUI: () => {},
        syncVlcViewportBounds: () => {},
        hideOverlay: () => {},
        showAspectToast: () => {},
        showOverlay: () => bridgeCalls.push(['overlay']),
        playChannel: (m) => playedMirrors.push(m)
    };
    vm.createContext(sandbox);
    vm.runInContext(
        vlcPatchMatch[0].replace(/\n\s{8}function stopNativeVlcPlayback$/, '') + '\n' +
        vlcEventMatch[0] + '\n' +
        mirrorMatch[0].replace(/\n\s{8}function buildCatchupUrl$/, ''),
        sandbox
    );

    // Buffering event must NOT overwrite st.time=120.5 with 42/1000
    sandbox.window.onNativeVlcEvent('buffering', 42, 300000, false);
    assert.strictEqual(sandbox.window.__vlcNativeState.time, 120.5);

    // Volume & muted virtualization
    sandbox.patchVideoElementForNativeVlc(vid);
    vid.volume = 0.65;
    vid.muted = true;
    assert.strictEqual(vid.volume, 0.65);
    assert.strictEqual(vid.muted, true);
    assert.deepStrictEqual(bridgeCalls, [['vol', 65], ['mute', true]]);

    // Error triggers mirror failover via tvgId/normalized title
    sandbox.window.onNativeVlcEvent('error', 0, 0, true);
    assert.strictEqual(playedMirrors.length, 1);
    assert.strictEqual(playedMirrors[0].url, chBackup.url);
    assert.ok(sandbox.normalizeMirrorChannelName('BBC One (576p) [Not 24/7]') === sandbox.normalizeMirrorChannelName('BBC One HD'));
});

test('16. Mixed idPrefixes, legacy numeric stremioId guard, empty stream no-cache, and CORS VTT blob revocation', async () => {
    global.localStorage.clear();
    StremioAddons.clearMemCache();

    // Install two addons: one requires tmdb:, one requires tt; plus legacy BYOC provider
    const tmdbAddon = {
        id: 'org.test.tmdb',
        name: 'TMDb Addon',
        baseUrl: 'https://tmdb.example.org',
        enabled: true,
        resources: [{ name: 'stream', types: ['movie'], idPrefixes: ['tmdb:'] }]
    };
    const imdbAddon = {
        id: 'org.test.imdb',
        name: 'IMDb Addon',
        baseUrl: 'https://imdb.example.org',
        enabled: true,
        resources: [{ name: 'stream', types: ['movie'], idPrefixes: ['tt'] }]
    };
    StremioAddons.saveAddons([tmdbAddon, imdbAddon]);

    let emptyCalls = 0;
    const requestedUrls = [];
    global.fetch = async (url) => {
        requestedUrls.push(url);
        if (url === 'https://tmdb.example.org/stream/movie/tmdb%3A550.json') {
            return { ok: true, text: async () => JSON.stringify({ streams: [{ name: 'TMDb Direct', url: 'https://cdn.example/tmdb.mp4' }] }) };
        }
        if (url === 'https://imdb.example.org/stream/movie/tt0137523.json') {
            emptyCalls++;
            const payload = emptyCalls === 1
                ? { streams: [] }
                : { streams: [{ name: 'IMDb Retry', url: 'https://cdn.example/imdb.mp4', behaviorHints: { proxyHeaders: { request: { Origin: 'https://ref.org', Cookie: 'a=1' } } } }] };
            return { ok: true, text: async () => JSON.stringify(payload) };
        }
        if (url === 'https://legacy.example.org/stream/movie/tt0137523.json') {
            return {
                ok: true,
                json: async () => ({ streams: [{ name: 'Legacy OK', url: 'https://cdn.example/legacy.mp4' }] })
            };
        }
        throw new Error('CORS blocked');
    };

    const first = await StremioAddons.fetchStreams({ type: 'movie', stremioId: '550', imdbId: 'tt0137523', tmdbId: 550, title: 'Fight Club' });
    assert.strictEqual(first.directStreams.length, 1);
    assert.strictEqual(first.directStreams[0].addonId, 'org.test.tmdb');

    // Empty /stream/ response from imdbAddon was NOT cached for 5 minutes -> second call fetches fresh stream!
    const second = await StremioAddons.fetchStreams({ type: 'movie', stremioId: '550', imdbId: 'tt0137523', tmdbId: 550, title: 'Fight Club' });
    assert.strictEqual(second.directStreams.length, 2);
    const imdbEntry = second.directStreams.find(s => s.addonId === 'org.test.imdb');
    assert.ok(imdbEntry && imdbEntry.playbackUrl.includes('__hdrs='), 'Forwards Origin/Cookie via __hdrs');

    // Legacy BYOC skips numeric stremioId in favor of imdbId
    global.localStorage.setItem('streamsutra_torrent_provider', 'https://legacy.example.org');
    const legacy = await SourcesEngine._fetchLegacyAddonStreams({ type: 'movie', stremioId: '550', imdbId: 'tt0137523', tmdbId: 550, title: 'Fight Club' });
    assert.strictEqual(legacy.direct.length, 1);

    // CORS-blocked .vtt falls back to native bridge + blob URL tracking & revocation
    let revoked = null;
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:mock-vtt-1';
    URL.revokeObjectURL = (u) => { revoked = u; };
    global.AndroidBridge = { fetchUrlWithHeaders: (u) => u.endsWith('.vtt') ? 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nCORS Safe\n' : '' };
    const subPlayable = await StremioAddons.resolvePlayableSubtitleUrl('https://sub.cors.org/en.vtt');
    assert.strictEqual(subPlayable, 'blob:mock-vtt-1');
    StremioAddons.revokeSubtitleBlobUrl(subPlayable);
    assert.strictEqual(revoked, 'blob:mock-vtt-1');

    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    delete global.fetch;
    delete global.AndroidBridge;
});

test('17. M3U url-tvg/tvg-chno/rtsp/language fix, XMLTV timezone offset parsing & O(1) tvgId EPG index, and MainActivity reliability', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8');
    const javaSrc = [
        fs.readFileSync(path.resolve(__dirname, '../src/org/streamsutra/app/MainActivity.java'), 'utf8'),
        fs.readFileSync(path.resolve(__dirname, '../src/org/streamsutra/app/EpgParser.java'), 'utf8'),
        fs.readFileSync(path.resolve(__dirname, '../src/org/streamsutra/app/HttpProxyHelper.java'), 'utf8')
    ].join('\n');

    const parseM3uMatch = html.match(/function parseM3U\(content\) \{[\s\S]*?\n\s{8}function getCategoryEmoji/);
    const epgMatch = html.match(/function parseXmltvTimestampSec\(str\) \{[\s\S]*?\n\s{8}async function loadRemoteXMLTV/);
    const epgIdxMatch = html.match(/let epgCustomByIdMap = new Map\(\);[\s\S]*?\n\s{8}function updateCurrentEPG/);
    assert.ok(parseM3uMatch && epgMatch && epgIdxMatch);

    const sandbox = {
        window: {
            customXmltvEpg: {
                'news.uk.hd': [{ t: 'Evening News', s: 1000, e: 2000 }],
                'generic title': [{ t: 'Wrong Fallback', s: 1000, e: 2000 }]
            }
        },
        epgData: null,
        Map,
        Date
    };
    vm.createContext(sandbox);
    vm.runInContext(
        parseM3uMatch[0].replace(/\n\s{8}function getCategoryEmoji$/, '') + '\n' +
        epgMatch[0].replace(/\n\s{8}async function loadRemoteXMLTV$/, '') + '\n' +
        epgIdxMatch[0].replace(/\n\s{8}function updateCurrentEPG$/, ''),
        sandbox
    );

    const sampleM3u = `#EXTM3U x-tvg-url="http://192.168.1.45:34400/xmltv/x01.xml, https://epg.org/alt.xml"\n#EXTINF:-1 tvg-id="news.uk.hd" tvg-chno="104" group-title="News",BBC News RTSP\nrtsp://192.168.1.45:554/live/bbc\n`;
    const parsed = sandbox.parseM3U(sampleM3u);
    assert.strictEqual(parsed.length, 1);
    assert.strictEqual(parsed[0].channelNumber, '104');
    assert.strictEqual(parsed[0].language, '', 'Missing tvg-language must not default to Hindi');
    assert.strictEqual(parsed[0].url, 'rtsp://192.168.1.45:554/live/bbc');
    assert.deepStrictEqual(Array.from(parsed.tvgUrls), ['http://192.168.1.45:34400/xmltv/x01.xml', 'https://epg.org/alt.xml']);

    // Timezone offset (+0530) conversion
    const utcEpoch = sandbox.parseXmltvTimestampSec('20261127183000 +0530');
    const directUtc = sandbox.parseXmltvTimestampSec('20261127130000 +0000');
    assert.strictEqual(utcEpoch, directUtc);

    // O(1) EPG prefers tvgId over channel title
    const progs = sandbox.getChannelEPGPrograms({ title: 'Generic Title', tvgId: 'NEWS.UK.HD' });
    assert.ok(progs && progs[0].t === 'Evening News');

    // MainActivity structural assertions
    assert.ok(javaSrc.includes('boundConn.disconnect()'), 'Proxy InputStream must disconnect HttpURLConnection on close');
    assert.ok(javaSrc.includes('View.INVISIBLE'), 'updateVlcContainerBounds preserves surface with View.INVISIBLE');
    assert.ok(javaSrc.includes('mVlcMediaLock'), 'mCurrentVlcMedia synchronized across UI/LibVLC threads');
    assert.ok(javaSrc.includes('parseXmltvToJson'), 'Native XmlPullParser XMLTV bridge present');
    assert.ok(javaSrc.includes('vlcSetVolume') && javaSrc.includes('vlcSetMute'), 'LibVLC volume & mute bridge present');
    assert.ok(javaSrc.includes('Skipping auto-PiP on user leave'), 'onUserLeaveHint gates auto-PiP on active playback');
    assert.ok(javaSrc.includes('START_TAG') && javaSrc.includes('XmlPullParser'), 'Streaming XmlPullParser implemented');
});

test('18. Tab switching hides #paneLive full-screen, modals stay above top bar & unpaused by zero-overdraw, and APKs stay in StreamSutra folder', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8') + '\n' +
        fs.readFileSync(path.resolve(__dirname, '../assets/styles/app.css'), 'utf8');
    const buildSh = fs.readFileSync(path.resolve(__dirname, '../build_apk.sh'), 'utf8');

    // #paneLive must only display flex when .active (no bare #paneLive { display: flex !important; } overriding inactive state)
    assert.ok(!/(^|\n)\s*#paneLive\s*\{[^}]*display:\s*flex\s*!important/m.test(html), '#paneLive must not force display:flex when inactive');
    assert.ok(html.includes('.tab-pane:not(.active)'), 'Inactive tab panes explicitly hidden');
    assert.ok(html.includes('#paneLive.active'), '#paneLive uses .active selector in media queries');

    // Modal overlays sit above ott-top-bar (z-index 1200) and animations aren't paused by hud-zero-overdraw
    assert.ok(html.includes('@keyframes slideUp'), '@keyframes slideUp defined for .detail-sheet');
    assert.ok(/\.detail-modal-overlay[\s\S]*?z-index:\s*10050/.test(html), 'detailModal z-index >= 10050');
    assert.ok(/\.sources-modal-overlay[\s\S]*?z-index:\s*10050/.test(html), 'sourcesModal z-index >= 10050');
    assert.ok(html.includes('body.hud-zero-overdraw #paneLive *:not(.spinner)'), 'hud-zero-overdraw paused scope limited to #paneLive so modals animate smoothly');
    assert.ok(html.includes('const isLiveTabActive = (typeof activeTab === \'undefined\' || activeTab === \'paneLive\')'));

    // Build script copies Download APK inside StreamSutra folder
    assert.ok(buildSh.includes('/sdcard/Download/StreamSutra/StreamSutra.apk'));

    // Artplayer settings icon hidden, fullscreen body class toggled, and VOD settings exclude TV channel menus
    assert.ok(html.includes('#artplayerMount .art-setting-item-left-icon { display: none !important; }'));
    assert.ok(html.includes("document.body.classList.add('is-player-fullscreen')"));
    assert.ok(html.includes("document.body.classList.remove('is-player-fullscreen')"));
    assert.ok(html.includes('...(Boolean(isLive) ? ['));
});

test('19. Subtitle engine supports OpenSubtitles v3 public fallback, English-first sorting, Audio/Subtitle modal integration & native LibVLC file caching', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8');
    const javaSrc = fs.readFileSync(path.resolve(__dirname, '../src/org/streamsutra/app/MainActivity.java'), 'utf8');
    const StremioAddons = require('../assets/stremio_addons.js');

    // Reset storage cleanly with only default addons (none provide 'subtitles' resource)
    global.localStorage = {
        _s: new Map(),
        getItem(k) { return this._s.has(k) ? this._s.get(k) : null; },
        setItem(k, v) { this._s.set(k, String(v)); },
        removeItem(k) { this._s.delete(k); }
    };
    StremioAddons.resetToLegalDefaults();

    // Mock public OpenSubtitles v3 endpoint returning unordered languages (pob, eng, ron)
    let fetchedUrls = [];
    global.fetch = async (url) => {
        fetchedUrls.push(String(url));
        if (String(url).includes('opensubtitles-v3.strem.io/subtitles/series/tt2661044%3A2%3A3.json')) {
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({
                    subtitles: [
                        { id: '1', lang: 'pob', url: 'https://subs5.strem.io/pob/1', subtitleFileName: 'Show.S02E03.WEB-DL.srt' },
                        { id: '2', lang: 'eng', url: 'https://subs5.strem.io/eng/2', subtitleFileName: 'Show.S02E03.HDTV.x264-LOL.srt' },
                        { id: '3', lang: 'hin', url: 'https://subs5.strem.io/hin/3', subtitleFileName: 'Show.S02E03.Hindi.srt' },
                        { id: '4', lang: 'ron', url: 'https://subs5.strem.io/ron/4', subtitleFileName: 'Show.S02E03.Romanian.srt' }
                    ]
                })
            };
        }
        return { ok: false, status: 404, text: async () => '' };
    };

    const subs = await StremioAddons.fetchSubtitles({ type: 'series', stremioId: 'tt2661044:2:3', imdbId: 'tt2661044', season: 2, episode: 3 });
    assert.ok(fetchedUrls.some(u => u.includes('opensubtitles-v3.strem.io')), 'Must automatically query OpenSubtitles v3 public fallback');
    assert.strictEqual(subs.length, 4);
    assert.strictEqual(subs[0].lang, 'eng', 'English subtitles prioritized first');
    assert.ok(subs[0].label.includes('English') && subs[0].label.includes('HDTV.x264-LOL'), 'Friendly language name & release hint shown');
    assert.strictEqual(subs[1].lang, 'hin', 'Hindi subtitles prioritized second');

    // Verify openAudioModal shows online addon subtitles in VLC mode even when stream has 0 embedded SPU tracks
    const fnMatch = html.match(/function createTrackOptionButton[\s\S]*?function openSleepModal/);
    assert.ok(fnMatch, 'openAudioModal block must exist');
    const audioBtns = [];
    const subBtns = [];
    const makeList = (b) => ({ _h: '', set innerHTML(v) { this._h = v; b.length = 0; }, get innerHTML() { return this._h; }, appendChild(el) { b.push(el); } });
    const modalEl = { classList: { add() {}, remove() {}, contains() { return false; } } };
    let vlcSubUrlAdded = null;
    const sandbox = {
        window: {
            __vlcNativeState: { active: true, tracks: { audio: [], spu: [], currentAudio: -1, currentSpu: -1 } },
            __lastAddonSubtitles: subs,
            __activeSubtitleState: { mode: 'off', url: '', vlcId: -1, label: '' },
            __subtitleFetchStatus: 'done',
            AndroidBridge: {
                vlcGetTracksJson: () => JSON.stringify({ audio: [], spu: [], currentAudio: -1, currentSpu: -1 }),
                vlcSetSubtitleTrack: () => true,
                vlcAddSubtitle: (url) => { vlcSubUrlAdded = url; }
            }
        },
        hls: null,
        video: null,
        escapeHtml: (s) => String(s),
        showAspectToast: () => {},
        applySubtitleSelection: async (item) => {
            if (item && item.url) sandbox.window.AndroidBridge.vlcAddSubtitle(item.url, true);
        },
        document: {
            getElementById: (id) => id === 'audioTrackModal' ? modalEl : (id === 'audioTrackList' ? makeList(audioBtns) : (id === 'subtitleTrackList' ? makeList(subBtns) : null)),
            createElement: () => ({ className: '', innerHTML: '', onclick: null, style: {} })
        }
    };
    vm.createContext(sandbox);
    vm.runInContext(fnMatch[0].replace(/function openSleepModal$/, ''), sandbox);
    sandbox.openAudioModal();
    assert.strictEqual(subBtns.length, 5, 'Must list Off + 4 addon subtitles when VLC stream has 0 embedded SPU');
    subBtns[1].onclick();
    assert.strictEqual(vlcSubUrlAdded, 'https://subs5.strem.io/eng/2');

    // Structural verification: cached local file attachment for VLC subtitles + OpenSubtitles preset in Addons UI
    assert.ok(javaSrc.includes('writeSubtitleCacheFile') && javaSrc.includes('attachCachedSubtitleFile'));
    assert.ok(javaSrc.includes('vlcLoadSubtitleContent'));
    assert.ok(html.includes('https://opensubtitles-v3.strem.io/manifest.json'));
    assert.ok(html.includes('id="localSubtitleFileInput"'));

    delete global.fetch;
});

test('20. Persistent player dock stays visible on Movies/Series tabs and returning from PiP opens respective tab', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8');

    // Player stage lives outside #paneLive inside #tabContent and LibVLC bounds aren't gated to paneLive
    assert.ok(html.includes('<div class="player-stage-host" id="playerStageHost">'), 'Persistent playerStageHost present');
    const stageIdx = html.indexOf('id="playerStageHost"');
    const liveIdx = html.indexOf('id="paneLive"');
    assert.ok(stageIdx > 0 && liveIdx > stageIdx, 'playerStageHost sits outside #paneLive in #tabContent');

    const boundsFnMatch = html.match(/function syncVlcViewportBounds\(\) \{[\s\S]*?window\.syncVlcViewportBounds = syncVlcViewportBounds;/);
    assert.ok(boundsFnMatch, 'syncVlcViewportBounds must exist');
    assert.ok(!boundsFnMatch[0].includes("activeTab !== 'paneLive'"), 'syncVlcViewportBounds must not hide VLC on Movies/Series tabs');
    assert.ok(boundsFnMatch[0].includes('is-dock-dismissed'), 'syncVlcViewportBounds respects explicit dock dismiss');

    // Verify getActiveMediaTab + triggerPiP + onPiPChanged route to paneMovies / paneSeries / paneLive respectively
    const pipFnMatch = html.match(/function getActiveMediaTab\(\) \{[\s\S]*?\n\s{8}\};\n\n\s{8}\/\/ PLAY \/ PAUSE/);
    assert.ok(pipFnMatch, 'getActiveMediaTab + triggerPiP + onPiPChanged block must exist');

    let switchedTo = null;
    let currentTab = 'paneLive';
    const dockClasses = new Set(['is-dock-dismissed']);
    const bodyClasses = new Set(['is-pip']);
    const fakeContainer = {
        classList: { contains: () => false },
        getBoundingClientRect: () => ({ left: 0, top: 48, width: 360, height: 202, bottom: 250 })
    };
    const vlcBoundsCalls = [];
    const sandbox = {
        window: {
            innerWidth: 360,
            innerHeight: 800,
            __vlcNativeState: { active: true },
            AndroidBridge: { vlcSetBounds: (x, y, w, h, v) => vlcBoundsCalls.push({ x, y, w, h, v }) }
        },
        document: {
            body: {
                classList: {
                    add: (c) => bodyClasses.add(c),
                    remove: (c) => bodyClasses.delete(c),
                    contains: (c) => bodyClasses.has(c),
                    toggle: (c, force) => (force ? bodyClasses.add(c) : bodyClasses.delete(c))
                }
            },
            getElementById: (id) => {
                if (id === 'playerStageHost') return { classList: { add: (c) => dockClasses.add(c), remove: (c) => dockClasses.delete(c), contains: (c) => dockClasses.has(c) } };
                if (id === 'streamServerBar') return { style: {} };
                return null;
            }
        },
        playerContainer: fakeContainer,
        isFullscreen: false,
        video: null,
        get activeTab() { return currentTab; },
        activeStreamSession: { params: { type: 'series', item: { type: 'series' } } },
        switchTab: (t) => { switchedTo = t; currentTab = t; },
        syncVlcViewportBounds: () => {},
        setTimeout: () => {}
    };
    vm.createContext(sandbox);
    vm.runInContext(
        pipFnMatch[0].replace(/\n\s{8}\/\/ PLAY \/ PAUSE$/, '')
        + '\n' + boundsFnMatch[0],
        sandbox
    );

    // 1. Returning from Series VOD PiP opens paneSeries and un-dismisses dock
    assert.strictEqual(sandbox.getActiveMediaTab(), 'paneSeries');
    sandbox.window.onPiPChanged(false);
    assert.strictEqual(switchedTo, 'paneSeries');
    assert.ok(!dockClasses.has('is-dock-dismissed'), 'Returning from PiP ensures player dock is visible');
    assert.ok(!bodyClasses.has('is-pip'), 'is-pip removed on PiP exit');

    // 2. Returning from Movie VOD PiP opens paneMovies
    sandbox.activeStreamSession = { params: { type: 'movie', item: { type: 'movie' } } };
    assert.strictEqual(sandbox.getActiveMediaTab(), 'paneMovies');
    sandbox.window.onPiPChanged(false);
    assert.strictEqual(switchedTo, 'paneMovies');

    // 3. Returning from Live TV PiP opens paneLive
    sandbox.activeStreamSession = null;
    assert.strictEqual(sandbox.getActiveMediaTab(), 'paneLive');
    sandbox.window.onPiPChanged(false);
    assert.strictEqual(switchedTo, 'paneLive');

    // 4. Switching to paneMovies while Live TV or VOD plays keeps VLC viewport visible (visible=true)
    currentTab = 'paneMovies';
    vlcBoundsCalls.length = 0;
    sandbox.window.syncVlcViewportBounds();
    assert.strictEqual(vlcBoundsCalls.length, 1);
    assert.strictEqual(vlcBoundsCalls[0].v, true, 'VLC video remains visible on Movies tab');
});

test('21. Fullscreen hides non-Live active panes above player, Artplayer subtitle wrapper has no dark strip, and closing PiP finishes app', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8') + '\n' +
        fs.readFileSync(path.resolve(__dirname, '../assets/styles/app.css'), 'utf8');
    const javaSrc = fs.readFileSync(path.resolve(__dirname, '../src/org/streamsutra/app/MainActivity.java'), 'utf8');

    // Fullscreen rules must beat .tab-pane:not(#paneLive).active specificity and keep #playerStageHost above panes
    assert.ok(html.includes('body.is-player-fullscreen .tab-pane:not(#paneLive).active'));
    assert.ok(html.includes('body.is-player-fullscreen #paneSeries'));
    assert.ok(/body\.is-player-fullscreen #playerStageHost[\s\S]*?z-index:\s*9998\s*!important/.test(html));
    assert.ok(html.includes('body.vlc-native-active.is-player-fullscreen'));

    // Empty .art-subtitle wrapper must stay transparent / hidden in VLC mode so it never draws a dark horizontal band
    assert.ok(/#artplayerMount \.art-subtitle\s*\{[\s\S]*?background:\s*transparent\s*!important/.test(html));
    assert.ok(html.includes('body.vlc-native-active #artplayerMount .art-subtitle'));

    // Dismissing floating PiP (onStop while in PiP -> onPictureInPictureModeChanged(false)) finishes task cleanly
    assert.ok(javaSrc.includes('mStoppedWhileInPip'));
    assert.ok(javaSrc.includes('finishAndRemoveTask()'));
});

test('22. Consolidated single Audio & Subtitles menu without bottom music button & non-overlapping modal layout', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8') + '\n' +
        fs.readFileSync(path.resolve(__dirname, '../assets/styles/app.css'), 'utf8');

    // Bottom control bar must not duplicate Settings Audio/Subtitle modal with a music note icon
    assert.ok(!html.includes("name: 'audio-btn'"), 'Removed redundant bottom bar music icon');
    assert.ok(!html.includes("name: 'audio-sel'"), 'Removed duplicate inline audio-sel submenu');
    assert.ok(!html.includes("name: 'sub-sel'"), 'Removed duplicate inline sub-sel submenu');
    assert.ok(html.includes("name: 'audio-sub-sel'"), 'Single consolidated Audio & Subtitles menu entry present');

    // #audioTrackModal body uses block scrolling and track buttons never flex-shrink over headers
    assert.ok(/#audioTrackModal \.modal-body\s*\{[\s\S]*?display:\s*block\s*!important/.test(html));
    assert.ok(/\.track-opt-btn\s*\{[\s\S]*?flex-shrink:\s*0/.test(html));
});

test('23. Non-blocking LibVLC background executor prevents UI ANRs & Stremio Addons modal uses single-row tabs without nested scroll clipping', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8') + '\n' +
        fs.readFileSync(path.resolve(__dirname, '../assets/styles/app.css'), 'utf8');
    const javaSrc = fs.readFileSync(path.resolve(__dirname, '../src/org/streamsutra/app/MainActivity.java'), 'utf8');

    // MainActivity runs heavy LibVLC lifecycle operations off the UI thread and grants 15s VOD stall grace
    assert.ok(javaSrc.includes('mVlcEngineExecutor'), 'Dedicated LibVLC background executor present');
    assert.ok(javaSrc.includes('mVlcPlaySeq'), 'Monotonic play sequence guards stale stops/starts');
    assert.ok(javaSrc.includes('PTS_STALL_TIMEOUT_VOD_MS = 15000L'), 'VOD PTS stall grace prevents premature teardowns');
    assert.ok(/void startVlcPlaybackInternal[\s\S]*?mVlcEngineExecutor\.execute/.test(javaSrc));
    assert.ok(/void stopVlcPlayback[\s\S]*?mVlcEngineExecutor\.execute/.test(javaSrc));

    // Stremio Addons modal uses 1-row nowrap tabs, unified scroll wrapper, 2x2 preset grid, and dynamic context title
    assert.ok(/\.ott-source-tabs\s*\{[\s\S]*?flex-wrap:\s*nowrap/.test(html));
    assert.ok(html.includes('class="ott-source-panes-scroll"'));
    assert.ok(html.includes('class="stremio-preset-grid"'));
    assert.ok(!html.includes('id="stremioAddonsList" style="display:flex;flex-direction:column;gap:8px;max-height:220px;'));
    assert.ok(html.includes('syncSourceModalHeaderForTab'));
});

test('24. Same-source matcher, per-episode resume, season rollover & Skip Intro/Credits overlays work end-to-end', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');

    const StremioAddons = require('../assets/stremio_addons.js');

    // 1. Test StremioAddons.extractSourceSignature & selectBestMatchingStream
    const ep1Picked = {
        addonId: 'addon.alpha',
        addonName: 'Alpha CDN',
        bingeGroup: 'alpha-hevc-1080p',
        streamType: 'direct',
        provider: 'Alpha',
        quality: '1080p',
        hdrTags: ['HDR'],
        label: 'Alpha 1080p HDR'
    };
    const sig = StremioAddons.extractSourceSignature(ep1Picked);
    assert.strictEqual(sig.bingeGroup, 'alpha-hevc-1080p');

    const ep2Resolved = {
        directStreams: [
            { addonId: 'addon.beta', addonName: 'Beta', bingeGroup: 'beta-720', streamType: 'direct', quality: '720p', url: 'https://beta.example/ep2.mp4' },
            { addonId: 'addon.alpha', addonName: 'Alpha CDN', bingeGroup: 'alpha-avc-720p', streamType: 'direct', quality: '720p', url: 'https://alpha.example/ep2_720.mp4' },
            { addonId: 'addon.alpha', addonName: 'Alpha CDN', bingeGroup: 'alpha-hevc-1080p', streamType: 'direct', quality: '1080p', hdrTags: ['HDR'], url: 'https://alpha.example/ep2_1080.mp4' }
        ],
        torrentStreams: []
    };
    const directMatch = StremioAddons.selectBestMatchingStream(ep2Resolved, sig);
    assert.ok(directMatch && directMatch.stream);
    assert.strictEqual(directMatch.stream.url, 'https://alpha.example/ep2_1080.mp4');

    // Without bingeGroup, fallback should match same addonId + quality
    const noBingeSig = { ...sig, bingeGroup: '' };
    const addonQualityMatch = StremioAddons.selectBestMatchingStream(ep2Resolved, noBingeSig);
    assert.strictEqual(addonQualityMatch.stream.url, 'https://alpha.example/ep2_1080.mp4');

    // Missing original addon should return null so #sourcesModal can prompt cleanly
    const missingResolved = {
        directStreams: [{ addonId: 'addon.other', addonName: 'Other', streamType: 'direct', quality: '1080p', url: 'https://other.example/ep2.mp4' }],
        torrentStreams: []
    };
    assert.strictEqual(StremioAddons.selectBestMatchingStream(missingResolved, sig), null);

    // Torrent matching requires torrServeConfigured: true
    const torrentSig = StremioAddons.extractSourceSignature({
        addonId: 'addon.p2p',
        addonName: 'P2P Feed',
        bingeGroup: 'pack-1080p',
        streamType: 'torrent',
        quality: '1080p',
        provider: 'Tracker'
    });
    const torrentResolved = {
        directStreams: [],
        torrentStreams: [
            { addonId: 'addon.p2p', addonName: 'P2P Feed', bingeGroup: 'pack-720p', streamType: 'torrent', quality: '720p', infoHash: '1111111111111111111111111111111111111111', seeds: 90 },
            { addonId: 'addon.p2p', addonName: 'P2P Feed', bingeGroup: 'pack-1080p', streamType: 'torrent', quality: '1080p', infoHash: '2222222222222222222222222222222222222222', seeds: 25 }
        ]
    };
    assert.strictEqual(StremioAddons.selectBestMatchingStream(torrentResolved, torrentSig, { torrServeConfigured: false }), null);
    const tMatch = StremioAddons.selectBestMatchingStream(torrentResolved, torrentSig, { torrServeConfigured: true });
    assert.strictEqual(tMatch.stream.infoHash, '2222222222222222222222222222222222222222');

    // 2. Sandbox test index.html watch history, episode rollover, chapter classification & skip overlays
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8');
    const vodHelpersMatch = html.match(/window\.__vodChapters = \[\];[\s\S]*?function handleVodVideoEnded\(\) \{[\s\S]*?\n\s{8}\}/);
    const historyMatch = html.match(/function getWatchHistory\(\) \{[\s\S]*?function removeFromWatchHistory\(id\)/);
    const nextEpMatch = html.match(/function resolveNextSeriesEpisode\(params\) \{[\s\S]*?function playPrevSeriesEpisode\(\) \{[\s\S]*?\n\s{8}\}/);
    assert.ok(vodHelpersMatch && historyMatch && nextEpMatch, 'VOD overlay, per-episode history, and next-episode helpers must exist');

    const storage = {};
    const makeEl = () => ({ style: { display: 'none' }, textContent: '', innerHTML: '', onclick: null, classList: { add() {}, remove() {}, contains: () => false } });
    const dom = {
        vodSkipIntroBtn: makeEl(),
        vodNextEpisodeCard: makeEl(),
        vodNextEpKicker: makeEl(),
        vodNextEpTitle: makeEl(),
        vodNextEpSub: makeEl(),
        vodNextEpPlayBtn: makeEl(),
        vodNextEpDismissBtn: makeEl(),
        toggleAutoNextMenuBtn: makeEl()
    };
    let lastSeekSec = null;
    let toastMsg = '';
    const sandbox = {
        localStorage: {
            getItem: (k) => (Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null),
            setItem: (k, v) => { storage[k] = String(v); }
        },
        document: {
            body: { classList: { contains: () => false } },
            getElementById: (id) => dom[id] || null
        },
        window: {
            __vlcNativeState: { active: true, time: 185, duration: 1500, paused: false },
            AndroidBridge: { vlcSeekMs: (ms) => { lastSeekSec = Math.floor(ms / 1000); } }
        },
        art: { video: { paused: false, currentTime: 185, duration: 1500 } },
        video: { paused: false, currentTime: 185, duration: 1500 },
        activeStreamSession: {
            params: {
                type: 'series',
                season: 1,
                episode: 2,
                episodeTitle: 'Episode Two',
                item: {
                    id: 'tt1234567',
                    type: 'series',
                    title: 'Demo Show',
                    seasonsList: [{ seasonNumber: 1, episodeCount: 2 }, { seasonNumber: 2, episodeCount: 3 }],
                    episodesBySeason: {
                        1: [{ epNumber: 1, title: 'Pilot' }, { epNumber: 2, title: 'Second' }],
                        2: [{ epNumber: 1, title: 'Season Two Premiere' }]
                    }
                }
            },
            preferredSource: sig
        },
        renderContinueWatching: () => {},
        showAspectToast: (m) => { toastMsg = m; },
        showToast: (m) => { toastMsg = m; },
        startStreamingMedia: () => {},
        setInterval: () => 1,
        clearInterval: () => {}
    };
    sandbox.window.AndroidBridge = sandbox.window.AndroidBridge;
    vm.createContext(sandbox);
    vm.runInContext(
        historyMatch[0].replace(/function removeFromWatchHistory\(id\)$/, '')
        + '\n' + nextEpMatch[0]
        + '\n' + vodHelpersMatch[0],
        sandbox
    );

    // Per-episode save & independent recall
    sandbox.saveWatchProgress({ item: sandbox.activeStreamSession.params.item, type: 'series', season: 1, episode: 1, position: 125, duration: 1500, preferredSource: sig });
    sandbox.saveWatchProgress({ item: sandbox.activeStreamSession.params.item, type: 'series', season: 1, episode: 2, position: 340, duration: 1500, preferredSource: sig });
    assert.strictEqual(sandbox.getSavedVodPosition(sandbox.activeStreamSession.params.item, 'series', 1, 1), 125);
    assert.strictEqual(sandbox.getSavedVodPosition(sandbox.activeStreamSession.params.item, 'series', 1, 2), 340);

    // Completed episode (>=95%) resets resume to 0
    sandbox.saveWatchProgress({ item: sandbox.activeStreamSession.params.item, type: 'series', season: 1, episode: 1, position: 1450, duration: 1500, completed: true });
    assert.strictEqual(sandbox.getSavedVodPosition(sandbox.activeStreamSession.params.item, 'series', 1, 1), 0);

    // Season rollover from S1E2 -> S2E1 with real title
    const next = sandbox.resolveNextSeriesEpisode(sandbox.activeStreamSession.params);
    assert.deepStrictEqual({ season: next.season, episode: next.episode, episodeTitle: next.episodeTitle }, {
        season: 2,
        episode: 1,
        episodeTitle: 'Season Two Premiere'
    });

    // LibVLC chapters trigger Skip Intro & Credits overlays cleanly
    sandbox.window.onNativeVlcChapters([
        { index: 0, name: 'Opening Credits', startSec: 10, endSec: 95, kind: 'intro' },
        { index: 1, name: 'End Credits', startSec: 1410, endSec: 1500, kind: 'credits' }
    ]);
    sandbox.updateVodSkipOverlays(40, 1500);
    assert.strictEqual(dom.vodSkipIntroBtn.style.display, 'inline-flex');
    assert.strictEqual(dom.vodNextEpisodeCard.style.display, 'none');
    dom.vodSkipIntroBtn.onclick({ stopPropagation() {} });
    assert.strictEqual(lastSeekSec, 95, 'Clicking Skip Intro seeks directly to chapter end');
    assert.strictEqual(dom.vodSkipIntroBtn.style.display, 'none');

    sandbox.updateVodSkipOverlays(1425, 1500);
    assert.strictEqual(dom.vodNextEpisodeCard.style.display, 'flex');
    assert.ok(dom.vodNextEpTitle.textContent.includes('S2 E1') && dom.vodNextEpTitle.textContent.includes('Season Two Premiere'));
    sandbox.resetVodSkipOverlays();
    assert.strictEqual(dom.vodNextEpisodeCard.style.display, 'none');
});

test('25. Changing source preserves timestamp across server chips, Sources modal, TorrServe & native LibVLC', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8');
    const javaSrc = fs.readFileSync(path.resolve(__dirname, '../src/org/streamsutra/app/MainActivity.java'), 'utf8');

    // index.html source switching preserves getLiveVodPlaybackPosition() & lowers threshold to >2s
    assert.ok(html.includes('artPendingSeek = (!isLive && startAt > 2)'), 'Resume threshold accepts >2s switches');
    assert.ok(html.includes('hlsConfig.startPosition = artPendingSeek'), 'HLS passes startPosition directly');
    assert.ok(/list\.querySelectorAll\('\.server-chip\[data-idx\]'\)\.forEach[\s\S]*?const resumePos = getLiveVodPlaybackPosition\(\);[\s\S]*?startAt: resumePos/.test(html));
    assert.ok(/btnServerBarTorrents[\s\S]*?openSourcesModal\(\{ \.\.\.session\.params, position: resumePos \}\)/.test(html));
    assert.ok(/btn-stream-play[\s\S]*?position: resumePos/.test(html));
    assert.ok(html.includes('function launchTorrServeStream('));
    assert.ok(html.includes('startAt: getLiveVodPlaybackPosition()'));
    assert.ok(html.includes('flushVodWatchProgress'));

    // MainActivity.java handles >2s seeks, post-Playing fallback seek, chapters, and onPause flush
    assert.ok(javaSrc.includes('mPendingStartSeekMs'));
    assert.ok(javaSrc.includes('mAppliedStartSeekForSeq'));
    assert.ok(javaSrc.includes('if (startAtSec > 2)'));
    assert.ok(javaSrc.includes('emitVlcChaptersToJs'));
    assert.ok(javaSrc.includes('onNativeVlcChapters'));
    assert.ok(/protected void onPause[\s\S]*?window\.flushVodWatchProgress/.test(javaSrc));
});

test('26. No startup auto-play, keep playing across Back navigation, duplicate/wrong-episode URL prevention & overlay z-index', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const StremioAddons = require('../assets/stremio_addons.js');

    // 1. Episode-aware single-addon multi-CDN matcher never replays previous episode URL
    const prevEpSig = StremioAddons.extractSourceSignature({
        addonId: 'org.example.addon',
        addonName: 'SampleAddon',
        streamType: 'direct',
        name: 'SampleShow.S05E05.1080p.WEB.DL.ESub.x264.mkv',
        url: 'https://addon.example.org/extract/?index=0&url=https%3A%2F%2Fcdn1.example.org%2Fapi%2Ffile%2Fep5FileId%3Fdownload&__ref=https%3A%2F%2Fref.example.org%2F'
    });
    assert.strictEqual(prevEpSig.urlHost, 'cdn1.example.org');

    const ep6Resolved = {
        directStreams: [
            {
                addonId: 'org.example.addon',
                addonName: 'SampleAddon',
                streamType: 'direct',
                quality: '1080p',
                name: 'SampleShow.S05E01.1080p.WEB.DL.ESub.x264.mkv',
                url: 'https://cdn1.example.org/api/file/ep5FileId?download&__ref=https%3A%2F%2Fref.example.org%2F'
            },
            {
                addonId: 'org.example.addon',
                addonName: 'SampleAddon',
                streamType: 'direct',
                quality: '1080p',
                name: 'SampleShow.S05E06.1080p.WEB.DL.ESub.x264.mkv',
                url: 'https://cdn2.example.org/hls/s5e6/master.txt'
            },
            {
                addonId: 'org.example.addon',
                addonName: 'SampleAddon',
                streamType: 'direct',
                quality: '1080p',
                name: 'SampleShow.S05E06.1080p.WEB.DL.ESub.x264.mkv',
                url: 'https://cdn1.example.org/api/file/realEp6Id?download'
            }
        ],
        torrentStreams: []
    };
    const nextEpPick = StremioAddons.selectBestMatchingStream(ep6Resolved, prevEpSig, {
        season: 5,
        episode: 6,
        previousStreamUrl: 'https://cdn1.example.org/api/file/ep5FileId?download&__ref=https%3A%2F%2Fref.example.org%2F'
    });
    assert.ok(nextEpPick && nextEpPick.stream);
    assert.strictEqual(nextEpPick.stream.url, 'https://cdn1.example.org/api/file/realEp6Id?download', 'Must skip stale ep5FileId / S05E01 and pick S05E06 on matching cdn1.example.org host');

    // If ONLY the exact duplicate URL exists in resolved streams, refuse to auto-replay it for a new episode
    const onlyDupResolved = {
        directStreams: [ep6Resolved.directStreams[0]],
        torrentStreams: []
    };
    assert.strictEqual(
        StremioAddons.selectBestMatchingStream(onlyDupResolved, prevEpSig, {
            season: 5,
            episode: 6,
            previousStreamUrl: 'https://cdn1.example.org/api/file/ep5FileId?download&__ref=https%3A%2F%2Fref.example.org%2F'
        }),
        null
    );

    // 2. HTML, Manifest & MainActivity behavioral invariants
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8') + '\n' +
        fs.readFileSync(path.resolve(__dirname, '../assets/styles/app.css'), 'utf8');
    const javaSrc = fs.readFileSync(path.resolve(__dirname, '../src/org/streamsutra/app/MainActivity.java'), 'utf8');
    const manifestXml = fs.readFileSync(path.resolve(__dirname, '../AndroidManifest.xml'), 'utf8');

    assert.ok(!html.includes('Auto-play first favorite or Sony Entertainment Television HD'), 'App must not auto-play anything on launch');
    assert.ok(!html.includes('Stopping active VOD playback inside Movies tab'));
    assert.ok(!html.includes('Stopping active VOD playback inside Series tab'));
    assert.ok(!html.includes('Stopping active stream playback and restoring channel'));
    assert.ok(/\.vod-skip-intro-btn\s*\{[\s\S]*?z-index:\s*300/.test(html), 'Skip Intro button sits above Artplayer mask/bottom/loading controls');
    assert.ok(/\.vod-next-ep-card\s*\{[\s\S]*?z-index:\s*300/.test(html), 'Next Episode card sits above Artplayer mask/bottom/loading controls');
    assert.ok(/attachContinueCardEvents[\s\S]*?if\s*\(histItem\.type\s*===\s*'series'\)\s*\{\s*openDetailModal\(histItem\);/s.test(html), 'Continue Watching series opens Detail modal');
    assert.ok(/attachContinueCardEvents[\s\S]*?autoSameSource:\s*Boolean\(prefSource\)/.test(html));
    assert.ok(html.includes('id="detailPlayProgress"') && html.includes('id="detailWatchFromStartBtn"'), 'Hotstar-style Resume progress bar & Watch from Beginning button present');
    assert.ok(html.includes('id="seasonTabs"') && html.includes('season-tab-btn'), 'Underlined horizontal Season tabs present');
    assert.ok(/\.rail-header\s*\{[\s\S]*?flex-wrap:\s*nowrap;/.test(html), '.rail-header aligns badge inline without wrapping');
    assert.ok(javaSrc.includes('mSeekVerifyRetriesForSeq'));
    assert.ok(javaSrc.includes('maybeRetryPendingStartSeek'));
    assert.ok(manifestXml.includes('android:versionCode="12"'));
    assert.ok(manifestXml.includes('android:versionName="1.5.6"'));
});

test('27. TheIntroDB v4 integration resolves intro/recap/preview/credits, handles 404/429 & feeds VOD overlays', async () => {
    delete require.cache[require.resolve('../assets/stremio_addons.js')];
    const TidbClient = require('../assets/stremio_addons.js');

    // 1. Identity collection & normalization priority
    const idents = TidbClient.collectTidbIdentities({
        imdbId: 'tt12004706',
        stremioId: 'series:tt12004706',
        tvdbId: '381234',
        tmdbId: '101352'
    });
    assert.deepStrictEqual(idents, [
        { param: 'imdb_id', value: 'tt12004706' },
        { param: 'tvdb_id', value: '381234' },
        { param: 'tmdb_id', value: '101352' }
    ]);

    const tmdbPrefixed = TidbClient.collectTidbIdentities({ stremioId: 'tmdb:1399' });
    assert.deepStrictEqual(tmdbPrefixed, [{ param: 'tmdb_id', value: '1399' }]);

    // 2. Segment parsing (ms -> s, open-ended credits allowed)
    const parsed = TidbClient.parseTidbSegments({
        recap: [{ start_ms: 0, end_ms: 28000 }],
        intro: [{ start_ms: 65000, end_ms: 142000 }],
        preview: [{ start_ms: 1580000, end_ms: 1615000 }],
        credits: [{ start_ms: 1620000, end_ms: null }]
    });
    assert.strictEqual(parsed.length, 4);
    assert.strictEqual(parsed[0].kind, 'recap');
    assert.strictEqual(parsed[0].startSec, 0);
    assert.strictEqual(parsed[0].endSec, 28);
    assert.strictEqual(parsed[1].kind, 'intro');
    assert.strictEqual(parsed[1].startSec, 65);
    assert.strictEqual(parsed[1].endSec, 142);
    assert.strictEqual(parsed[2].kind, 'preview');
    assert.strictEqual(parsed[3].kind, 'credits');
    assert.strictEqual(parsed[3].endSec, null);

    // 3. Mock fetch: IMDb returns 404, falls back to TVDB which returns segments, then cached on repeat
    const calls = [];
    const origFetch = global.fetch;
    try {
        TidbClient.setTidbApiKey('tidb_test_key_123');
        assert.strictEqual(TidbClient.getTidbApiKey(), 'tidb_test_key_123');

        global.fetch = async (url, opts) => {
            calls.push({ url, opts });
            if (url.includes('imdb_id=tt12004706')) {
                return { status: 404, ok: false, headers: new Map(), json: async () => ({}) };
            }
            if (url.includes('tvdb_id=381234')) {
                return {
                    status: 200,
                    ok: true,
                    headers: new Map(),
                    json: async () => ({
                        intro: [{ start_ms: 5000, end_ms: 48000 }],
                        credits: [{ start_ms: 1650000, end_ms: 1740000 }]
                    })
                };
            }
            return { status: 204, ok: false, headers: new Map(), json: async () => null };
        };

        const segs = await TidbClient.fetchIntroDbSegments({
            type: 'series',
            imdbId: 'tt12004706',
            tvdbId: 381234,
            tmdbId: 101352,
            season: 5,
            episode: 1,
            durationMs: 1750000
        });
        assert.strictEqual(segs.length, 2);
        assert.strictEqual(calls.length, 2);
        assert.ok(calls[0].url.includes('https://api.theintrodb.org/v4/media?'));
        assert.ok(calls[0].url.includes('season=5&episode=1'));
        assert.strictEqual(calls[0].opts.headers.Authorization, 'Bearer tidb_test_key_123');

        // Cached second call should not hit network
        const segsCached = await TidbClient.fetchIntroDbSegments({
            type: 'series',
            imdbId: 'tt12004706',
            tvdbId: 381234,
            season: 5,
            episode: 1
        });
        assert.strictEqual(segsCached.length, 2);
        assert.strictEqual(calls.length, 2);

        // 429 usage limit triggers clean backoff & stops hammering remaining identities
        global.fetch = async (url) => {
            calls.push({ url });
            return {
                status: 429,
                ok: false,
                headers: new Map([['Retry-After', '120']]),
                json: async () => ({ code: 'usage_limit_exceeded', retry_after_seconds: 120 })
            };
        };
        const limited = await TidbClient.fetchIntroDbSegments({
            type: 'movie',
            imdbId: 'tt9990001',
            tmdbId: '9990001'
        });
        assert.deepStrictEqual(limited, []);
        assert.strictEqual(calls.length, 3, 'Stops remaining identities immediately on 429');

        const blockedByBackoff = await TidbClient.fetchIntroDbSegments({
            type: 'movie',
            imdbId: 'tt9990002'
        });
        assert.deepStrictEqual(blockedByBackoff, []);
        assert.strictEqual(calls.length, 3, 'Honors backoff window before making new API requests');
    } finally {
        global.fetch = origFetch;
        TidbClient.setTidbApiKey('');
    }

    // 4. HTML, Java & UI integration checks (exact-only skip timestamps, kebab menu, Hotstar/Netflix polish)
    const fs = require('fs');
    const path = require('path');
    const vm = require('vm');
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8');
    const javaSrc = fs.readFileSync(path.resolve(__dirname, '../src/org/streamsutra/app/MainActivity.java'), 'utf8');

    assert.ok(html.includes('id="tidbApiKeyInput"') && html.includes('id="btnSaveTidbKey"'), 'TIDB API key setting present in BYOC modal');
    assert.ok(html.includes('loadIntroDbSegmentsForSession(activeStreamSession'), 'VOD launch hooks fetch TheIntroDB segments');
    assert.ok(/updateVodSkipOverlays[\s\S]*window\.__tidbSegments[\s\S]*seg\.kind === 'recap'[\s\S]*seg\.kind === 'preview'/s.test(html), 'VOD overlay handles TheIntroDB recap/intro/preview/credits');
    assert.ok(javaSrc.includes('mChapterPollRetriesForSeq') && javaSrc.includes('return "recap"') && javaSrc.includes('return "preview"'), 'MainActivity retries late MKV chapters & classifies recap/preview');
    assert.ok(html.includes('id="openFeedbackMenuBtn"') && html.includes('id="parentalMenuBadge"') && html.includes('id="autoNextMenuBadge"'), 'Cleaned kebab menu exposes feedback and status badges');
    assert.ok(html.includes('id="movieFiltersToggleBtn"') && html.includes('id="seriesFiltersToggleBtn"'), 'Collapsible filter drawers simplify discovery screens');

    // Verify exact-only policy: no false Skip Intro at 0:03 and no early -90s Up Next without exact segments
    const vodMatch = html.match(/window\.__vodChapters = \[\];[\s\S]*?function handleVodVideoEnded\(\) \{[\s\S]*?\n\s{8}\}/);
    assert.ok(vodMatch);
    const makeEl = () => ({ style: { display: 'none' }, textContent: '', onclick: null });
    const dom = {
        vodSkipIntroBtn: makeEl(),
        vodNextEpisodeCard: makeEl(),
        vodNextEpKicker: makeEl(),
        vodNextEpTitle: makeEl(),
        vodNextEpSub: makeEl(),
        vodNextEpPlayBtn: makeEl(),
        vodNextEpDismissBtn: makeEl()
    };
    const sandbox = {
        localStorage: { getItem: () => null, setItem: () => {} },
        document: { body: { classList: { contains: () => false } }, getElementById: (id) => dom[id] || null },
        window: { __vlcNativeState: { active: true, time: 0, duration: 1500, paused: false } },
        art: null,
        video: null,
        activeStreamSession: { params: { type: 'series', season: 1, episode: 1, item: { id: 'tt12004706', type: 'series', title: 'Panchayat' } } },
        resolveNextSeriesEpisode: () => ({ season: 1, episode: 2, episodeTitle: 'Ep 2' }),
        setInterval: () => 1,
        clearInterval: () => {}
    };
    vm.createContext(sandbox);
    vm.runInContext(vodMatch[0], sandbox);
    sandbox.window.__tidbState = 'empty';
    sandbox.updateVodSkipOverlays(5, 1500);
    assert.strictEqual(dom.vodSkipIntroBtn.style.display, 'none', 'No blind 0:03 intro button when no exact segment exists');
    sandbox.updateVodSkipOverlays(1415, 1500);
    assert.strictEqual(dom.vodNextEpisodeCard.style.display, 'none', 'No blind -90s credits card when no exact credits exist');
});

test('28. DiscoveryEngine & StremioAddons BYOC filters fix Trending grid, Latest year param, Bollywood/South/Dual/K-Drama/Anime & Sort', async () => {
    delete require.cache[require.resolve('../assets/stremio_addons.js')];
    delete require.cache[require.resolve('../assets/discovery_engine.js')];
    const StremioAddons = require('../assets/stremio_addons.js');
    const DiscoveryEngine = require('../assets/discovery_engine.js');

    const requestedUrls = [];
    const curYear = String(new Date().getFullYear());
    const catalogPayloads = {
        movie_top: [
            { id: 'tt111', type: 'movie', name: 'Hollywood Top Action', genres: ['Action', 'Sci-Fi'], country: 'USA', releaseInfo: '2024', imdbRating: '7.4', popularity: 95 },
            { id: 'tt222', type: 'movie', name: 'Drishyam 2', genres: ['Thriller', 'Drama'], country: 'India', releaseInfo: '2022', imdbRating: '8.2', popularity: 80 }
        ],
        movie_rating: [
            { id: 'tt333', type: 'movie', name: 'Classic Noir', genres: ['Crime', 'Drama'], country: 'USA', releaseInfo: '1994', imdbRating: '9.1', popularity: 60 },
            { id: 'tt444', type: 'movie', name: 'Modern Sci-Fi', genres: ['Sci-Fi'], country: 'UK', releaseInfo: '2025', imdbRating: '8.6', popularity: 90 }
        ],
        movie_year: [
            { id: 'tt555', type: 'movie', name: `Release ${curYear}`, genres: ['Action'], country: 'India', releaseInfo: curYear, imdbRating: '8.0', popularity: 88 }
        ],
        movie_hindi: [
            { id: 'tt666', type: 'movie', name: 'Hindi Blockbuster', genres: ['Action', 'Drama'], country: 'India', releaseInfo: '2025', imdbRating: '8.1', popularity: 92 }
        ],
        movie_south: [
            { id: 'tt777', type: 'movie', name: 'Baahubali Telugu Saga', genres: ['Action'], country: 'India', releaseInfo: '2015', imdbRating: '8.0', popularity: 94 }
        ],
        series_korea: [
            { id: 'tt888', type: 'series', name: 'Seoul Thriller', genres: ['Action & Adventure', 'Mystery'], country: 'South Korea', releaseInfo: '2024', imdbRating: '8.5', popularity: 91 }
        ],
        series_anime: [
            { id: 'tt999', type: 'series', name: 'Anime Blade', genres: ['Animation', 'Sci-Fi'], country: 'Japan', releaseInfo: '2023', imdbRating: '8.7', popularity: 93 }
        ]
    };

    const origFetch = global.fetch;
    global.fetch = async (url) => {
        requestedUrls.push(url);
        let metas = [];
        if (url.includes('/catalog/movie/year/genre=')) metas = catalogPayloads.movie_year;
        else if (url.includes('/catalog/movie/imdbRating')) metas = catalogPayloads.movie_rating;
        else if (url.includes('/catalog/movie/top/search=hindi') || url.includes('/catalog/movie/top/search=bollywood')) metas = catalogPayloads.movie_hindi;
        else if (url.includes('/catalog/movie/top/search=telugu') || url.includes('/catalog/movie/top/search=tamil')) metas = catalogPayloads.movie_south;
        else if (url.includes('/catalog/series/top/search=korean')) metas = catalogPayloads.series_korea;
        else if (url.includes('/catalog/series/top/search=anime')) metas = catalogPayloads.series_anime;
        else if (url.includes('/catalog/movie/top')) metas = catalogPayloads.movie_top;
        return { ok: true, status: 200, text: async () => JSON.stringify({ metas }), json: async () => ({ metas }) };
    };

    try {
        // 1. Metadata preservation in normalizeMetaPreview
        assert.strictEqual(StremioAddons.mapGenreToCinemeta('Sci-Fi & Fantasy'), 'Sci-Fi');
        assert.strictEqual(StremioAddons.mapGenreToCinemeta('Action & Adventure'), 'Action');

        // 2. Trending opens non-empty results grid (even without TMDb key)
        const trendingRes = await DiscoveryEngine.executeDiscoveryFilter({
            type: 'movie',
            filterState: { quickType: 'trending', sortBy: 'popularity.desc' },
            hasTmdbKey: false,
            stremioAddons: StremioAddons
        });
        assert.ok(trendingRes.items.length >= 2);
        assert.ok(trendingRes.items[0].popularity >= trendingRes.items[1].popularity);
        assert.strictEqual(trendingRes.items[1].country, 'India');

        // 3. Latest passes required genre=<year> to Cinemeta year catalog
        const latestRes = await DiscoveryEngine.executeDiscoveryFilter({
            type: 'movie',
            filterState: { quickType: 'latest', sortBy: 'popularity.desc' },
            hasTmdbKey: false,
            stremioAddons: StremioAddons
        });
        assert.ok(requestedUrls.some(u => u.includes(`/catalog/movie/year/genre=${curYear}.json`)), 'Latest must pass required year genre');
        assert.ok(latestRes.items.some(i => i.id === 'tt555'));

        // 4. Bollywood & South Dubbed exclude Western USA items and return matching regional items
        const bollyRes = await DiscoveryEngine.executeDiscoveryFilter({
            type: 'movie',
            filterState: { quickType: 'bollywood', sortBy: 'popularity.desc' },
            hasTmdbKey: false,
            stremioAddons: StremioAddons
        });
        assert.ok(bollyRes.items.some(i => i.country === 'India'));
        assert.ok(!bollyRes.items.some(i => i.country === 'USA'), 'Bollywood must exclude USA titles');

        const southRes = await DiscoveryEngine.executeDiscoveryFilter({
            type: 'movie',
            filterState: { quickType: 'south', sortBy: 'popularity.desc' },
            hasTmdbKey: false,
            stremioAddons: StremioAddons
        });
        assert.ok(southRes.items.some(i => /Telugu/i.test(i.title)));
        assert.ok(!southRes.items.some(i => i.country === 'USA'));

        // 5. Series K-Dramas (ko) & Anime (ja + Animation) + Classics (<2000) + Rating Sort
        const kdramaRes = await DiscoveryEngine.executeDiscoveryFilter({
            type: 'series',
            filterState: { language: 'ko', sortBy: 'vote_average.desc' },
            hasTmdbKey: false,
            stremioAddons: StremioAddons
        });
        assert.ok(kdramaRes.items.some(i => i.country === 'South Korea'));

        const animeRes = await DiscoveryEngine.executeDiscoveryFilter({
            type: 'series',
            filterState: { language: 'ja', genreName: 'Animation', sortBy: 'popularity.desc' },
            hasTmdbKey: false,
            stremioAddons: StremioAddons
        });
        assert.ok(animeRes.items.some(i => i.country === 'Japan'));

        const classicsRes = await DiscoveryEngine.executeDiscoveryFilter({
            type: 'movie',
            filterState: { year: 'Classics', sortBy: 'vote_average.desc' },
            hasTmdbKey: false,
            stremioAddons: StremioAddons
        });
        assert.ok(classicsRes.items.every(i => parseInt(i.year, 10) < 2000));
    } finally {
        global.fetch = origFetch;
    }
});

test('29. Conservative XMLTV EPG matcher, chunked Live TV rendering, kebab cleanup, and VOD Next-Server failover', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8');
    const epgJava = fs.readFileSync(path.resolve(__dirname, '../src/org/streamsutra/app/EpgParser.java'), 'utf8');

    // 1. Conservative EPG matcher in JS & EpgParser.java avoids false collisions while stripping @SD/@HD
    const epgIdxMatch = html.match(/let epgCustomByIdMap = new Map\(\);[\s\S]*?\n\s{8}function updateCurrentEPG/);
    assert.ok(epgIdxMatch);
    const sandbox = {
        window: {
            customXmltvEpg: {
                'aajtak.in@sd': [{ t: 'Morning News', s: 100, e: 200 }],
                'bbc one hd': [{ t: 'BBC One Show', s: 100, e: 200 }],
                'sony sab': [{ t: 'Taarak Mehta', s: 100, e: 200 }]
            }
        },
        epgData: null,
        Map
    };
    vm.createContext(sandbox);
    vm.runInContext(epgIdxMatch[0].replace(/\n\s{8}function updateCurrentEPG$/, ''), sandbox);

    // Strips @sd base suffix safely
    assert.strictEqual(sandbox.getChannelEPGPrograms({ title: 'Aaj Tak', tvgId: 'AajTak.in' })?.[0]?.t, 'Morning News');
    // Strips HD tag conservatively while preserving numbers & brand words
    assert.strictEqual(sandbox.getChannelEPGPrograms({ title: 'BBC One (1080p)' })?.[0]?.t, 'BBC One Show');
    assert.strictEqual(sandbox.getChannelEPGPrograms({ title: 'BBC Two (1080p)' }), null, 'BBC Two must not falsely match BBC One');
    assert.strictEqual(sandbox.getChannelEPGPrograms({ title: 'Sony' }), null, 'Short/partial brand must not falsely match Sony Sab');
    assert.ok(epgJava.includes('stripFeedSuffix') && epgJava.includes('normalizeStrictTitleKey'));

    // 2. Chunked Live TV rendering, kebab cleanup, Multi-View removal & VOD Next-Server recovery
    assert.ok(html.includes('LIVE_CHANNEL_BATCH_SIZE = 60') && html.includes('appendChannelBatch'));
    assert.ok(!html.includes('id="multiViewContainer"') && !html.includes('function toggleMultiView'), 'Removed TV-mode multi-view clutter');
    assert.ok(html.includes('switchToNextVodServer()') && html.includes('Next Server'));

    // 3. Watchlist check + Hero / Series Spotlight render without ReferenceError: isInWatchlist is not defined
    const wlMatch = html.match(/function getWatchlist\(\)[\s\S]*?function toggleWatchlist\(item\)[\s\S]*?\n\s{8}\}/);
    const spotMatch = html.match(/function renderSeriesSpotlightCard\(spotlightWrap, topShow\)[\s\S]*?\n\s{8}\}/);
    const heroMatch = html.match(/function renderHeroCarousel\(heroWrap, dotsWrap, heroItems\)[\s\S]*?\n\s{8}\}/);
    assert.ok(wlMatch && spotMatch && heroMatch, 'Watchlist, Spotlight, and Hero Carousel blocks present');

    const noopBtn = { textContent: '', addEventListener() {}, dataset: { idx: '0' } };
    const noopCard = { addEventListener() {}, querySelector: () => noopBtn, dataset: { idx: '0' } };
    const wrapMock = () => ({ innerHTML: '', querySelector: () => noopCard, querySelectorAll: () => [noopCard] });
    const heroSandbox = {
        localStorage: { getItem: () => JSON.stringify([{ id: 'tt100' }]), setItem() {} },
        escapeHtml: (s) => String(s),
        rememberMediaItems() {},
        updateDetailWatchlistBtn() {},
        setupHeroTouchSwipe() {},
        startHeroAutoRotation() {},
        openDetailModal() {},
        activeTab: 'paneMovies'
    };
    vm.createContext(heroSandbox);
    vm.runInContext(wlMatch[0] + '\n' + spotMatch[0] + '\n' + heroMatch[0], heroSandbox);
    assert.strictEqual(heroSandbox.isInWatchlist('tt100'), true);
    assert.strictEqual(heroSandbox.isInWatchlist('tt999'), false);
    const sWrap = wrapMock();
    heroSandbox.renderSeriesSpotlightCard(sWrap, { id: 'tt100', title: 'Panchayat', backdrop: 'b.jpg', rating: '9.0', year: '2026' });
    assert.ok(sWrap.innerHTML.includes('✓ My List'));
    const hWrap = wrapMock();
    heroSandbox.renderHeroCarousel(hWrap, wrapMock(), [{ id: 'tt999', title: 'Test Film', type: 'movie', backdrop: 'b.jpg', rating: '8.1', genre: ['Action'] }]);
    assert.ok(hWrap.innerHTML.includes('+ My List'));
});

test('30. Starter playlist live mirrors, Open Cinema Archive URLs & Stalker MAC/create_link handshake', () => {
    const fs = require('fs');
    const path = require('path');
    const ROOT = path.resolve(__dirname, '..');
    const m3u = fs.readFileSync(path.join(ROOT, 'assets/playlist.m3u'), 'utf8');
    const addonsJs = fs.readFileSync(path.join(ROOT, 'assets/stremio_addons.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');
    const java = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/MainActivity.java'), 'utf8');

    assert.ok(!m3u.includes('commondatastorage.googleapis.com/gtv-videos-bucket/sample'), 'Replace 403 GCS sample URLs in starter playlist');
    assert.ok(m3u.includes('https://archive.org/download/Tears-of-Steel/tears_of_steel_1080p.mp4'));
    assert.ok(m3u.includes('https://archive.org/download/Sintel/sintel-2048-surround_512kb.mp4'));
    assert.ok(!addonsJs.includes('commondatastorage.googleapis.com/gtv-videos-bucket/sample'), 'Replace 403 GCS sample URLs in Open Cinema');
    assert.ok(addonsJs.includes('https://archive.org/download/Tears-of-Steel/tears_of_steel_1080p.mp4'));

    assert.ok(java.includes('public String fetchUrlWithRequestHeaders(String urlStr, String userAgent, String referer, String extraHeadersJson)'));
    assert.ok(java.includes('mVlcTextureView.addOnLayoutChangeListener') && (java.includes('player.setScale(0f)') || java.includes('mVlcPlayer.setScale(0f)')));
    assert.ok(java.includes('build ') && java.includes('Logging Initialized (PID:'));
    assert.ok(html.includes('fetchUrlWithRequestHeaders') && html.includes('resolveStalkerCreateLink'));
    assert.ok(html.includes('action=get_genres') && html.includes('action=create_link'));
    assert.ok(html.includes('mac=${encodeURIComponent(mac)}'));
});

test('31. Manual-only Skip Intro pill, Bad Monkey tt15203646 preservation across server switch & elevated z-index', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const ROOT = path.resolve(__dirname, '..');
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'assets/styles/app.css'), 'utf8');
    const StremioAddons = require('../assets/stremio_addons.js');

    // Exact TheIntroDB v4 shape for tt15203646:S1E1 (intro 265.489s-325.505s, open-ended credits)
    const parsedSegments = StremioAddons.parseTidbSegments({
        intro: [{ start_ms: 265489, end_ms: 325505 }],
        credits: [{ start_ms: 3343960, end_ms: null }]
    });
    assert.strictEqual(parsedSegments.length, 2);
    assert.strictEqual(parsedSegments[0].kind, 'intro');
    assert.strictEqual(parsedSegments[1].kind, 'credits');
    assert.strictEqual(parsedSegments[1].endSec, null);

    // Server-bar switching & reconnect preserve/reload TheIntroDB segments, CSS sits above Artplayer layers
    assert.ok(/resetVodSkipOverlays\(opts\s*=\s*\{\}\)/.test(html));
    assert.ok(/shouldPreserveTidb[\s\S]*resetVodSkipOverlays\(\{ preserveTidb: shouldPreserveTidb \}\)/.test(html));
    assert.ok(/list\.querySelectorAll\('\.server-chip\[data-idx\]'\)\.forEach[\s\S]*loadIntroDbSegmentsForSession\(session, streamResolutionSeq\)/.test(html));
    assert.ok(/\.vod-skip-intro-btn[\s\S]*z-index:\s*300;/m.test(css));

    const vodMatch = html.match(/window\.__vodChapters = \[\];[\s\S]*?function handleVodVideoEnded\(\) \{[\s\S]*?\n\s{8}\}/);
    assert.ok(vodMatch);
    const makeEl = () => ({ style: { display: 'none' }, textContent: '', onclick: null });
    const dom = {
        vodSkipIntroBtn: makeEl(),
        vodNextEpisodeCard: makeEl(),
        vodNextEpKicker: makeEl(),
        vodNextEpTitle: makeEl(),
        vodNextEpSub: makeEl(),
        vodNextEpPlayBtn: makeEl(),
        vodNextEpDismissBtn: makeEl()
    };
    let lastSeekSec = -1;
    let timerScheduled = false;
    let nextEpCalled = false;
    const sandbox = {
        localStorage: { getItem: () => null, setItem: () => {} },
        document: { body: { classList: { contains: () => false } }, getElementById: (id) => dom[id] || null },
        window: {
            __vlcNativeState: { active: true, time: 270, duration: 3400, paused: false },
            AndroidBridge: { vlcSeekMs: (ms) => { lastSeekSec = Math.round(ms / 1000); } }
        },
        art: null,
        video: null,
        activeStreamSession: { params: { type: 'series', season: 1, episode: 1, item: { id: 'tt15203646', imdbId: 'tt15203646', type: 'series', title: 'Bad Monkey' } } },
        resolveNextSeriesEpisode: () => ({ season: 1, episode: 2, episodeTitle: 'Ep 2' }),
        playNextSeriesEpisode: () => { nextEpCalled = true; },
        setInterval: () => { timerScheduled = true; return 42; },
        clearInterval: () => {},
        showAspectToast: () => {}
    };
    vm.createContext(sandbox);
    vm.runInContext(vodMatch[0], sandbox);
    sandbox.window.__tidbSegments = parsedSegments;
    sandbox.window.__tidbSessionKey = sandbox.getTidbSessionCacheKey(sandbox.activeStreamSession);
    sandbox.window.__tidbState = 'loaded';

    // Reset with preserveTidb retains loaded segments
    sandbox.resetVodSkipOverlays({ preserveTidb: true });
    assert.strictEqual(sandbox.window.__tidbSegments.length, 2, 'Source switch preserves loaded TheIntroDB segments');

    // Entering intro at 270s shows Skip Intro pill ONLY without scheduling auto-skip timer
    sandbox.updateVodSkipOverlays(270, 3400);
    assert.strictEqual(dom.vodSkipIntroBtn.style.display, 'inline-flex');
    assert.strictEqual(dom.vodSkipIntroBtn.textContent, '⏭ Skip Intro');
    assert.strictEqual(timerScheduled, false, 'Must not schedule auto-skip timer');
    assert.strictEqual(lastSeekSec, -1, 'Must not seek until user clicks the pill');

    // Clicking the Skip Intro pill seeks cleanly past fractional end_ms=325505 -> 326s
    dom.vodSkipIntroBtn.onclick({ stopPropagation() {} });
    assert.strictEqual(lastSeekSec, 326, 'Clicking Skip pill seeks cleanly past fractional end_ms=325505');
    assert.strictEqual(dom.vodSkipIntroBtn.style.display, 'none');

    // Open-ended credits at 3350s and video end show Next Episode pill without auto-advancing
    sandbox.updateVodSkipOverlays(3350, 3400);
    assert.strictEqual(dom.vodNextEpisodeCard.style.display, 'flex');
    assert.strictEqual(timerScheduled, false, 'Must not auto-advance credits via timer');
    assert.strictEqual(nextEpCalled, false);
    sandbox.handleVodVideoEnded();
    assert.strictEqual(nextEpCalled, false, 'Video end must not auto-advance without user click');
    dom.vodNextEpPlayBtn.onclick({ stopPropagation() {} });
    assert.strictEqual(nextEpCalled, true, 'Clicking Next Ep advances episode');
});

test('32. In-app OTA manifest integrity, boot watchdog & FileProvider APK installer hooks', () => {
    const crypto = require('node:crypto');
    const fs = require('node:fs');
    const path = require('node:path');
    const ROOT = path.resolve(__dirname, '..');
    const manifestPath = path.join(ROOT, 'assets/ota_manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const manifestText = fs.readFileSync(path.join(ROOT, 'AndroidManifest.xml'), 'utf8');
    const filePathsXml = fs.readFileSync(path.join(ROOT, 'res/xml/file_paths.xml'), 'utf8');
    const java = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/MainActivity.java'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');

    assert.ok(manifest.webVersion && Number.isInteger(manifest.webBuild) && manifest.webBuild >= 1);
    assert.ok(Array.isArray(manifest.files) && manifest.files.some(f => f.path === 'index.html'));
    for (const entry of manifest.files) {
        const abs = path.join(ROOT, 'assets', entry.path);
        const buf = fs.readFileSync(abs);
        const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
        assert.strictEqual(actualSha, entry.sha256, `OTA manifest sha256 mismatch for ${entry.path}`);
        assert.strictEqual(buf.length, entry.bytes, `OTA manifest byte size mismatch for ${entry.path}`);
    }

    assert.ok(manifestText.includes('android.permission.REQUEST_INSTALL_PACKAGES'));
    assert.ok(manifestText.includes('androidx.core.content.FileProvider') && filePathsXml.includes('apk_updates'));
    assert.ok(java.includes('public void checkAndInstallOtaUpdate(') && java.includes('public void applyOtaAndReload('));
    assert.ok(java.includes('public void markWebBundleHealthy()') && java.includes('public void downloadAndInstallApk('));
    assert.ok(java.includes('sha256FileHex(') && java.includes('boot_fail_count'));
    assert.ok(html.includes('markWebBundleHealthy()') && html.includes('window.onOtaUpdateProgress') && html.includes('window.onApkUpdateProgress'));
});

test('33. Top-left stream download speed & % downloaded HUD across LibVLC and HLS', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const ROOT = path.resolve(__dirname, '..');
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'assets/styles/app.css'), 'utf8');
    const java = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/MainActivity.java'), 'utf8');

    assert.ok(html.includes('id="streamNetworkBadge"'));
    assert.ok(/\.stream-network-badge\s*\{[\s\S]*?top:\s*10px;[\s\S]*?left:\s*10px;[\s\S]*?z-index:\s*300;/.test(css));
    assert.ok(java.includes('mCurrentVlcMedia.getStats()') && java.includes('probeVlcContentLengthAsync') && java.includes('window.onStreamNetworkStats'));
    assert.ok(java.includes(':prefetch-buffer-size=49152') && java.includes('vod-shield') && java.includes('mStatsRingTimes'));
    assert.ok(java.includes('isPresignedCloudStorage'));
    const proxyJava = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/VodRangeProxy.java'), 'utf8');
    assert.ok(java.includes('mVodRangeProxy.openSession') && java.includes('isVodBufferProfile(mLastVlcBufferProfile)'));
    assert.ok(proxyJava.includes('CHUNK_SIZE_BYTES = 4 * 1024 * 1024') && proxyJava.includes('Expected 206 Partial Content'));
    assert.ok(html.includes('Hls.Events.FRAG_LOADED') && html.includes('updateWebViewNetworkBadge'));

    const netMatch = html.match(/window\.__webStreamNetStats = \{[\s\S]*?window\.resetStreamNetworkBadge = resetStreamNetworkBadge;/);
    assert.ok(netMatch);
    const badgeEl = { style: { display: 'none' }, textContent: '' };
    const sandbox = {
        document: {
            body: { classList: { contains: () => false } },
            getElementById: (id) => (id === 'streamNetworkBadge' ? badgeEl : null)
        },
        window: { __vlcNativeState: { active: true } },
        currentPlayUrl: 'https://example.com/movie.mkv',
        activeStreamSession: { displayTitle: 'Test' },
        art: null,
        video: null
    };
    vm.createContext(sandbox);
    vm.runInContext(netMatch[0], sandbox);

    sandbox.window.onStreamNetworkStats({ bytesPerSec: 2516582, downloadedPct: 14.2, bufferPct: 100 });
    assert.strictEqual(badgeEl.style.display, 'inline-flex');
    assert.strictEqual(badgeEl.textContent, '⬇ 2.4 MB/s • 14%');

    sandbox.window.onStreamNetworkStats({ bytesPerSec: 524288, downloadedPct: 3.4, bufferPct: 100 });
    assert.strictEqual(badgeEl.textContent, '⬇ 512 KB/s • 3.4%');

    sandbox.window.onStreamNetworkStats({ bytesPerSec: 1048576, downloadedPct: -1, bufferPct: 72 });
    assert.strictEqual(badgeEl.textContent, '⬇ 1.0 MB/s • 72%');

    sandbox.window.resetStreamNetworkBadge();
    assert.strictEqual(badgeEl.style.display, 'none');
});

test('34. Franchise & Universe Engine (Dune, TMDb + Zero-Key Cinemeta, Custom CRUD, Manual Next-in-Saga)', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const ROOT = path.resolve(__dirname, '..');

    delete require.cache[require.resolve('../assets/franchise_engine.js')];
    delete require.cache[require.resolve('../assets/tmdb_engine.js')];
    const FranchiseEngine = require('../assets/franchise_engine.js');
    const TmdbEngine = require('../assets/tmdb_engine.js');

    // Mock localStorage
    const store = {};
    global.localStorage = {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: (k) => { delete store[k]; }
    };

    try {
        // 1. Title root normalization & zero-key Dune resolution (Movie + Series chronological merge)
        assert.strictEqual(FranchiseEngine.extractFranchiseRoot('Dune: Part Two'), 'dune');
        assert.strictEqual(FranchiseEngine.extractFranchiseRoot('John Wick: Chapter 4'), 'john wick');

        const mockStremio = {
            searchCatalogs: async (q, type) => {
                if (type === 'movie') {
                    return [{ id: 'tt15239678', imdbId: 'tt15239678', type: 'movie', title: 'Dune: Part Two', year: '2024', poster: 'https://img/dune2.jpg' }];
                }
                return [{ id: 'tt10466872', imdbId: 'tt10466872', type: 'series', title: 'Dune: Prophecy', year: '2024', poster: 'https://img/prophecy.jpg' }];
            }
        };

        const duneUniverse = await FranchiseEngine.resolveFranchiseForItem(
            { id: 'tt1160419', imdbId: 'tt1160419', type: 'movie', title: 'Dune: Part One', year: '2021' },
            { hasTmdbKey: false, stremioAddons: mockStremio }
        );
        assert.ok(duneUniverse && duneUniverse.parts.length >= 4);
        assert.strictEqual(duneUniverse.name, 'Dune Universe');
        assert.strictEqual(duneUniverse.parts[0].title, 'Dune (1984)');
        assert.ok(duneUniverse.parts.some(p => p.title === 'Dune: Prophecy' && p.type === 'series'));

        // findNextInFranchise skips released order -> upcoming (year > currentYear) excluded
        const nextAfterOne = FranchiseEngine.findNextInFranchise(duneUniverse, { imdbId: 'tt1160419', type: 'movie', title: 'Dune: Part One' });
        assert.strictEqual(nextAfterOne.title, 'Dune: Part Two');
        const nextAfterProphecy = FranchiseEngine.findNextInFranchise(duneUniverse, { imdbId: 'tt10466872', type: 'series', title: 'Dune: Prophecy' });
        assert.strictEqual(nextAfterProphecy, null, 'Upcoming Dune: Part Three must not be suggested as playable Next');

        // Progress calculation
        const prog = FranchiseEngine.computeFranchiseProgress(duneUniverse.parts, [
            { id: 'tt1160419', type: 'movie', title: 'Dune: Part One', percent: 95, completed: true }
        ]);
        assert.strictEqual(prog.watchedCount, 1);
        assert.strictEqual(prog.nextToWatch.title, 'Dune (1984)');

        // 2. TMDb Collection & normalizeDetailedItem belongs_to_collection support
        const origFetch = global.fetch;
        global.fetch = async (url) => {
            if (url.includes('/collection/726871')) {
                return {
                    ok: true,
                    json: async () => ({
                        id: 726871,
                        name: 'Dune Collection',
                        parts: [
                            { id: 438631, title: 'Dune', release_date: '2021-10-22', poster_path: '/d1.jpg', vote_average: 7.8 },
                            { id: 693134, title: 'Dune: Part Two', release_date: '2024-02-27', poster_path: '/d2.jpg', vote_average: 8.2 }
                        ]
                    })
                };
            }
            if (url.includes('/movie/438631')) {
                return {
                    ok: true,
                    json: async () => ({
                        id: 438631,
                        title: 'Dune',
                        release_date: '2021-10-22',
                        belongs_to_collection: { id: 726871, name: 'Dune Collection' },
                        genres: [{ name: 'Sci-Fi' }]
                    })
                };
            }
            return { ok: true, json: async () => ({ results: [] }) };
        };
        try {
            TmdbEngine.setApiKey('test_key_123');
            const col = await TmdbEngine.getCollection(726871);
            assert.strictEqual(col.name, 'Dune Collection');
            assert.strictEqual(col.parts.length, 2);
            const det = await TmdbEngine.getDetails('movie', 438631);
            assert.strictEqual(det.collection.id, 726871);
        } finally {
            global.fetch = origFetch;
            TmdbEngine.setApiKey('');
        }

        // 3. Custom Universe CRUD + reorder + pin
        const cf = FranchiseEngine.createCustomFranchise('My Arrakis Order', { id: 'tt1160419', type: 'movie', title: 'Dune: Part One', year: '2021' });
        assert.ok(cf && cf.id.startsWith('custom:'));
        FranchiseEngine.addItemToFranchise(cf.id, { id: 'tt15239678', type: 'movie', title: 'Dune: Part Two', year: '2024' });
        FranchiseEngine.moveItemInFranchise(cf.id, 'tt15239678', -1);
        const reloaded = FranchiseEngine.getCustomFranchises().find(f => f.id === cf.id);
        assert.strictEqual(reloaded.parts[0].title, 'Dune: Part Two');
        FranchiseEngine.pinFranchise(duneUniverse);
        assert.strictEqual(FranchiseEngine.getAllLibraryFranchises().length, 2);
        FranchiseEngine.deleteCustomFranchise(cf.id);
        FranchiseEngine.deleteCustomFranchise(duneUniverse.id);
        assert.strictEqual(FranchiseEngine.getAllLibraryFranchises().length, 0);

        // 4. HTML wiring & Manual-only Next in Saga pill + OTA manifest check
        const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');
        const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/ota_manifest.json'), 'utf8'));
        assert.ok(html.includes('<script src="franchise_engine.js"></script>'));
        assert.ok(html.includes('id="detailFranchiseSection"') && html.includes('id="franchiseLibrarySection"'));
        assert.ok(manifest.files.some(f => f.path === 'franchise_engine.js'), 'OTA manifest must include franchise_engine.js');

        const vodMatch = html.match(/window\.__vodChapters = \[\];[\s\S]*?function handleVodVideoEnded\(\) \{[\s\S]*?\n\s{8}\}/);
        assert.ok(vodMatch);
        const makeEl = () => ({ style: { display: 'none' }, textContent: '', onclick: null });
        const dom = {
            vodSkipIntroBtn: makeEl(),
            vodNextEpisodeCard: makeEl(),
            vodNextEpKicker: makeEl(),
            vodNextEpTitle: makeEl(),
            vodNextEpSub: makeEl(),
            vodNextEpPlayBtn: makeEl(),
            vodNextEpDismissBtn: makeEl()
        };
        let launchedNext = null;
        const sandbox = {
            localStorage: { getItem: () => null, setItem: () => {} },
            document: { body: { classList: { contains: () => false } }, getElementById: (id) => dom[id] || null },
            window: { __vlcNativeState: { active: true, time: 0, duration: 1500, paused: false } },
            art: null,
            video: null,
            activeStreamSession: {
                params: { type: 'movie', item: { id: 'tt1160419', type: 'movie', title: 'Dune: Part One' } },
                franchiseName: 'Dune Universe',
                franchiseNext: { id: 'tt15239678', type: 'movie', title: 'Dune: Part Two', year: '2024' }
            },
            launchFranchiseNextTarget: (fn) => { launchedNext = fn; },
            setInterval: () => 1,
            clearInterval: () => {}
        };
        vm.createContext(sandbox);
        vm.runInContext(vodMatch[0], sandbox);
        sandbox.window.__tidbState = 'empty';
        sandbox.updateVodSkipOverlays(1415, 1500);
        assert.strictEqual(dom.vodNextEpisodeCard.style.display, 'none', 'No early -85s Next in Saga pill before tail/credits');
        sandbox.handleVodVideoEnded();
        assert.strictEqual(dom.vodNextEpisodeCard.style.display, 'flex');
        assert.ok(dom.vodNextEpTitle.textContent.includes('Dune: Part Two'));
        assert.strictEqual(launchedNext, null, 'Next in Saga must NEVER auto-advance without user click');
        dom.vodNextEpPlayBtn.onclick({ stopPropagation() {} });
        assert.strictEqual(launchedNext.title, 'Dune: Part Two');
    } finally {
        delete global.localStorage;
    }
});

test('35. Android WebView bridge token gating, iframe sandbox, OTA host pinning & proxy hardening invariants', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const ROOT = path.resolve(__dirname, '..');
    const java = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/MainActivity.java'), 'utf8');
    const proxyJava = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/HttpProxyHelper.java'), 'utf8');
    const rangeJava = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/VodRangeProxy.java'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');

    // Token-gated native bridge instead of raw AndroidBridge exposed to cross-origin iframes
    assert.ok(!java.includes('addJavascriptInterface(new WebAppInterface(), "AndroidBridge")'));
    assert.ok(java.includes('addJavascriptInterface(new SecureNativeBridge(), "__ssNative")'));
    assert.ok(java.includes('MessageDigest.isEqual(') && java.includes('new SecureRandom().nextBytes('));
    assert.ok(java.includes('if (isMainHtml && !isTopFrame)'));
    assert.ok(java.includes('if (isMainHtml && isTopFrame)') && java.includes('injectBridgeBootstrap('));
    assert.ok(java.includes('headers.put("X-Frame-Options", "DENY")'));
    assert.ok(java.includes('headers.put("Cross-Origin-Resource-Policy", "same-origin")'));
    assert.ok(!java.includes('headers.put("Access-Control-Allow-Origin", "*")'));
    assert.ok(java.includes('handleSubframeWebNavigation(request.getUrl().toString())'));

    // Every WebAppInterface public method must be wrapped in SecureNativeBridge & exposed in JS bootstrap
    const waiBlock = java.slice(java.indexOf('public class WebAppInterface'), java.indexOf('private static String generateBridgeToken'));
    const snbBlock = java.slice(java.indexOf('private final class SecureNativeBridge'), java.indexOf('private static boolean isAllowedUrlWithSchemes'));
    const jsBlock = java.slice(java.indexOf('private String buildAndroidBridgeBootstrapJs()'), java.indexOf('private byte[] injectBridgeBootstrap('));
    for (const m of waiBlock.matchAll(/public\s+(?:void|String|boolean|int)\s+(\w+)\s*\(([^)]*)\)/g)) {
        const name = m[1];
        const params = m[2].trim() ? m[2].split(',').length : 0;
        const snbRegex = new RegExp(`@JavascriptInterface\\s+public\\s+\\w+\\s+${name}\\(([^)]*)\\)`);
        const snbMatch = snbBlock.match(snbRegex);
        assert.ok(snbMatch, `SecureNativeBridge must wrap ${name}`);
        const snbParams = snbMatch[1].trim() ? snbMatch[1].split(',').length : 0;
        assert.strictEqual(snbParams, params + 1, `SecureNativeBridge.${name} must accept token + ${params} params`);
        assert.ok(jsBlock.includes(`${name}:function(`), `Bootstrap JS must expose AndroidBridge.${name}`);
    }

    // OTA & APK update host pinning + lifecycle + proxy bounds
    assert.ok(java.includes('ALLOWED_UPDATE_HOSTS') && java.includes('if (!isAllowedHttpsUpdateUrl(cur))'));
    assert.ok(java.includes('mUpdaterExecutor.shutdownNow()') && java.includes('mWebView.removeJavascriptInterface("__ssNative")'));
    assert.ok(rangeJava.includes('catch (NumberFormatException nfe)') && rangeJava.includes('MainActivity.isAllowedHttpUrl(urlStr)'));
    assert.ok(proxyJava.includes('Blocked cross-origin proxy request from Origin') && proxyJava.includes('"https://streamsutra.app"'));
    assert.ok(!proxyJava.includes('headers.put("Access-Control-Allow-Origin", "*")'));
    assert.ok(/<iframe id="embedPlayerFrame"[^>]*sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"/.test(html));
    assert.ok(/<iframe id="embedPlayerFrame"[^>]*referrerpolicy="strict-origin-when-cross-origin"/.test(html));
});

test('36. Non-blocking async native HTTP/XMLTV bridge, StreamingChunk proxy & VOD start-seek watchdog stability', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const ROOT = path.resolve(__dirname, '..');
    const java = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/MainActivity.java'), 'utf8');
    const proxyJava = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/VodRangeProxy.java'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');

    assert.ok(java.includes('mNativeHttpExecutor = Executors.newFixedThreadPool(6)'), 'Dedicated native HTTP executor avoids JS-bridge stalls');
    assert.ok(java.includes('public void fetchUrlAsync(') && java.includes('public void parseXmltvToJsonAsync('), 'Async native fetch and XMLTV bridge methods exist');
    assert.ok(proxyJava.includes('StreamingChunk') && proxyJava.includes('LinkedBlockingQueue'), 'VodRangeProxy streams lookahead blocks progressively instead of buffering whole 4 MiB chunk');
    assert.ok(java.includes('mPendingStartSeekMs <= 20000L') && java.includes('"vod-shield".equals(mLastVlcBufferProfile)') && java.includes('26000L'), 'Short start-seeks skip buffer-flushing re-seek and vod-shield uses 26s watchdog grace');
    assert.ok(html.includes('window.__nativeFetchAsync') && html.includes('window.__nativeParseXmltvAsync'), 'index.html uses non-blocking async native bridge helpers');

    delete require.cache[require.resolve('../assets/stremio_addons.js')];
    const origFetch = global.fetch;
    const origWindow = global.window;
    global.fetch = async () => { throw new Error('CORS blocked'); };
    let dispatchedArgs = null;
    global.window = {
        AndroidBridge: {
            fetchUrlAsync: (reqId, url, ua, ref, extra, timeoutMs) => {
                dispatchedArgs = { reqId, url, timeoutMs };
                setTimeout(() => {
                    if (global.window && typeof global.window.__resolveNativeFetch === 'function') {
                        global.window.__resolveNativeFetch({
                            reqId,
                            status: 200,
                            body: JSON.stringify({ streams: [{ url: 'https://cdn.example/movie.mkv', title: '1080p' }] })
                        });
                    }
                }, 15);
            }
        }
    };
    try {
        const StremioAddons = require('../assets/stremio_addons.js');
        assert.ok(typeof global.window.__resolveNativeFetch === 'function');
        const res = await global.window.__nativeFetchAsync('https://addon.example/stream/movie/tt123.json', { timeoutMs: 7000 });
        assert.strictEqual(res.status, 200);
        assert.ok(res.body.includes('movie.mkv'));
        assert.strictEqual(dispatchedArgs.timeoutMs, 7000);
    } finally {
        global.fetch = origFetch;
        global.window = origWindow;
    }
});

test('37. Smart SourceRanker parses AIOStreams-style metadata, deduplicates, filters & ranks profiles', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const ROOT = path.resolve(__dirname, '..');

    delete require.cache[require.resolve('../assets/source_ranker.js')];
    const SourceRanker = require('../assets/source_ranker.js');

    assert.strictEqual(SourceRanker.parseSizeBytes('2.5 GB'), 2684354560);
    assert.strictEqual(SourceRanker.parseSizeBytes('750 MiB'), 786432000);

    const sampleStreams = [
        {
            addonId: 'addon1',
            addonName: 'Addon1',
            name: 'Movie.2026.2160p.DV.HDR10+.BluRay.Remux.HEVC.TrueHD.Atmos.mkv',
            description: '48.5 GB • Multi Audio',
            streamType: 'direct',
            url: 'https://cdn.example/remux.mkv'
        },
        {
            addonId: 'addon2',
            addonName: 'Addon2',
            name: 'Movie.2026.1080p.WEB-DL.Dual.Audio.Hindi.English.HEVC.5.1.mkv',
            description: '1.85 GB • Dual Audio Hindi',
            streamType: 'direct',
            url: 'https://cdn.example/dual1080.mkv'
        },
        {
            addonId: 'addon2-dup',
            addonName: 'Addon2Dup',
            name: 'Duplicate mirror of dual1080',
            streamType: 'direct',
            url: 'https://cdn.example/dual1080.mkv'
        },
        {
            addonId: 'addon3',
            addonName: 'Addon3',
            name: 'Movie.2026.1080p.HDTS.CAM.x264.mp4',
            description: '950 MB',
            streamType: 'direct',
            url: 'https://cdn.example/cam.mp4'
        }
    ];

    // Deduplication removes identical URLs
    const allRanked = SourceRanker.rankAndFilterStreams(sampleStreams);
    assert.strictEqual(allRanked.length, 3, 'Duplicate URL must be collapsed');
    assert.ok(allRanked.every(s => !s.url.endsWith('/cam.mp4') || s._rankMeta.isCam), 'CAM flagged in metadata');
    assert.strictEqual(allRanked[allRanked.length - 1].url, 'https://cdn.example/cam.mp4', 'CAM sorted to bottom');

    // Quality profile promotes 4K DV HDR10+ Remux Atmos to #1
    const qRanked = SourceRanker.rankAndFilterStreams(sampleStreams, { prefs: { profile: 'quality', hideCam: true } });
    assert.strictEqual(qRanked.length, 2, 'hideCam removes HDTS/CAM release');
    assert.strictEqual(qRanked[0].url, 'https://cdn.example/remux.mkv');
    assert.ok(qRanked[0]._rankMeta.hdrTags.includes('DV') && qRanked[0]._rankMeta.audioCodec === 'Atmos');

    // Dual / Speed profile promotes 1.85 GB Dual Audio Hindi 1080p HEVC to #1
    const dualRanked = SourceRanker.rankAndFilterStreams(sampleStreams, { prefs: { profile: 'dual', hideCam: true } });
    assert.strictEqual(dualRanked[0].url, 'https://cdn.example/dual1080.mkv');
    assert.strictEqual(SourceRanker.rankAndFilterStreams(sampleStreams, { prefs: { profile: 'speed', hideCam: true } })[0].url, 'https://cdn.example/dual1080.mkv');

    // Chip filters
    assert.strictEqual(SourceRanker.rankAndFilterStreams(sampleStreams, { filter: 'hdr' }).length, 1);
    assert.strictEqual(SourceRanker.rankAndFilterStreams(sampleStreams, { filter: 'hindi' }).length, 1);
    assert.strictEqual(SourceRanker.rankAndFilterStreams(sampleStreams, { filter: 'small', prefs: { hideCam: true } }).length, 1);

    // HTML, Desktop/Android OTA manifest & Kitsu preset wiring
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/ota_manifest.json'), 'utf8'));
    assert.ok(html.includes('<script src="source_ranker.js"></script>'));
    assert.ok(html.includes('id="directStreamSortSelect"') && html.includes('id="directFiltersRow"') && html.includes('id="btnToggleHideCam"'));
    assert.ok(html.includes('https://anime-kitsu.strem.fun/manifest.json'));
    assert.ok(manifest.files.some(f => f.path === 'source_ranker.js'), 'OTA manifest must include source_ranker.js');
});

test('38. Cross-Device SyncEngine (AES-256-GCM Gist sync, non-destructive history merge & Trakt device flow)', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const ROOT = path.resolve(__dirname, '..');

    delete require.cache[require.resolve('../assets/sync_engine.js')];
    const SyncEngine = require('../assets/sync_engine.js');

    const store = {};
    global.localStorage = {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: (k) => { delete store[k]; }
    };

    try {
        // 1. WebCrypto AES-256-GCM encryption + decryption round-trip
        const secretPayload = { watchHistory: [{ id: 'tt1160419', title: 'Dune' }], watchlist: [{ id: 'tt15239678' }] };
        const enc = await SyncEngine.encryptPayload(secretPayload, 'my-strong-passphrase');
        assert.strictEqual(enc.alg, 'PBKDF2-AES-256-GCM');
        assert.ok(enc.ct && enc.iv && enc.salt);
        const dec = await SyncEngine.decryptPayload(enc, 'my-strong-passphrase');
        assert.strictEqual(dec.watchHistory[0].title, 'Dune');
        await assert.rejects(() => SyncEngine.decryptPayload(enc, 'wrong-passphrase'), /Decryption failed/);

        // 2. Non-destructive watchHistory merge (preserves per-episode progress across devices)
        const localHist = [
            {
                id: 'tt10466872',
                type: 'series',
                title: 'Dune: Prophecy',
                updatedAt: 2000,
                episodesProgress: { S1E1: { season: 1, episode: 1, position: 600, updatedAt: 1800 } }
            }
        ];
        const remoteHist = [
            {
                id: 'tt10466872',
                type: 'series',
                title: 'Dune: Prophecy',
                updatedAt: 3000,
                episodesProgress: {
                    S1E1: { season: 1, episode: 1, position: 1200, updatedAt: 2900 },
                    S1E2: { season: 1, episode: 2, position: 400, updatedAt: 3000 }
                }
            }
        ];
        const mergedHist = SyncEngine.mergeWatchHistory(localHist, remoteHist);
        assert.strictEqual(mergedHist.length, 1);
        assert.strictEqual(mergedHist[0].episodesProgress.S1E1.position, 1200);
        assert.strictEqual(mergedHist[0].episodesProgress.S1E2.position, 400);

        // 3. Mocked GitHub Gist encrypted create + two-way pull/merge
        localStorage.setItem('livetv_watch_history', JSON.stringify(localHist));
        localStorage.setItem('livetv_watchlist', JSON.stringify([{ id: 'tt1160419', title: 'Dune' }]));

        const origFetch = global.fetch;
        let savedGistContent = null;
        global.fetch = async (url, init = {}) => {
            if (url === 'https://api.github.com/gists' && init.method === 'POST') {
                const bodyObj = JSON.parse(init.body);
                savedGistContent = bodyObj.files['streamsutra-sync.json'].content;
                return { ok: true, status: 201, json: async () => ({ id: 'gist_abc123' }) };
            }
            if (url === 'https://api.github.com/gists/gist_abc123' && (!init.method || init.method === 'GET')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ files: { 'streamsutra-sync.json': { content: savedGistContent } } })
                };
            }
            if (url === 'https://api.github.com/gists/gist_abc123' && init.method === 'PATCH') {
                const bodyObj = JSON.parse(init.body);
                savedGistContent = bodyObj.files['streamsutra-sync.json'].content;
                return { ok: true, status: 200, json: async () => ({ id: 'gist_abc123' }) };
            }
            if (url === 'https://api.trakt.tv/oauth/device/code') {
                return { ok: true, status: 200, json: async () => ({ device_code: 'dev123', user_code: 'PAIR99', verification_url: 'https://trakt.tv/activate', interval: 5 }) };
            }
            if (url === 'https://api.trakt.tv/oauth/device/token') {
                return { ok: true, status: 200, json: async () => ({ access_token: 'trakt_tok', refresh_token: 'trakt_ref', expires_in: 3600 }) };
            }
            if (url === 'https://api.trakt.tv/sync/watched/movies') {
                return { ok: true, status: 200, json: async () => ([{ last_watched_at: '2026-12-20T10:00:00Z', movie: { title: 'Dune: Part Two', year: 2024, ids: { imdb: 'tt15239678', tmdb: 693134 } } }]) };
            }
            if (url === 'https://api.trakt.tv/sync/watched/shows') {
                return { ok: true, status: 200, json: async () => ([]) };
            }
            if (url === 'https://api.trakt.tv/sync/watchlist') {
                return { ok: true, status: 200, json: async () => (init.method === 'POST' ? {} : [{ listed_at: '2026-12-21T10:00:00Z', show: { title: 'Silo', year: 2023, ids: { imdb: 'tt14688458', tmdb: 125988 } } }]) };
            }
            if (url === 'https://api.trakt.tv/sync/history') {
                return { ok: true, status: 200, json: async () => ({}) };
            }
            return { ok: false, status: 404, json: async () => ({}) };
        };
        try {
            const created = await SyncEngine.syncWithGist({ token: 'ghp_test', passphrase: 'vault' });
            assert.strictEqual(created.gistId, 'gist_abc123');
            assert.strictEqual(created.encrypted, true);

            // Simulate second device pulling encrypted gist and merging new local watchlist item
            localStorage.setItem('livetv_watchlist', JSON.stringify([{ id: 'tt999000', title: 'Local Only' }]));
            const synced = await SyncEngine.syncWithGist({ token: 'ghp_test', gistId: 'gist_abc123', passphrase: 'vault' });
            assert.strictEqual(synced.merged.watchlist.length, 2, 'Two-way merge must keep both local and remote watchlist entries');

            // 4. Trakt device auth + sync
            const codeRes = await SyncEngine.startTraktDeviceAuth('trakt_client_1');
            assert.strictEqual(codeRes.user_code, 'PAIR99');
            const tokRes = await SyncEngine.pollTraktDeviceToken(codeRes.device_code, 'trakt_client_1');
            assert.strictEqual(tokRes.authenticated, true);
            const traktSync = await SyncEngine.syncWithTrakt();
            assert.strictEqual(traktSync.pulledHistory, 1);
            assert.strictEqual(traktSync.pulledWatchlist, 1);
            assert.ok(JSON.parse(localStorage.getItem('livetv_watch_history')).some(h => h.imdbId === 'tt15239678'));
            assert.ok(JSON.parse(localStorage.getItem('livetv_watchlist')).some(w => w.imdbId === 'tt14688458'));
        } finally {
            global.fetch = origFetch;
        }

        // 5. HTML & OTA manifest check
        const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');
        const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/ota_manifest.json'), 'utf8'));
        assert.ok(html.includes('<script src="sync_engine.js"></script>'));
        assert.ok(html.includes('id="gistSyncTokenInput"') && html.includes('id="btnSyncGistNow"') && html.includes('id="btnTraktPairDevice"'));
        assert.ok(manifest.files.some(f => f.path === 'sync_engine.js'), 'OTA manifest must include sync_engine.js');
    } finally {
        delete global.localStorage;
    }
});

test('39. Personal Media Server Engine (Jellyfin/Emby Direct Play, Series hydration & WebDAV/HTML directories)', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const ROOT = path.resolve(__dirname, '..');

    delete require.cache[require.resolve('../assets/media_server_engine.js')];
    const MediaServerEngine = require('../assets/media_server_engine.js');

    const store = {};
    global.localStorage = {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: (k) => { delete store[k]; }
    };

    const origFetch = global.fetch;
    global.fetch = async (url, init = {}) => {
        if (url.endsWith('/Users/AuthenticateByName') && init.method === 'POST') {
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ AccessToken: 'jf_tok_1', User: { Id: 'usr_99', Name: 'home' } })
            };
        }
        if (url.includes('/Users/usr_99/Items?IncludeItemTypes=Movie') && url.includes('AnyProviderIdEquals=imdb.tt1160419')) {
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({
                    Items: [{ Id: 'jf_m1', Name: 'Dune: Part One', Type: 'Movie', ProductionYear: 2021, ProviderIds: { Imdb: 'tt1160419' }, MediaSources: [{ Name: 'Dune.2160p.mkv', Container: 'mkv', Size: 8589934592 }] }]
                })
            };
        }
        if (url.includes('/Users/usr_99/Items?IncludeItemTypes=Movie')) {
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({
                    Items: [{ Id: 'jf_m1', Name: 'Dune: Part One', Type: 'Movie', ProductionYear: 2021, ProviderIds: { Imdb: 'tt1160419' }, RunTimeTicks: 93000000000 }]
                })
            };
        }
        if (url.includes('/Users/usr_99/Items/jf_s1')) {
            return { ok: true, status: 200, text: async () => JSON.stringify({ Id: 'jf_s1', Name: 'Dune: Prophecy', Type: 'Series', ProductionYear: 2024 }) };
        }
        if (url.includes('/Shows/jf_s1/Seasons')) {
            return { ok: true, status: 200, text: async () => JSON.stringify({ Items: [{ Id: 'jf_sea1', IndexNumber: 1, Name: 'Season 1' }] }) };
        }
        if (url.includes('/Shows/jf_s1/Episodes')) {
            return { ok: true, status: 200, text: async () => JSON.stringify({ Items: [{ Id: 'jf_ep1', ParentIndexNumber: 1, IndexNumber: 1, Name: 'The Hidden Hand' }] }) };
        }
        if (url.startsWith('http://nas.local/webdav/')) {
            return {
                ok: true,
                status: 207,
                text: async () => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">
                    <d:response><d:href>/webdav/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
                    <d:response><d:href>/webdav/Movies/</d:href><d:propstat><d:prop><d:displayname>Movies</d:displayname><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
                    <d:response><d:href>/webdav/Dune.mkv</d:href><d:propstat><d:prop><d:displayname>Dune.mkv</d:displayname><d:getcontentlength>41943040</d:getcontentlength></d:prop></d:propstat></d:response>
                    <d:response><d:href>/webdav/readme.txt</d:href><d:propstat><d:prop><d:getcontentlength>100</d:getcontentlength></d:prop></d:propstat></d:response>
                </d:multistatus>`
            };
        }
        return { ok: false, status: 404, text: async () => '' };
    };

    try {
        // 1. Jellyfin auth, library & series season/episode hydration + Direct Play matching
        const jfSrv = await MediaServerEngine.addOrUpdateServer({
            type: 'jellyfin',
            name: 'Home Jellyfin',
            baseUrl: 'http://nas.local:8096',
            username: 'home',
            password: 'pw'
        });
        assert.strictEqual(jfSrv.token, 'jf_tok_1');
        assert.strictEqual(jfSrv.userId, 'usr_99');

        const movies = await MediaServerEngine.fetchJellyfinLibrary(jfSrv, { kind: 'Movie' });
        assert.strictEqual(movies.length, 1);
        assert.ok(movies[0].mediaServerStreamUrl.includes('/Videos/jf_m1/stream?static=true'));

        const seriesDet = await MediaServerEngine.fetchJellyfinSeriesDetails(jfSrv, 'jf_s1');
        assert.strictEqual(seriesDet.seasonsList.length, 1);
        assert.strictEqual(seriesDet.episodesBySeason[1][0].title, 'The Hidden Hand');
        assert.ok(seriesDet.episodesBySeason[1][0].streamUrl.includes('/Videos/jf_ep1/stream?static=true'));

        const matchedStreams = await MediaServerEngine.findMatchingStreams({ type: 'movie', imdbId: 'tt1160419', title: 'Dune: Part One' });
        assert.strictEqual(matchedStreams.length, 1);
        assert.strictEqual(matchedStreams[0].sizeBytes, 8589934592);

        // 2. WebDAV PROPFIND + Basic Auth __hdrs decoration + non-video filtering
        const davSrv = await MediaServerEngine.addOrUpdateServer({
            type: 'webdav',
            name: 'NAS WebDAV',
            baseUrl: 'http://nas.local/webdav',
            username: 'nasuser',
            password: 'secret'
        });
        const entries = await MediaServerEngine.listWebDavDirectory(davSrv);
        assert.strictEqual(entries.length, 2, 'Should keep Movies dir + Dune.mkv and skip self + readme.txt');
        assert.strictEqual(entries[0].isDir, true);
        assert.strictEqual(entries[1].name, 'Dune.mkv');
        assert.ok(entries[1].playbackUrl.includes('__hdrs='), 'Protected WebDAV stream should embed Basic Auth headers for LibVLC');

        // 3. HTML & OTA manifest wiring
        const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');
        const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/ota_manifest.json'), 'utf8'));
        assert.ok(html.includes('<script src="media_server_engine.js"></script>'));
        assert.ok(html.includes('id="mediaServerLibrarySection"') && html.includes('id="btnConnectMediaServer"'));
        assert.ok(manifest.files.some(f => f.path === 'media_server_engine.js'), 'OTA manifest must include media_server_engine.js');
    } finally {
        global.fetch = origFetch;
        delete global.localStorage;
    }
});

test('40. ANR-free LibVLC detached teardown, off-UI-thread JNI controls, HLS reconnect profile & HUD status', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const ROOT = path.resolve(__dirname, '..');
    const javaSrc = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/MainActivity.java'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');

    // 1. Detached async player disposal prevents stop() on stalled sockets from freezing mVlcEngineExecutor or UI
    assert.ok(javaSrc.includes('mVlcDisposeExecutor = Executors.newCachedThreadPool()'));
    assert.ok(javaSrc.includes('detachingDisposeCurrentPlayer()') && javaSrc.includes('recreateVlcTextureView()'));
    assert.ok(javaSrc.includes('mVlcDisposeExecutor.shutdownNow()'));
    assert.ok(/void startVlcPlaybackInternal[\s\S]*?detachingDisposeCurrentPlayer\(\)/.test(javaSrc));
    assert.ok(/void stopVlcPlayback[\s\S]*?detachingDisposeCurrentPlayer\(\)/.test(javaSrc));
    assert.ok(javaSrc.includes('if (player != mVlcPlayer || player.isReleased()) return;'));

    // 2. Track/volume/aspect/subtitle/onTrimMemory operations never invoke mVlcPlayer or mVlcMediaLock on UI thread
    const vlcSetVolBlock = javaSrc.match(/public void vlcSetVolume\([\s\S]*?^\s{8}\}/m);
    assert.ok(vlcSetVolBlock && vlcSetVolBlock[0].includes('mVlcEngineExecutor.execute') && !vlcSetVolBlock[0].includes('runOnUiThread'));
    const vlcSetAudioBlock = javaSrc.match(/public boolean vlcSetAudioTrack\([\s\S]*?^\s{8}\}/m);
    assert.ok(vlcSetAudioBlock && vlcSetAudioBlock[0].includes('mVlcEngineExecutor.execute') && !vlcSetAudioBlock[0].includes('runOnUiThread'));
    const vlcSetSubBlock = javaSrc.match(/public boolean vlcSetSubtitleTrack\([\s\S]*?^\s{8}\}/m);
    assert.ok(vlcSetSubBlock && vlcSetSubBlock[0].includes('mVlcEngineExecutor.execute') && !vlcSetSubBlock[0].includes('runOnUiThread'));
    const aspectBlock = javaSrc.match(/private void applyVlcAspectLayout\(\)[\s\S]*?^\s{4}\}/m);
    assert.ok(aspectBlock && aspectBlock[0].includes('mVlcEngineExecutor.execute'));
    const attachSubBlock = javaSrc.match(/private void attachCachedSubtitleFile\([\s\S]*?^\s{4}\}/m);
    assert.ok(attachSubBlock && attachSubBlock[0].includes('mVlcEngineExecutor.execute') && !attachSubBlock[0].includes('runOnUiThread'));
    const trimBlock = javaSrc.match(/public void onTrimMemory\([\s\S]*?^\s{4}\}/m);
    assert.ok(trimBlock && /runOnUiThread[\s\S]*?mVlcEngineExecutor\.execute[\s\S]*?synchronized\s*\(mVlcMediaLock\)/.test(trimBlock[0]));

    // 3. HLS/DASH under vod-shield avoids blocking prefetch-buffer-size=65536
    assert.ok(javaSrc.includes('media.addOption(":network-caching=5000")') && javaSrc.includes('media.addOption(":live-caching=3500")'));

    // 4. Stats badge displays Reconnecting... instead of dropping from 100% to 0% during HLS reconnect
    const netMatch = html.match(/window\.__webStreamNetStats = \{[\s\S]*?window\.resetStreamNetworkBadge = resetStreamNetworkBadge;/);
    assert.ok(netMatch);
    const badgeEl = { style: { display: 'none' }, textContent: '' };
    const sandbox = {
        document: {
            body: { classList: { contains: () => false } },
            getElementById: (id) => (id === 'streamNetworkBadge' ? badgeEl : null)
        },
        window: { __vlcNativeState: { active: true } },
        currentPlayUrl: 'https://example.com/playlist.m3u8',
        activeStreamSession: { displayTitle: 'Test' },
        art: null,
        video: null
    };
    vm.createContext(sandbox);
    vm.runInContext(netMatch[0], sandbox);
    sandbox.window.onStreamNetworkStats({ bytesPerSec: 262144, downloadedPct: -1, bufferPct: 100 });
    assert.strictEqual(badgeEl.textContent, '⬇ 256 KB/s • 100%');
    sandbox.window.onStreamNetworkStats({ bytesPerSec: 0, downloadedPct: -1, bufferPct: -1, reconnecting: true });
    assert.strictEqual(badgeEl.textContent, '⬇ 0 KB/s • Reconnecting...');
});

test('41. Dead-addon host cooldown speeds Next Episode, Subtitle Sync Offset & Chapters UI/Sync', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const ROOT = path.resolve(__dirname, '..');
    const StremioAddons = require('../assets/stremio_addons.js');
    const javaSrc = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/MainActivity.java'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'assets/styles/app.css'), 'utf8');

    // 1. Subtitle delay bridge methods wrapped in SecureNativeBridge & exposed to JS
    assert.ok(javaSrc.includes('public boolean vlcSetSubtitleDelayMs(long delayMs)'));
    assert.ok(javaSrc.includes('public long vlcGetSubtitleDelayMs()'));
    assert.ok(javaSrc.includes('@JavascriptInterface public boolean vlcSetSubtitleDelayMs(String token, long delayMs)'));
    assert.ok(javaSrc.includes('@JavascriptInterface public long vlcGetSubtitleDelayMs(String token)'));
    assert.ok(javaSrc.includes('player.setSpuDelay('));

    // 2. Chapters modal, seekbar markers, skip sync offset & subtitle sync UI wired cleanly
    assert.ok(html.includes('id="subtitleSyncBar"') && html.includes('applySubtitleSyncOffset'));
    assert.ok(html.includes('id="chaptersModal"') && html.includes('getCombinedVodChapters'));
    assert.ok(html.includes('syncVodChapterMarkers') && html.includes('applyVodSkipSyncOffset'));
    assert.ok(html.includes('id="btnServerBarChapters"') && html.includes('__pendingNextEpKey'));
    assert.ok(css.includes('.ss-chapter-marker') && css.includes('.player-container.is-fullscreen .vod-skip-intro-btn'));

    // 3. Dead addon abort does not retry secondary candidate IDs on same cooled host & returns healthy streams quickly
    const origFetch = global.fetch;
    const origLs = global.localStorage;
    global.localStorage = createStorage();
    const seenUrls = [];
    try {
        StremioAddons.saveAddons([
            {
                id: 'dead.addon',
                name: 'DeadAddon',
                manifestUrl: 'https://dead-addon.example/manifest.json',
                baseUrl: 'https://dead-addon.example',
                resources: ['stream'],
                types: ['series'],
                idPrefixes: ['tt', 'tmdb:'],
                enabled: true
            },
            {
                id: 'fast.addon',
                name: 'FastAddon',
                manifestUrl: 'https://fast-addon.example/manifest.json',
                baseUrl: 'https://fast-addon.example',
                resources: ['stream'],
                types: ['series'],
                idPrefixes: ['tt'],
                enabled: true
            }
        ]);
        global.fetch = async (url) => {
            seenUrls.push(String(url));
            if (String(url).includes('dead-addon.example')) {
                const err = new Error('The operation was aborted due to timeout');
                err.name = 'AbortError';
                throw err;
            }
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({
                    streams: [{ name: 'Fast 1080p', url: 'https://cdn.fast.example/s1e2.m3u8' }]
                })
            };
        };

        const res1 = await StremioAddons.fetchStreams({ type: 'series', imdbId: 'tt0773262', tmdbId: '1405', season: 1, episode: 2, title: 'Dexter' });
        assert.strictEqual(res1.directStreams.length, 1);
        const deadCalls1 = seenUrls.filter(u => u.includes('dead-addon.example')).length;
        assert.strictEqual(deadCalls1, 1, 'Should stop candidate loop immediately on dead addon timeout instead of retrying tmdb:');

        seenUrls.length = 0;
        const res2 = await StremioAddons.fetchStreams({ type: 'series', imdbId: 'tt0773262', tmdbId: '1405', season: 1, episode: 3, title: 'Dexter' });
        assert.strictEqual(res2.directStreams.length, 1);
        const deadCalls2 = seenUrls.filter(u => u.includes('dead-addon.example')).length;
        assert.strictEqual(deadCalls2, 0, 'Recently timed-out addon host should be skipped immediately during 60s cooldown');
    } finally {
        global.fetch = origFetch;
        global.localStorage = origLs;
    }
});

test('42. Milestone 1-2 regression: AudioFocus/MediaKey bridge, VodRangeProxy headers/pool, EPG sort, HLS ctx reset, speed/double-tap UI, inFlightRequests & native-fetch-resolve', async () => {
    const crypto = require('node:crypto');
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const ROOT = path.resolve(__dirname, '..');

    const mainJava = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/MainActivity.java'), 'utf8');
    const proxyJava = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/VodRangeProxy.java'), 'utf8');
    const epgJava = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/EpgParser.java'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');
    const addonsJs = fs.readFileSync(path.join(ROOT, 'assets/stremio_addons.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/ota_manifest.json'), 'utf8'));

    // 1. MainActivity.java: AudioFocus, ACTION_AUDIO_BECOMING_NOISY, dispatchKeyEvent, TRIM_MEMORY_RUNNING_LOW, keep-alive drain, VodRangeProxy custom headers
    assert.ok(mainJava.includes('AudioManager.ACTION_AUDIO_BECOMING_NOISY'), 'MainActivity must listen for ACTION_AUDIO_BECOMING_NOISY');
    assert.ok(mainJava.includes('AudioManager.OnAudioFocusChangeListener') && mainJava.includes('AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK'), 'MainActivity must handle AudioFocus changes including ducking');
    assert.ok(mainJava.includes('requestAppAudioFocus()') && mainJava.includes('abandonAppAudioFocus()'), 'MainActivity must manage audio focus lifecycle');
    assert.ok(/if\s*\(!inPip\s*&&\s*!mIsInPiP\)\s*\{[\s\S]*?abandonAppAudioFocus\(\);/.test(mainJava), 'onPause must keep AudioFocus when entering PiP');
    assert.ok(mainJava.includes('public boolean dispatchKeyEvent(KeyEvent event)') && mainJava.includes('KEYCODE_MEDIA_PLAY_PAUSE') && mainJava.includes('KEYCODE_CHANNEL_UP'), 'MainActivity must bridge hardware media/channel keys');
    assert.ok(mainJava.includes('window.onNativeMediaAction('), 'MainActivity must dispatch onNativeMediaAction to JS');
    assert.ok(mainJava.includes('level >= TRIM_MEMORY_RUNNING_LOW'), 'onTrimMemory must preserve WebView HTTP cache on TRIM_MEMORY_UI_HIDDEN');
    assert.ok(mainJava.includes('drainAndCloseStream(conn.getErrorStream())'), 'MainActivity must drain error streams for HTTP keep-alive');
    assert.ok(mainJava.includes('VodRangeProxy.probeRangeSupport(cleanUrl, finalUa, finalRef, finalCustomHdrs)')
        && mainJava.includes('mVodRangeProxy.openSession(playSeq, cleanUrl, probe.resolvedUrl, finalUa, finalRef, finalCustomHdrs, probe.totalBytes)'),
        'MainActivity must forward mLastVlcCustomHdrs into VodRangeProxy');

    // 2. VodRangeProxy.java & EpgParser.java: header allowlist, redirect stripping, bounded ThreadPoolExecutor, socket tuning, EPG chronological sort
    assert.ok(proxyJava.includes('parseSanitizedExtraHeaders') && proxyJava.includes('applyRequestHeaders'), 'VodRangeProxy must sanitize and apply extra headers');
    assert.ok(proxyJava.includes('extractOriginKey') && proxyJava.includes('Authorization') && proxyJava.includes('Cookie'), 'VodRangeProxy must strip sensitive headers on cross-origin redirects');
    assert.ok(proxyJava.includes('client.setTcpNoDelay(true)') && proxyJava.includes('client.setSendBufferSize(65536)'), 'VodRangeProxy must tune loopback socket options');
    assert.ok(proxyJava.includes('new ThreadPoolExecutor(') && proxyJava.includes('new SynchronousQueue<>()') && proxyJava.includes('poolRejected'), 'VodRangeProxy must use bounded lookahead ThreadPoolExecutor');
    assert.ok(!/mChunkExecutor\s*=\s*Executors\.newCachedThreadPool/.test(proxyJava), 'mChunkExecutor must not be an unbounded cached thread pool');
    assert.ok(proxyJava.includes('volatile HttpURLConnection activeConn'), 'StreamingChunk must track activeConn for cancel()');
    assert.ok(epgJava.includes('Collections.sort(') && epgJava.includes('Long.compare('), 'EpgParser.java must sort channel programmes chronologically');

    // 3. assets/index.html: ctx.consecutiveFatalErrors fix, required DOM IDs, speed control, double-tap feedback, shortcutsModal & onNativeMediaAction
    assert.ok(html.includes('ctx.consecutiveFatalErrors = 0;'), 'FRAG_BUFFERED must reset ctx.consecutiveFatalErrors');
    assert.ok(!/(?<![.\w])consecutiveFatalErrors\s*=/.test(html), 'No bare global consecutiveFatalErrors assignment leak allowed');
    for (const id of [
        'detailModal', 'detailSheet', 'detailPlayBtn', 'detailPlayLabel', 'detailPlayProgress',
        'detailWatchFromStartBtn', 'detailWatchlistBtn', 'detailSourcesBtn', 'detailTrailerBtn',
        'seasonSelect', 'seasonTabs', 'episodesList', 'vodSkipIntroBtn', 'vodNextEpisodeCard',
        'tidbApiKeyInput', 'btnSaveTidbKey', 'topNav', 'topTabLive', 'topTabMovies', 'topTabSeries',
        'topTabLibrary', 'subtitleSyncBar', 'chaptersModal', 'btnServerBarChapters', 'streamNetworkBadge',
        'playerDoubleTapFeedback', 'shortcutsModal'
    ]) {
        assert.ok(html.includes(`id="${id}"`), `index.html must preserve #${id}`);
    }
    assert.ok(html.includes("name: 'speed-sel'") && html.includes("tooltip: '1.0x'") && html.includes('currentPlaybackSpeed = 1.0'),
        'index.html must include playback speed control and reset to 1.0x on launch');

    // Runtime check for window.onNativeMediaAction: 'next'/'prev' only switch Live TV channels, never VOD episodes/chapters
    const actionMatch = html.match(/window\.onNativeMediaAction = function\(action\) \{[\s\S]*?\n        \};/);
    assert.ok(actionMatch, 'window.onNativeMediaAction definition must exist');
    let nextCalls = 0;
    let prevCalls = 0;
    const actionSandbox = {
        window: { __vlcNativeState: { active: false, paused: false } },
        art: { isPauseManual: false, video: { paused: false, pause() { this.paused = true; }, play() { this.paused = false; }, __activeStreamCtx: { userPaused: false } } },
        video: null,
        activeStreamSession: { type: 'series', params: { type: 'series' } },
        playNextChannel: () => { nextCalls++; },
        playPrevChannel: () => { prevCalls++; },
        updatePlayPauseUI: () => {},
        showPlayFlash: () => {}
    };
    vm.createContext(actionSandbox);
    vm.runInContext(actionMatch[0], actionSandbox);
    actionSandbox.window.onNativeMediaAction('pause');
    assert.strictEqual(actionSandbox.art.isPauseManual, true);
    assert.strictEqual(actionSandbox.art.video.__activeStreamCtx.userPaused, true);
    assert.strictEqual(actionSandbox.art.video.paused, true);
    actionSandbox.window.onNativeMediaAction('next');
    actionSandbox.window.onNativeMediaAction('prev');
    assert.strictEqual(nextCalls, 0, 'next must not skip VOD episodes/chapters when activeStreamSession is active');
    assert.strictEqual(prevCalls, 0, 'prev must not skip VOD episodes/chapters when activeStreamSession is active');
    actionSandbox.activeStreamSession = null;
    actionSandbox.window.onNativeMediaAction('next');
    actionSandbox.window.onNativeMediaAction('prev');
    assert.strictEqual(nextCalls, 1, 'next must switch Live TV channel when no VOD session is active');
    assert.strictEqual(prevCalls, 1, 'prev must switch Live TV channel when no VOD session is active');

    // 4. assets/stremio_addons.js: inFlightRequests deduplication + finally cleanup + streamsutra:native-fetch-resolve listener
    assert.ok(addonsJs.includes('inFlightRequests'), 'stremio_addons.js must maintain inFlightRequests deduplication map');
    assert.ok(addonsJs.includes("streamsutra:native-fetch-resolve"), 'stremio_addons.js must listen for streamsutra:native-fetch-resolve');

    const origFetch = global.fetch;
    const origLs = global.localStorage;
    const origDoc = global.document;
    const origWin = global.window;
    const docListeners = {};
    global.localStorage = createStorage();
    global.document = {
        addEventListener(name, fn) {
            if (!docListeners[name]) docListeners[name] = [];
            docListeners[name].push(fn);
        }
    };
    global.window = {
        AndroidBridge: {
            fetchUrlAsync(reqId) {
                setTimeout(() => {
                    for (const fn of (docListeners['streamsutra:native-fetch-resolve'] || [])) {
                        fn({ detail: { reqId, status: 200, body: JSON.stringify({ ok: true }) } });
                    }
                }, 10);
            }
        }
    };
    try {
        delete require.cache[require.resolve('../assets/stremio_addons.js')];
        const StremioAddons = require('../assets/stremio_addons.js');

        // Verify streamsutra:native-fetch-resolve resolves __nativeFetchAsync
        const nativeRes = await global.window.__nativeFetchAsync('https://addon.example/native-event.json', { timeoutMs: 3000 });
        assert.strictEqual(nativeRes.status, 200);
        assert.strictEqual(JSON.parse(nativeRes.body).ok, true);

        // Verify inFlightRequests coalesces concurrent identical requests and cleans up in finally after failure
        let fetchCount = 0;
        let shouldFail = false;
        global.fetch = async (url) => {
            fetchCount++;
            await new Promise(r => setTimeout(r, 25));
            if (shouldFail) throw new Error('Transient network failure');
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ streams: [{ name: 'Dedup 1080p', url: 'https://cdn.example/video.mp4' }] })
            };
        };
        const dedupAddon = {
            id: 'dedup.addon',
            name: 'DedupAddon',
            manifestUrl: 'https://dedup.example/manifest.json',
            baseUrl: 'https://dedup.example',
            resources: ['stream'],
            types: ['movie'],
            idPrefixes: ['tt'],
            enabled: true
        };
        StremioAddons.saveAddons([dedupAddon]);
        const [r1, r2] = await Promise.all([
            StremioAddons.fetchStreams({ type: 'movie', imdbId: 'tt1111111', title: 'Dedup Test' }),
            StremioAddons.fetchStreams({ type: 'movie', imdbId: 'tt1111111', title: 'Dedup Test' })
        ]);
        assert.strictEqual(fetchCount, 1, 'Concurrent identical stream requests must coalesce via inFlightRequests');
        assert.strictEqual(r1.directStreams.length, 1);
        assert.strictEqual(r2.directStreams.length, 1);

        // Test finally cleanup on error: failed concurrent batch must not poison subsequent retry
        shouldFail = true;
        fetchCount = 0;
        global.window.AndroidBridge = null;
        await Promise.all([
            StremioAddons.fetchStreams({ type: 'movie', imdbId: 'tt2222222', title: 'Retry Test' }),
            StremioAddons.fetchStreams({ type: 'movie', imdbId: 'tt2222222', title: 'Retry Test' })
        ]);
        assert.strictEqual(fetchCount, 1, 'Failed concurrent batch should coalesce to 1 fetch');
        shouldFail = false;
        const retryRes = await StremioAddons.fetchStreams({ type: 'movie', imdbId: 'tt2222222', title: 'Retry Test' });
        assert.strictEqual(fetchCount, 2, 'inFlightRequests must clean up in finally so retry executes');
        assert.strictEqual(retryRes.directStreams.length, 1);
    } finally {
        global.fetch = origFetch;
        global.localStorage = origLs;
        global.document = origDoc;
        global.window = origWin;
    }

    // 5. OTA manifest SHA-256 and byte sizes match all listed files in assets/
    for (const entry of manifest.files) {
        const buf = fs.readFileSync(path.join(ROOT, 'assets', entry.path));
        const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
        assert.strictEqual(actualSha, entry.sha256, `OTA SHA-256 mismatch for ${entry.path}`);
        assert.strictEqual(buf.length, entry.bytes, `OTA byte length mismatch for ${entry.path}`);
    }
});

test('43. Gate 2 regression: Java lifecycle/proxy guards, native-timeout host cooldown & index.html player/modal invariants', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const ROOT = path.resolve(__dirname, '..');

    const mainJava = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/MainActivity.java'), 'utf8');
    const proxyJava = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/VodRangeProxy.java'), 'utf8');
    const helperJava = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/HttpProxyHelper.java'), 'utf8');
    const epgJava = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/EpgParser.java'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');

    // 1. Android Java invariants
    assert.ok(
        mainJava.includes('level != TRIM_MEMORY_UI_HIDDEN && level >= TRIM_MEMORY_RUNNING_LOW'),
        'MainActivity.onTrimMemory must gate clearCache with level != TRIM_MEMORY_UI_HIDDEN && level >= TRIM_MEMORY_RUNNING_LOW'
    );
    assert.ok(
        mainJava.includes('!mLastVlcIsSeekable && !isVodBufferProfile(mLastVlcBufferProfile)'),
        'MainActivity.onResume must check !mLastVlcIsSeekable && !isVodBufferProfile(mLastVlcBufferProfile)'
    );
    assert.ok(!mainJava.includes('.getContentLengthLong('), 'MainActivity must not call getContentLengthLong() directly');
    assert.ok(!proxyJava.includes('.getContentLengthLong('), 'VodRangeProxy must not call getContentLengthLong() directly');
    assert.ok(!epgJava.includes('.getContentLengthLong('), 'EpgParser must not call getContentLengthLong() directly');
    const helperLengthMatches = helperJava.match(/\.getContentLengthLong\(/g) || [];
    assert.strictEqual(helperLengthMatches.length, 1, 'getContentLengthLong() may appear only inside HttpProxyHelper.getContentLengthSafe');
    assert.ok(
        /static long getContentLengthSafe\(HttpURLConnection conn\)[\s\S]*?Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.N[\s\S]*?conn\.getContentLengthLong\(\)/.test(helperJava),
        'HttpProxyHelper.getContentLengthSafe must guard conn.getContentLengthLong() with Build.VERSION.SDK_INT >= Build.VERSION_CODES.N'
    );

    assert.ok(
        /StreamingChunk curChunk = nextChunk;[\s\S]*?boolean chunkFinished = false;[\s\S]*?finally\s*\{[\s\S]*?if\s*\(!chunkFinished\)\s*\{\s*curChunk\.cancel\(\);/.test(proxyJava),
        'VodRangeProxy.handleClient must call curChunk.cancel() in finally when !chunkFinished'
    );
    assert.ok(
        /openProxiedConnection\([\s\S]*?String initialOrigin = VodRangeProxy\.extractOriginKey\(urlStr\)/.test(helperJava)
            && helperJava.includes('stripSensitiveCustomHeaders(')
            && /if\s*\(!sameOrigin\s*&&\s*\("Authorization"\.equalsIgnoreCase\(key\)\s*\|\|\s*"Cookie"\.equalsIgnoreCase\(key\)\s*\|\|\s*"Referer"\.equalsIgnoreCase\(key\)\)\)/.test(helperJava),
        'HttpProxyHelper.openProxiedConnection must track initialOrigin and strip Authorization/Cookie/Origin/Referer across cross-origin 3xx redirects'
    );

    // 2. assets/stremio_addons.js runtime test: native-timeout triggers host cooldown on subsequent fetchStreams
    const origFetch = global.fetch;
    const origLs = global.localStorage;
    const origDoc = global.document;
    const origWin = global.window;
    const docListeners = {};
    let fetchCalls = 0;
    let bridgeCalls = 0;

    global.localStorage = createStorage();
    global.document = {
        addEventListener(name, fn) {
            if (!docListeners[name]) docListeners[name] = [];
            docListeners[name].push(fn);
        }
    };
    global.window = {
        AndroidBridge: {
            fetchUrlAsync(reqId) {
                bridgeCalls++;
                setTimeout(() => {
                    for (const fn of (docListeners['streamsutra:native-fetch-resolve'] || [])) {
                        fn({ detail: { reqId, status: -1, body: '' } });
                    }
                }, 5);
            }
        }
    };
    global.fetch = async () => {
        fetchCalls++;
        throw new TypeError('Failed to fetch');
    };

    try {
        delete require.cache[require.resolve('../assets/stremio_addons.js')];
        const SA = require('../assets/stremio_addons.js');
        SA.saveAddons([{
            id: 'native.timeout.addon',
            name: 'NativeTimeoutAddon',
            manifestUrl: 'https://dead-native.example/manifest.json',
            baseUrl: 'https://dead-native.example',
            resources: ['stream'],
            types: ['movie'],
            idPrefixes: ['tt'],
            enabled: true
        }]);

        const firstRes = await SA.fetchStreams({ type: 'movie', imdbId: 'tt3333333', title: 'Native Timeout Test' });
        assert.strictEqual(fetchCalls, 1, 'First fetchStreams should attempt WebView fetch once');
        assert.strictEqual(bridgeCalls, 1, 'First fetchStreams should fall back to AndroidBridge.fetchUrlAsync once');
        assert.ok(
            firstRes.errors.some(e => /Native fetch timeout\/unreachable/i.test(e.error || '')),
            'First fetchStreams should record native timeout/unreachable error'
        );

        fetchCalls = 0;
        bridgeCalls = 0;
        const secondRes = await SA.fetchStreams({ type: 'movie', imdbId: 'tt4444444', title: 'Native Cooldown Test' });
        assert.strictEqual(fetchCalls, 0, 'Second immediate fetchStreams must skip cooled host without calling fetch');
        assert.strictEqual(bridgeCalls, 0, 'Second immediate fetchStreams must skip cooled host without calling AndroidBridge');
        assert.ok(
            secondRes.errors.some(e => /Host cooldown active/i.test(e.error || '')),
            'Second immediate fetchStreams should short-circuit via host cooldown'
        );
    } finally {
        global.fetch = origFetch;
        global.localStorage = origLs;
        global.document = origDoc;
        global.window = origWin;
    }

    // 3. assets/index.html invariants
    const dismissMatch = html.match(/function dismissDockedPlayer\(\) \{[\s\S]*?\n        \}/);
    assert.ok(dismissMatch, 'dismissDockedPlayer() must exist');
    assert.ok(dismissMatch[0].includes('art.isPauseManual = true;'), 'dismissDockedPlayer() must set art.isPauseManual = true');
    assert.ok(dismissMatch[0].includes('userPaused = true;'), 'dismissDockedPlayer() must set userPaused = true');
    assert.ok(dismissMatch[0].includes('window.__vlcNativeState.paused = true;'), 'dismissDockedPlayer() must set __vlcNativeState.paused = true');

    const pipMatch = html.match(/window\.onPiPChanged = function\(isInPiP\) \{[\s\S]*?\n        \};/);
    assert.ok(pipMatch, 'window.onPiPChanged must exist');
    assert.ok(
        pipMatch[0].includes('const hasActiveSession = Boolean(')
            && pipMatch[0].includes('currentChannel')
            && pipMatch[0].includes('activeStreamSession')
            && pipMatch[0].includes('window.__vlcNativeState && window.__vlcNativeState.active')
            && /if\s*\(!isInPiP\s*&&\s*hasActiveSession\)\s*\{\s*showDockedPlayer\(\);/.test(pipMatch[0]),
        'onPiPChanged(false) must guard showDockedPlayer() behind hasActiveSession'
    );

    assert.ok(
        /if\s*\(isFullscreen\)\s*\{\s*if\s*\(typeof activeStreamSession === 'undefined'\s*\|\|\s*!activeStreamSession\)\s*\{[\s\S]*?ArrowUp[\s\S]*?PageUp[\s\S]*?ChannelUp[\s\S]*?ArrowDown[\s\S]*?PageDown[\s\S]*?ChannelDown/.test(html),
        'setupEvents() fullscreen channel keys must be guarded against activeStreamSession'
    );

    assert.ok(!html.includes('closeActiveStreamPlayer'), 'closeActiveStreamPlayer must not appear anywhere in index.html');
    assert.ok(
        /document\.addEventListener\('streamsutra:close-stream',\s*\(\)\s*=>\s*\{\s*if\s*\(typeof stopActiveMediaStream === 'function'\)\s*stopActiveMediaStream\(false\);/.test(html),
        'streamsutra:close-stream must call stopActiveMediaStream(false)'
    );
    assert.ok(
        /document\.addEventListener\('streamsutra:handle-back',\s*\(\)\s*=>\s*\{\s*if\s*\(typeof window\.handleAndroidBack === 'function'\)\s*window\.handleAndroidBack\(\);/.test(html),
        'streamsutra:handle-back must call window.handleAndroidBack()'
    );
    assert.ok(
        /function openAudioModal\(\)\s*\{\s*if\s*\(typeof setHudZeroOverdraw === 'function'\)\s*setHudZeroOverdraw\(false\);/.test(html),
        'openAudioModal() must call setHudZeroOverdraw(false)'
    );
    assert.ok(
        /function openShortcutsModal\(\)\s*\{\s*if\s*\(typeof setHudZeroOverdraw === 'function'\)\s*setHudZeroOverdraw\(false\);/.test(html),
        'openShortcutsModal() must call setHudZeroOverdraw(false)'
    );
});

test('44. SSRF cloud-metadata/loopback-redirect guards & diagnostic log redaction across Android & Desktop', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const ROOT = path.resolve(__dirname, '..');
    const javaMain = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/MainActivity.java'), 'utf8');
    const javaProxy = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/HttpProxyHelper.java'), 'utf8');
    const javaRange = fs.readFileSync(path.join(ROOT, 'src/org/streamsutra/app/VodRangeProxy.java'), 'utf8');
    const mainJs = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');

    // 1. Secret & presigned-URL redaction in Android AppLogger & Desktop writeLog
    assert.ok(javaMain.includes('static String redactSecrets(String raw)') && javaMain.includes('final String safeMsg = redactSecrets(msg);'));
    assert.ok(javaMain.includes('X-Amz-Signature') && javaMain.includes('[REDACTED]'));
    assert.ok(mainJs.includes('function redactLogSecrets(raw)') && mainJs.includes('const cleanMsg = redactLogSecrets(rawMsg);'));

    // 2. Post-DNS SSRF cloud metadata (169.254/16, fe80::/10) & external->loopback redirect checks
    assert.ok(javaMain.includes('static boolean isSafeResolvedHttpDestination(String initialUrl, String targetUrl)'));
    assert.ok(javaMain.includes('isBlockedMetadataHostLiteral(host)') && javaMain.includes('addr.isLinkLocalAddress()'));
    assert.ok(javaProxy.includes('MainActivity.isSafeResolvedHttpDestination(urlStr, urlStr)'));
    assert.ok(javaProxy.includes('MainActivity.isSafeResolvedHttpDestination(urlStr, nextUrl)'));
    assert.ok(javaRange.includes('MainActivity.isSafeResolvedHttpDestination(cleanUrl, cur)'));
    assert.ok(javaRange.includes('MainActivity.isSafeResolvedHttpDestination(session.originalUrl, cur)'));
});
