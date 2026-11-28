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
                    title: 'Tears of Steel (HD MP4)\nBlender Foundation CC-BY',
                    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4'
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
                    name: 'Open Cinema\n1080p MP4',
                    title: 'Sintel (HD MP4)\nBlender Foundation CC-BY',
                    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4'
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
    const activeSubBlobUrls = new Set();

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

    async function fetchText(url, timeoutMs = 8500, options = {}) {
        const cacheKey = `txt:${url}`;
        const skipCache = Boolean(options && options.skipCache);
        if (!skipCache) {
            const cached = memCache.get(cacheKey);
            if (cached && (Date.now() - cached.ts) < 300000) {
                return cached.val;
            }
        }

        let errLast = null;
        try {
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
            const res = await fetch(url, controller ? { signal: controller.signal } : {});
            if (timer) clearTimeout(timer);
            if (res && res.ok) {
                const txt = await res.text();
                if (!skipCache) setMemCache(cacheKey, txt);
                return txt;
            }
            errLast = new Error(`HTTP ${res ? res.status : 'error'}`);
        } catch (err) {
            errLast = err;
        }

        // Native AndroidBridge fallback bypasses WebView CORS and LAN restrictions cleanly
        if (window.AndroidBridge && typeof window.AndroidBridge.fetchUrlWithHeaders === 'function') {
            const nativeTxt = window.AndroidBridge.fetchUrlWithHeaders(url, null, null);
            if (nativeTxt && nativeTxt.trim()) {
                if (!skipCache) setMemCache(cacheKey, nativeTxt);
                return nativeTxt;
            }
            if (typeof window.AndroidBridge.getLastFetchHttpStatus === 'function') {
                const status = window.AndroidBridge.getLastFetchHttpStatus();
                if (status >= 400) {
                    errLast = new Error(`HTTP ${status}`);
                }
            }
        } else if (window.AndroidBridge && typeof window.AndroidBridge.fetchUrl === 'function') {
            const nativeTxt = window.AndroidBridge.fetchUrl(url);
            if (nativeTxt && nativeTxt.trim()) {
                if (!skipCache) setMemCache(cacheKey, nativeTxt);
                return nativeTxt;
            }
            if (typeof window.AndroidBridge.getLastFetchHttpStatus === 'function') {
                const status = window.AndroidBridge.getLastFetchHttpStatus();
                if (status >= 400) {
                    errLast = new Error(`HTTP ${status}`);
                }
            }
        }

        throw errLast || new Error(`Failed fetching ${url}`);
    }

    async function fetchJson(url, timeoutMs = 8500, options = {}) {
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

    function normalizeMetaPreview(meta, addon) {
        if (!meta || !meta.id) return null;
        const genres = Array.isArray(meta.genres)
            ? meta.genres
            : (Array.isArray(meta.genre) ? meta.genre : []);
        const type = meta.type === 'series' ? 'series' : 'movie';
        const year = extractYear(meta.releaseInfo || meta.year);
        return {
            id: meta.id,
            stremioId: meta.id,
            imdbId: meta.imdb_id || (/^tt\d+/i.test(meta.id) ? meta.id : null),
            tmdbId: null,
            addonId: addon ? addon.id : '',
            addonName: addon ? addon.name : 'Stremio',
            title: meta.name || meta.title || 'Untitled',
            type,
            poster: meta.poster || 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?auto=format&fit=crop&w=600&h=900&q=80',
            backdrop: meta.background || meta.poster || 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=1920&h=1080&q=80',
            rating: meta.imdbRating ? String(meta.imdbRating) : '7.5',
            year,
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
                for (const cid of matchedCands) {
                    try {
                        const url = `${addon.baseUrl}/stream/${encodeURIComponent(type)}/${encodeURIComponent(cid)}.json`;
                        const data = await fetchJson(url);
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
                        console.warn(`[StremioAddons] Stream fetch failed on ${addon.name} (${cid}):`, err && err.message);
                        errors.push({ addonId: addon.id, addonName: `${addon.name} (${cid})`, error: err.message });
                    }
                }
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
        }
    };

    window.StremioAddons = StremioAddons;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = StremioAddons;
    }

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
