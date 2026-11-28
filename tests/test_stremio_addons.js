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
    assert.ok(javaSrc.includes(':network-caching=2500') && javaSrc.includes(':file-caching=1500'));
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

test('12. Zero-Overdraw HUD toggles hud-zero-overdraw, skips background clock ticks, and trims memory caches', () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const html = fs.readFileSync(require('node:path').resolve(__dirname, '../assets/index.html'), 'utf8');
    assert.ok(html.includes('body.hud-zero-overdraw .floating-exit-fs-btn'));
    assert.ok(html.includes('backdrop-filter: none !important'));
    assert.ok(html.includes('animation-play-state: paused !important'));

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
            getElementById: (id) => id === 'tvClock' ? { textContent: 'OLD' } : null,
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
    const clockMatch = html.match(/function updateTvClock\(\) \{[\s\S]*?clockEl\.textContent = `\$\{hours\}:\$\{mins\} \$\{ampm\}`;\n\s*\}/);
    const trimMatch = html.match(/window\.onAndroidTrimMemory = function\(level\) \{[\s\S]*?\n\s*\};/);
    assert.ok(zeroMatch && clockMatch && trimMatch);
    vm.createContext(sandbox);
    vm.runInContext(zeroMatch[0] + '\n' + clockMatch[0] + '\n' + trimMatch[0], sandbox);

    sandbox.hideHUD();
    assert.ok(classes.has('hud-zero-overdraw'), 'hideHUD while playing activates zero-overdraw mode');
    const clockEl = { textContent: 'OLD' };
    sandbox.document.getElementById = () => clockEl;
    sandbox.updateTvClock();
    assert.strictEqual(clockEl.textContent, 'OLD', 'tvClock updates pause during zero-overdraw');

    sandbox.showHUD();
    assert.ok(!classes.has('hud-zero-overdraw'), 'showHUD restores normal HUD mode');
    sandbox.updateTvClock();
    assert.notStrictEqual(clockEl.textContent, 'OLD', 'tvClock resumes when HUD shown');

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
    const vm = require('node:vm');
    const html = fs.readFileSync(require('node:path').resolve(__dirname, '../assets/index.html'), 'utf8');
    const javaSrc = fs.readFileSync(require('node:path').resolve(__dirname, '../src/org/streamsutra/app/MainActivity.java'), 'utf8');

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
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8');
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
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8');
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
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8');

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
    const html = fs.readFileSync(path.resolve(__dirname, '../assets/index.html'), 'utf8');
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
