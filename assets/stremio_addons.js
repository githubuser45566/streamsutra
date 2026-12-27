/**
 * StreamSutra - Stremio Addon Protocol v3 Client & Legal BYOC Registry
 *
 * Built strictly around legal / open-source defaults and Bring-Your-Own-Content (BYOC):
 * - Built-in Open Cinema catalog: Blender Foundation Creative Commons Open Movies (CC-BY)
 * - Default Official Metadata Catalog: Stremio Cinemeta (metadata only, no hosted streams)
 * - Full Stremio v3 endpoints: /manifest.json, /catalog, /meta, /stream, /subtitles
 */

(function(window) {
    'use strict';

    const STORAGE_KEY = 'streamsutra_stremio_addons';
    const TORRSERVE_KEY = 'streamsutra_torrserve_url';
    const TIDB_API_KEY_STORAGE = 'streamsutra_tidb_api_key';
    const THEINTRODB_API_BASE = 'https://api.theintrodb.org/v4';
    const CINEMETA_MANIFEST_URL = 'https://v3-cinemeta.strem.io/manifest.json';
    const OPEN_CINEMA_MANIFEST_URL = 'builtin://open-cinema/manifest.json';
    const OPENSUBTITLES_V3_BASE_URL = 'https://opensubtitles-v3.strem.io';
    const OPENSUBTITLES_V3_MANIFEST_URL = `${OPENSUBTITLES_V3_BASE_URL}/manifest.json`;

    const DEFAULT_TRACKERS = [
        'udp://tracker.opentrackr.org:1337/announce',
        'udp://open.stealth.si:80/announce',
        'udp://tracker.torrent.eu.org:451/announce',
        'udp://explodie.org:6969/announce',
        'udp://tracker.dler.org:6969/announce'
    ];

    /**
     * Strictly legal, built-in Creative Commons / Public Domain catalog items.
     * Stream URLs & artwork match assets/playlist.m3u.
     */
    const OPEN_CINEMA_ITEMS = [
        {
            id: 'open:bbb',
            type: 'movie',
            name: 'Big Buck Bunny (Open Movie)',
            year: '2008',
            releaseInfo: '2008',
            imdbRating: '6.4',
            genres: ['Animation', 'Comedy', 'Open Cinema (CC-BY)'],
            poster: 'https://upload.wikimedia.org/wikipedia/commons/c/c5/Big_buck_bunny_poster_big.jpg',
            background: 'https://upload.wikimedia.org/wikipedia/commons/c/c5/Big_buck_bunny_poster_big.jpg',
            description: 'Blender Foundation open-source animated short film released under Creative Commons Attribution 3.0.',
            runtime: '10m',
            cast: ['Blender Institute'],
            streams: [
                {
                    name: 'Open Cinema\nHLS Adaptive',
                    title: 'Big Buck Bunny (1080p/4K Adaptive HLS)\nBlender Foundation CC-BY • Test Stream',
                    url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
                }
            ]
        },
        {
            id: 'open:tos',
            type: 'movie',
            name: 'Tears of Steel (Open Sci-Fi)',
            year: '2012',
            releaseInfo: '2012',
            imdbRating: '5.5',
            genres: ['Sci-Fi', 'Action', 'Open Cinema (CC-BY)'],
            poster: 'https://upload.wikimedia.org/wikipedia/commons/6/6f/Tears_of_Steel_poster.jpg',
            background: 'https://upload.wikimedia.org/wikipedia/commons/6/6f/Tears_of_Steel_poster.jpg',
            description: 'Live-action and CGI open movie produced by the Blender Foundation (Project Mango) under Creative Commons Attribution 3.0.',
            runtime: '12m',
            cast: ['Derek de Lint', 'Sergio Hasselbaink', 'Blender Foundation'],
            streams: [
                {
                    name: 'Open Cinema\n1080p MP4',
                    title: 'Tears of Steel (1080p MP4)\nBlender Foundation CC-BY',
                    url: 'https://archive.org/download/Tears-of-Steel/tears_of_steel_1080p.mp4'
                }
            ]
        },
        {
            id: 'open:sintel',
            type: 'movie',
            name: 'Sintel (Open Fantasy)',
            year: '2010',
            releaseInfo: '2010',
            imdbRating: '7.4',
            genres: ['Animation', 'Fantasy', 'Open Cinema (CC-BY)'],
            poster: 'https://upload.wikimedia.org/wikipedia/commons/8/8f/Sintel_poster.jpg',
            background: 'https://upload.wikimedia.org/wikipedia/commons/8/8f/Sintel_poster.jpg',
            description: 'Independent animated fantasy short film by the Blender Foundation (Durian Open Movie Project), Creative Commons Attribution 3.0.',
            runtime: '15m',
            cast: ['Halina Reijn', 'Thom Hoffman', 'Blender Foundation'],
            streams: [
                {
                    name: 'Open Cinema\nArchive MP4',
                    title: 'Sintel (Surround MP4)\nBlender Foundation CC-BY',
                    url: 'https://archive.org/download/Sintel/sintel-2048-surround_512kb.mp4'
                }
            ]
        }
    ];

    const OPEN_SOURCE_CREDITS = [
        {
            name: 'Stremio Addon Protocol & Cinemeta',
            license: 'Open Protocol / MIT Ecosystem (Smart Code OOD)',
            role: 'Decentralized catalog, metadata, stream, and subtitle addon specification + official Cinemeta metadata catalog'
        },
        {
            name: 'Artplayer v5.2.5',
            license: 'MIT License (artplayer.org)',
            role: 'Responsive HTML5 player UI, gesture controls, settings menu, and WebVTT subtitles'
        },
        {
            name: 'hls.js',
            license: 'Apache-2.0 License',
            role: 'Adaptive HLS (.m3u8) playback, multi-audio track switching, and segment recovery'
        },
        {
            name: 'Blender Foundation Open Movies',
            license: 'Creative Commons Attribution 3.0 (CC-BY)',
            role: 'Built-in Open Cinema sample films (Big Buck Bunny, Tears of Steel, Sintel)'
        },
        {
            name: 'IPTV-Org & Public Broadcasters',
            license: 'Community Curated Open FTA',
            role: 'Public-domain and free-to-air live broadcast channel directory presets'
        },
        {
            name: 'The Movie Database (TMDb)',
            license: 'User API Key Integration',
            role: 'This product uses the TMDb API when configured by the user but is not endorsed or certified by TMDb'
        }
    ];

    function buildDefaultLegalAddons() {
        return [
            {
                id: 'org.streamsutra.opencinema',
                name: 'Open Cinema (Blender CC-BY)',
                version: '1.0.0',
                description: 'Built-in Creative Commons open movies by the Blender Foundation (100% legal demo streams).',
                logo: 'https://upload.wikimedia.org/wikipedia/commons/0/0c/Blender_logo_no_text.svg',
                manifestUrl: OPEN_CINEMA_MANIFEST_URL,
                baseUrl: 'builtin://open-cinema',
                resources: ['catalog', 'meta', 'stream'],
                types: ['movie'],
                idPrefixes: ['open:'],
                catalogs: [
                    { type: 'movie', id: 'open-cinema', name: 'Open Cinema (CC-BY)', extraSupported: ['search', 'genre'] }
                ],
                isBuiltin: true,
                enabled: true,
                credit: 'Blender Foundation (CC-BY 3.0)'
            },
            {
                id: 'com.linvo.cinemeta',
                name: 'Cinemeta (Official Stremio)',
                version: '3.0.13',
                description: 'Official Stremio open metadata & catalog addon for Movies and TV Series (metadata only).',
                logo: 'https://v3-cinemeta.strem.io/logo.png',
                manifestUrl: CINEMETA_MANIFEST_URL,
                baseUrl: 'https://v3-cinemeta.strem.io',
                resources: ['catalog', 'meta'],
                types: ['movie', 'series'],
                idPrefixes: ['tt'],
                catalogs: [
                    { type: 'movie', id: 'top', name: 'Popular Movies', extraSupported: ['search', 'genre', 'skip'] },
                    { type: 'movie', id: 'year', name: 'New Movies', extraSupported: ['genre', 'skip'] },
                    { type: 'movie', id: 'imdbRating', name: 'Top Rated Movies', extraSupported: ['genre', 'skip'] },
                    { type: 'series', id: 'top', name: 'Popular Series', extraSupported: ['search', 'genre', 'skip'] },
                    { type: 'series', id: 'year', name: 'New Series', extraSupported: ['genre', 'skip'] },
                    { type: 'series', id: 'imdbRating', name: 'Top Rated Series', extraSupported: ['genre', 'skip'] }
                ],
                isBuiltin: false,
                enabled: true,
                credit: 'Stremio Official Open Catalog (v3-cinemeta.strem.io)'
            }
        ];
    }

    const MAX_MEM_CACHE_ENTRIES = 80;
    const memCache = new Map();
    const inFlightRequests = new Map();
    const tidbCache = new Map();
    const TIDB_CACHE_TTL_MS = 30 * 60 * 1000;
    const unhealthyAddonHosts = new Map();
    const ADDON_HOST_COOLDOWN_MS = 60 * 1000;
    let tidbRateLimitUntil = 0;
    const activeSubBlobUrls = new Set();

    function getHostKey(url) {
        try {
            return new URL(url).host.toLowerCase();
        } catch (e) {
            return '';
        }
    }

    function isHostCooledDown(url) {
        const host = getHostKey(url);
        if (!host) return false;
        const entry = unhealthyAddonHosts.get(host);
        if (!entry) return false;
        if (Date.now() < entry.untilMs) return true;
        unhealthyAddonHosts.delete(host);
        return false;
    }

    function markHostUnhealthy(url, reason = 'timeout') {
        const host = getHostKey(url);
        if (!host) return;
        unhealthyAddonHosts.set(host, { untilMs: Date.now() + ADDON_HOST_COOLDOWN_MS, reason });
    }

    function setMemCache(key, val) {
        if (!key) return;
        if (memCache.has(key)) memCache.delete(key);
        while (memCache.size >= MAX_MEM_CACHE_ENTRIES) {
            const oldestKey = memCache.keys().next().value;
            if (oldestKey === undefined) break;
            memCache.delete(oldestKey);
        }
        memCache.set(key, { ts: Date.now(), val });
    }

    function revokeSubtitleBlobUrl(blobUrl) {
        if (!blobUrl || typeof blobUrl !== 'string') return;
        if (activeSubBlobUrls.has(blobUrl)) {
            activeSubBlobUrls.delete(blobUrl);
            try {
                if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
                    URL.revokeObjectURL(blobUrl);
                }
            } catch (e) {}
        }
    }

    function revokeAllSubtitleBlobs() {
        for (const u of Array.from(activeSubBlobUrls)) {
            revokeSubtitleBlobUrl(u);
        }
    }

    function normalizeManifestUrl(rawUrl) {
        let u = (rawUrl || '').trim();
        if (!u) throw new Error('Manifest URL is required.');
        if (u.startsWith('builtin://')) return u;
        if (/^stremio:\/\//i.test(u)) {
            u = 'https://' + u.slice('stremio://'.length);
        }
        if (!/^https?:\/\//i.test(u)) {
            throw new Error('URL must start with https://, http://, or stremio://');
        }
        const qIdx = u.indexOf('?');
        const basePart = (qIdx >= 0 ? u.slice(0, qIdx) : u).replace(/\/+$/, '');
        const queryPart = qIdx >= 0 ? u.slice(qIdx) : '';
        if (!/\/manifest\.json$/i.test(basePart)) {
            return `${basePart}/manifest.json${queryPart}`;
        }
        return `${basePart}${queryPart}`;
    }

    function deriveBaseUrl(manifestUrl) {
        if (!manifestUrl) return '';
        const qIdx = manifestUrl.indexOf('?');
        const basePart = qIdx >= 0 ? manifestUrl.slice(0, qIdx) : manifestUrl;
        return basePart.replace(/\/manifest\.json$/i, '').replace(/\/+$/, '');
    }

    function normalizeCatalogDef(c) {
        if (!c || !c.type || !c.id) return null;
        const extraArr = Array.isArray(c.extra) ? c.extra : [];
        const supported = new Set(Array.isArray(c.extraSupported) ? c.extraSupported : []);
        const genres = [];
        extraArr.forEach(ex => {
            if (!ex || !ex.name) return;
            supported.add(ex.name);
            if (ex.name === 'genre' && Array.isArray(ex.options)) {
                ex.options.forEach(g => { if (g) genres.push(g); });
            }
        });
        if (Array.isArray(c.genres)) {
            c.genres.forEach(g => { if (g) genres.push(g); });
        }
        return {
            type: c.type,
            id: c.id,
            name: c.name || c.id,
            extraSupported: Array.from(supported),
            genres: Array.from(new Set(genres))
        };
    }

    function normalizeAddonManifest(manifest, manifestUrl, prev = {}) {
        if (!manifest || typeof manifest !== 'object' || !manifest.id || !manifest.name) {
            throw new Error('Invalid Stremio manifest: missing id or name.');
        }
        return {
            id: String(manifest.id),
            name: String(manifest.name),
            version: String(manifest.version || '1.0.0'),
            description: String(manifest.description || ''),
            logo: manifest.logo || '',
            manifestUrl,
            baseUrl: deriveBaseUrl(manifestUrl),
            resources: Array.isArray(manifest.resources) ? manifest.resources : [],
            types: Array.isArray(manifest.types) ? manifest.types : [],
            idPrefixes: Array.isArray(manifest.idPrefixes) ? manifest.idPrefixes : [],
            catalogs: Array.isArray(manifest.catalogs) ? manifest.catalogs.map(normalizeCatalogDef).filter(Boolean) : [],
            behaviorHints: manifest.behaviorHints || {},
            isBuiltin: Boolean(prev.isBuiltin),
            enabled: prev.enabled !== undefined ? Boolean(prev.enabled) : true,
            credit: prev.credit || ''
        };
    }

    const __pendingNativeFetches = new Map();
    let __nativeFetchSeq = 0;

    if (typeof window !== 'undefined') {
        window.__resolveNativeFetch = function (payload) {
            if (!payload || !payload.reqId) return;
            const entry = __pendingNativeFetches.get(payload.reqId);
            if (!entry) return;
            __pendingNativeFetches.delete(payload.reqId);
            if (entry.timer) clearTimeout(entry.timer);
            entry.resolve({
                status: Number(payload.status || 0),
                body: typeof payload.body === 'string' ? payload.body : ''
            });
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('streamsutra:native-fetch-resolve', (e) => {
                if (e && e.detail && typeof window.__resolveNativeFetch === 'function') {
                    window.__resolveNativeFetch(e.detail);
                }
            });
        }
    }

    async function nativeFetchAsync(url, opts = {}) {
        const ab = (typeof window !== 'undefined' && window.AndroidBridge) ? window.AndroidBridge : null;
        if (!ab) return { status: 0, body: '' };
        const ua = opts.userAgent || null;
        const ref = opts.referer || null;
        const extraJson = opts.extraHeaders ? (typeof opts.extraHeaders === 'string' ? opts.extraHeaders : JSON.stringify(opts.extraHeaders)) : null;
        const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 8500;

        if (typeof ab.fetchUrlAsync === 'function') {
            return await new Promise((resolve) => {
                const reqId = `nf_${++__nativeFetchSeq}_${Date.now()}`;
                const timer = setTimeout(() => {
                    if (__pendingNativeFetches.delete(reqId)) {
                        resolve({ status: -1, body: '' });
                    }
                }, timeoutMs + 2500);
                __pendingNativeFetches.set(reqId, { resolve, timer });
                try {
                    ab.fetchUrlAsync(reqId, url, ua, ref, extraJson, timeoutMs);
                } catch (e) {
                    __pendingNativeFetches.delete(reqId);
                    clearTimeout(timer);
                    resolve({ status: -1, body: '' });
                }
            });
        }

        let txt = '';
        if (extraJson && typeof ab.fetchUrlWithRequestHeaders === 'function') {
            txt = ab.fetchUrlWithRequestHeaders(url, ua, ref, extraJson);
        } else if (typeof ab.fetchUrlWithHeaders === 'function') {
            txt = ab.fetchUrlWithHeaders(url, ua, ref);
        } else if (typeof ab.fetchUrl === 'function') {
            txt = ab.fetchUrl(url);
        }
        const status = (typeof ab.getLastFetchHttpStatus === 'function')
            ? ab.getLastFetchHttpStatus()
            : (txt && txt.trim() ? 200 : 0);
        return { status, body: txt || '' };
    }

    async function nativeParseXmltvAsync(url, filterJson) {
        const ab = (typeof window !== 'undefined' && window.AndroidBridge) ? window.AndroidBridge : null;
        if (!ab) return '';
        if (typeof ab.parseXmltvToJsonAsync === 'function') {
            return await new Promise((resolve) => {
                const reqId = `epg_${++__nativeFetchSeq}_${Date.now()}`;
                const timer = setTimeout(() => {
                    if (__pendingNativeFetches.delete(reqId)) resolve('');
                }, 30000);
                __pendingNativeFetches.set(reqId, {
                    resolve: (res) => resolve(res && res.body ? res.body : ''),
                    timer
                });
                try {
                    ab.parseXmltvToJsonAsync(reqId, url, filterJson);
                } catch (e) {
                    __pendingNativeFetches.delete(reqId);
                    clearTimeout(timer);
                    resolve('');
                }
            });
        }
        if (typeof ab.parseXmltvToJson === 'function') {
            return ab.parseXmltvToJson(url, filterJson) || '';
        }
        return '';
    }

    if (typeof window !== 'undefined') {
        window.__nativeFetchAsync = nativeFetchAsync;
        window.__nativeParseXmltvAsync = nativeParseXmltvAsync;
    }

    async function fetchText(url, timeoutMs = 8500, options = {}) {
        const cacheKey = `txt:${url}`;
        const skipCache = Boolean(options && options.skipCache);
        if (!skipCache) {
            const cached = memCache.get(cacheKey);
            if (cached && (Date.now() - cached.ts) < 300000) {
                return cached.val;
            }
        }
        if (options && options.useHostCooldown && isHostCooledDown(url)) {
            throw new Error(`Host cooldown active after recent timeout (${getHostKey(url)})`);
        }

        const reqKey = `${url}|${Boolean(options && options.useHostCooldown)}|${Boolean(options && options.forceNativeFallback)}`;
        if (!skipCache && inFlightRequests.has(reqKey)) {
            return await inFlightRequests.get(reqKey);
        }

        const runPromise = (async () => {
            let errLast = null;
            let fetchTimedOut = false;
            let timer = null;
            try {
                const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
                timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
                const res = await fetch(url, controller ? { signal: controller.signal } : {});
                if (res && res.ok) {
                    const txt = await res.text();
                    if (!skipCache) setMemCache(cacheKey, txt);
                    const host = getHostKey(url);
                    if (host) unhealthyAddonHosts.delete(host);
                    return txt;
                }
                if (res && res.status >= 500 && options && options.useHostCooldown) {
                    markHostUnhealthy(url, `HTTP ${res.status}`);
                }
                errLast = new Error(`HTTP ${res ? res.status : 'error'}`);
            } catch (err) {
                errLast = err;
                const msg = String(err && err.message || '');
                const isAbortLike = Boolean(err && (err.name === 'AbortError' || /timeout|aborted/i.test(msg)));
                if (isAbortLike) {
                    fetchTimedOut = true;
                }
            } finally {
                if (timer) clearTimeout(timer);
            }

            // Native AndroidBridge fallback bypasses WebView CORS and LAN restrictions; skip only if WebView fetch already hit full timeout
            if (typeof window !== 'undefined' && window.AndroidBridge && !(fetchTimedOut && !options.forceNativeFallback)) {
                const nativeRes = await nativeFetchAsync(url, { timeoutMs });
                const nativeTxt = nativeRes && nativeRes.body;
                if (nativeTxt && nativeTxt.trim()) {
                    if (!skipCache) setMemCache(cacheKey, nativeTxt);
                    const host = getHostKey(url);
                    if (host) unhealthyAddonHosts.delete(host);
                    return nativeTxt;
                }
                if (nativeRes && (nativeRes.status === -1 || nativeRes.status === 0)) {
                    if (options && options.useHostCooldown) {
                        markHostUnhealthy(url, 'native-timeout');
                    }
                    if (!errLast || !/timeout|aborted/i.test(errLast.message)) {
                        errLast = new Error('Native fetch timeout/unreachable');
                    }
                } else if (nativeRes && nativeRes.status >= 400) {
                    if (nativeRes.status >= 500 && options && options.useHostCooldown) {
                        markHostUnhealthy(url, `HTTP ${nativeRes.status}`);
                    }
                    errLast = new Error(`HTTP ${nativeRes.status}`);
                }
            } else if (fetchTimedOut && options && options.useHostCooldown) {
                markHostUnhealthy(url, 'fetch-timeout');
            }

            throw errLast || new Error(`Failed fetching ${url}`);
        })();

        if (!skipCache) {
            inFlightRequests.set(reqKey, runPromise);
        }
        try {
            return await runPromise;
        } finally {
            if (!skipCache) {
                inFlightRequests.delete(reqKey);
            }
        }
    }

    async function fetchJson(url, timeoutMs = 7000, options = {}) {
        const txt = await fetchText(url, timeoutMs, options);
        return JSON.parse(txt);
    }

    function getAddonResourceEntry(addon, resourceName) {
        if (!addon || !Array.isArray(addon.resources)) return null;
        for (const r of addon.resources) {
            if (typeof r === 'string' && r === resourceName) {
                return { name: resourceName, types: addon.types || [], idPrefixes: addon.idPrefixes || [] };
            }
            if (r && typeof r === 'object' && r.name === resourceName) {
                return {
                    name: resourceName,
                    types: Array.isArray(r.types) ? r.types : (addon.types || []),
                    idPrefixes: Array.isArray(r.idPrefixes) ? r.idPrefixes : (addon.idPrefixes || [])
                };
            }
        }
        return null;
    }

    function addonSupports(addon, resourceName, mediaType, itemId) {
        if (!addon || addon.enabled === false) return false;
        const resCfg = getAddonResourceEntry(addon, resourceName);
        if (!resCfg) return false;
        if (mediaType && resCfg.types && resCfg.types.length > 0 && !resCfg.types.includes(mediaType)) {
            return false;
        }
        if (itemId && resCfg.idPrefixes && resCfg.idPrefixes.length > 0) {
            const matches = resCfg.idPrefixes.some(pref => String(itemId).startsWith(pref));
            if (!matches) return false;
        }
        return true;
    }

    function extractYear(releaseInfo) {
        const m = String(releaseInfo || '').match(/\b(19\d\d|20\d\d)\b/);
        return m ? m[1] : '';
    }

    function parseStreamTags(rawText) {
        const fullText = String(rawText || '');
        const lowerText = fullText.toLowerCase();

        let quality = 'HD';
        if (/\b(4k|2160p|uhd)\b/i.test(lowerText)) quality = '4K UHD';
        else if (/\b(1080p|fhd)\b/i.test(lowerText)) quality = '1080p';
        else if (/\b(720p|hd)\b/i.test(lowerText)) quality = '720p';
        else if (/\b(480p|sd|dvdrip|webrip)\b/i.test(lowerText)) quality = 'SD';

        const hdrTags = [];
        if (/\b(dolby[\s._-]*vision|dovi|\bdv\b)\b/i.test(lowerText)) hdrTags.push('DV');
        if (/\b(hdr10\+|hdr10|hdr)\b/i.test(lowerText)) hdrTags.push('HDR');
        if (/\b(hevc|x265|h\.?265)\b/i.test(lowerText)) hdrTags.push('HEVC');
        else if (/\bav1\b/i.test(lowerText)) hdrTags.push('AV1');

        const langChecks = [
            ['Hindi', /\b(hindi|hin|hnd)\b/i.test(lowerText) || fullText.includes('🇮🇳')],
            ['English', /\b(english|eng)\b/i.test(lowerText) || fullText.includes('🇬🇧') || fullText.includes('🇺🇸')],
            ['Tamil', /\b(tamil|tam)\b/i.test(lowerText)],
            ['Telugu', /\b(telugu|tel)\b/i.test(lowerText)],
            ['Malayalam', /\b(malayalam|mal)\b/i.test(lowerText)],
            ['Kannada', /\b(kannada|kan)\b/i.test(lowerText)],
            ['Russian', /\b(rus|russian)\b/i.test(lowerText) || fullText.includes('🇷🇺')],
            ['French', /\b(french|fr|truefrench|vff)\b/i.test(lowerText) || fullText.includes('🇫🇷')],
            ['Spanish', /\b(spanish|esp|es|lat)\b/i.test(lowerText) || fullText.includes('🇪🇸') || fullText.includes('🇲🇽')],
            ['Portuguese', /\b(portuguese|pt|br)\b/i.test(lowerText) || fullText.includes('🇵🇹') || fullText.includes('🇧🇷')],
            ['Italian', /\b(ita|italian)\b/i.test(lowerText) || fullText.includes('🇮🇹')],
            ['German', /\b(german|de|ger)\b/i.test(lowerText) || fullText.includes('🇩🇪')],
            ['Japanese', /\b(japanese|jap|jpn)\b/i.test(lowerText) || fullText.includes('🇯🇵')],
            ['Korean', /\b(korean|kor)\b/i.test(lowerText) || fullText.includes('🇰🇷')]
        ];

        const audioLanguages = langChecks.filter(([, hit]) => hit).map(([name]) => name);
        const hasHindi = audioLanguages.includes('Hindi');
        const hasEnglish = audioLanguages.includes('English');
        const isDubbed = /\b(dubbed|dub|dubs|hybrid)\b/i.test(lowerText);
        const hasDualWord = /\b(dual[\s\-_]*audio|dual|dvo)\b/i.test(lowerText) ||
            /\b(hindi\s*[\+\-\/&]\s*eng(?:lish)?|eng(?:lish)?\s*[\+\-\/&]\s*hindi)\b/i.test(lowerText) ||
            lowerText.includes('dual audio');
        const hasMultiWord = /\b(multi[\s\-_]*audio|multi|mvo|multiaudio)\b/i.test(lowerText) ||
            lowerText.includes('multi audio');

        let isDualAudio = false;
        let isMultiAudio = false;
        let audioBadge = '';

        if (hasMultiWord || audioLanguages.length >= 3) {
            isMultiAudio = true;
            const summary = audioLanguages.length > 0 ? ` (${audioLanguages.slice(0, 4).map(l => l.substring(0, 3)).join('+')})` : '';
            audioBadge = `🌐 Multi Audio${summary}`;
        } else if (hasDualWord || (hasHindi && hasEnglish) || audioLanguages.length === 2) {
            isDualAudio = true;
            if (hasHindi && hasEnglish) audioBadge = '🎧 Dual Audio (Hindi+Eng)';
            else if (audioLanguages.length === 2) audioBadge = `🎧 Dual Audio (${audioLanguages[0].substring(0, 3)}+${audioLanguages[1].substring(0, 3)})`;
            else audioBadge = '🎧 Dual Audio';
        } else if (hasHindi) {
            audioBadge = isDubbed ? '🇮🇳 Hindi Dubbed' : '🇮🇳 Hindi Audio';
        } else if (audioLanguages.includes('Tamil')) {
            audioBadge = isDubbed ? '🦁 Tamil Dubbed' : '🦁 Tamil Audio';
        } else if (audioLanguages.includes('Telugu')) {
            audioBadge = isDubbed ? '🦁 Telugu Dubbed' : '🦁 Telugu Audio';
        } else if (audioLanguages.includes('Malayalam')) {
            audioBadge = '🌴 Malayalam Audio';
        } else if (audioLanguages.includes('Kannada')) {
            audioBadge = '🟡 Kannada Audio';
        }

        return {
            quality,
            hdrTags,
            audioLanguages,
            isDualAudio,
            isMultiAudio,
            isHindi: hasHindi,
            audioBadge
        };
    }

    function appendProxyHeadersToUrl(url, proxyHeaders) {
        if (!url || !proxyHeaders || typeof proxyHeaders !== 'object') return url;
        let ua = '';
        let ref = '';
        const extra = {};
        for (const [k, v] of Object.entries(proxyHeaders)) {
            if (v == null || v === '') continue;
            if (/^user-agent$/i.test(k)) ua = String(v);
            else if (/^referer$/i.test(k)) ref = String(v);
            else if (/^(origin|cookie|authorization|range)$/i.test(k)) extra[k] = String(v);
        }
        let out = url;
        if (ua) out += (out.includes('?') ? '&' : '?') + `__ua=${encodeURIComponent(ua)}`;
        if (ref) out += (out.includes('?') ? '&' : '?') + `__ref=${encodeURIComponent(ref)}`;
        if (Object.keys(extra).length > 0) {
            out += (out.includes('?') ? '&' : '?') + `__hdrs=${encodeURIComponent(JSON.stringify(extra))}`;
        }
        return out;
    }

    function buildMagnetUri(infoHash, nameLine, sources = []) {
        const streamTrackers = (sources || [])
            .filter(src => typeof src === 'string' && src.startsWith('tracker:'))
            .map(src => src.slice('tracker:'.length));
        const trackers = Array.from(new Set([...streamTrackers, ...DEFAULT_TRACKERS]));
        let magnet = `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(nameLine || infoHash)}`;
        for (const tr of trackers) {
            magnet += `&tr=${encodeURIComponent(tr)}`;
        }
        return magnet;
    }

    function decodeSubtitleBytes(rawInput) {
        if (rawInput == null) return '';
        if (typeof rawInput === 'string') return rawInput;
        let bytes = null;
        if (typeof ArrayBuffer !== 'undefined' && rawInput instanceof ArrayBuffer) {
            bytes = new Uint8Array(rawInput);
        } else if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(rawInput)) {
            bytes = new Uint8Array(rawInput.buffer, rawInput.byteOffset, rawInput.byteLength);
        } else if (Array.isArray(rawInput)) {
            bytes = new Uint8Array(rawInput);
        }
        if (!bytes) return String(rawInput);

        if (typeof TextDecoder !== 'undefined') {
            try {
                return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
            } catch (utf8Err) {
                try {
                    return new TextDecoder('iso-8859-1').decode(bytes);
                } catch (latinErr) {}
            }
        }
        // Pure-JS ISO-8859-1 fallback when TextDecoder is unavailable
        let out = '';
        for (let i = 0; i < bytes.length; i++) {
            out += String.fromCharCode(bytes[i]);
        }
        return out;
    }

    function convertSrtToVtt(rawInput) {
        const decoded = decodeSubtitleBytes(rawInput);
        const normalized = String(decoded || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
        if (!normalized) return 'WEBVTT\n\n';
        if (/^WEBVTT/i.test(normalized)) return normalized;
        const converted = normalized.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2 --> $3.$4');
        return `WEBVTT\n\n${converted}\n`;
    }

    const srtToVttText = convertSrtToVtt;

    function buildCatalogPath(type, catalogId, extra = {}) {
        const parts = [];
        if (extra.search) parts.push(`search=${encodeURIComponent(extra.search)}`);
        if (extra.genre) parts.push(`genre=${encodeURIComponent(extra.genre)}`);
        if (typeof extra.skip === 'number' && extra.skip > 0) parts.push(`skip=${extra.skip}`);
        if (parts.length > 0) {
            return `/catalog/${encodeURIComponent(type)}/${encodeURIComponent(catalogId)}/${parts.join('&')}.json`;
        }
        return `/catalog/${encodeURIComponent(type)}/${encodeURIComponent(catalogId)}.json`;
    }

    function normalizeCountryText(rawCountry) {
        if (Array.isArray(rawCountry)) return rawCountry.filter(Boolean).join(', ');
        return rawCountry ? String(rawCountry).trim() : '';
    }

    function extractPopularityScore(meta) {
        if (!meta || typeof meta !== 'object') return 0;
        if (typeof meta.popularity === 'number' && Number.isFinite(meta.popularity)) {
            return meta.popularity;
        }
        if (meta.popularities && typeof meta.popularities === 'object') {
            let best = 0;
            for (const v of Object.values(meta.popularities)) {
                const n = Number(v);
                if (Number.isFinite(n) && n > best) best = n;
            }
            return best;
        }
        return 0;
    }

    function mapGenreToCinemeta(genreName) {
        const clean = String(genreName || '').replace(/^[^A-Za-z]+/, '').trim();
        if (!clean) return '';
        const aliasMap = {
            'Action & Adventure': 'Action',
            'Sci-Fi & Fantasy': 'Sci-Fi',
            'War & Politics': 'War'
        };
        return aliasMap[clean] || clean;
    }

    function matchesYearFilter(itemYearRaw, yearFilter) {
        if (!yearFilter) return true;
        const y = parseInt(itemYearRaw, 10);
        if (!Number.isFinite(y) || y <= 0) return false;
        if (yearFilter === 'Classics') return y < 2000;
        if (/^\d{4}s$/.test(yearFilter)) {
            const start = parseInt(yearFilter, 10);
            return y >= start && y <= start + 9;
        }
        return String(y) === String(yearFilter);
    }

    function normalizeMetaPreview(meta, addon) {
        if (!meta || !meta.id) return null;
        const genres = Array.isArray(meta.genres)
            ? meta.genres
            : (Array.isArray(meta.genre) ? meta.genre : []);
        const type = meta.type === 'series' ? 'series' : 'movie';
        const releaseInfo = String(meta.releaseInfo || meta.year || '');
        const year = extractYear(releaseInfo);
        const country = normalizeCountryText(meta.country);
        const popularity = extractPopularityScore(meta);
        const rawId = String(meta.id);
        const prefixedTmdb = rawId.match(/^tmdb:(\d+)$/i);
        const prefixedTvdb = rawId.match(/^tvdb:(\d+)$/i);
        return {
            id: meta.id,
            stremioId: meta.id,
            imdbId: meta.imdb_id || (/^tt\d+/i.test(rawId) ? rawId : null),
            tmdbId: meta.moviedb_id || meta.tmdb_id || (prefixedTmdb ? prefixedTmdb[1] : null),
            tvdbId: meta.tvdb_id || (prefixedTvdb ? prefixedTvdb[1] : null),
            addonId: addon ? addon.id : '',
            addonName: addon ? addon.name : 'Stremio',
            title: meta.name || meta.title || 'Untitled',
            type,
            poster: meta.poster || 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?auto=format&fit=crop&w=600&h=900&q=80',
            backdrop: meta.background || meta.poster || 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=1920&h=1080&q=80',
            rating: meta.imdbRating ? String(meta.imdbRating) : '7.5',
            year,
            releaseInfo,
            country,
            popularity,
            genre: genres.length > 0 ? genres : [type === 'series' ? 'TV Series' : 'Movie'],
            overview: meta.description || meta.overview || ''
        };
    }

    function normalizeMetaDetail(meta, type, addon) {
        const base = normalizeMetaPreview(meta, addon);
        if (!base) return null;
        base.duration = meta.runtime || (type === 'series' ? 'TV Series' : 'Movie');
        base.cast = Array.isArray(meta.cast) ? meta.cast.slice(0, 10) : [];
        base.director = Array.isArray(meta.director) ? meta.director : [];
        base.trailers = Array.isArray(meta.trailers) ? meta.trailers.map(t => ({
            id: t.source,
            name: t.type || 'Trailer',
            youtubeKey: t.source,
            youtubeUrl: `https://www.youtube.com/watch?v=${t.source}`,
            embedUrl: `https://www.youtube.com/embed/${t.source}?autoplay=1&modestbranding=1&rel=0`
        })) : [];

        if (base.type === 'series' && Array.isArray(meta.videos)) {
            const seasonMap = new Map();
            meta.videos.forEach(v => {
                const sNum = typeof v.season === 'number' ? v.season : 1;
                if (sNum <= 0) return;
                if (!seasonMap.has(sNum)) seasonMap.set(sNum, []);
                seasonMap.get(sNum).push({
                    id: v.id || `${base.stremioId}:${sNum}:${v.episode || v.number || 1}`,
                    stremioId: v.id || `${base.stremioId}:${sNum}:${v.episode || v.number || 1}`,
                    epNumber: v.episode || v.number || (seasonMap.get(sNum).length + 1),
                    seasonNumber: sNum,
                    title: v.title || v.name || `Episode ${v.episode || v.number || 1}`,
                    airDate: v.released ? String(v.released).slice(0, 10) : '',
                    duration: '45m',
                    thumb: v.thumbnail || '',
                    overview: v.overview || v.description || ''
                });
            });
            const seasonNums = Array.from(seasonMap.keys()).sort((a, b) => a - b);
            base.seasonsList = seasonNums.map(sn => {
                const eps = seasonMap.get(sn).sort((a, b) => a.epNumber - b.epNumber);
                return { seasonNumber: sn, name: `Season ${sn}`, episodeCount: eps.length };
            });
            base.totalSeasons = base.seasonsList.length;
            base.episodesBySeason = Object.fromEntries(seasonNums.map(sn => [sn, seasonMap.get(sn)]));
        }
        return base;
    }

    function parseStremioStream(raw, addon, defaultTitle = '') {
        if (!raw || typeof raw !== 'object') return null;

        const descText = raw.description || raw.title || '';
        const namePart = raw.name || (addon ? addon.name : 'Stremio');
        const firstLine = descText.split('\n')[0] || (raw.behaviorHints && raw.behaviorHints.filename) || `${namePart} Stream` || defaultTitle;
        const seedMatch = descText.match(/👤\s*(\d+)/);
        const sizeMatch = descText.match(/💾\s*([\d.]+\s*(?:GB|MB|TB))/i);
        const provMatch = descText.match(/⚙️\s*([^\n\r]+)/);
        const filename = (raw.behaviorHints && raw.behaviorHints.filename) || '';
        const tags = parseStreamTags(`${namePart} ${descText} ${firstLine} ${filename}`);

        const addonName = addon ? addon.name : 'Stremio';
        const addonId = addon ? addon.id : 'custom';

        const base = {
            addonId,
            addonName,
            addonLogo: addon ? addon.logo : '',
            label: namePart.replace(/\s+/g, ' ').trim(),
            name: firstLine,
            description: descText,
            filename,
            quality: tags.quality,
            hdrTags: tags.hdrTags,
            isDualAudio: tags.isDualAudio,
            isMultiAudio: tags.isMultiAudio,
            isHindi: tags.isHindi,
            audioBadge: tags.audioBadge,
            audioLanguages: tags.audioLanguages,
            seeds: seedMatch ? parseInt(seedMatch[1], 10) : 0,
            size: sizeMatch ? sizeMatch[1] : '',
            provider: provMatch ? provMatch[1].trim() : addonName,
            bingeGroup: (raw.behaviorHints && raw.behaviorHints.bingeGroup) || ''
        };

        if (raw.url && /^https?:\/\//i.test(raw.url)) {
            const reqHeaders = raw.behaviorHints && raw.behaviorHints.proxyHeaders && raw.behaviorHints.proxyHeaders.request;
            return {
                ...base,
                streamType: 'direct',
                url: raw.url,
                playbackUrl: appendProxyHeadersToUrl(raw.url, reqHeaders),
                proxyHeaders: reqHeaders || null,
                subtitles: Array.isArray(raw.subtitles) ? raw.subtitles : []
            };
        }

        if (raw.infoHash) {
            return {
                ...base,
                streamType: 'torrent',
                hash: raw.infoHash,
                infoHash: raw.infoHash,
                fileIdx: typeof raw.fileIdx === 'number' ? raw.fileIdx : null,
                magnet: buildMagnetUri(raw.infoHash, firstLine, raw.sources || [])
            };
        }

        if (raw.ytId) {
            return {
                ...base,
                streamType: 'youtube',
                ytId: raw.ytId,
                url: `https://www.youtube.com/watch?v=${raw.ytId}`,
                embedUrl: `https://www.youtube.com/embed/${raw.ytId}?autoplay=1&modestbranding=1&rel=0`
            };
        }

        if (raw.externalUrl) {
            return {
                ...base,
                streamType: 'external',
                url: raw.externalUrl
            };
        }

        return null;
    }

    const SUB_LANG_MAP = {
        eng: 'English', en: 'English',
        hin: 'Hindi', hi: 'Hindi',
        tam: 'Tamil', ta: 'Tamil',
        tel: 'Telugu', te: 'Telugu',
        mal: 'Malayalam', ml: 'Malayalam',
        ben: 'Bengali', bn: 'Bengali',
        mar: 'Marathi', mr: 'Marathi',
        kan: 'Kannada', kn: 'Kannada',
        pan: 'Punjabi', pa: 'Punjabi',
        spa: 'Spanish', es: 'Spanish',
        fre: 'French', fra: 'French', fr: 'French',
        ger: 'German', deu: 'German', de: 'German',
        ita: 'Italian', it: 'Italian',
        por: 'Portuguese', pt: 'Portuguese',
        pob: 'Portuguese (BR)', pb: 'Portuguese (BR)',
        ara: 'Arabic', ar: 'Arabic',
        rus: 'Russian', ru: 'Russian',
        jpn: 'Japanese', ja: 'Japanese',
        kor: 'Korean', ko: 'Korean',
        chi: 'Chinese', zho: 'Chinese', zh: 'Chinese',
        tur: 'Turkish', tr: 'Turkish',
        nld: 'Dutch', dut: 'Dutch', nl: 'Dutch',
        pol: 'Polish', pl: 'Polish',
        ron: 'Romanian', rum: 'Romanian', ro: 'Romanian',
        ind: 'Indonesian', id: 'Indonesian',
        vie: 'Vietnamese', vi: 'Vietnamese',
        tha: 'Thai', th: 'Thai',
        ukr: 'Ukrainian', uk: 'Ukrainian',
        heb: 'Hebrew', he: 'Hebrew',
        ces: 'Czech', cze: 'Czech', cs: 'Czech',
        srp: 'Serbian', sr: 'Serbian',
        hrv: 'Croatian', hr: 'Croatian',
        hun: 'Hungarian', hu: 'Hungarian',
        swe: 'Swedish', sv: 'Swedish',
        nor: 'Norwegian', no: 'Norwegian',
        dan: 'Danish', da: 'Danish',
        fin: 'Finnish', fi: 'Finnish',
        gre: 'Greek', ell: 'Greek', el: 'Greek',
        und: 'Unknown'
    };

    function formatSubtitleLanguage(langCode) {
        const key = String(langCode || 'und').trim().toLowerCase();
        return SUB_LANG_MAP[key] || (langCode ? String(langCode).toUpperCase() : 'SUB');
    }

    function subtitleLangRank(langCode) {
        const key = String(langCode || '').trim().toLowerCase();
        if (key === 'eng' || key === 'en') return 0;
        if (key === 'hin' || key === 'hi') return 1;
        if (key === 'tam' || key === 'ta' || key === 'tel' || key === 'te'
            || key === 'mal' || key === 'ml' || key === 'ben' || key === 'bn'
            || key === 'mar' || key === 'mr' || key === 'kan' || key === 'kn' || key === 'pan' || key === 'pa') return 2;
        if (key === 'spa' || key === 'es' || key === 'fre' || key === 'fra' || key === 'fr'
            || key === 'ger' || key === 'deu' || key === 'de' || key === 'ita' || key === 'it'
            || key === 'por' || key === 'pt' || key === 'pob' || key === 'ara' || key === 'ar'
            || key === 'rus' || key === 'ru' || key === 'jpn' || key === 'ja'
            || key === 'kor' || key === 'ko' || key === 'chi' || key === 'zho' || key === 'zh') return 3;
        return 4;
    }

    function buildSubtitleTrackObj(sub, addonName, idx) {
        const langCode = String(sub.lang || 'und').trim();
        const langName = formatSubtitleLanguage(langCode);
        const fileHint = String(sub.subtitleFileName || sub.movieReleaseName || sub.title || sub.name || '')
            .replace(/\.(srt|vtt|ass|ssa|sub)$/i, '')
            .trim();
        const shortHint = fileHint.length > 42 ? `${fileHint.slice(0, 39)}...` : fileHint;
        const label = shortHint
            ? `${langName} • ${shortHint}`
            : `${langName} (${addonName})`;
        return {
            id: sub.id || `${addonName}_${idx}`,
            lang: langCode,
            langName,
            fileName: fileHint,
            label,
            url: sub.url,
            addonName,
            isInline: Boolean(sub.isInline)
        };
    }

    function sortSubtitleTracks(tracks) {
        return (Array.isArray(tracks) ? tracks.slice() : []).sort((a, b) => {
            const inlineDiff = (a.isInline ? 0 : 1) - (b.isInline ? 0 : 1);
            if (inlineDiff !== 0) return inlineDiff;
            const rankDiff = subtitleLangRank(a.lang) - subtitleLangRank(b.lang);
            if (rankDiff !== 0) return rankDiff;
            return String(a.langName || a.lang || '').localeCompare(String(b.langName || b.lang || ''));
        });
    }

    const StremioAddons = {
        CINEMETA_MANIFEST_URL,
        OPEN_CINEMA_MANIFEST_URL,
        OPENSUBTITLES_V3_MANIFEST_URL,
        OPEN_SOURCE_CREDITS,

        normalizeManifestUrl,
        deriveBaseUrl,
        parseStreamTags,
        parseStremioStream,
        decodeSubtitleBytes,
        convertSrtToVtt,
        srtToVttText,
        formatSubtitleLanguage,
        sortSubtitleTracks,
        buildCatalogPath,

        getAddons() {
            try {
                const raw = localStorage.getItem(STORAGE_KEY);
                if (raw === null) {
                    const defaults = buildDefaultLegalAddons();
                    localStorage.setItem(STORAGE_KEY, JSON.stringify(defaults));
                    return defaults;
                }
                const parsed = JSON.parse(raw);
                return Array.isArray(parsed) ? parsed : [];
            } catch (e) {
                return buildDefaultLegalAddons();
            }
        },

        saveAddons(list) {
            try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.isArray(list) ? list : []));
                memCache.clear();
                return true;
            } catch (e) {
                return false;
            }
        },

        clearMemCache() {
            memCache.clear();
            revokeAllSubtitleBlobs();
        },
        revokeSubtitleBlobUrl,
        revokeAllSubtitleBlobs,

        resetToLegalDefaults() {
            const defaults = buildDefaultLegalAddons();
            this.saveAddons(defaults);
            return defaults;
        },

        getTorrServeUrl() {
            try {
                return (localStorage.getItem(TORRSERVE_KEY) || '').trim().replace(/\/+$/, '');
            } catch (e) {
                return '';
            }
        },

        setTorrServeUrl(url) {
            try {
                localStorage.setItem(TORRSERVE_KEY, (url || '').trim().replace(/\/+$/, ''));
                return true;
            } catch (e) {
                return false;
            }
        },

        buildTorrServeStreamUrl(torrentStream) {
            const base = this.getTorrServeUrl();
            if (!base || !torrentStream || !torrentStream.magnet) return '';
            const idx = typeof torrentStream.fileIdx === 'number' ? torrentStream.fileIdx : 1;
            return `${base}/stream?link=${encodeURIComponent(torrentStream.magnet)}&index=${idx}&play`;
        },

        async installAddon(rawUrl) {
            const manifestUrl = normalizeManifestUrl(rawUrl);
            if (manifestUrl === OPEN_CINEMA_MANIFEST_URL) {
                const openDef = buildDefaultLegalAddons()[0];
                const list = this.getAddons().filter(a => a.id !== openDef.id);
                list.unshift(openDef);
                this.saveAddons(list);
                return openDef;
            }

            const manifest = await fetchJson(manifestUrl);
            const list = this.getAddons();
            const existing = list.find(a => a.id === manifest.id || a.manifestUrl === manifestUrl);
            const normalized = normalizeAddonManifest(manifest, manifestUrl, existing || { enabled: true });

            const nextList = list.filter(a => a.id !== normalized.id && a.manifestUrl !== manifestUrl);
            nextList.push(normalized);
            this.saveAddons(nextList);
            return normalized;
        },

        toggleAddon(id, enabled) {
            const list = this.getAddons().map(a => a.id === id ? { ...a, enabled: Boolean(enabled) } : a);
            this.saveAddons(list);
            return list;
        },

        removeAddon(id) {
            const list = this.getAddons().filter(a => a.id !== id);
            this.saveAddons(list);
            return list;
        },

        moveAddon(id, delta) {
            const list = this.getAddons().slice();
            const idx = list.findIndex(a => a.id === id);
            const target = idx + delta;
            if (idx < 0 || target < 0 || target >= list.length) return list;
            const [item] = list.splice(idx, 1);
            list.splice(target, 0, item);
            this.saveAddons(list);
            return list;
        },

        getCatalogs(type) {
            const out = [];
            for (const addon of this.getAddons()) {
                if (!addonSupports(addon, 'catalog', type, null)) continue;
                for (const rawCat of (addon.catalogs || [])) {
                    const cat = normalizeCatalogDef(rawCat);
                    if (!cat || (type && cat.type !== type)) continue;
                    out.push({
                        ...cat,
                        addonId: addon.id,
                        addonName: addon.name,
                        baseUrl: addon.baseUrl,
                        isBuiltin: Boolean(addon.isBuiltin)
                    });
                }
            }
            return out;
        },

        async fetchCatalog(addonId, type, catalogId, extra = {}) {
            const addon = this.getAddons().find(a => a.id === addonId);
            if (!addon || addon.enabled === false) return [];

            if (addon.id === 'org.streamsutra.opencinema') {
                const q = (extra.search || '').trim().toLowerCase();
                const g = (extra.genre || '').trim().toLowerCase();
                return OPEN_CINEMA_ITEMS
                    .filter(it => !type || it.type === type)
                    .filter(it => !q || it.name.toLowerCase().includes(q) || it.description.toLowerCase().includes(q))
                    .filter(it => !g || it.genres.some(gen => gen.toLowerCase().includes(g)))
                    .map(it => normalizeMetaPreview(it, addon));
            }

            const path = buildCatalogPath(type, catalogId, extra);
            const data = await fetchJson(`${addon.baseUrl}${path}`);
            const metas = data && Array.isArray(data.metas) ? data.metas : [];
            return metas.map(m => normalizeMetaPreview(m, addon)).filter(Boolean);
        },

        async searchCatalogs(query, type) {
            const q = (query || '').trim();
            if (!q) return [];
            const searchable = this.getCatalogs(type).filter(c =>
                (c.extraSupported || []).includes('search')
            );
            const settled = await Promise.allSettled(
                searchable.map(c => this.fetchCatalog(c.addonId, c.type, c.id, { search: q }))
            );
            const seen = new Set();
            const merged = [];
            for (const res of settled) {
                if (res.status !== 'fulfilled') continue;
                for (const item of res.value) {
                    const key = `${item.type}:${item.id}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    merged.push(item);
                }
            }
            return merged;
        },

        mapGenreToCinemeta,

        matchesYearFilter,

        sortDiscoveryItems(items, sortBy = 'popularity.desc') {
            const list = Array.isArray(items) ? items.slice() : [];
            if (sortBy === 'vote_average.desc') {
                list.sort((a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0) || (b.popularity || 0) - (a.popularity || 0));
            } else if (sortBy === 'primary_release_date.desc' || sortBy === 'first_air_date.desc') {
                list.sort((a, b) => (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0) || (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0));
            } else {
                list.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
            }
            return list;
        },

        async discoverCatalogs({
            type = 'movie',
            quickType = '',
            genreName = '',
            language = '',
            year = '',
            sortBy = 'popularity.desc'
        } = {}) {
            const catalogs = this.getCatalogs(type);
            if (catalogs.length === 0) return { items: [], sourceLabel: 'No Catalogs', usedAddonCatalog: false };

            const mappedGenre = mapGenreToCinemeta(genreName);
            const curYear = new Date().getFullYear();
            const langProfile = {
                hi: { label: 'Hindi / Bollywood', seeds: ['hindi', 'bollywood', 'mumbai'], countryRe: /\bindia\b/i, textRe: /\b(hindi|bollywood|mumbai|delhi|punjabi)\b/i },
                south: { label: 'South Indian', seeds: ['telugu', 'tamil', 'malayalam', 'kannada'], countryRe: /\bindia\b/i, textRe: /\b(telugu|tamil|malayalam|kannada|hyderabad|chennai|kerala|tollywood|kollywood|south)\b/i },
                te: { label: 'Telugu', seeds: ['telugu', 'hyderabad'], countryRe: /\bindia\b/i, textRe: /\btelugu\b/i },
                ta: { label: 'Tamil', seeds: ['tamil', 'chennai'], countryRe: /\bindia\b/i, textRe: /\btamil\b/i },
                ml: { label: 'Malayalam', seeds: ['malayalam', 'kerala'], countryRe: /\bindia\b/i, textRe: /\bmalayalam\b/i },
                kn: { label: 'Kannada', seeds: ['kannada', 'bengaluru'], countryRe: /\bindia\b/i, textRe: /\bkannada\b/i },
                bn: { label: 'Bengali', seeds: ['bengali', 'kolkata'], countryRe: /\b(india|bangladesh)\b/i, textRe: /\bbengali\b/i },
                ko: { label: 'Korean', seeds: ['korean', 'seoul'], countryRe: /\b(korea|south korea)\b/i, textRe: /\b(korean|korea|seoul)\b/i },
                ja: { label: 'Japanese', seeds: mappedGenre.toLowerCase() === 'animation' ? ['anime', 'japanese'] : ['japanese', 'tokyo'], countryRe: /\bjapan\b/i, textRe: /\b(anime|japanese|japan|tokyo)\b/i },
                en: { label: 'English', seeds: [], countryRe: /\b(usa|united states|uk|united kingdom|canada|australia)\b/i, textRe: null }
            };

            const customAddonMatch = (() => {
                const customCats = catalogs.filter(c => !c.isBuiltin);
                if (customCats.length === 0) return null;
                const findByRe = (re) => customCats.find(c => re.test(`${c.name} ${c.id}`));
                if (quickType === 'bollywood' || language === 'hi') return findByRe(/bollywood|hindi/i);
                if (quickType === 'south' || ['te', 'ta', 'ml', 'kn'].includes(language)) return findByRe(/south|telugu|tamil|malayalam|kannada|indian/i);
                if (quickType === 'dual') return findByRe(/dual|dubbed|multi/i);
                if (language === 'ko') return findByRe(/korean|k-drama|kdrama/i);
                if (language === 'ja' && mappedGenre.toLowerCase() === 'animation') return findByRe(/anime/i);
                if (quickType === 'trending') return findByRe(/trend/i);
                return null;
            })();

            const dedupePush = (target, seen, list) => {
                for (const it of (list || [])) {
                    if (!it || !it.id) continue;
                    const key = `${it.type}:${it.id}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    target.push(it);
                }
            };

            let pool = [];
            const seen = new Set();
            let usedAddonCatalog = false;
            let sourceLabel = 'Cinemeta';

            if (customAddonMatch) {
                const extra = {};
                if (mappedGenre) extra.genre = mappedGenre;
                const items = await this.fetchCatalog(customAddonMatch.addonId, type, customAddonMatch.id, extra);
                dedupePush(pool, seen, items);
                if (pool.length > 0) {
                    usedAddonCatalog = true;
                    sourceLabel = customAddonMatch.addonName || customAddonMatch.name;
                }
            }

            const topCat = catalogs.find(c => c.id === 'top') || catalogs[0];
            const ratingCat = catalogs.find(c => c.id === 'imdbRating') || topCat;
            const yearCat = catalogs.find(c => c.id === 'year') || topCat;

            if (pool.length === 0) {
                const effRegionKey = (quickType === 'south' && !language) ? 'south' : ((quickType === 'bollywood' && !language) ? 'hi' : language);

                if (quickType === 'dual') {
                    // Merge high-popularity action/sci-fi/thriller & Indian pan-India hits (Cinemeta multi-query + catalog scan)
                    const extraBase = mappedGenre ? { genre: mappedGenre } : { genre: 'Action' };
                    const [actionTop, sciFiTop, searchHindi, searchDual] = await Promise.allSettled([
                        topCat ? this.fetchCatalog(topCat.addonId, type, topCat.id, extraBase) : Promise.resolve([]),
                        topCat && !mappedGenre ? this.fetchCatalog(topCat.addonId, type, topCat.id, { genre: 'Sci-Fi' }) : Promise.resolve([]),
                        this.searchCatalogs('hindi', type),
                        this.searchCatalogs('dubbed', type)
                    ]);
                    if (searchDual.status === 'fulfilled') dedupePush(pool, seen, searchDual.value);
                    if (searchHindi.status === 'fulfilled') dedupePush(pool, seen, searchHindi.value);
                    if (actionTop.status === 'fulfilled') dedupePush(pool, seen, actionTop.value);
                    if (sciFiTop.status === 'fulfilled') dedupePush(pool, seen, sciFiTop.value);
                    sourceLabel = 'Cinemeta + Dual-Audio Match';
                } else if (effRegionKey && langProfile[effRegionKey]) {
                    const prof = langProfile[effRegionKey];
                    const searches = prof.seeds.map(seed => this.searchCatalogs(seed, type));
                    const catFetches = [];
                    if (topCat) {
                        const topExtra = {};
                        if (mappedGenre) topExtra.genre = mappedGenre;
                        catFetches.push(this.fetchCatalog(topCat.addonId, type, topCat.id, topExtra));
                        catFetches.push(this.fetchCatalog(topCat.addonId, type, topCat.id, { ...topExtra, skip: 48 }));
                    }
                    if (yearCat && year && /^\d{4}$/.test(year)) {
                        catFetches.push(this.fetchCatalog(yearCat.addonId, type, yearCat.id, { genre: year }));
                    }
                    const settled = await Promise.allSettled([...searches, ...catFetches]);
                    const rawMerged = [];
                    const rawSeen = new Set();
                    for (const res of settled) {
                        if (res.status === 'fulfilled') dedupePush(rawMerged, rawSeen, res.value);
                    }
                    const isIndiaProfile = effRegionKey === 'hi' || effRegionKey === 'south' || ['te', 'ta', 'ml', 'kn'].includes(effRegionKey);
                    const matched = rawMerged.filter(it => {
                        const cStr = String(it.country || '');
                        const blob = `${it.title || ''} ${it.overview || ''}`;
                        if (effRegionKey === 'en') {
                            return prof.countryRe.test(cStr);
                        }
                        if (cStr && prof.countryRe.test(cStr)) {
                            if (effRegionKey === 'south') {
                                return prof.textRe.test(blob) || /baahubali|pushpa|kgf|rrr|kalki|salaar|kantara|vikram|jailer|leo|drishyam/i.test(it.title || '');
                            }
                            return true;
                        }
                        return Boolean(prof.textRe && prof.textRe.test(blob) && (!cStr || isIndiaProfile ? true : prof.countryRe.test(cStr)));
                    });
                    dedupePush(pool, seen, matched);
                    sourceLabel = `Cinemeta (${prof.label})`;
                } else if (quickType === 'latest' || year) {
                    const targetYears = [];
                    if (/^\d{4}$/.test(year)) {
                        targetYears.push(year);
                    } else if (quickType === 'latest') {
                        targetYears.push(String(curYear), String(curYear - 1));
                    } else if (/^\d{4}s$/.test(year)) {
                        const baseY = parseInt(year, 10);
                        targetYears.push(String(Math.min(curYear, baseY + 5)), String(baseY + 2), String(baseY));
                    }
                    const fetches = targetYears
                        .filter(() => Boolean(yearCat))
                        .map(y => this.fetchCatalog(yearCat.addonId, type, yearCat.id, { genre: y }));
                    if (year === 'Classics' && ratingCat) {
                        fetches.push(this.fetchCatalog(ratingCat.addonId, type, ratingCat.id, mappedGenre ? { genre: mappedGenre } : {}));
                        fetches.push(this.fetchCatalog(ratingCat.addonId, type, ratingCat.id, mappedGenre ? { genre: mappedGenre, skip: 48 } : { skip: 48 }));
                    } else if (topCat && (mappedGenre || /^\d{4}s$/.test(year))) {
                        fetches.push(this.fetchCatalog(topCat.addonId, type, topCat.id, mappedGenre ? { genre: mappedGenre } : {}));
                    }
                    const settled = await Promise.allSettled(fetches);
                    for (const res of settled) {
                        if (res.status === 'fulfilled') dedupePush(pool, seen, res.value);
                    }
                    sourceLabel = 'Cinemeta New / Year';
                } else if (quickType === 'top_rated') {
                    const extra = mappedGenre ? { genre: mappedGenre } : {};
                    if (ratingCat) {
                        dedupePush(pool, seen, await this.fetchCatalog(ratingCat.addonId, type, ratingCat.id, extra));
                    }
                    sourceLabel = ratingCat ? ratingCat.name : 'Featured';
                } else {
                    const targetCat = (sortBy === 'vote_average.desc' && ratingCat) ? ratingCat : topCat;
                    const extra = mappedGenre ? { genre: mappedGenre } : {};
                    if (targetCat) {
                        dedupePush(pool, seen, await this.fetchCatalog(targetCat.addonId, type, targetCat.id, extra));
                    }
                    sourceLabel = targetCat ? targetCat.name : 'Popular';
                }
            }

            // Apply consistent client-side genre & year filters across all sources
            let filtered = pool.filter(it => {
                if (mappedGenre) {
                    const genres = Array.isArray(it.genre) ? it.genre : [];
                    const hasGenre = genres.some(g => String(g).toLowerCase().includes(mappedGenre.toLowerCase()));
                    if (!hasGenre) return false;
                }
                if (year && !matchesYearFilter(it.year, year)) {
                    return false;
                }
                return true;
            });

            // Only re-sort explicitly when user asked for non-default sort OR merging multiple queries
            const effectiveSort = (quickType === 'top_rated' && sortBy === 'popularity.desc') ? 'vote_average.desc'
                : ((quickType === 'latest' && sortBy === 'popularity.desc') ? (type === 'series' ? 'first_air_date.desc' : 'primary_release_date.desc') : sortBy);

            if (effectiveSort !== 'popularity.desc' || filtered.some(it => (it.popularity || 0) > 0)) {
                filtered = this.sortDiscoveryItems(filtered, effectiveSort);
            }

            return {
                items: filtered,
                sourceLabel,
                usedAddonCatalog
            };
        },

        async fetchMeta(type, id) {
            if (!id) return null;
            const addons = this.getAddons().filter(a => addonSupports(a, 'meta', type, id));
            for (const addon of addons) {
                if (addon.id === 'org.streamsutra.opencinema') {
                    const found = OPEN_CINEMA_ITEMS.find(it => it.id === id);
                    if (found) return normalizeMetaDetail(found, type, addon);
                    continue;
                }
                try {
                    const data = await fetchJson(`${addon.baseUrl}/meta/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`);
                    if (data && data.meta) {
                        return normalizeMetaDetail(data.meta, type, addon);
                    }
                } catch (e) {
                    console.warn(`[StremioAddons] Meta fetch failed on ${addon.name}:`, e.message);
                }
            }
            return null;
        },

        async resolveStreamTargetCandidates({ type = 'movie', stremioId, imdbId, tmdbId, season, episode }) {
            const rawStremio = stremioId != null ? String(stremioId).trim() : '';
            const isNumericStremio = /^\d+$/.test(rawStremio);
            const effectiveTmdbId = tmdbId || (isNumericStremio ? rawStremio : '');
            const baseCandidates = [];

            // Never let a raw numeric TMDb ID mask a real IMDb/Stremio ID (e.g. tt..., open:..., kitsu:...)
            if (!isNumericStremio && rawStremio) {
                baseCandidates.push(rawStremio);
            }
            if (imdbId && !baseCandidates.includes(imdbId)) {
                baseCandidates.push(imdbId);
            }
            if (!baseCandidates.some(id => /^tt\d+/i.test(id)) && effectiveTmdbId && window.TmdbEngine && typeof window.TmdbEngine.getApiKey === 'function') {
                const apiKey = window.TmdbEngine.getApiKey();
                if (apiKey) {
                    try {
                        const ep = type === 'movie'
                            ? `https://api.themoviedb.org/3/movie/${effectiveTmdbId}/external_ids?api_key=${apiKey}`
                            : `https://api.themoviedb.org/3/tv/${effectiveTmdbId}/external_ids?api_key=${apiKey}`;
                        const ext = await fetchJson(ep);
                        if (ext && ext.imdb_id && !baseCandidates.includes(ext.imdb_id)) {
                            // Prefer IMDb external ID cleanly ahead of tmdb: fallback
                            baseCandidates.push(ext.imdb_id);
                        }
                    } catch (e) {
                        console.warn('[StremioAddons] TMDb external_ids lookup failed:', e && e.message);
                    }
                }
            }
            if (effectiveTmdbId) {
                const tmdbPrefixed = `tmdb:${effectiveTmdbId}`;
                if (!baseCandidates.includes(tmdbPrefixed)) {
                    baseCandidates.push(tmdbPrefixed);
                }
            }

            const formatted = [];
            for (const cid of baseCandidates) {
                if (!cid) continue;
                let finalCid = cid;
                if (type === 'series' && !/:\d+:\d+$/.test(finalCid) && !finalCid.startsWith('open:')) {
                    finalCid = `${finalCid}:${season || 1}:${episode || 1}`;
                }
                if (!formatted.includes(finalCid)) {
                    formatted.push(finalCid);
                }
            }
            return formatted;
        },

        async resolveStreamTargetId({ type = 'movie', stremioId, imdbId, tmdbId, season, episode }) {
            const candidates = await this.resolveStreamTargetCandidates({ type, stremioId, imdbId, tmdbId, season, episode });
            return candidates[0] || '';
        },

        async fetchStreams({ type = 'movie', stremioId, imdbId, tmdbId, season = 1, episode = 1, title = '' }) {
            const candidates = await this.resolveStreamTargetCandidates({ type, stremioId, imdbId, tmdbId, season, episode });
            const targetId = candidates[0] || '';
            const allAddons = this.getAddons();
            const addonTargets = [];
            for (const addon of allAddons) {
                const matchedCands = candidates.filter(cid => addonSupports(addon, 'stream', type, cid));
                if (matchedCands.length > 0) {
                    addonTargets.push({ addon, matchedCands });
                } else if (candidates.length === 0 && addonSupports(addon, 'stream', type, null)) {
                    addonTargets.push({ addon, matchedCands: [] });
                }
            }
            console.info(`[StremioAddons] fetchStreams type=${type} targetId=${targetId || 'none'} candidates=[${candidates.join(',')}] matchedAddons=${addonTargets.length}`);

            const directStreams = [];
            const torrentStreams = [];
            const externalStreams = [];
            const errors = [];
            const seenStreamKeys = new Set();

            await Promise.allSettled(addonTargets.map(async ({ addon, matchedCands }) => {
                if (addon.id === 'org.streamsutra.opencinema') {
                    const match = OPEN_CINEMA_ITEMS.find(it =>
                        it.id === targetId || matchedCands.includes(it.id) || (stremioId && it.id === stremioId)
                    );
                    if (match && Array.isArray(match.streams)) {
                        match.streams.forEach(s => {
                            const parsed = parseStremioStream(s, addon, title || match.name);
                            if (parsed && parsed.streamType === 'direct') {
                                const dedupKey = `direct|${parsed.url}`;
                                if (!seenStreamKeys.has(dedupKey)) {
                                    seenStreamKeys.add(dedupKey);
                                    directStreams.push(parsed);
                                }
                            }
                        });
                    }
                    return;
                }

                if (matchedCands.length === 0) return;
                const addonDeadlineMs = 7500;
                const queryAddon = async () => {
                    for (const cid of matchedCands) {
                        try {
                            const url = `${addon.baseUrl}/stream/${encodeURIComponent(type)}/${encodeURIComponent(cid)}.json`;
                            const data = await fetchJson(url, 5000, { useHostCooldown: true });
                            const rawList = data && Array.isArray(data.streams) ? data.streams : [];
                            if (rawList.length === 0) {
                                memCache.delete(`txt:${url}`);
                                continue;
                            }
                            for (const s of rawList) {
                                const parsed = parseStremioStream(s, addon, title);
                                if (!parsed) continue;
                                const identity = parsed.url || parsed.infoHash || parsed.ytId || parsed.name;
                                const dedupKey = `${parsed.streamType}|${identity}`;
                                if (seenStreamKeys.has(dedupKey)) continue;
                                seenStreamKeys.add(dedupKey);
                                if (parsed.streamType === 'direct') directStreams.push(parsed);
                                else if (parsed.streamType === 'torrent') torrentStreams.push(parsed);
                                else externalStreams.push(parsed);
                            }
                            break;
                        } catch (err) {
                            const msg = String(err && err.message || '');
                            console.warn(`[StremioAddons] Stream fetch failed on ${addon.name} (${cid}):`, msg);
                            errors.push({ addonId: addon.id, addonName: `${addon.name} (${cid})`, error: msg });
                            if (/timeout|aborted|cooldown/i.test(msg) || (err && err.name === 'AbortError')) {
                                markHostUnhealthy(`${addon.baseUrl}/manifest.json`, 'stream-timeout');
                                break;
                            }
                        }
                    }
                };
                let addonTimer = null;
                await Promise.race([
                    queryAddon(),
                    new Promise((resolve) => {
                        addonTimer = setTimeout(() => {
                            markHostUnhealthy(`${addon.baseUrl}/manifest.json`, 'addon-deadline');
                            errors.push({ addonId: addon.id, addonName: `${addon.name} (${targetId})`, error: 'Addon request deadline exceeded' });
                            resolve();
                        }, addonDeadlineMs);
                    })
                ]).finally(() => {
                    if (addonTimer) clearTimeout(addonTimer);
                });
            }));

            torrentStreams.sort((a, b) => (b.seeds || 0) - (a.seeds || 0));
            return { targetId, candidates, directStreams, torrentStreams, externalStreams, errors };
        },

        async fetchSubtitles({ type = 'movie', stremioId, imdbId, tmdbId, season = 1, episode = 1, allowPublicFallback = true }) {
            const candidates = await this.resolveStreamTargetCandidates({ type, stremioId, imdbId, tmdbId, season, episode });
            if (candidates.length === 0) return [];
            const tracks = [];
            const seenUrls = new Set();

            const pushAddonSubtitles = (subs, addonId, addonName) => {
                if (!Array.isArray(subs)) return 0;
                let added = 0;
                subs.forEach((sub, idx) => {
                    if (!sub || !sub.url || seenUrls.has(sub.url)) return;
                    seenUrls.add(sub.url);
                    tracks.push(buildSubtitleTrackObj({
                        ...sub,
                        id: sub.id || `${addonId}_${idx}`
                    }, addonName, idx));
                    added++;
                });
                return added;
            };

            const addons = this.getAddons();
            await Promise.allSettled(addons.map(async addon => {
                const matchedCands = candidates.filter(cid => addonSupports(addon, 'subtitles', type, cid));
                for (const cid of matchedCands) {
                    try {
                        const url = `${addon.baseUrl}/subtitles/${encodeURIComponent(type)}/${encodeURIComponent(cid)}.json`;
                        const data = await fetchJson(url);
                        const subs = data && Array.isArray(data.subtitles) ? data.subtitles : [];
                        const added = pushAddonSubtitles(subs, addon.id, addon.name);
                        if (added > 0) break;
                    } catch (e) {}
                }
            }));

            // Built-in public OpenSubtitles v3 fallback when no installed subtitle addon returned tracks
            if (tracks.length === 0 && allowPublicFallback !== false) {
                const imdbCands = candidates.filter(cid => /^tt\d+/i.test(cid));
                for (const cid of imdbCands) {
                    try {
                        const url = `${OPENSUBTITLES_V3_BASE_URL}/subtitles/${encodeURIComponent(type)}/${encodeURIComponent(cid)}.json`;
                        const data = await fetchJson(url);
                        const subs = data && Array.isArray(data.subtitles) ? data.subtitles : [];
                        const added = pushAddonSubtitles(subs, 'org.stremio.opensubtitlesv3', 'OpenSubtitles v3');
                        if (added > 0) break;
                    } catch (e) {}
                }
            }

            return sortSubtitleTracks(tracks);
        },

        async resolvePlayableSubtitleUrl(url) {
            if (!url) return '';
            if (String(url).startsWith('blob:') || String(url).startsWith('data:')) return url;
            try {
                let rawData = null;
                if (typeof fetch === 'function') {
                    try {
                        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
                        const timer = controller ? setTimeout(() => controller.abort(), 8500) : null;
                        const res = await fetch(url, controller ? { signal: controller.signal } : {});
                        if (timer) clearTimeout(timer);
                        if (res && res.ok) {
                            rawData = typeof res.arrayBuffer === 'function' ? await res.arrayBuffer() : await res.text();
                        }
                    } catch (fetchErr) {}
                }
                if (rawData === null) {
                    rawData = await fetchText(url);
                }
                const vttText = convertSrtToVtt(rawData);
                if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
                    const blobUrl = URL.createObjectURL(new Blob([vttText], { type: 'text/vtt;charset=utf-8' }));
                    activeSubBlobUrls.add(blobUrl);
                    return blobUrl;
                }
                return `data:text/vtt;charset=utf-8,${encodeURIComponent(vttText)}`;
            } catch (e) {
                return url;
            }
        },

        _normalizeStreamIdentityUrl(rawUrl) {
            const trimmed = String(rawUrl || '').trim();
            if (!trimmed) return '';
            try {
                const u = new URL(trimmed);
                const inner = u.searchParams.get('url');
                if (inner && /^https?:\/\//i.test(inner)) {
                    const iu = new URL(inner);
                    return `${iu.origin}${iu.pathname}`.toLowerCase();
                }
                for (const key of ['__ua', '__ref', '__hdrs', '__proxy']) {
                    u.searchParams.delete(key);
                }
                return u.toString().toLowerCase();
            } catch (e) {
                return trimmed
                    .replace(/([?&])__(ua|ref|proxy|hdrs)=[^&]*&?/gi, '$1')
                    .replace(/[?&]+$/, '')
                    .toLowerCase();
            }
        },

        _extractStreamHost(rawUrl) {
            const trimmed = String(rawUrl || '').trim();
            if (!trimmed) return '';
            try {
                const u = new URL(trimmed);
                const inner = u.searchParams.get('url');
                if (inner && /^https?:\/\//i.test(inner)) {
                    return new URL(inner).hostname.toLowerCase();
                }
                return (u.hostname || '').toLowerCase();
            } catch (e) {
                return '';
            }
        },

        _buildReleaseHint(stream) {
            if (!stream || typeof stream !== 'object') return '';
            const raw = String(stream.filename || stream.name || stream.label || '').toLowerCase();
            return raw
                .replace(/s\d{1,2}[\s._-]*e\d{1,3}/gi, ' ')
                .replace(/\b(?:ep|episode)[\s._-]*\d{1,3}\b/gi, ' ')
                .replace(/\.(mkv|mp4|avi|mov|webm|m3u8|txt)\b/gi, ' ')
                .replace(/[^a-z0-9]+/g, ' ')
                .trim();
        },

        _extractEpisodeTag(stream) {
            if (!stream || typeof stream !== 'object') return null;
            const hay = `${stream.filename || ''} ${stream.name || ''} ${stream.description || ''} ${stream.url || ''}`;
            const seMatch = hay.match(/s0*(\d{1,2})[\s._-]*e0*(\d{1,3})\b/i);
            if (seMatch) {
                return { season: parseInt(seMatch[1], 10), episode: parseInt(seMatch[2], 10) };
            }
            const epMatch = hay.match(/\b(?:ep|episode)[\s._-]*0*(\d{1,3})\b/i);
            if (epMatch) {
                return { season: null, episode: parseInt(epMatch[1], 10) };
            }
            return null;
        },

        extractSourceSignature(stream) {
            if (!stream || typeof stream !== 'object') return null;
            const rawUrl = String(stream.url || stream.playbackUrl || stream.embedUrl || '');
            return {
                addonId: String(stream.addonId || ''),
                addonName: String(stream.addonName || ''),
                bingeGroup: String(stream.bingeGroup || ''),
                streamType: String(stream.streamType || 'direct'),
                provider: String(stream.provider || ''),
                quality: String(stream.quality || ''),
                hdrTags: Array.isArray(stream.hdrTags) ? stream.hdrTags.slice() : [],
                audioBadge: String(stream.audioBadge || ''),
                isDualAudio: Boolean(stream.isDualAudio),
                isMultiAudio: Boolean(stream.isMultiAudio),
                isHindi: Boolean(stream.isHindi),
                label: String(stream.label || ''),
                name: String(stream.name || ''),
                cleanUrl: this._normalizeStreamIdentityUrl(rawUrl),
                urlHost: this._extractStreamHost(rawUrl),
                releaseHint: this._buildReleaseHint(stream)
            };
        },

        selectBestMatchingStream(resolved, preferredSource, options = {}) {
            if (!resolved || !preferredSource) return null;
            const torrServeConfigured = Boolean(options.torrServeConfigured);
            const directList = Array.isArray(resolved.directStreams)
                ? resolved.directStreams.filter(s => s && s.streamType !== 'external' && (s.playbackUrl || s.embedUrl || s.url))
                : [];
            const torrentList = (torrServeConfigured && Array.isArray(resolved.torrentStreams))
                ? resolved.torrentStreams.filter(s => s && s.infoHash)
                : [];

            const candidates = [...directList, ...torrentList];
            if (candidates.length === 0) return null;

            const norm = (v) => String(v || '').trim().toLowerCase();
            const prefBinge = norm(preferredSource.bingeGroup);
            const prefAddonId = norm(preferredSource.addonId);
            const prefAddonName = norm(preferredSource.addonName);
            const prefType = norm(preferredSource.streamType || 'direct');
            const prefQuality = norm(preferredSource.quality);
            const prefProvider = norm(preferredSource.provider);
            const prefHost = norm(preferredSource.urlHost);
            const prefCleanUrl = norm(preferredSource.cleanUrl);
            const prefRelease = norm(preferredSource.releaseHint);
            const prevEpisodeCleanUrl = norm(options.previousStreamUrl ? this._normalizeStreamIdentityUrl(options.previousStreamUrl) : '');
            const targetSeason = typeof options.season === 'number' ? options.season : null;
            const targetEpisode = typeof options.episode === 'number' ? options.episode : null;
            const prefHdr = new Set((preferredSource.hdrTags || []).map(norm).filter(Boolean));

            let bestStream = null;
            let bestScore = -1;

            for (const c of candidates) {
                let score = 0;
                const cBinge = norm(c.bingeGroup);
                const cAddonId = norm(c.addonId);
                const cAddonName = norm(c.addonName);
                const cType = norm(c.streamType || 'direct');
                const cQuality = norm(c.quality);
                const cProvider = norm(c.provider);
                const cRawUrl = c.url || c.playbackUrl || c.embedUrl || '';
                const cCleanUrl = this._normalizeStreamIdentityUrl(cRawUrl);
                const cHost = this._extractStreamHost(cRawUrl);
                const cRelease = this._buildReleaseHint(c);

                // Never replay the previous episode's identical file URL when transitioning episodes
                if (prevEpisodeCleanUrl && cCleanUrl && cCleanUrl === prevEpisodeCleanUrl) {
                    score -= 2000;
                } else if (!prevEpisodeCleanUrl && prefCleanUrl && cCleanUrl && cCleanUrl === prefCleanUrl) {
                    // Exact URL match on Continue Watching / Resume is strongly preferred
                    score += 600;
                }

                // Episode tag affinity & mismatch protection
                if (targetEpisode !== null) {
                    const epTag = this._extractEpisodeTag(c);
                    if (epTag) {
                        const sameEp = epTag.episode === targetEpisode && (epTag.season === null || targetSeason === null || epTag.season === targetSeason);
                        score += sameEp ? 450 : -1200;
                    }
                }

                if (prefBinge && cBinge && prefBinge === cBinge) score += 1000;
                if (prefAddonId && cAddonId && prefAddonId === cAddonId) score += 500;
                else if (prefAddonName && cAddonName && prefAddonName === cAddonName) score += 450;

                if (prefType && cType === prefType) score += 250;
                if (prefHost && cHost && prefHost === cHost) score += 180;
                if (prefQuality && cQuality && prefQuality === cQuality) score += 120;
                if (prefProvider && cProvider && prefProvider === cProvider) score += 80;
                if (prefRelease && cRelease && prefRelease === cRelease) score += 100;
                if (preferredSource.isDualAudio && c.isDualAudio) score += 40;
                if (preferredSource.isMultiAudio && c.isMultiAudio) score += 30;
                if (preferredSource.isHindi && c.isHindi) score += 40;
                if (prefHdr.size > 0 && Array.isArray(c.hdrTags)) {
                    for (const tag of c.hdrTags) {
                        if (prefHdr.has(norm(tag))) score += 20;
                    }
                }
                if (cType === 'torrent' && c.seeds > 0) {
                    score += Math.min(20, Math.floor(c.seeds / 10));
                }

                if (score > bestScore) {
                    bestScore = score;
                    bestStream = c;
                }
            }

            const minThreshold = 500;
            if (!bestStream || bestScore < minThreshold) return null;
            return {
                stream: bestStream,
                score: bestScore,
                streams: (bestStream.streamType === 'torrent') ? torrentList : directList
            };
        },

        // -------------------------------------------------------------
        // TheIntroDB v4 Integration (Intro, Recap, Preview & Credits)
        // -------------------------------------------------------------
        getTidbApiKey() {
            try {
                return String(localStorage.getItem(TIDB_API_KEY_STORAGE) || '').trim();
            } catch (e) {
                return '';
            }
        },

        setTidbApiKey(key) {
            try {
                const clean = String(key || '').trim();
                if (clean) {
                    localStorage.setItem(TIDB_API_KEY_STORAGE, clean);
                } else {
                    localStorage.removeItem(TIDB_API_KEY_STORAGE);
                }
                return true;
            } catch (e) {
                return false;
            }
        },

        collectTidbIdentities({ stremioId, imdbId, tmdbId, tvdbId } = {}) {
            const identities = [];
            const seen = new Set();
            const normalize = (pinnedParam, rawVal) => {
                const raw = String(rawVal == null ? '' : rawVal).trim();
                if (!raw) return null;
                const prefixed = raw.match(/^([A-Za-z]+):(.+)$/);
                const prefix = prefixed ? prefixed[1].toLowerCase() : null;
                const provider = (prefix === 'series' || prefix === 'movie') ? null : prefix;
                const rest = (prefixed ? prefixed[2] : raw).trim();
                if (!rest) return null;
                if (provider === 'imdb' || (!provider && (pinnedParam === 'imdb_id' || /^tt\d+/i.test(rest)))) {
                    const m = rest.match(/tt\d+/i);
                    return m ? { param: 'imdb_id', value: m[0] } : null;
                }
                if (provider === 'tvdb' || (!provider && pinnedParam === 'tvdb_id')) {
                    return /^\d+$/.test(rest) ? { param: 'tvdb_id', value: rest } : null;
                }
                if (provider === 'tmdb' || (!provider && pinnedParam === 'tmdb_id')) {
                    return /^\d+$/.test(rest) ? { param: 'tmdb_id', value: rest } : null;
                }
                if (!provider && /^\d+$/.test(rest)) {
                    return { param: 'tmdb_id', value: rest };
                }
                return null;
            };
            const push = (pinnedParam, rawVal) => {
                const ident = normalize(pinnedParam, rawVal);
                if (!ident) return;
                const key = `${ident.param}:${ident.value}`;
                if (seen.has(key)) return;
                seen.add(key);
                identities.push(ident);
            };
            push('imdb_id', imdbId);
            push(null, stremioId);
            push('tvdb_id', tvdbId);
            push('tmdb_id', tmdbId);
            return identities;
        },

        parseTidbSegments(json) {
            if (!json || typeof json !== 'object') return [];
            const kindLabels = {
                recap: 'Recap',
                intro: 'Intro',
                preview: 'Preview',
                credits: 'Credits'
            };
            const out = [];
            for (const kind of ['recap', 'intro', 'preview', 'credits']) {
                const list = Array.isArray(json[kind]) ? json[kind] : [];
                list.forEach((seg, idx) => {
                    if (!seg || typeof seg !== 'object') return;
                    const startMs = seg.start_ms == null ? 0 : Number(seg.start_ms);
                    const endMs = seg.end_ms == null ? null : Number(seg.end_ms);
                    if (!Number.isFinite(startMs) || startMs < 0) return;
                    if (endMs !== null && (!Number.isFinite(endMs) || (startMs <= 0 && endMs <= 0))) return;
                    if (endMs !== null && endMs <= startMs) return;
                    const startSec = startMs / 1000;
                    const endSec = endMs === null ? null : (endMs / 1000);
                    out.push({
                        key: `tidb:${kind}:${idx}:${Math.round(startSec)}`,
                        name: kindLabels[kind] || kind,
                        kind,
                        startSec,
                        endSec,
                        source: 'theintrodb'
                    });
                });
            }
            return out.sort((a, b) => a.startSec - b.startSec);
        },

        async _fetchTidbJson(url) {
            if (Date.now() < tidbRateLimitUntil) {
                return { status: 429, stop: true, data: null };
            }
            const headers = {};
            const apiKey = this.getTidbApiKey();
            if (apiKey) {
                headers.Authorization = `Bearer ${apiKey}`;
            }

            if (typeof fetch === 'function') {
                try {
                    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
                    const timer = controller ? setTimeout(() => controller.abort(), 7000) : null;
                    const fetchOpts = apiKey ? { headers } : {};
                    if (controller) fetchOpts.signal = controller.signal;
                    const res = await fetch(url, fetchOpts);
                    if (timer) clearTimeout(timer);

                    if (res.status === 204 || res.status === 404) {
                        return { status: res.status, stop: false, data: null };
                    }
                    if (res.status === 429) {
                        const body = await res.json().catch(() => null);
                        const retryRaw = (res.headers && typeof res.headers.get === 'function' && (res.headers.get('Retry-After') || res.headers.get('X-UsageLimit-Reset')))
                            || (body && body.retry_after_seconds);
                        const retrySec = Number(retryRaw);
                        const waitMs = (Number.isFinite(retrySec) && retrySec > 0)
                            ? Math.min(15 * 60 * 1000, Math.max(5000, retrySec * 1000))
                            : 60000;
                        tidbRateLimitUntil = Date.now() + waitMs;
                        return { status: 429, stop: true, data: null };
                    }
                    if (res.status >= 500) {
                        return { status: res.status, stop: true, data: null };
                    }
                    if (res.ok) {
                        const data = await res.json().catch(() => null);
                        return { status: res.status, stop: false, data };
                    }
                    return { status: res.status, stop: false, data: null };
                } catch (err) {
                    // Fall through to native AndroidBridge fallback on CORS/network failure
                }
            }

            if (typeof window !== 'undefined' && window.AndroidBridge) {
                const nativeRes = await nativeFetchAsync(url, { timeoutMs: 6500 });
                const txt = nativeRes && nativeRes.body;
                const status = nativeRes && typeof nativeRes.status === 'number' && nativeRes.status !== 0
                    ? nativeRes.status
                    : (txt && txt.trim() ? 200 : 0);
                if (status === 204 || status === 404) {
                    return { status, stop: false, data: null };
                }
                if (status === 429) {
                    tidbRateLimitUntil = Date.now() + 60000;
                    return { status: 429, stop: true, data: null };
                }
                if (status >= 500 || status <= 0) {
                    return { status, stop: true, data: null };
                }
                if (txt && txt.trim()) {
                    try {
                        return { status: 200, stop: false, data: JSON.parse(txt) };
                    } catch (e) {}
                }
            }

            return { status: 0, stop: true, data: null };
        },

        async fetchIntroDbSegments({ type = 'movie', stremioId, imdbId, tmdbId, tvdbId, season, episode, durationMs } = {}) {
            const identities = this.collectTidbIdentities({ stremioId, imdbId, tmdbId, tvdbId });
            if (identities.length === 0) return [];

            const isSeries = type === 'series' && season != null && episode != null;
            const cacheSuffix = isSeries ? `:S${season}E${episode}` : ':movie';

            for (const ident of identities) {
                const cacheKey = `${ident.param}=${ident.value}${cacheSuffix}`;
                const cached = tidbCache.get(cacheKey);
                if (cached && (Date.now() - cached.ts) < TIDB_CACHE_TTL_MS) {
                    if (cached.segments.length > 0 || ident === identities[identities.length - 1]) {
                        return cached.segments;
                    }
                    continue;
                }

                const qp = new URLSearchParams();
                qp.set(ident.param, ident.value);
                if (isSeries) {
                    qp.set('season', String(season));
                    qp.set('episode', String(episode));
                }
                if (typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0) {
                    qp.set('duration_ms', String(Math.round(durationMs)));
                }

                const url = `${THEINTRODB_API_BASE}/media?${qp.toString()}`;
                const res = await this._fetchTidbJson(url);
                if (res.data) {
                    const segments = this.parseTidbSegments(res.data);
                    tidbCache.set(cacheKey, { ts: Date.now(), segments });
                    if (segments.length > 0) {
                        console.info(`[TheIntroDB] Loaded ${segments.length} skip segment(s) via ${ident.param}=${ident.value}${cacheSuffix}`);
                        return segments;
                    }
                    console.info(`[TheIntroDB] Empty segment payload via ${ident.param}=${ident.value}${cacheSuffix}`);
                } else if (res.status === 204 || res.status === 404) {
                    tidbCache.set(cacheKey, { ts: Date.now(), segments: [] });
                    console.info(`[TheIntroDB] No submissions (${res.status}) for ${ident.param}=${ident.value}${cacheSuffix}`);
                } else if (res.status === 429) {
                    console.warn(`[TheIntroDB] Rate-limited (429) for ${ident.param}=${ident.value}${cacheSuffix}`);
                }
                if (res.stop) {
                    return [];
                }
            }
            return [];
        }
    };

    window.StremioAddons = StremioAddons;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = StremioAddons;
    }

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
