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
