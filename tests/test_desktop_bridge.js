/**
 * StreamSutra Desktop Bridge & Multi-Platform Parity Tests
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const zlib = require('node:zlib');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const httpFetcher = require('../desktop/http_fetcher');
const epgParser = require('../desktop/epg_parser');
const DesktopOtaManager = require('../desktop/ota_updater');

test('D1. http_fetcher blocks non-HTTP schemes and forwards custom headers & gzip bodies', async () => {
    const blocked = await httpFetcher.fetchText('file:///etc/passwd');
    assert.strictEqual(blocked.status, 0);
    assert.strictEqual(blocked.body, '');

    let seenUa = '';
    let seenRef = '';
    let seenCustom = '';

    const srv = http.createServer((req, res) => {
        if (req.url === '/redir') {
            res.writeHead(302, { Location: '/target' });
            return res.end();
        }
        seenUa = req.headers['user-agent'] || '';
        seenRef = req.headers['referer'] || '';
        seenCustom = req.headers['x-test-token'] || '';
        const gz = zlib.gzipSync(Buffer.from('hello-streamsutra-desktop'));
        res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Encoding': 'gzip' });
        res.end(gz);
    });

    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    try {
        const port = srv.address().port;
        const res = await httpFetcher.fetchText(
            `http://127.0.0.1:${port}/redir`,
            'CustomAgent/1.0',
            'https://ref.example/',
            JSON.stringify({ 'X-Test-Token': 'abc123' })
        );
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body, 'hello-streamsutra-desktop');
        assert.strictEqual(seenUa, 'CustomAgent/1.0');
        assert.strictEqual(seenRef, 'https://ref.example/');
        assert.strictEqual(seenCustom, 'abc123');
    } finally {
        await new Promise(r => srv.close(r));
    }
});

test('D2. epg_parser parses timestamps with timezone offsets and streams gzip XMLTV', async () => {
    const ts = epgParser.parseXmltvTimestampToEpochSec('20261226120000 +0530');
    assert.strictEqual(ts, Math.floor(Date.UTC(2026, 11, 26, 6, 30, 0) / 1000));
    assert.strictEqual(epgParser.stripFeedSuffix('News.in@HD'), 'news.in');
    assert.strictEqual(epgParser.normalizeStrictTitleKey('DD News [1080p] (HD)'), 'ddnews');

    const now = new Date();
    const startDate = new Date(now.getTime() - 1800 * 1000);
    const stopDate = new Date(now.getTime() + 1800 * 1000);
    const fmt = (d) =>
        d.getUTCFullYear() +
        String(d.getUTCMonth() + 1).padStart(2, '0') +
        String(d.getUTCDate()).padStart(2, '0') +
        String(d.getUTCHours()).padStart(2, '0') +
        String(d.getUTCMinutes()).padStart(2, '0') +
        String(d.getUTCSeconds()).padStart(2, '0') + ' +0000';

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <tv>
      <channel id="ch.one@HD"><display-name>Channel One HD</display-name></channel>
      <programme start="${fmt(startDate)}" stop="${fmt(stopDate)}" channel="ch.one@HD">
        <title>Evening News &amp; Weather</title>
        <desc>Live coverage</desc>
      </programme>
    </tv>`;

    const srv = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(zlib.gzipSync(Buffer.from(xml)));
    });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    try {
        const port = srv.address().port;
        const jsonStr = await epgParser.parseXmltvFeedStreaming(
            `http://127.0.0.1:${port}/epg.xml.gz`,
            JSON.stringify({ tvgIds: ['ch.one'], titles: [] })
        );
        const parsed = JSON.parse(jsonStr);
        assert.strictEqual(parsed.progCount, 1);
        assert.ok(Array.isArray(parsed.epg['ch.one']));
        assert.strictEqual(parsed.epg['ch.one'][0].t, 'Evening News & Weather');
        assert.ok(Array.isArray(parsed.epg['channel one hd']));
    } finally {
        await new Promise(r => srv.close(r));
    }
});

test('D3. DesktopOtaManager resolves bundled assets, rejects invalid OTA manifest URLs, and exposes desktop meta', () => {
    const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'streamsutra-ota-'));
    try {
        const mgr = new DesktopOtaManager({
            userDataDir: tmpUserData,
            bundledAssetsDir: path.join(ROOT, 'assets'),
            versionName: '1.5.5',
            versionCode: 11
        });
        const resolved = mgr.resolveAssetFile('/index.html');
        assert.strictEqual(resolved, path.join(ROOT, 'assets', 'index.html'));
        assert.strictEqual(mgr.resolveAssetFile('/../package.json'), null);

        const meta = JSON.parse(mgr.getAppMetaJson({ hasVlc: true, hasJioTv: false }));
        assert.strictEqual(meta.platform, 'linux-electron');
        assert.strictEqual(meta.isDesktop, true);
        assert.strictEqual(meta.hasVlc, true);
        assert.strictEqual(meta.hasJioTv, false);
    } finally {
        fs.rmSync(tmpUserData, { recursive: true, force: true });
    }
});

test('D4. preload.js & main.js expose full StreamSutra AndroidBridge contract cleanly', () => {
    const preloadSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
    const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    const requiredBridgeMethods = [
        'getAppMetaJson',
        'markWebBundleHealthy',
        'checkAndInstallOtaUpdate',
        'applyOtaAndReload',
        'rollbackOtaUpdate',
        'enterFullScreen',
        'exitFullScreen',
        'toggleFullScreen',
        'enterPiPMode',
        'showToast',
        'openInVlc',
        'openExternalPlayer',
        'openInFlud',
        'openMagnet',
        'streamTorrent',
        'isPackageInstalled',
        'openUrl',
        'copyToClipboard',
        'openEmail',
        'fetchUrl',
        'fetchUrlWithHeaders',
        'fetchUrlWithRequestHeaders',
        'getLastFetchHttpStatus',
        'parseXmltvToJson',
        'setPlaybackKeepScreenOn',
        'getLogs',
        'clearLogs'
    ];
    for (const m of requiredBridgeMethods) {
        assert.ok(preloadSrc.includes(`${m}: function`), `preload.js must implement ${m}`);
    }
    assert.ok(mainSrc.includes("path.join(__dirname, 'assets')"), 'main.js must serve ./assets');
    assert.ok(mainSrc.includes('torrentStreamer.startTorrentStream'), 'main.js must wire WebTorrent streamer');
    assert.ok(mainSrc.includes('epgParser.parseXmltvFeedStreaming'), 'main.js must wire XMLTV parser');
});

test('D5. Landscape/Desktop header navigation exposes Live TV, Movies, TV Series, and My Library tabs', () => {
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'assets/styles/app.css'), 'utf8');

    for (const id of ['topNav', 'topTabLive', 'topTabMovies', 'topTabSeries', 'topTabLibrary']) {
        assert.ok(html.includes(`id="${id}"`), `index.html missing #${id}`);
    }
    assert.ok(/data-tab="paneMovies"\s+id="topTabMovies"/.test(html), '#topTabMovies must target paneMovies');
    assert.ok(/data-tab="paneSeries"\s+id="topTabSeries"/.test(html), '#topTabSeries must target paneSeries');
    assert.ok(/data-tab="paneLibrary"\s+id="topTabLibrary"/.test(html), '#topTabLibrary must target paneLibrary');
    assert.ok(/@media\s*\(orientation:\s*landscape\)[\s\S]*\.ott-top-nav\s*\{[\s\S]*display:\s*inline-flex\s*!important;/m.test(css),
        'app.css must display .ott-top-nav in landscape');
});

test('D6. Desktop server binds a deterministic fixed loopback port for persistent localStorage/IndexedDB', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    assert.ok(mainSrc.includes('PREFERRED_PORTS = [47821'), 'main.js must bind a deterministic preferred port');
    assert.ok(mainSrc.includes('flushStorageData'), 'main.js must flush Electron session storage on exit');
});

test('D7. Manual pause stays paused during live HLS FRAG_BUFFERED and logs player events', () => {
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');
    assert.ok(html.includes('art.isPauseManual = true;'), 'video:pause must set art.isPauseManual');
    assert.ok(html.includes('!ctx.userPaused && (!artInst || !artInst.isPauseManual)'), 'FRAG_BUFFERED must respect manual pause');
    assert.ok(html.includes("[Player] Video event: pause"), 'player pause event must log to diagnostic log');
    assert.ok(html.includes("[LiveTV] Selecting channel:"), 'channel switches must log to diagnostic log');
});

test('D8. Desktop auto-hands off MKV/extensionless streams to VLC and allows PiP pause', () => {
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');
    const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    assert.ok(html.includes('function requiresDesktopExternalVlc'), 'desktop VLC format handoff helper missing');
    assert.ok(html.includes('window.__vlcAutoLaunchedForUrl = currentPlayUrl'), 'video:error must debounce VLC failover');
    assert.ok(html.includes('!isDesktopApp() && document.body.classList.contains(\'is-pip\')'), 'desktop PiP pause must stay paused');
    assert.ok(mainSrc.includes('lastVlcLaunchUrl'), 'main.js must debounce rapid duplicate VLC launches');
});

test('D9. Desktop async IPC bridge, single-instance lock, window-state persistence & load recovery', async () => {
    const vm = require('node:vm');
    const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    const preloadSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');

    // 1. main.js invariants: async IPC, single-instance lock, deep-link, window-state.json, did-fail-load, cache policy
    assert.ok(mainSrc.includes("appIpc.handle('app:fetch-url-async'"), 'main.js must register app:fetch-url-async handler');
    assert.ok(mainSrc.includes("appIpc.handle('app:parse-xmltv-async'"), 'main.js must register app:parse-xmltv-async handler');
    assert.ok(mainSrc.includes('app.requestSingleInstanceLock()'), 'main.js must acquire single-instance lock before starting server');
    assert.ok(mainSrc.includes("app.on('second-instance'") && mainSrc.includes('app:stremio-deep-link'), 'main.js must forward stremio:// deep links on second-instance');
    assert.ok(mainSrc.includes('window-state.json') && mainSrc.includes('clampBoundsToWorkArea') && mainSrc.includes('persistWindowStateNow'), 'main.js must persist and clamp window-state.json');
    assert.ok(mainSrc.includes('!isInPiP && !mainWindow.isFullScreen() && !mainWindow.isMaximized()'), 'main.js must guard window bounds persistence against PiP/fullscreen/maximized');
    assert.ok(mainSrc.includes('if (!isMainFrame || errorCode === -3) return;'), 'did-fail-load must ignore subframes and ERR_ABORTED (-3)');
    assert.ok(mainSrc.includes("process.on('uncaughtException'") && mainSrc.includes("process.on('unhandledRejection'"), 'main.js must log uncaught exceptions and rejections');
    assert.ok(mainSrc.includes('isImmutableVendor && !isOtaServed'), 'main.js must restrict max-age=3600 cache to non-OTA immutable vendor scripts');

    // 2. Execute preload.js in sandboxed context to verify fetchUrlAsync & parseXmltvToJsonAsync CustomEvent dispatch
    const ipcListeners = {};
    const invoked = [];
    let exposedBridge = null;
    const dispatchedEvents = [];

    const mockSandbox = {
        require: (id) => {
            if (id === 'electron') {
                return {
                    contextBridge: {
                        exposeInMainWorld(name, api) {
                            if (name === 'AndroidBridge') exposedBridge = api;
                        }
                    },
                    ipcRenderer: {
                        send: () => {},
                        sendSync: () => '',
                        on(ch, fn) {
                            if (!ipcListeners[ch]) ipcListeners[ch] = [];
                            ipcListeners[ch].push(fn);
                        },
                        async invoke(ch, payload) {
                            invoked.push({ ch, payload });
                            if (ch === 'app:fetch-url-async') {
                                return { status: 200, body: JSON.stringify({ url: payload.url, ok: true }) };
                            }
                            if (ch === 'app:parse-xmltv-async') {
                                return { status: 200, body: JSON.stringify({ progCount: 2, epg: {} }) };
                            }
                            return null;
                        }
                    }
                };
            }
            return require(id);
        },
        window: {
            innerWidth: 1280,
            innerHeight: 800,
            addEventListener: () => {}
        },
        document: {
            dispatchEvent(ev) {
                dispatchedEvents.push(ev);
            }
        },
        CustomEvent: class CustomEvent {
            constructor(type, init) {
                this.type = type;
                this.detail = init ? init.detail : undefined;
            }
        },
        setTimeout,
        console
    };
    vm.createContext(mockSandbox);
    vm.runInContext(preloadSrc, mockSandbox);

    assert.ok(exposedBridge && typeof exposedBridge.fetchUrlAsync === 'function', 'preload.js must expose AndroidBridge.fetchUrlAsync');
    assert.ok(typeof exposedBridge.parseXmltvToJsonAsync === 'function', 'preload.js must expose AndroidBridge.parseXmltvToJsonAsync');

    exposedBridge.fetchUrlAsync('req_fetch_1', 'https://addon.example/manifest.json', 'UA/1', 'https://ref.example', '{"X-Test":"1"}', 5000);
    exposedBridge.parseXmltvToJsonAsync('req_epg_1', 'https://epg.example/guide.xml', '{"tvgIds":["ch1"]}');
    await new Promise(r => setTimeout(r, 20));

    assert.strictEqual(invoked[0].ch, 'app:fetch-url-async');
    assert.strictEqual(invoked[1].ch, 'app:parse-xmltv-async');
    const fetchEv = dispatchedEvents.find(e => e.type === 'streamsutra:native-fetch-resolve' && e.detail.reqId === 'req_fetch_1');
    const epgEv = dispatchedEvents.find(e => e.type === 'streamsutra:native-fetch-resolve' && e.detail.reqId === 'req_epg_1');
    assert.ok(fetchEv && fetchEv.detail.status === 200 && JSON.parse(fetchEv.detail.body).ok === true, 'fetchUrlAsync must resolve via streamsutra:native-fetch-resolve');
    assert.ok(epgEv && epgEv.detail.status === 200 && JSON.parse(epgEv.detail.body).progCount === 2, 'parseXmltvToJsonAsync must resolve via streamsutra:native-fetch-resolve');
});

test('D10. HTTP keep-alive & cross-origin redirect header stripping, chronological EPG & expanded desktop shortcuts', async () => {
    const vm = require('node:vm');
    const fetcherSrc = fs.readFileSync(path.join(ROOT, 'desktop/http_fetcher.js'), 'utf8');
    const preloadSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'assets/index.html'), 'utf8');

    // 1. Verify keep-alive HTTP/HTTPS agents in desktop/http_fetcher.js
    assert.ok(fetcherSrc.includes('new http.Agent({ keepAlive: true, maxSockets: 16 })'), 'http_fetcher must pool HTTP keep-alive sockets');
    assert.ok(fetcherSrc.includes('new https.Agent({ keepAlive: true, maxSockets: 16 })'), 'http_fetcher must pool HTTPS keep-alive sockets');

    // 2. Runtime test: cross-origin 3xx redirect strips Authorization, Cookie, Origin, Referer while preserving User-Agent & non-sensitive headers
    let targetHeaders = null;
    const targetSrv = http.createServer((req, res) => {
        targetHeaders = req.headers;
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('redirect-ok');
    });
    await new Promise(r => targetSrv.listen(0, '127.0.0.1', r));
    const targetPort = targetSrv.address().port;

    const redirSrv = http.createServer((_req, res) => {
        res.writeHead(302, { Location: `http://127.0.0.1:${targetPort}/dest` });
        res.end();
    });
    await new Promise(r => redirSrv.listen(0, '127.0.0.1', r));
    const redirPort = redirSrv.address().port;

    try {
        const res = await httpFetcher.fetchText(
            `http://127.0.0.1:${redirPort}/start`,
            'StreamSutra-Test/1.0',
            'https://secret-referer.example/',
            JSON.stringify({
                Authorization: 'Bearer secret',
                Cookie: 'sid=xyz',
                Origin: 'https://secret-origin.example',
                'X-Public-Token': 'keep-me'
            })
        );
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body, 'redirect-ok');
        assert.strictEqual(targetHeaders.authorization, undefined, 'Authorization must be stripped on cross-origin redirect');
        assert.strictEqual(targetHeaders.cookie, undefined, 'Cookie must be stripped on cross-origin redirect');
        assert.strictEqual(targetHeaders.origin, undefined, 'Origin must be stripped on cross-origin redirect');
        assert.strictEqual(targetHeaders.referer, undefined, 'Referer must be stripped on cross-origin redirect');
        assert.strictEqual(targetHeaders['user-agent'], 'StreamSutra-Test/1.0', 'User-Agent must be preserved across redirect');
        assert.strictEqual(targetHeaders['x-public-token'], 'keep-me', 'Non-sensitive custom header must be preserved');
    } finally {
        await new Promise(r => redirSrv.close(r));
        await new Promise(r => targetSrv.close(r));
    }

    // 3. Runtime test: desktop/epg_parser.js sorts out-of-order programmes chronologically
    const now = new Date();
    const fmt = (offsetSec) => {
        const d = new Date(now.getTime() + offsetSec * 1000);
        return d.getUTCFullYear() +
            String(d.getUTCMonth() + 1).padStart(2, '0') +
            String(d.getUTCDate()).padStart(2, '0') +
            String(d.getUTCHours()).padStart(2, '0') +
            String(d.getUTCMinutes()).padStart(2, '0') +
            String(d.getUTCSeconds()).padStart(2, '0') + ' +0000';
    };
    const unsortedXml = `<?xml version="1.0" encoding="UTF-8"?>
    <tv>
      <channel id="sort.ch"><display-name>Sort Channel</display-name></channel>
      <programme start="${fmt(3600)}" stop="${fmt(7200)}" channel="sort.ch"><title>Later Show</title></programme>
      <programme start="${fmt(-1800)}" stop="${fmt(1800)}" channel="sort.ch"><title>Earlier Show</title></programme>
      <programme start="${fmt(1800)}" stop="${fmt(3600)}" channel="sort.ch"><title>Middle Show</title></programme>
    </tv>`;
    const epgSrv = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(unsortedXml);
    });
    await new Promise(r => epgSrv.listen(0, '127.0.0.1', r));
    try {
        const epgJson = await epgParser.parseXmltvFeedStreaming(
            `http://127.0.0.1:${epgSrv.address().port}/epg.xml`,
            JSON.stringify({ tvgIds: ['sort.ch'], titles: [] })
        );
        const parsed = JSON.parse(epgJson);
        assert.deepStrictEqual(
            parsed.epg['sort.ch'].map(p => p.t),
            ['Earlier Show', 'Middle Show', 'Later Show'],
            'epg_parser must sort channel programmes chronologically by start time'
        );
    } finally {
        await new Promise(r => epgSrv.close(r));
    }

    // 4. Runtime test: preload.js expanded desktop keyboard shortcuts + deep-link queuing & index.html listeners
    const winListeners = {};
    const ipcListeners = {};
    const dispatched = [];
    let bodyClasses = new Set();
    let hasModal = false;
    let isFullscreen = false;
    let dockDismissed = true;
    let activeEl = { tagName: 'DIV', isContentEditable: false, matches: () => false, closest: () => null, blur: () => {} };

    const keySandbox = {
        require: (id) => {
            if (id === 'electron') {
                return {
                    contextBridge: { exposeInMainWorld: () => {} },
                    ipcRenderer: {
                        send: () => {},
                        sendSync: () => '',
                        invoke: async () => null,
                        on(ch, fn) {
                            if (!ipcListeners[ch]) ipcListeners[ch] = [];
                            ipcListeners[ch].push(fn);
                        }
                    }
                };
            }
            return require(id);
        },
        window: {
            innerWidth: 1280,
            innerHeight: 800,
            addEventListener(ev, fn) {
                if (!winListeners[ev]) winListeners[ev] = [];
                winListeners[ev].push(fn);
            }
        },
        document: {
            get activeElement() { return activeEl; },
            fullscreenElement: null,
            body: {
                classList: { contains: (c) => bodyClasses.has(c) },
                addEventListener: () => {}
            },
            head: { appendChild: () => {} },
            createElement: () => ({ textContent: '' }),
            querySelector: (sel) => {
                if (sel.includes('modal-overlay.active') && hasModal) return { classList: { remove: () => {} } };
                if (sel === '.player-container.is-fullscreen' && isFullscreen) return {};
                return null;
            },
            getElementById: (id) => {
                if (id === 'videoPlayer') return { currentSrc: 'http://example/live.m3u8', paused: false, volume: 0.5 };
                if (id === 'playerStageHost') return { classList: { contains: (c) => c === 'is-dock-dismissed' && dockDismissed } };
                return null;
            },
            dispatchEvent(ev) {
                dispatched.push({ type: ev.type, detail: ev.detail });
            }
        },
        CustomEvent: class CustomEvent {
            constructor(type, init) {
                this.type = type;
                this.detail = init ? init.detail : undefined;
            }
        },
        setTimeout,
        console
    };
    vm.createContext(keySandbox);
    vm.runInContext(preloadSrc, keySandbox);

    // Queue a deep link before DOMContentLoaded and verify it flushes after DOMContentLoaded
    for (const fn of (ipcListeners['app:stremio-deep-link'] || [])) {
        fn({}, 'stremio://v3-cinemeta.strem.io/manifest.json');
    }
    assert.strictEqual(dispatched.filter(e => e.type === 'streamsutra:stremio-deeplink').length, 0, 'Deep link before DOMContentLoaded must queue');
    for (const fn of (winListeners['DOMContentLoaded'] || [])) fn();
    await new Promise(r => setTimeout(r, 20));
    assert.ok(
        dispatched.some(e => e.type === 'streamsutra:stremio-deeplink' && e.detail === 'stremio://v3-cinemeta.strem.io/manifest.json'),
        'Queued deep link must flush after DOMContentLoaded'
    );

    const fireKey = (key) => {
        let prevented = false;
        for (const fn of (winListeners['keydown'] || [])) {
            fn({ key, ctrlKey: false, metaKey: false, altKey: false, preventDefault() { prevented = true; } });
        }
        return prevented;
    };

    dispatched.length = 0;
    fireKey(' ');
    fireKey('k');
    fireKey('ArrowLeft');
    fireKey('ArrowRight');
    fireKey('m');
    fireKey('a');
    fireKey('[');
    fireKey(']');
    fireKey('c');
    fireKey('/');
    fireKey('?');
    fireKey('PageDown'); // Ignored when not fullscreen & dock dismissed
    assert.ok(!dispatched.some(e => e.type === 'streamsutra:channel-next'), 'PageDown must not switch channels while dock is dismissed');

    isFullscreen = true;
    fireKey('PageUp');
    fireKey('PageDown');
    isFullscreen = false;

    const expectedEvents = [
        ['streamsutra:toggle-play', undefined],
        ['streamsutra:seek-delta', -10],
        ['streamsutra:seek-delta', 10],
        ['streamsutra:toggle-mute', undefined],
        ['streamsutra:cycle-aspect', undefined],
        ['streamsutra:speed-delta', -0.25],
        ['streamsutra:speed-delta', 0.25],
        ['streamsutra:open-audio-modal', undefined],
        ['streamsutra:focus-search', undefined],
        ['streamsutra:toggle-shortcuts', undefined],
        ['streamsutra:channel-prev', undefined],
        ['streamsutra:channel-next', undefined]
    ];
    for (const [evName, evDetail] of expectedEvents) {
        assert.ok(
            dispatched.some(e => e.type === evName && (evDetail === undefined || e.detail === evDetail)),
            `preload.js keydown must dispatch ${evName} (${evDetail})`
        );
        assert.ok(html.includes(evName), `index.html must listen for ${evName}`);
    }

    // Space on focused button must not hijack button activation
    dispatched.length = 0;
    activeEl = { tagName: 'BUTTON', isContentEditable: false, matches: (s) => s.includes('button'), closest: () => null };
    assert.strictEqual(fireKey(' '), false, 'Space on focused button must not be intercepted');
    assert.strictEqual(dispatched.length, 0);
});

test('D11. Gate 2 regression: EPG entity/1-byte gzip sniff, http_fetcher mid-stream socket destroy, WebTorrent locks & preload Escape routing', async () => {
    const vm = require('node:vm');
    const preloadSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
    const torrentSrc = fs.readFileSync(path.join(ROOT, 'desktop/torrent_streamer.js'), 'utf8');

    // 1A. desktop/epg_parser.js: out-of-range numeric XML entities must not throw RangeError
    const now = new Date();
    const fmt = (offsetSec) => {
        const d = new Date(now.getTime() + offsetSec * 1000);
        return d.getUTCFullYear() +
            String(d.getUTCMonth() + 1).padStart(2, '0') +
            String(d.getUTCDate()).padStart(2, '0') +
            String(d.getUTCHours()).padStart(2, '0') +
            String(d.getUTCMinutes()).padStart(2, '0') +
            String(d.getUTCSeconds()).padStart(2, '0') + ' +0000';
    };
    const entityXml = `<?xml version="1.0" encoding="UTF-8"?>
    <tv>
      <channel id="ent.ch"><display-name>Entity Channel</display-name></channel>
      <programme start="${fmt(-900)}" stop="${fmt(900)}" channel="ent.ch">
        <title>Show &#99999999; &#x110000; Live</title>
      </programme>
    </tv>`;

    const entSrv = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(entityXml);
    });
    await new Promise(r => entSrv.listen(0, '127.0.0.1', r));
    try {
        const entJson = await epgParser.parseXmltvFeedStreaming(
            `http://127.0.0.1:${entSrv.address().port}/guide.xml`,
            JSON.stringify({ tvgIds: ['ent.ch'], titles: [] })
        );
        const parsed = JSON.parse(entJson);
        assert.strictEqual(parsed.progCount, 1);
        assert.strictEqual(parsed.epg['ent.ch'][0].t, 'Show &#99999999; &#x110000; Live');
    } finally {
        await new Promise(r => entSrv.close(r));
    }

    // 1B. desktop/epg_parser.js: gzipped XMLTV without .gz extension or Content-Encoding, split after 1st byte (0x1f)
    const splitXml = `<?xml version="1.0" encoding="UTF-8"?>
    <tv>
      <channel id="gz1.ch"><display-name>Gzip Split Channel</display-name></channel>
      <programme start="${fmt(-900)}" stop="${fmt(900)}" channel="gz1.ch">
        <title>Sniffed Gzip Show</title>
      </programme>
    </tv>`;
    const gzPayload = zlib.gzipSync(Buffer.from(splitXml));
    const gzSrv = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.write(gzPayload.subarray(0, 1));
        setTimeout(() => {
            res.end(gzPayload.subarray(1));
        }, 15);
    });
    await new Promise(r => gzSrv.listen(0, '127.0.0.1', r));
    try {
        const gzJson = await epgParser.parseXmltvFeedStreaming(
            `http://127.0.0.1:${gzSrv.address().port}/feed`,
            JSON.stringify({ tvgIds: ['gz1.ch'], titles: [] })
        );
        const parsedGz = JSON.parse(gzJson);
        assert.strictEqual(parsedGz.progCount, 1);
        assert.strictEqual(parsedGz.epg['gz1.ch'][0].t, 'Sniffed Gzip Show');
    } finally {
        await new Promise(r => gzSrv.close(r));
    }

    // 2. desktop/http_fetcher.js: gzip response socket destroyed mid-stream resolves { ok: false } without unhandled error
    const partialGz = zlib.gzipSync(Buffer.from('A'.repeat(4096))).subarray(0, 18);
    const brokenSrv = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Encoding': 'gzip' });
        res.write(partialGz);
        setTimeout(() => {
            res.socket.destroy();
        }, 15);
    });
    await new Promise(r => brokenSrv.listen(0, '127.0.0.1', r));
    try {
        const brokenRes = await httpFetcher.fetchBuffer(`http://127.0.0.1:${brokenSrv.address().port}/broken`);
        assert.strictEqual(brokenRes.ok, false, 'Mid-stream destroyed gzip socket must resolve ok: false cleanly');
    } finally {
        await new Promise(r => brokenSrv.close(r));
    }

    // 3. desktop/torrent_streamer.js checks: clientInitPromise lock, streamRequestSeq cancellation, safeDestroyTorrent error listener
    assert.ok(
        torrentSrc.includes('let clientInitPromise = null;')
            && /if\s*\(!clientInitPromise\)\s*\{\s*clientInitPromise\s*=/.test(torrentSrc)
            && /finally\s*\{\s*clientInitPromise\s*=\s*null;\s*\}/.test(torrentSrc),
        'torrent_streamer.js must guard concurrent client initialization with clientInitPromise lock'
    );
    assert.ok(
        /const reqSeq = \+\+streamRequestSeq;\s*const \{ client, server \} = await getClient\(\);\s*if \(reqSeq !== streamRequestSeq\)/.test(torrentSrc),
        'torrent_streamer.js must check streamRequestSeq cancellation across await getClient()'
    );
    assert.ok(
        /function safeDestroyTorrent\(torrent\)[\s\S]*?torrent\.on\('error',\s*\(\) => \{\}\)[\s\S]*?torrent\.destroy\(/.test(torrentSrc),
        'safeDestroyTorrent must keep a no-op error listener attached before calling torrent.destroy()'
    );

    // 4. preload.js runtime vm test: Escape routing with active modal vs visible dock
    const winListeners = {};
    const dispatched = [];
    let hasModal = true;
    let dockDismissed = false;
    let modalRemoveCalls = 0;

    const escSandbox = {
        require: (id) => {
            if (id === 'electron') {
                return {
                    contextBridge: { exposeInMainWorld: () => {} },
                    ipcRenderer: {
                        send: () => {},
                        sendSync: () => '',
                        invoke: async () => null,
                        on: () => {}
                    }
                };
            }
            return require(id);
        },
        window: {
            innerWidth: 1280,
            innerHeight: 800,
            addEventListener(ev, fn) {
                if (!winListeners[ev]) winListeners[ev] = [];
                winListeners[ev].push(fn);
            }
        },
        document: {
            activeElement: { tagName: 'DIV', isContentEditable: false, matches: () => false, closest: () => null, blur: () => {} },
            fullscreenElement: null,
            body: {
                classList: { contains: () => false },
                addEventListener: () => {}
            },
            head: { appendChild: () => {} },
            createElement: () => ({ textContent: '' }),
            querySelector: (sel) => {
                if (sel.includes('modal-overlay.active') && hasModal) {
                    return { classList: { remove: () => { modalRemoveCalls++; } } };
                }
                return null;
            },
            getElementById: (id) => {
                if (id === 'playerStageHost') return { classList: { contains: (c) => c === 'is-dock-dismissed' && dockDismissed } };
                return null;
            },
            dispatchEvent(ev) {
                dispatched.push({ type: ev.type, detail: ev.detail });
            }
        },
        CustomEvent: class CustomEvent {
            constructor(type, init) {
                this.type = type;
                this.detail = init ? init.detail : undefined;
            }
        },
        setTimeout,
        console
    };
    vm.createContext(escSandbox);
    vm.runInContext(preloadSrc, escSandbox);
    for (const fn of (winListeners['DOMContentLoaded'] || [])) fn();

    const fireEscape = () => {
        for (const fn of (winListeners['keydown'] || [])) {
            fn({ key: 'Escape', ctrlKey: false, metaKey: false, altKey: false, preventDefault() {} });
        }
    };

    // Modal active -> dispatches streamsutra:handle-back without mutating modal classes
    dispatched.length = 0;
    hasModal = true;
    dockDismissed = false;
    fireEscape();
    assert.strictEqual(modalRemoveCalls, 0, 'Escape must not mutate modal classes directly');
    assert.ok(dispatched.some(e => e.type === 'streamsutra:handle-back'), 'Escape with active modal must dispatch streamsutra:handle-back');
    assert.ok(!dispatched.some(e => e.type === 'streamsutra:close-stream'), 'Escape with active modal must not close active stream');

    // No modal open & dock visible -> dispatches streamsutra:close-stream
    dispatched.length = 0;
    hasModal = false;
    dockDismissed = false;
    fireEscape();
    assert.ok(dispatched.some(e => e.type === 'streamsutra:close-stream'), 'Escape with visible dock and no modal must dispatch streamsutra:close-stream');
});

test('D12. Desktop http_fetcher blocks cloud metadata SSRF and external->loopback redirects', async () => {
    assert.strictEqual(httpFetcher.isAllowedHttpUrl('http://169.254.169.254/latest/meta-data/'), false);
    assert.strictEqual(httpFetcher.isAllowedHttpUrl('http://metadata.google.internal/computeMetadata/v1/'), false);
    assert.strictEqual(httpFetcher.isAllowedHttpUrl('http://192.168.1.50:8096/System/Info'), true, 'BYOC LAN servers stay allowed');

    const metaRes = await httpFetcher.fetchText('http://169.254.169.254/latest/meta-data/');
    assert.strictEqual(metaRes.status, 0);
    assert.strictEqual(metaRes.body, '');

    const blockedLocal = await httpFetcher.checkSafeDestination('127.0.0.1', false);
    assert.strictEqual(blockedLocal, false, 'External origin must never redirect to loopback');
    const allowedLocal = await httpFetcher.checkSafeDestination('127.0.0.1', true);
    assert.strictEqual(allowedLocal, true, 'Direct local TorrServe/companion requests remain allowed');
});
