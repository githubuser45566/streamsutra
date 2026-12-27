/**
 * StreamSutra - Desktop Linux / Electron Main Process
 *
 * Unified Multi-Platform BYOC Hybrid Media Player Runtime:
 * - Serves shared web bundle from ./assets/ (with SHA-256 Desktop OTA overlay support)
 * - Full AndroidBridge parity: CORS-free HTTP/HTTPS fetcher, streaming XMLTV parser,
 *   system VLC spawner (with __ua/__ref header extraction), powerSaveBlocker, PiP, Fullscreen
 * - Built-in WebTorrent sequential HTTP streaming bridge for magnet playback on Linux
 * - Optional local BYOC JioTV Go companion daemon manager (when jiotv_go binary is present)
 */

'use strict';

const { app, BrowserWindow, ipcMain, shell, clipboard, screen, session, nativeTheme, powerSaveBlocker } = require('electron');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');
const { spawn, execFileSync } = require('node:child_process');

const httpFetcher = require('./desktop/http_fetcher');
const epgParser = require('./desktop/epg_parser');
const torrentStreamer = require('./desktop/torrent_streamer');
const DesktopOtaManager = require('./desktop/ota_updater');

// Force dark mode for OS widgets, GTK popup menus, and select dropdowns
if (nativeTheme) {
    nativeTheme.themeSource = 'dark';
}

// Autoplay, DNS over HTTPS, and site compatibility switches
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('enable-features', 'DnsOverHttps');
app.commandLine.appendSwitch('dns-over-https-mode', 'secure');
app.commandLine.appendSwitch('dns-over-https-templates', 'https://cloudflare-dns.com/dns-query');

let mainWindow = null;
let jioLoginWin = null;
let httpServer = null;
let serverPort = 0;
let isInPiP = false;
let normalBounds = null;
let lastNormalBounds = null;
let wasMaximized = false;
let lastFetchHttpStatus = 0;
let keepScreenOnId = null;
let otaManager = null;
let mainFrameLoaded = false;
let windowStateSaveTimer = null;

function extractStremioDeepLink(argv) {
    if (!Array.isArray(argv)) return '';
    for (const arg of argv) {
        if (typeof arg === 'string' && /^stremio:\/\//i.test(arg.trim())) {
            return arg.trim();
        }
    }
    return '';
}

let pendingDeepLink = extractStremioDeepLink(process.argv);

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
    app.quit();
}

// 1. Persistent File Logger with Rotation and Spam Filtering
const LOG_FILE = path.join(__dirname, 'streamsutra_debug.log');

let lastLogMessage = '';
let lastLogSource = '';
let repeatCount = 0;
let lastLogTime = 0;

function checkLogRotation() {
    try {
        if (fs.existsSync(LOG_FILE)) {
            const stats = fs.statSync(LOG_FILE);
            if (stats.size > 5 * 1024 * 1024) {
                const backup = LOG_FILE + '.1';
                try { fs.unlinkSync(backup); } catch (e) {}
                fs.renameSync(LOG_FILE, backup);
                fs.writeFileSync(LOG_FILE, `=== Log rotated: ${new Date().toISOString()} ===\n`, 'utf8');
            }
        }
    } catch (e) {}
}

function shouldFilterLog(source, msg) {
    if (!msg) return true;
    const str = String(msg);
    const lower = str.toLowerCase();
    if (
        str.includes('%c') ||
        str.includes('font-size:0') ||
        str.includes('color:transparent') ||
        str.includes('console.groupEnd') ||
        str.includes('[object HTML') ||
        str.includes('[object Object]') ||
        str.startsWith('[object ') ||
        lower.includes('yandex') ||
        lower.includes('mc.yandex.ru') ||
        lower.includes('preloaded using link preload') ||
        lower.includes('turnstile widget seem to have hung') ||
        lower.includes('unrecognized feature:') ||
        lower.includes('allow attribute will take precedence') ||
        lower.includes('ots parsing error') ||
        lower.includes('err_blocked_by_client') ||
        lower.includes('err_name_not_resolved') ||
        lower.includes('favicon.ico')
    ) {
        return true;
    }
    return false;
}

function redactLogSecrets(raw) {
    if (!raw) return '';
    return String(raw)
        .replace(/([?&](?:X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token|__hdrs|token|access_token|refresh_token|api_key|apikey|password|passwd|secret|sig)=)[^&\s"']+/gi, '$1[REDACTED]')
        .replace(/(\bAuthorization\b\s*[:=]\s*(?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
        .replace(/(\bBearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, '$1[REDACTED]');
}

function writeLog(source, msg) {
    if (!msg) return;
    const rawMsg = typeof msg === 'string' ? msg.trim() : String(msg);
    const cleanMsg = redactLogSecrets(rawMsg);
    if (!cleanMsg || shouldFilterLog(source, cleanMsg)) return;

    const now = Date.now();
    if (source === lastLogSource && cleanMsg === lastLogMessage && (now - lastLogTime < 4000)) {
        repeatCount++;
        if (repeatCount === 1) {
            try { fs.appendFileSync(LOG_FILE, '    [... previous message repeated ...]\n', 'utf8'); } catch (e) {}
        }
        return;
    }

    lastLogSource = source;
    lastLogMessage = cleanMsg;
    repeatCount = 0;
    lastLogTime = now;

    checkLogRotation();

    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const line = `[${timestamp}] [${source}] ${cleanMsg}\n`;
    try { fs.appendFileSync(LOG_FILE, line, 'utf8'); } catch (e) {}
    process.stdout.write(line);
}

try {
    fs.appendFileSync(LOG_FILE, `\n=== StreamSutra Linux Session Started: ${new Date().toISOString()} ===\n`, 'utf8');
} catch (e) {}

process.on('uncaughtException', (err) => {
    const msg = err && (err.stack || err.message) ? (err.stack || err.message) : String(err);
    writeLog('UncaughtException', msg);
});

process.on('unhandledRejection', (reason) => {
    const msg = reason && (reason.stack || reason.message) ? (reason.stack || reason.message) : String(reason);
    writeLog('UnhandledRejection', msg);
});

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.m3u': 'audio/x-mpegurl; charset=utf-8',
    '.m3u8': 'application/vnd.apple.mpegurl; charset=utf-8',
    '.mp4': 'video/mp4',
    '.mkv': 'video/x-matroska',
    '.webm': 'video/webm',
    '.ts': 'video/mp2t',
    '.mpd': 'application/dash+xml; charset=utf-8',
    '.m4s': 'video/iso.segment',
    '.vtt': 'text/vtt; charset=utf-8',
    '.srt': 'text/plain; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.dat': 'application/octet-stream',
    '.txt': 'text/plain; charset=utf-8'
};

const ASSETS_DIR = path.join(__dirname, 'assets');
let APP_SESSION = null;

function readVersionMeta() {
    let versionName = '1.5.6';
    let versionCode = 11;
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
        if (pkg && pkg.version) versionName = pkg.version;
    } catch (e) {}
    try {
        const manifestXml = fs.readFileSync(path.join(__dirname, 'AndroidManifest.xml'), 'utf8');
        const m = manifestXml.match(/android:versionCode="(\d+)"/);
        if (m) versionCode = parseInt(m[1], 10) || versionCode;
    } catch (e) {}
    return { versionName, versionCode };
}

function detectVlcBinary() {
    const candidates = ['/usr/bin/vlc', '/usr/local/bin/vlc', '/snap/bin/vlc'];
    for (const c of candidates) {
        if (fs.existsSync(c)) return c;
    }
    try {
        const out = execFileSync('which', ['vlc'], { encoding: 'utf8', timeout: 1500 }).trim();
        if (out && fs.existsSync(out)) return out;
    } catch (e) {}
    return null;
}

const VLC_BIN = detectVlcBinary();

function isTrustedAppEvent(event) {
    try {
        const frame = event.senderFrame;
        const expectedOrigin = `http://127.0.0.1:${serverPort}`;
        return Boolean(
            mainWindow &&
            event.sender === mainWindow.webContents &&
            frame === event.sender.mainFrame &&
            new URL(frame.url).origin === expectedOrigin
        );
    } catch (e) {
        return false;
    }
}

function registerAppIpc() {
    return {
        on(channel, handler) {
            ipcMain.on(channel, (event, ...args) => {
                if (isTrustedAppEvent(event)) handler(event, ...args);
            });
        },
        handle(channel, handler) {
            ipcMain.handle(channel, (event, ...args) => {
                if (!isTrustedAppEvent(event)) throw new Error('Untrusted IPC sender');
                return handler(event, ...args);
            });
        }
    };
}

function parseStreamUrlAndHeaders(rawUrl) {
    let cleanUrl = String(rawUrl || '').trim();
    let userAgent = '';
    let referer = '';
    try {
        const u = new URL(cleanUrl);
        if (u.searchParams.has('__ua')) {
            userAgent = u.searchParams.get('__ua') || '';
            u.searchParams.delete('__ua');
        }
        if (u.searchParams.has('__ref')) {
            referer = u.searchParams.get('__ref') || '';
            u.searchParams.delete('__ref');
        }
        if (u.searchParams.has('__hdrs')) {
            try {
                const hdrs = JSON.parse(u.searchParams.get('__hdrs') || '{}');
                if (!userAgent && (hdrs['User-Agent'] || hdrs['user-agent'])) {
                    userAgent = hdrs['User-Agent'] || hdrs['user-agent'];
                }
                if (!referer && (hdrs['Referer'] || hdrs['referer'])) {
                    referer = hdrs['Referer'] || hdrs['referer'];
                }
            } catch (e) {}
            u.searchParams.delete('__hdrs');
        }
        u.searchParams.delete('__proxy');
        cleanUrl = u.toString();
    } catch (e) {
        cleanUrl = cleanUrl
            .replace(/([?&])__(ua|ref|proxy|hdrs)=[^&]*&?/g, '$1')
            .replace(/[?&]+$/, '');
    }
    return { cleanUrl, userAgent, referer };
}

function launchVlc(rawUrl, title) {
    const { cleanUrl, userAgent, referer } = parseStreamUrlAndHeaders(rawUrl);
    const args = [];
    if (title) args.push(`--meta-title=${title}`);
    if (userAgent) args.push(`--http-user-agent=${userAgent}`);
    if (referer) args.push(`--http-referrer=${referer}`);
    args.push(cleanUrl);

    const vlcCmd = VLC_BIN || 'vlc';
    try {
        const child = spawn(vlcCmd, args, { detached: true, stdio: 'ignore' });
        child.once('error', (err) => {
            writeLog('VLC-Error', err.message);
            if (/^https?:/i.test(cleanUrl)) shell.openExternal(cleanUrl).catch(() => {});
        });
        child.unref();
    } catch (err) {
        writeLog('VLC-Error', err.message);
        if (/^https?:/i.test(cleanUrl)) shell.openExternal(cleanUrl).catch(() => {});
    }
}

/**
 * 2. Start local embedded HTTP server serving ./assets (with active OTA overlay)
 */
function startLocalServer() {
    return new Promise((resolve, reject) => {
        httpServer = http.createServer((req, res) => {
            const appOrigin = `http://127.0.0.1:${serverPort}`;
            if (serverPort && req.headers.host !== `127.0.0.1:${serverPort}`) {
                res.writeHead(403, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' });
                res.end('Forbidden');
                return;
            }
            if (req.headers.origin === appOrigin) {
                res.setHeader('Access-Control-Allow-Origin', appOrigin);
                res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
                res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
                res.setHeader('Vary', 'Origin');
            }
            if (req.method === 'OPTIONS') {
                res.writeHead(req.headers.origin === appOrigin ? 204 : 403);
                return res.end();
            }

            if (!['GET', 'HEAD'].includes(req.method)) {
                res.writeHead(405, { 'Allow': 'GET, HEAD' });
                res.end();
                return;
            }

            let reqPath;
            try {
                reqPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
                if (reqPath === '/' || reqPath === '') reqPath = '/index.html';
            } catch (e) {
                res.writeHead(400);
                res.end('Bad request');
                return;
            }

            const filePath = otaManager
                ? otaManager.resolveAssetFile(reqPath)
                : path.resolve(ASSETS_DIR, `.${reqPath}`);

            if (!otaManager) {
                const assetRoot = path.resolve(ASSETS_DIR);
                if (!filePath || !filePath.startsWith(assetRoot + path.sep)) {
                    res.writeHead(403, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' });
                    res.end('Forbidden');
                    return;
                }
            }

            if (!filePath) {
                res.writeHead(403);
                res.end('Forbidden');
                return;
            }

            fs.stat(filePath, (err, stats) => {
                if (err || !stats.isFile()) {
                    res.writeHead(404, { 'Content-Type': 'text/plain' });
                    res.end('File not found');
                    return;
                }

                const ext = path.extname(filePath).toLowerCase();
                const contentType = MIME_TYPES[ext] || 'application/octet-stream';
                const etag = `W/"${stats.size.toString(16)}-${Math.trunc(stats.mtimeMs).toString(16)}"`;
                const cleanRel = reqPath.replace(/^\/+/, '');
                const isImmutableVendor = (cleanRel === 'hls.min.js' || cleanRel === 'artplayer.js');
                const isOtaServed = Boolean(otaManager && otaManager.otaActive && otaManager.activePaths && otaManager.activePaths.has(cleanRel));
                const cacheControl = (isImmutableVendor && !isOtaServed)
                    ? 'public, max-age=3600'
                    : 'no-cache';
                const responseHeaders = {
                    'Content-Type': contentType,
                    'X-Content-Type-Options': 'nosniff',
                    'Referrer-Policy': 'no-referrer',
                    'Cache-Control': cacheControl,
                    'ETag': etag,
                    'Last-Modified': stats.mtime.toUTCString()
                };
                if (req.headers['if-none-match'] === etag) {
                    res.writeHead(304, responseHeaders);
                    return res.end();
                }
                res.writeHead(200, responseHeaders);
                if (req.method === 'HEAD') return res.end();
                fs.createReadStream(filePath).on('error', () => {
                    if (!res.headersSent) res.writeHead(500);
                    res.end();
                }).pipe(res);
            });
        });

        const PREFERRED_PORTS = [47821, 47822, 47823, 0];
        let portIdx = 0;

        function tryListen() {
            const targetPort = PREFERRED_PORTS[portIdx++];
            const onErr = (err) => {
                if (err && err.code === 'EADDRINUSE' && portIdx < PREFERRED_PORTS.length) {
                    writeLog('Server', `Port ${targetPort} busy, trying fallback...`);
                    tryListen();
                    return;
                }
                writeLog('Server-Error', err.message);
                reject(err);
            };
            httpServer.once('error', onErr);
            httpServer.listen(targetPort, '127.0.0.1', () => {
                httpServer.removeListener('error', onErr);
                httpServer.on('error', (err) => {
                    writeLog('Server-Error', err.message);
                });
                serverPort = httpServer.address().port;
                writeLog('Server', `Embedded server running on http://127.0.0.1:${serverPort}`);
                resolve(serverPort);
            });
        }

        tryListen();
    });
}

function getWindowStatePath() {
    return path.join(app.getPath('userData'), 'window-state.json');
}

function clampBoundsToWorkArea(rawBounds) {
    const fallbackWidth = 1280;
    const fallbackHeight = 820;
    const width = Number.isFinite(rawBounds.width) ? Math.max(400, Math.round(rawBounds.width)) : fallbackWidth;
    const height = Number.isFinite(rawBounds.height) ? Math.max(300, Math.round(rawBounds.height)) : fallbackHeight;
    const hasPos = Number.isFinite(rawBounds.x) && Number.isFinite(rawBounds.y);

    let display;
    try {
        display = hasPos
            ? screen.getDisplayMatching({ x: Math.round(rawBounds.x), y: Math.round(rawBounds.y), width, height })
            : screen.getPrimaryDisplay();
    } catch (e) {
        display = null;
    }
    const workArea = (display && display.workArea) || { x: 0, y: 0, width: 1920, height: 1080 };
    const clampedWidth = Math.max(400, Math.min(width, workArea.width));
    const clampedHeight = Math.max(300, Math.min(height, workArea.height));

    const result = {
        width: clampedWidth,
        height: clampedHeight,
        isMaximized: Boolean(rawBounds.isMaximized)
    };
    if (hasPos) {
        const maxX = workArea.x + Math.max(0, workArea.width - clampedWidth);
        const maxY = workArea.y + Math.max(0, workArea.height - clampedHeight);
        result.x = Math.min(Math.max(Math.round(rawBounds.x), workArea.x), maxX);
        result.y = Math.min(Math.max(Math.round(rawBounds.y), workArea.y), maxY);
    }
    return result;
}

function loadWindowState() {
    try {
        const statePath = getWindowStatePath();
        if (fs.existsSync(statePath)) {
            const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                return clampBoundsToWorkArea(parsed);
            }
        }
    } catch (e) {}
    return clampBoundsToWorkArea({ width: 1280, height: 820, isMaximized: false });
}

function persistWindowStateNow() {
    if (windowStateSaveTimer) {
        clearTimeout(windowStateSaveTimer);
        windowStateSaveTimer = null;
    }
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
        let payload = null;
        if (!isInPiP && !mainWindow.isFullScreen() && !mainWindow.isMaximized()) {
            const bounds = mainWindow.getBounds();
            lastNormalBounds = bounds;
            payload = {
                x: bounds.x,
                y: bounds.y,
                width: bounds.width,
                height: bounds.height,
                isMaximized: false
            };
        } else if (isInPiP) {
            const saved = normalBounds || lastNormalBounds;
            if (saved) {
                payload = {
                    x: saved.x,
                    y: saved.y,
                    width: saved.width,
                    height: saved.height,
                    isMaximized: Boolean(wasMaximized)
                };
            }
        } else if (mainWindow.isMaximized()) {
            const base = lastNormalBounds || { width: 1280, height: 820 };
            payload = {
                ...(Number.isFinite(base.x) && Number.isFinite(base.y) ? { x: base.x, y: base.y } : {}),
                width: base.width,
                height: base.height,
                isMaximized: true
            };
        }
        if (payload) {
            fs.mkdirSync(app.getPath('userData'), { recursive: true });
            fs.writeFileSync(getWindowStatePath(), JSON.stringify(payload, null, 2), 'utf8');
        }
    } catch (e) {}
}

function scheduleWindowStateSave() {
    if (windowStateSaveTimer) clearTimeout(windowStateSaveTimer);
    windowStateSaveTimer = setTimeout(() => {
        windowStateSaveTimer = null;
        persistWindowStateNow();
    }, 300);
}

/**
 * 3. Create the main application window
 */
function createWindow() {
    const iconPath = path.join(ASSETS_DIR, 'icon.png');
    const winState = loadWindowState();
    mainFrameLoaded = false;
    let loadFailRetries = 0;
    let loadRetryTimer = null;

    const browserOpts = {
        width: winState.width,
        height: winState.height,
        minWidth: 400,
        minHeight: 300,
        title: 'StreamSutra',
        icon: fs.existsSync(iconPath) ? iconPath : undefined,
        backgroundColor: '#0a0b10',
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            session: APP_SESSION,
            webSecurity: true,
            allowRunningInsecureContent: false,
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            backgroundThrottling: false,
            webviewTag: false,
            devTools: !app.isPackaged
        }
    };
    if (Number.isFinite(winState.x) && Number.isFinite(winState.y)) {
        browserOpts.x = winState.x;
        browserOpts.y = winState.y;
    }

    mainWindow = new BrowserWindow(browserOpts);
    lastNormalBounds = {
        ...(Number.isFinite(winState.x) && Number.isFinite(winState.y) ? { x: winState.x, y: winState.y } : {}),
        width: winState.width,
        height: winState.height
    };
    if (winState.isMaximized) {
        mainWindow.maximize();
    }

    mainWindow.on('resize', () => {
        if (!isInPiP && !mainWindow.isFullScreen() && !mainWindow.isMaximized()) {
            lastNormalBounds = mainWindow.getBounds();
        }
        scheduleWindowStateSave();
    });
    mainWindow.on('move', () => {
        if (!isInPiP && !mainWindow.isFullScreen() && !mainWindow.isMaximized()) {
            lastNormalBounds = mainWindow.getBounds();
        }
        scheduleWindowStateSave();
    });
    mainWindow.on('maximize', () => scheduleWindowStateSave());
    mainWindow.on('unmaximize', () => scheduleWindowStateSave());
    mainWindow.on('close', () => persistWindowStateNow());

    mainWindow.webContents.on('console-message', (event, ...args) => {
        let msg = '';
        let src = '';
        if (event && typeof event === 'object' && event.message !== undefined) {
            msg = event.message;
            src = event.sourceId || '';
        } else if (typeof args[1] === 'string') {
            msg = args[1];
            src = args[3] || '';
        } else if (typeof args[0] === 'string') {
            msg = args[0];
        }

        const localOrigin = `http://127.0.0.1:${serverPort}`;
        if (src && !src.startsWith(localOrigin)) return;
        if (msg) writeLog('Renderer', msg);
    });

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        writeLog('Security', `Blocked popup window: ${url}`);
        return { action: 'deny' };
    });

    mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
        try {
            const parsed = new URL(navigationUrl);
            const localOrigin = `http://127.0.0.1:${serverPort}`;
            if (parsed.origin !== localOrigin) {
                event.preventDefault();
                writeLog('Security', `Blocked top-level navigation to: ${navigationUrl}`);
            }
        } catch (e) {
            event.preventDefault();
        }
    });

    mainWindow.webContents.on('render-process-gone', (event, details) => {
        writeLog('Crash', `Renderer process gone: reason=${details.reason}, exitCode=${details.exitCode}`);
        if (details.reason !== 'clean-exit') {
            setTimeout(() => {
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.loadURL(`http://127.0.0.1:${serverPort}/index.html`);
                }
            }, 300);
        }
    });

    mainWindow.on('unresponsive', () => {
        writeLog('Window', 'Window became unresponsive, reloading...');
        mainWindow.reload();
    });

    const CHROME_UA = httpFetcher.DEFAULT_UA;
    mainWindow.webContents.setUserAgent(CHROME_UA);

    const AD_HOST_PATTERNS = [
        'interlinecustomroofingllc.com',
        'attirecideryeah.com',
        'insolubledoomedbenignity.com',
        'cacklegrievingtank.com',
        'vibconnect.in',
        'webls.net',
        'ardance.org',
        'digital-network-hub.com',
        'vinnyvower.cfd',
        'umbrose.luskunbendbotch.cfd',
        'luskunbendbotch.cfd',
        'mc.yandex.ru',
        'intellipopup.com',
        'popads.net',
        'propellerads.com',
        'exosrv.com',
        'adtrue.com',
        'trafficjunky.net'
    ];

    APP_SESSION.webRequest.onBeforeRequest((details, callback) => {
        try {
            if (details.url) {
                const host = new URL(details.url).hostname.toLowerCase();
                for (const ad of AD_HOST_PATTERNS) {
                    if (host === ad || host.endsWith('.' + ad)) {
                        return callback({ cancel: true });
                    }
                }
            }
        } catch (e) {}
        callback({ cancel: false });
    });

    const requestDetailsMap = new Map();

    APP_SESSION.webRequest.onBeforeSendHeaders((details, callback) => {
        const reqHeaders = Object.assign({}, details.requestHeaders);
        reqHeaders['User-Agent'] = reqHeaders['User-Agent'] || CHROME_UA;

        // Forward StreamSutra __ua / __ref / __hdrs proxy hints on direct Electron media/XHR requests
        try {
            const parsedUrl = new URL(details.url);
            if (parsedUrl.searchParams.has('__ua')) {
                reqHeaders['User-Agent'] = parsedUrl.searchParams.get('__ua') || reqHeaders['User-Agent'];
            }
            if (parsedUrl.searchParams.has('__ref')) {
                reqHeaders['Referer'] = parsedUrl.searchParams.get('__ref') || '';
            }
            if (parsedUrl.searchParams.has('__hdrs')) {
                const extra = JSON.parse(parsedUrl.searchParams.get('__hdrs') || '{}');
                for (const [k, v] of Object.entries(extra)) {
                    if (k && v != null) reqHeaders[k] = String(v);
                }
            }
        } catch (e) {}

        requestDetailsMap.set(details.id, {
            origin: reqHeaders['Origin'] || reqHeaders['origin'],
            requestedHeaders: reqHeaders['Access-Control-Request-Headers'] || reqHeaders['access-control-request-headers'] || '',
            method: details.method,
            initiator: details.initiator || ''
        });
        if (requestDetailsMap.size > 3000) requestDetailsMap.clear();
        callback({ requestHeaders: reqHeaders });
    });

    APP_SESSION.webRequest.onHeadersReceived((details, callback) => {
        const needsMediaCors = ['media', 'xhr', 'xmlhttprequest', 'fetch'].includes(details.resourceType);
        const isEmbedFrame = details.resourceType === 'subFrame';
        const reqInfo = requestDetailsMap.get(details.id);
        const allowedOrigins = new Set([`http://127.0.0.1:${serverPort}`, `http://${JIOTV_HOST}:${JIOTV_PORT}`]);
        const requestOrigins = [];
        for (const value of reqInfo ? [reqInfo.origin, reqInfo.initiator] : []) {
            if (!value) continue;
            try { requestOrigins.push(new URL(value).origin); } catch (e) { requestOrigins.push(''); }
        }
        const trustedInitiator = requestOrigins.length > 0 && requestOrigins.every(origin => allowedOrigins.has(origin));
        if ((!needsMediaCors && !isEmbedFrame) || !trustedInitiator) {
            requestDetailsMap.delete(details.id);
            return callback({ responseHeaders: details.responseHeaders });
        }

        const responseHeaders = {};
        requestDetailsMap.delete(details.id);

        for (const key of Object.keys(details.responseHeaders || {})) {
            const lower = key.toLowerCase();
            if (
                (isEmbedFrame && (
                    lower === 'x-frame-options' ||
                    lower === 'frame-options' ||
                    lower === 'content-security-policy' ||
                    lower === 'content-security-policy-report-only'
                )) ||
                (needsMediaCors && (
                    lower === 'access-control-allow-origin' ||
                    lower === 'access-control-allow-headers' ||
                    lower === 'access-control-allow-methods' ||
                    lower === 'access-control-allow-credentials' ||
                    lower === 'access-control-max-age' ||
                    lower === 'access-control-expose-headers'
                ))
            ) {
                continue;
            }
            responseHeaders[key] = details.responseHeaders[key];
        }

        if (isEmbedFrame) return callback({ responseHeaders });

        const allowedOrigin = requestOrigins[0];
        responseHeaders['Access-Control-Allow-Origin'] = [allowedOrigin];
        responseHeaders['Access-Control-Allow-Credentials'] = ['true'];
        responseHeaders['Access-Control-Allow-Methods'] = ['GET, HEAD, OPTIONS'];

        let allowHeaders = 'Content-Type, Authorization, X-Requested-With, Accept, Origin, User-Agent, Range, Cache-Control, Pragma, If-Modified-Since, If-None-Match';
        if (reqInfo && reqInfo.requestedHeaders) {
            allowHeaders += ', ' + reqInfo.requestedHeaders;
        }
        responseHeaders['Access-Control-Allow-Headers'] = [allowHeaders];
        responseHeaders['Access-Control-Expose-Headers'] = ['Content-Length, Content-Range, Accept-Ranges, *'];
        responseHeaders['Access-Control-Max-Age'] = ['86400'];
        callback({ responseHeaders });
    });

    const appUrl = `http://127.0.0.1:${serverPort}/index.html`;

    mainWindow.webContents.on('did-finish-load', () => {
        mainFrameLoaded = true;
        loadFailRetries = 0;
        if (loadRetryTimer) {
            clearTimeout(loadRetryTimer);
            loadRetryTimer = null;
        }
        if (pendingDeepLink && mainWindow && !mainWindow.isDestroyed()) {
            const uri = pendingDeepLink;
            pendingDeepLink = '';
            mainWindow.webContents.send('app:stremio-deep-link', uri);
        }
    });

    mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!isMainFrame || errorCode === -3) return;
        writeLog('Load-Error', `Main frame failed to load (${errorCode}: ${errorDescription}) url=${validatedURL || appUrl}`);
        if (loadFailRetries >= 3 || !mainWindow || mainWindow.isDestroyed()) return;
        const delayMs = 400 * Math.pow(2, loadFailRetries);
        loadFailRetries++;
        if (loadRetryTimer) clearTimeout(loadRetryTimer);
        loadRetryTimer = setTimeout(() => {
            loadRetryTimer = null;
            if (mainWindow && !mainWindow.isDestroyed()) {
                writeLog('Load-Recovery', `Retrying load (attempt ${loadFailRetries}/3)...`);
                mainWindow.loadURL(appUrl);
            }
        }, delayMs);
    });

    writeLog('App', `Loading ${appUrl}`);
    mainWindow.loadURL(appUrl);

    mainWindow.on('enter-full-screen', () => {
        writeLog('Window', 'Entered fullscreen');
        mainWindow.webContents.executeJavaScript(
            'if (typeof window.onEnterFullscreenFromAndroid === "function") window.onEnterFullscreenFromAndroid();'
        ).catch(() => {});
    });

    mainWindow.on('leave-full-screen', () => {
        writeLog('Window', 'Exited fullscreen');
        mainWindow.webContents.executeJavaScript(
            'if (typeof window.onExitFullscreenFromAndroid === "function") window.onExitFullscreenFromAndroid();'
        ).catch(() => {});
    });

    mainWindow.on('closed', () => {
        if (loadRetryTimer) {
            clearTimeout(loadRetryTimer);
            loadRetryTimer = null;
        }
        mainFrameLoaded = false;
        mainWindow = null;
    });
}

function sendToastToRenderer(msg) {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('app:show-toast', String(msg));
    }
}

/**
 * 4. Setup IPC Communication (Full AndroidBridge Parity + Desktop Extensions)
 */
function setupIPC() {
    const appIpc = registerAppIpc();

    // App Meta & OTA
    appIpc.on('app:get-app-meta-sync', (event) => {
        const hasJioTv = Boolean(getJioTvBinaryPath());
        event.returnValue = otaManager.getAppMetaJson({
            hasVlc: Boolean(VLC_BIN),
            hasJioTv
        });
    });

    appIpc.on('app:ota-mark-healthy', () => {
        otaManager.markHealthy();
    });

    appIpc.on('app:ota-check-install', (_event, manifestUrl) => {
        otaManager.checkAndInstall(manifestUrl, (state, payload) => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            const safeState = String(state || 'error').replace(/[^a-z_]/gi, '');
            const jsonStr = JSON.stringify(payload || {});
            mainWindow.webContents.executeJavaScript(
                `if (typeof window.onOtaUpdateProgress === "function") window.onOtaUpdateProgress('${safeState}', ${jsonStr});`
            ).catch(() => {});
        });
    });

    appIpc.on('app:ota-apply-reload', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            writeLog('OTA', `Reloading window to apply instant OTA v${otaManager.activeWebVersion} (build ${otaManager.activeWebBuild})`);
            mainWindow.webContents.reloadIgnoringCache();
        }
    });

    appIpc.on('app:ota-rollback', () => {
        otaManager.rollback();
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.reloadIgnoringCache();
        }
    });

    // CORS-free Synchronous Fetch (mirrors Android WebAppInterface.fetchUrl*)
    appIpc.on('app:fetch-url-sync', async (event, payload = {}) => {
        const { url, userAgent, referer, extraHeadersJson } = payload || {};
        lastFetchHttpStatus = 0;
        try {
            const res = await httpFetcher.fetchText(url, userAgent, referer, extraHeadersJson);
            lastFetchHttpStatus = res.status || 0;
            if (!res.body && res.error) {
                writeLog('Bridge-Fetch', `Fetch ${url} -> status=${lastFetchHttpStatus} err=${res.error}`);
            }
            event.returnValue = res.body || '';
        } catch (err) {
            lastFetchHttpStatus = 0;
            event.returnValue = '';
        }
    });

    appIpc.on('app:get-last-fetch-status-sync', (event) => {
        event.returnValue = lastFetchHttpStatus;
    });

    // CORS-free Asynchronous Fetch (non-blocking Electron IPC)
    appIpc.handle('app:fetch-url-async', async (_event, payload = {}) => {
        const { url, userAgent, referer, extraHeadersJson, timeoutMs } = payload || {};
        try {
            const res = await httpFetcher.fetchText(url, userAgent, referer, extraHeadersJson, timeoutMs);
            const status = res.status || 0;
            if (!res.body && res.error) {
                writeLog('Bridge-Fetch-Async', `Fetch ${url} -> status=${status} err=${res.error}`);
            }
            return { status, body: res.body || '' };
        } catch (err) {
            return { status: 0, body: '' };
        }
    });

    // Streaming XMLTV EPG Parser (mirrors EpgParser.java)
    appIpc.on('app:parse-xmltv-sync', async (event, payload = {}) => {
        const { url, filterJson } = payload || {};
        try {
            const resultJson = await epgParser.parseXmltvFeedStreaming(url, filterJson);
            event.returnValue = resultJson || '';
        } catch (err) {
            writeLog('EPG', `Desktop XMLTV parse error: ${err.message}`);
            event.returnValue = '';
        }
    });

    appIpc.handle('app:parse-xmltv-async', async (_event, payload = {}) => {
        const { url, filterJson } = payload || {};
        try {
            const resultJson = await epgParser.parseXmltvFeedStreaming(url, filterJson);
            return { status: resultJson ? 200 : 0, body: resultJson || '' };
        } catch (err) {
            writeLog('EPG', `Desktop XMLTV async parse error: ${err.message}`);
            return { status: 0, body: '' };
        }
    });

    // Package / Tool Checks
    appIpc.on('app:is-package-installed-sync', (event, pkgName) => {
        const name = String(pkgName || '').toLowerCase();
        if (name.includes('vlc')) {
            event.returnValue = Boolean(VLC_BIN);
            return;
        }
        event.returnValue = false;
    });

    // Keep Screen On via Electron powerSaveBlocker
    appIpc.on('app:set-keep-screen-on', (_event, active) => {
        try {
            if (active && keepScreenOnId === null) {
                keepScreenOnId = powerSaveBlocker.start('prevent-display-sleep');
            } else if (!active && keepScreenOnId !== null) {
                if (powerSaveBlocker.isStarted(keepScreenOnId)) {
                    powerSaveBlocker.stop(keepScreenOnId);
                }
                keepScreenOnId = null;
            }
        } catch (e) {}
    });

    // Logging IPC
    appIpc.on('app:log', (_event, msg) => {
        writeLog('Bridge', msg);
    });

    appIpc.handle('app:get-logs', async () => {
        try {
            if (fs.existsSync(LOG_FILE)) return fs.readFileSync(LOG_FILE, 'utf8');
        } catch (e) {}
        return '--- No logs recorded yet ---';
    });

    appIpc.on('app:get-logs-sync', (event) => {
        try {
            if (fs.existsSync(LOG_FILE)) {
                event.returnValue = fs.readFileSync(LOG_FILE, 'utf8');
                return;
            }
        } catch (e) {}
        event.returnValue = '--- No log file yet ---';
    });

    appIpc.handle('app:clear-logs', async () => {
        try {
            fs.writeFileSync(LOG_FILE, `=== Logs cleared by user: ${new Date().toISOString()} ===\n`, 'utf8');
        } catch (e) {}
        return true;
    });

    // Fullscreen
    appIpc.on('app:enter-fullscreen', () => {
        if (mainWindow && !mainWindow.isFullScreen()) mainWindow.setFullScreen(true);
    });

    appIpc.on('app:exit-fullscreen', () => {
        if (mainWindow && mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
    });

    appIpc.on('app:toggle-fullscreen', () => {
        if (mainWindow) mainWindow.setFullScreen(!mainWindow.isFullScreen());
    });

    // Picture-in-Picture (Desktop Mini Player mode)
    appIpc.on('app:toggle-pip', () => {
        if (!mainWindow) return;

        if (!isInPiP) {
            normalBounds = mainWindow.getBounds();
            wasMaximized = mainWindow.isMaximized();
            if (wasMaximized) mainWindow.unmaximize();

            const currentDisplay = screen.getDisplayMatching(mainWindow.getBounds());
            const pipWidth = 480;
            const pipHeight = 270;
            const padding = 24;
            const pipX = currentDisplay.workArea.x + currentDisplay.workArea.width - pipWidth - padding;
            const pipY = currentDisplay.workArea.y + currentDisplay.workArea.height - pipHeight - padding;

            mainWindow.setAlwaysOnTop(true, 'screen-saver');
            mainWindow.setBounds({ x: pipX, y: pipY, width: pipWidth, height: pipHeight });
            isInPiP = true;
            writeLog('PiP', 'Entered mini-player mode');
            mainWindow.webContents.send('app:pip-state-changed', true);
        } else {
            mainWindow.setAlwaysOnTop(false);
            if (normalBounds) {
                mainWindow.setBounds(normalBounds);
            } else {
                mainWindow.setSize(1280, 820);
                mainWindow.center();
            }
            if (wasMaximized) mainWindow.maximize();
            isInPiP = false;
            writeLog('PiP', 'Exited mini-player mode');
            mainWindow.webContents.send('app:pip-state-changed', false);
        }
    });

    // VLC & External Player Integration (with WebTorrent magnet bridge + double-spawn debounce)
    let lastVlcLaunchUrl = '';
    let lastVlcLaunchAt = 0;
    appIpc.on('app:open-in-vlc', async (_event, payload = {}) => {
        const { url, title } = payload || {};
        if (!url || typeof url !== 'string' || url.length > 8192 || !/^(https?:|magnet:)/i.test(url)) return;
        const now = Date.now();
        if (url === lastVlcLaunchUrl && (now - lastVlcLaunchAt) < 1500) {
            return;
        }
        lastVlcLaunchUrl = url;
        lastVlcLaunchAt = now;

        if (url.startsWith('magnet:')) {
            clipboard.writeText(url);
            writeLog('VLC-Magnet', `Streaming torrent "${title || 'Torrent'}" to VLC via WebTorrent...`);
            sendToastToRenderer(`⚡ Connecting to torrent swarm for ${title || 'video'}... VLC will open once buffered.`);

            try {
                const streamInfo = await torrentStreamer.startTorrentStream(url);
                writeLog('VLC-WebTorrent', `Swarm connected (${streamInfo.numPeers} peers). Launching VLC for: ${streamInfo.streamUrl}`);
                sendToastToRenderer(`🎬 VLC launched! Streaming ${streamInfo.fileName || 'video'} (${streamInfo.numPeers} peers)`);
                launchVlc(streamInfo.streamUrl, title || streamInfo.fileName);
            } catch (err) {
                writeLog('VLC-WebTorrent-Error', err.message);
                sendToastToRenderer(`⚠️ Swarm slow or timeout (${err.message}). Magnet copied to clipboard.`);
                shell.openExternal(url).catch(() => {});
            }
            return;
        }

        let streamOrigin = 'stream';
        try { streamOrigin = new URL(url).origin; } catch (e) {}
        writeLog('VLC', `Spawning VLC for stream: ${title || 'Stream'} -> ${streamOrigin}`);
        launchVlc(url, title);
    });

    // Built-in WebTorrent Sequential Streamer API for Desktop In-App or VLC
    appIpc.handle('app:stream-torrent', async (_event, payload = {}) => {
        const { magnet, title } = payload || {};
        if (typeof magnet !== 'string' || !magnet.startsWith('magnet:?') || magnet.length > 8192) {
            return { success: false, error: 'Invalid magnet URI' };
        }
        try {
            const info = await torrentStreamer.startTorrentStream(magnet);
            writeLog('WebTorrent', `Streaming "${title || info.fileName}" on ${info.streamUrl} (${info.numPeers} peers)`);
            return { success: true, ...info };
        } catch (err) {
            writeLog('WebTorrent-Error', err.message);
            return { success: false, error: err.message };
        }
    });

    appIpc.handle('app:stop-torrent-stream', async () => {
        torrentStreamer.stopCurrentTorrent();
        return { success: true };
    });

    // Magnet and External Torrent Client Handling
    appIpc.on('app:open-magnet', (_event, magnet) => {
        if (typeof magnet !== 'string' || !magnet.startsWith('magnet:?') || magnet.length > 8192) return;
        writeLog('Torrent', `Opening magnet: ${magnet.substring(0, 50)}...`);
        clipboard.writeText(magnet);
        shell.openExternal(magnet).catch((err) => {
            writeLog('Torrent-Error', err.message);
        });
        sendToastToRenderer('📋 Magnet link copied! Tap "Play in VLC" to stream via WebTorrent, or open in your torrent client.');
    });

    appIpc.on('app:copy-to-clipboard', (_event, text) => {
        if (text) {
            clipboard.writeText(String(text));
            writeLog('Clipboard', `Copied ${String(text).length} chars to clipboard`);
        }
    });

    appIpc.on('app:open-url', (_event, url) => {
        if (typeof url !== 'string' || url.length > 8192) return;
        try {
            const parsed = new URL(url);
            if (!['http:', 'https:'].includes(parsed.protocol)) return;
            writeLog('Browser', `Opening external URL: ${parsed.origin}`);
            shell.openExternal(parsed.toString()).catch(() => {});
        } catch (e) {}
    });

    appIpc.on('app:open-email', (_event, payload = {}) => {
        const { subject, body } = payload || {};
        const mailto = `mailto:?subject=${encodeURIComponent(subject || '')}&body=${encodeURIComponent(body || '')}`;
        shell.openExternal(mailto).catch(() => {});
    });

    appIpc.on('app:show-toast', (_event, msg) => {
        writeLog('Toast', msg);
    });

    // Optional Local JioTV Go Companion (Desktop BYOC Server)
    appIpc.handle('app:jiotv-status', async () => {
        const isRunning = await checkJioTvHealth();
        const binPath = getJioTvBinaryPath();
        return {
            running: isRunning,
            hasBinary: Boolean(binPath),
            binaryPath: binPath,
            pid: jioTvProcess ? jioTvProcess.pid : null,
            port: JIOTV_PORT
        };
    });

    appIpc.handle('app:jiotv-start', async () => {
        const isAlreadyRunning = await checkJioTvHealth();
        if (isAlreadyRunning) {
            writeLog('JioTV', 'JioTV Go server is already running.');
            return { success: true, running: true, message: 'Server is already running' };
        }

        const binPath = getJioTvBinaryPath();
        if (!binPath) {
            writeLog('JioTV-Error', 'JioTV Go binary not found in ./bin or ~/.local/bin');
            return { success: false, error: 'JioTV Go binary not found in ./bin or ~/.local/bin' };
        }

        writeLog('JioTV', `Starting JioTV Go server: ${binPath} --skip-update-check serve --host ${JIOTV_HOST} --port ${JIOTV_PORT}`);
        try {
            jioTvProcess = spawn(binPath, ['--skip-update-check', 'serve', '--host', JIOTV_HOST, '--port', String(JIOTV_PORT)], {
                stdio: ['ignore', 'pipe', 'pipe']
            });
            jioTvProcess.once('error', (err) => {
                writeLog('JioTV-Error', `Could not start server: ${err.message}`);
                jioTvProcess = null;
            });
            if (jioTvProcess.stdout) {
                jioTvProcess.stdout.on('data', (d) => {
                    const str = d.toString().trim();
                    if (str) writeLog('JioTV-Out', str);
                });
            }
            if (jioTvProcess.stderr) {
                jioTvProcess.stderr.on('data', (d) => {
                    const str = d.toString().trim();
                    if (str) writeLog('JioTV-Err', str);
                });
            }
            jioTvProcess.on('exit', (code, sig) => {
                writeLog('JioTV', `JioTV Go process exited: code=${code}, signal=${sig}`);
                jioTvProcess = null;
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('app:jiotv-state-changed', false);
                }
            });

            const startTime = Date.now();
            let isOnline = false;
            while (Date.now() - startTime < 6000) {
                await new Promise(r => setTimeout(r, 400));
                isOnline = await checkJioTvHealth();
                if (isOnline) break;
            }

            if (isOnline) {
                writeLog('JioTV', `JioTV Go server successfully started (PID: ${jioTvProcess ? jioTvProcess.pid : 'unknown'})`);
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('app:jiotv-state-changed', true);
                }
                return { success: true, running: true, pid: jioTvProcess ? jioTvProcess.pid : null };
            }
            writeLog('JioTV-Error', 'JioTV Go server started but did not respond within 6s timeout.');
            return { success: false, error: 'Server did not respond within timeout.' };
        } catch (err) {
            writeLog('JioTV-Error', `Failed to start JioTV Go: ${err.message}`);
            return { success: false, error: err.message };
        }
    });

    appIpc.handle('app:jiotv-stop', async () => {
        await stopJioTvProcess();
        writeLog('JioTV', 'JioTV Go server stopped by user.');
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('app:jiotv-state-changed', false);
        }
        return { success: true, running: false };
    });

    function jioTvRequest(method, reqPath, jsonBody = null) {
        return new Promise((resolve) => {
            const payload = jsonBody ? JSON.stringify(jsonBody) : null;
            const headers = { 'Host': `${JIOTV_HOST}:${JIOTV_PORT}` };
            if (payload) {
                headers['Content-Type'] = 'application/json';
                headers['Content-Length'] = Buffer.byteLength(payload);
            }
            const req = http.request({
                host: JIOTV_HOST,
                port: JIOTV_PORT,
                path: reqPath,
                method,
                headers,
                timeout: 12000
            }, (res) => {
                let data = '';
                res.on('data', chunk => { data += chunk; });
                res.on('end', () => {
                    let parsed = null;
                    try { parsed = JSON.parse(data); } catch (e) {}
                    resolve({ ok: res.statusCode >= 200 && res.statusCode < 400, status: res.statusCode, data: parsed, text: data });
                });
            });
            req.on('error', (err) => resolve({ ok: false, status: 0, error: err.message }));
            req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 0, error: 'Request timed out' }); });
            if (payload) req.write(payload);
            req.end();
        });
    }

    appIpc.handle('app:jiotv-send-otp', async (_event, phoneNumber) => {
        const cleanNum = String(phoneNumber || '').replace(/\s+/g, '');
        const formatted = cleanNum.startsWith('+') ? cleanNum : `+91${cleanNum.replace(/^91/, '').slice(-10)}`;
        writeLog('JioTV', `Sending OTP to ${formatted.replace(/\d(?=\d{4})/g, '*')}`);
        const res = await jioTvRequest('POST', '/login/sendOTP', { number: formatted });
        if (res.ok && res.data && res.data.status) return { success: true };
        return {
            success: false,
            error: (res.data && (res.data.message || res.data.error)) || res.error || `Failed to send OTP (HTTP ${res.status})`
        };
    });

    appIpc.handle('app:jiotv-verify-otp', async (_event, { number, otp }) => {
        const cleanNum = String(number || '').replace(/\s+/g, '');
        const formatted = cleanNum.startsWith('+') ? cleanNum : `+91${cleanNum.replace(/^91/, '').slice(-10)}`;
        const cleanOtp = String(otp || '').trim();
        writeLog('JioTV', 'Verifying JioTV OTP...');
        const res = await jioTvRequest('POST', '/login/verifyOTP', { number: formatted, otp: cleanOtp });
        if (res.ok && res.data && res.data.status) {
            writeLog('JioTV', 'OTP verified and session authenticated successfully.');
            return { success: true };
        }
        return {
            success: false,
            error: (res.data && (res.data.message || res.data.error)) || res.error || `Invalid or expired OTP (HTTP ${res.status})`
        };
    });

    appIpc.handle('app:jiotv-logout', async () => {
        writeLog('JioTV', 'Logging out current JioTV Go session...');
        const res = await jioTvRequest('GET', '/logout');
        return { success: res.ok || res.status === 302 };
    });

    appIpc.handle('app:jiotv-open-login', async () => {
        const loginUrl = `http://${JIOTV_HOST}:${JIOTV_PORT}/`;
        if (jioLoginWin && !jioLoginWin.isDestroyed()) {
            jioLoginWin.show();
            jioLoginWin.focus();
            jioLoginWin.webContents.executeJavaScript("if (typeof login_modal !== 'undefined' && login_modal.showModal && !login_modal.open) { login_modal.showModal(); }").catch(() => {});
            return { success: true };
        }
        writeLog('JioTV', `Opening Web login UI: ${loginUrl}`);
        jioLoginWin = new BrowserWindow({
            width: 500,
            height: 680,
            title: 'JioTV Go Login (OTP)',
            autoHideMenuBar: true,
            backgroundColor: '#111827',
            webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false }
        });
        jioLoginWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        jioLoginWin.webContents.on('will-navigate', (event, navigationUrl) => {
            try {
                if (new URL(navigationUrl).origin !== `http://${JIOTV_HOST}:${JIOTV_PORT}`) event.preventDefault();
            } catch (e) {
                event.preventDefault();
            }
        });
        jioLoginWin.loadURL(loginUrl);
        jioLoginWin.webContents.on('did-finish-load', () => {
            jioLoginWin.webContents.executeJavaScript("if (typeof login_modal !== 'undefined' && login_modal.showModal && !login_modal.open) { login_modal.showModal(); }").catch(() => {});
        });
        jioLoginWin.on('closed', () => {
            jioLoginWin = null;
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('app:jiotv-login-closed');
            }
        });
        return { success: true };
    });

    appIpc.handle('app:jiotv-fetch-playlist', async (_event, queryParams) => {
        return new Promise((resolve) => {
            const suppliedQuery = typeof queryParams === 'string' && queryParams.length <= 2048
                ? queryParams.replace(/^\?/, '')
                : 'q=high&c=split';
            const params = new URLSearchParams(suppliedQuery);
            params.set('type', 'm3u');
            const fetchUrl = `http://${JIOTV_HOST}:${JIOTV_PORT}/channels?${params.toString()}`;
            const allowedOrigin = `http://${JIOTV_HOST}:${JIOTV_PORT}`;
            function doFetch(urlStr, redirects = 0) {
                if (redirects > 5) return resolve({ success: false, error: 'Too many redirects' });
                let parsed;
                try {
                    parsed = new URL(urlStr);
                    if (parsed.origin !== allowedOrigin || parsed.protocol !== 'http:') {
                        return resolve({ success: false, error: 'Playlist redirect left the local JioTV service' });
                    }
                } catch (e) {
                    return resolve({ success: false, error: 'Invalid local playlist URL' });
                }
                let settled = false;
                const finish = (result) => {
                    if (settled) return;
                    settled = true;
                    resolve(result);
                };
                const req = http.get({
                    host: parsed.hostname,
                    port: parsed.port || JIOTV_PORT,
                    path: parsed.pathname + parsed.search,
                    headers: { 'User-Agent': 'VLC/3.0.0', 'Host': `${parsed.hostname}:${parsed.port || JIOTV_PORT}` },
                    timeout: 15000
                }, (res) => {
                    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                        res.resume();
                        try {
                            return doFetch(new URL(res.headers.location, urlStr).toString(), redirects + 1);
                        } catch (e) {
                            return finish({ success: false, error: 'Invalid playlist redirect' });
                        }
                    }
                    if (res.statusCode !== 200) {
                        res.resume();
                        return finish({ success: false, error: `Server returned HTTP ${res.statusCode}` });
                    }
                    let data = '';
                    let totalBytes = 0;
                    res.on('data', chunk => {
                        totalBytes += chunk.length;
                        if (totalBytes > 8 * 1024 * 1024) {
                            req.destroy();
                            return finish({ success: false, error: 'Playlist exceeded the 8 MiB limit' });
                        }
                        data += chunk;
                    });
                    res.on('end', () => finish({ success: true, m3u: data }));
                    res.on('error', (e) => finish({ success: false, error: e.message }));
                });
                req.on('error', (e) => finish({ success: false, error: e.message }));
                req.on('timeout', () => { req.destroy(); finish({ success: false, error: 'Playlist request timed out' }); });
            }
            doFetch(fetchUrl);
        });
    });
}

// 4b. JioTV Process Lifecycle Support
let jioTvProcess = null;
const JIOTV_PORT = 5001;
const JIOTV_HOST = '127.0.0.1';

function getJioTvBinaryPath() {
    const candidates = [
        path.join(__dirname, 'bin', 'jiotv_go'),
        path.join(process.env.HOME || os.homedir(), '.local', 'bin', 'jiotv_go'),
        '/usr/local/bin/jiotv_go',
        '/usr/bin/jiotv_go'
    ];
    for (const c of candidates) {
        if (fs.existsSync(c)) return c;
    }
    return null;
}

function checkJioTvHealth() {
    return new Promise((resolve) => {
        const req = http.get({
            host: JIOTV_HOST,
            port: JIOTV_PORT,
            path: '/',
            headers: { 'Host': `${JIOTV_HOST}:${JIOTV_PORT}` },
            timeout: 1500
        }, () => resolve(true));
        req.on('error', () => resolve(false));
        req.on('timeout', () => { req.destroy(); resolve(false); });
    });
}

function stopJioTvProcess() {
    return new Promise((resolve) => {
        const child = jioTvProcess;
        if (child) {
            writeLog('JioTV', `Stopping JioTV Go server (PID: ${child.pid})...`);
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                if (jioTvProcess === child) jioTvProcess = null;
                resolve(true);
            };
            child.once('exit', finish);
            try { child.kill('SIGTERM'); } catch (e) { finish(); }
            setTimeout(() => {
                if (settled) return;
                try { child.kill('SIGKILL'); } catch (e) {}
                finish();
            }, 1600);
        } else {
            resolve(true);
        }
    });
}

// 5. App Lifecycle
if (gotTheLock) {
    app.on('second-instance', (_event, argv) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            if (!mainWindow.isVisible()) mainWindow.show();
            mainWindow.focus();
        }
        const deepLink = extractStremioDeepLink(argv);
        if (deepLink) {
            if (mainWindow && !mainWindow.isDestroyed() && mainFrameLoaded) {
                mainWindow.webContents.send('app:stremio-deep-link', deepLink);
            } else {
                pendingDeepLink = deepLink;
            }
        }
    });

    app.whenReady().then(async () => {
        try {
            const verMeta = readVersionMeta();
            otaManager = new DesktopOtaManager({
                userDataDir: app.getPath('userData'),
                bundledAssetsDir: ASSETS_DIR,
                versionName: verMeta.versionName,
                versionCode: verMeta.versionCode,
                logger: writeLog
            });
            APP_SESSION = session.fromPartition('persist:streamsutra-main');
            APP_SESSION.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
            await startLocalServer();
            setupIPC();
            createWindow();

            app.on('activate', () => {
                if (BrowserWindow.getAllWindows().length === 0) createWindow();
            });
        } catch (e) {
            writeLog('Fatal', e.message);
            app.quit();
        }
    });
}

app.on('child-process-gone', (_event, details) => {
    writeLog('Process', `Child process gone: type=${details.type}, reason=${details.reason}, exitCode=${details.exitCode}`);
});

app.on('window-all-closed', () => {
    writeLog('App', 'All windows closed, exiting.');
    try {
        if (APP_SESSION && typeof APP_SESSION.flushStorageData === 'function') {
            APP_SESSION.flushStorageData();
        }
    } catch (e) {}
    stopJioTvProcess();
    try { torrentStreamer.stopCurrentTorrent(); } catch (e) {}
    if (httpServer) httpServer.close();
    app.quit();
});

app.on('will-quit', () => {
    try {
        if (APP_SESSION && typeof APP_SESSION.flushStorageData === 'function') {
            APP_SESSION.flushStorageData();
        }
    } catch (e) {}
    stopJioTvProcess();
    try { torrentStreamer.stopCurrentTorrent(); } catch (e) {}
});
