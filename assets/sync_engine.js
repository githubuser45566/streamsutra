/**
 * StreamSutra Cross-Device Sync Engine (Phase 2)
 * Shared by Android APK & Linux Desktop Electron.
 *
 * Provides:
 * 1. Zero-Knowledge Encrypted GitHub Gist Sync (PBKDF2-SHA256 + AES-256-GCM via WebCrypto)
 *    with non-destructive two-way merging for Watch History, Per-Episode Progress,
 *    Watchlist, Favorites, Addons, Franchises, Ranker Prefs & Profiles.
 * 2. Optional Trakt.tv OAuth 2.0 Device-Code Pairing & Watched/Watchlist Sync.
 */
(function (root) {
    'use strict';

    const GIST_CONFIG_KEY = 'streamsutra_sync_gist_cfg';
    const TRAKT_AUTH_KEY = 'streamsutra_sync_trakt_auth';
    const GIST_FILENAME = 'streamsutra-sync.json';

    function readJson(key, fallback) {
        try {
            if (typeof localStorage === 'undefined') return fallback;
            const raw = localStorage.getItem(key);
            if (!raw) return fallback;
            const parsed = JSON.parse(raw);
            return parsed != null ? parsed : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function writeJson(key, val) {
        try {
            if (typeof localStorage === 'undefined') return false;
            localStorage.setItem(key, JSON.stringify(val));
            return true;
        } catch (e) {
            return false;
        }
    }

    function toBase64(uint8) {
        if (typeof Buffer !== 'undefined') {
            return Buffer.from(uint8).toString('base64');
        }
        let bin = '';
        for (let i = 0; i < uint8.length; i++) {
            bin += String.fromCharCode(uint8[i]);
        }
        return btoa(bin);
    }

    function fromBase64(b64) {
        if (typeof Buffer !== 'undefined') {
            return new Uint8Array(Buffer.from(String(b64 || ''), 'base64'));
        }
        const bin = atob(String(b64 || ''));
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
            out[i] = bin.charCodeAt(i);
        }
        return out;
    }

    function getCryptoObj() {
        if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
            return globalThis.crypto;
        }
        if (typeof window !== 'undefined' && window.crypto && window.crypto.subtle) {
            return window.crypto;
        }
        return null;
    }

    async function deriveAesKey(passphrase, saltBytes) {
        const c = getCryptoObj();
        if (!c || !c.subtle) throw new Error('WebCrypto SubtleCrypto is unavailable in this environment');
        const enc = new TextEncoder();
        const keyMat = await c.subtle.importKey(
            'raw',
            enc.encode(String(passphrase)),
            'PBKDF2',
            false,
            ['deriveKey']
        );
        return await c.subtle.deriveKey(
            {
                name: 'PBKDF2',
                salt: saltBytes,
                iterations: 100000,
                hash: 'SHA-256'
            },
            keyMat,
            { name: 'AES-GCM', length: 256 },
            false,
            ['encrypt', 'decrypt']
        );
    }

    async function encryptPayload(dataObj, passphrase) {
        const pass = String(passphrase || '').trim();
        if (!pass) {
            return {
                v: 1,
                alg: 'plain',
                updatedAt: Date.now(),
                payload: dataObj
            };
        }
        const c = getCryptoObj();
        const salt = c.getRandomValues(new Uint8Array(16));
        const iv = c.getRandomValues(new Uint8Array(12));
        const key = await deriveAesKey(pass, salt);
        const enc = new TextEncoder();
        const plainBytes = enc.encode(JSON.stringify(dataObj));
        const cipherBuf = await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes);
        return {
            v: 1,
            alg: 'PBKDF2-AES-256-GCM',
            iter: 100000,
            updatedAt: Date.now(),
            salt: toBase64(salt),
            iv: toBase64(iv),
            ct: toBase64(new Uint8Array(cipherBuf))
        };
    }

    async function decryptPayload(envelope, passphrase) {
        if (!envelope || typeof envelope !== 'object') {
            throw new Error('Empty or invalid sync envelope');
        }
        if (envelope.alg === 'plain' && envelope.payload) {
            return envelope.payload;
        }
        if (envelope.alg === 'PBKDF2-AES-256-GCM') {
            const pass = String(passphrase || '').trim();
            if (!pass) throw new Error('Sync passphrase required to decrypt remote data');
            const c = getCryptoObj();
            const salt = fromBase64(envelope.salt);
            const iv = fromBase64(envelope.iv);
            const ct = fromBase64(envelope.ct);
            const key = await deriveAesKey(pass, salt);
            try {
                const plainBuf = await c.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
                const dec = new TextDecoder();
                return JSON.parse(dec.decode(plainBuf));
            } catch (e) {
                throw new Error('Decryption failed — check your sync passphrase');
            }
        }
        if (envelope.watchHistory || envelope.watchlist || envelope.favorites) {
            return envelope;
        }
        throw new Error(`Unsupported sync format: ${envelope.alg || 'unknown'}`);
    }

    function mergeHistoryItem(localItem, remoteItem) {
        if (!localItem) return remoteItem;
        if (!remoteItem) return localItem;
        const lTs = Number(localItem.updatedAt || localItem.lastWatched || 0);
        const rTs = Number(remoteItem.updatedAt || remoteItem.lastWatched || 0);
        const base = rTs > lTs ? { ...localItem, ...remoteItem } : { ...remoteItem, ...localItem };

        const mergedEps = { ...(localItem.episodesProgress || {}), ...(remoteItem.episodesProgress || {}) };
        const allKeys = new Set([
            ...Object.keys(localItem.episodesProgress || {}),
            ...Object.keys(remoteItem.episodesProgress || {})
        ]);
        for (const k of allKeys) {
            const le = localItem.episodesProgress && localItem.episodesProgress[k];
            const re = remoteItem.episodesProgress && remoteItem.episodesProgress[k];
            if (le && re) {
                const lEpTs = Number(le.updatedAt || le.position || 0);
                const rEpTs = Number(re.updatedAt || re.position || 0);
                mergedEps[k] = rEpTs > lEpTs ? { ...le, ...re } : { ...re, ...le };
            }
        }
        if (Object.keys(mergedEps).length > 0) {
            base.episodesProgress = mergedEps;
        }
        base.updatedAt = Math.max(lTs, rTs);
        return base;
    }

    function mergeWatchHistory(localList, remoteList) {
        const map = new Map();
        for (const item of [...(localList || []), ...(remoteList || [])]) {
            if (!item || item.id == null) continue;
            const key = String(item.id);
            map.set(key, mergeHistoryItem(map.get(key), item));
        }
        return Array.from(map.values()).sort((a, b) => Number(b.updatedAt || b.lastWatched || 0) - Number(a.updatedAt || a.lastWatched || 0));
    }

    function mergeIdUnion(localList, remoteList, keyFn) {
        const seen = new Set();
        const out = [];
        for (const item of [...(localList || []), ...(remoteList || [])]) {
            if (!item) continue;
            const k = keyFn(item);
            if (!k || seen.has(k)) continue;
            seen.add(k);
            out.push(item);
        }
        return out;
    }

    function buildLocalSnapshot(overrides = {}) {
        const watchHistory = readJson('livetv_watch_history', []);
        const watchlist = readJson('livetv_watchlist', []);
        const favorites = readJson('livetv_favs', []);
        const profiles = readJson('streamsutra_profiles', []);
        const customFranchises = readJson('streamsutra_custom_franchises', []);
        const pinnedFranchises = readJson('streamsutra_pinned_franchises', []);
        const stremioAddons = readJson('streamsutra_stremio_addons', []);
        const rankerPrefs = readJson('streamsutra_ranker_prefs', null);
        const mediaServers = readJson('streamsutra_media_servers', []);
        return {
            schemaVersion: 2,
            updatedAt: Date.now(),
            watchHistory: Array.isArray(watchHistory) ? watchHistory : [],
            watchlist: Array.isArray(watchlist) ? watchlist : [],
            favorites: Array.isArray(favorites) ? favorites : [],
            profiles: Array.isArray(profiles) ? profiles : [],
            customFranchises: Array.isArray(customFranchises) ? customFranchises : [],
            pinnedFranchises: Array.isArray(pinnedFranchises) ? pinnedFranchises : [],
            stremioAddons: Array.isArray(stremioAddons) ? stremioAddons : [],
            mediaServers: Array.isArray(mediaServers) ? mediaServers : [],
            rankerPrefs,
            xmltvUrl: (typeof localStorage !== 'undefined' ? localStorage.getItem('livetv_xmltv_url') : '') || '',
            customIptvUrl: (typeof localStorage !== 'undefined' ? localStorage.getItem('custom_iptv_url') : '') || '',
            torrServeUrl: (typeof localStorage !== 'undefined' ? localStorage.getItem('streamsutra_torrserve_url') : '') || '',
            tmdbApiKey: (typeof localStorage !== 'undefined' ? (localStorage.getItem('streamsutra_tmdb_api_key') || localStorage.getItem('tmdb_api_key')) : '') || '',
            tidbApiKey: (typeof localStorage !== 'undefined' ? localStorage.getItem('streamsutra_tidb_api_key') : '') || '',
            ...overrides
        };
    }

    function mergeSnapshots(localSnap, remoteSnap) {
        const l = localSnap || buildLocalSnapshot();
        const r = remoteSnap || {};
        const lTs = Number(l.updatedAt || 0);
        const rTs = Number(r.updatedAt || 0);
        const remoteNewer = rTs > lTs;

        return {
            schemaVersion: 2,
            updatedAt: Math.max(lTs, rTs, Date.now()),
            watchHistory: mergeWatchHistory(l.watchHistory, r.watchHistory),
            watchlist: mergeIdUnion(l.watchlist, r.watchlist, i => String(i.id || i.imdbId || i.title || '')),
            favorites: Array.from(new Set([...(l.favorites || []), ...(r.favorites || [])])),
            profiles: mergeIdUnion(l.profiles, r.profiles, p => `${p.name || ''}:${p.url || p.server || ''}`),
            customFranchises: mergeIdUnion(l.customFranchises, r.customFranchises, f => String(f.id || f.name || '')),
            pinnedFranchises: mergeIdUnion(l.pinnedFranchises, r.pinnedFranchises, f => String(f.id || f.name || '')),
            stremioAddons: mergeIdUnion(l.stremioAddons, r.stremioAddons, a => String(a.manifestUrl || a.id || '')),
            mediaServers: mergeIdUnion(l.mediaServers, r.mediaServers, s => `${s.type || ''}:${s.baseUrl || ''}`),
            rankerPrefs: remoteNewer ? (r.rankerPrefs || l.rankerPrefs) : (l.rankerPrefs || r.rankerPrefs),
            xmltvUrl: (remoteNewer ? (r.xmltvUrl || l.xmltvUrl) : (l.xmltvUrl || r.xmltvUrl)) || '',
            customIptvUrl: (remoteNewer ? (r.customIptvUrl || l.customIptvUrl) : (l.customIptvUrl || r.customIptvUrl)) || '',
            torrServeUrl: (remoteNewer ? (r.torrServeUrl || l.torrServeUrl) : (l.torrServeUrl || r.torrServeUrl)) || '',
            tmdbApiKey: (l.tmdbApiKey || r.tmdbApiKey) || '',
            tidbApiKey: (l.tidbApiKey || r.tidbApiKey) || ''
        };
    }

    function applyMergedSnapshotToStorage(merged) {
        if (!merged || typeof localStorage === 'undefined') return false;
        writeJson('livetv_watch_history', merged.watchHistory || []);
        writeJson('livetv_watchlist', merged.watchlist || []);
        writeJson('livetv_favs', merged.favorites || []);
        if (Array.isArray(merged.profiles)) writeJson('streamsutra_profiles', merged.profiles);
        if (Array.isArray(merged.customFranchises)) writeJson('streamsutra_custom_franchises', merged.customFranchises);
        if (Array.isArray(merged.pinnedFranchises)) writeJson('streamsutra_pinned_franchises', merged.pinnedFranchises);
        if (Array.isArray(merged.stremioAddons) && merged.stremioAddons.length > 0) writeJson('streamsutra_stremio_addons', merged.stremioAddons);
        if (Array.isArray(merged.mediaServers)) writeJson('streamsutra_media_servers', merged.mediaServers);
        if (merged.rankerPrefs) writeJson('streamsutra_ranker_prefs', merged.rankerPrefs);
        if (merged.xmltvUrl) localStorage.setItem('livetv_xmltv_url', merged.xmltvUrl);
        if (merged.customIptvUrl) localStorage.setItem('custom_iptv_url', merged.customIptvUrl);
        if (merged.torrServeUrl) localStorage.setItem('streamsutra_torrserve_url', merged.torrServeUrl);
        if (merged.tmdbApiKey) {
            localStorage.setItem('streamsutra_tmdb_api_key', merged.tmdbApiKey);
            localStorage.setItem('tmdb_api_key', merged.tmdbApiKey);
        }
        if (merged.tidbApiKey) localStorage.setItem('streamsutra_tidb_api_key', merged.tidbApiKey);
        return true;
    }

    function getGistConfig() {
        return readJson(GIST_CONFIG_KEY, { gistToken: '', gistId: '', lastSyncAt: 0, lastStatus: '' });
    }

    function saveGistConfig(cfg) {
        const next = { ...getGistConfig(), ...(cfg || {}) };
        writeJson(GIST_CONFIG_KEY, next);
        return next;
    }

    async function syncWithGist({ token, gistId, passphrase, mode = 'two-way' } = {}) {
        const cfg = getGistConfig();
        const ghToken = String(token || cfg.gistToken || '').trim();
        let targetGistId = String(gistId || cfg.gistId || '').trim();
        if (!ghToken) throw new Error('Enter your GitHub Personal Access Token (gist scope)');

        const headers = {
            'Authorization': `Bearer ${ghToken}`,
            'Accept': 'application/vnd.github+json',
            'Content-Type': 'application/json'
        };

        let remoteSnap = null;
        if (targetGistId && mode !== 'push-only') {
            const getRes = await fetch(`https://api.github.com/gists/${encodeURIComponent(targetGistId)}`, { headers });
            if (getRes.status === 404) {
                targetGistId = '';
            } else if (!getRes.ok) {
                throw new Error(`GitHub Gist GET failed: HTTP ${getRes.status}`);
            } else {
                const gistData = await getRes.json();
                const fileObj = gistData && gistData.files && (gistData.files[GIST_FILENAME] || Object.values(gistData.files)[0]);
                if (fileObj && fileObj.content) {
                    const envelope = JSON.parse(fileObj.content);
                    remoteSnap = await decryptPayload(envelope, passphrase);
                }
            }
        }

        const localSnap = buildLocalSnapshot();
        const merged = (mode === 'pull-only' && remoteSnap)
            ? mergeSnapshots(localSnap, remoteSnap)
            : mergeSnapshots(localSnap, remoteSnap);

        applyMergedSnapshotToStorage(merged);

        if (mode !== 'pull-only') {
            const encrypted = await encryptPayload(merged, passphrase);
            const body = JSON.stringify({
                description: 'StreamSutra Encrypted Cross-Device Sync',
                public: false,
                files: {
                    [GIST_FILENAME]: {
                        content: JSON.stringify(encrypted, null, 2)
                    }
                }
            });
            const url = targetGistId
                ? `https://api.github.com/gists/${encodeURIComponent(targetGistId)}`
                : 'https://api.github.com/gists';
            const method = targetGistId ? 'PATCH' : 'POST';
            const saveRes = await fetch(url, { method, headers, body });
            if (!saveRes.ok) {
                throw new Error(`GitHub Gist save failed: HTTP ${saveRes.status}`);
            }
            const saved = await saveRes.json();
            if (saved && saved.id) {
                targetGistId = saved.id;
            }
        }

        const now = Date.now();
        saveGistConfig({
            gistToken: ghToken,
            gistId: targetGistId,
            lastSyncAt: now,
            lastStatus: `Synced (${merged.watchHistory.length} history, ${merged.watchlist.length} watchlist)`
        });

        return { gistId: targetGistId, merged, encrypted: Boolean(passphrase && String(passphrase).trim()) };
    }

    // =========================================================================
    // TRAKT.TV OAUTH 2.0 DEVICE-CODE FLOW & WATCH HISTORY / WATCHLIST SYNC
    // =========================================================================
    function getTraktAuth() {
        return readJson(TRAKT_AUTH_KEY, {
            clientId: '',
            clientSecret: '',
            accessToken: '',
            refreshToken: '',
            expiresAt: 0,
            lastSyncAt: 0
        });
    }

    function saveTraktAuth(patch) {
        const next = { ...getTraktAuth(), ...(patch || {}) };
        writeJson(TRAKT_AUTH_KEY, next);
        return next;
    }

    function clearTraktAuth() {
        return saveTraktAuth({ accessToken: '', refreshToken: '', expiresAt: 0, lastSyncAt: 0 });
    }

    async function startTraktDeviceAuth(clientId, clientSecret = '') {
        const cid = String(clientId || getTraktAuth().clientId || '').trim();
        if (!cid) throw new Error('Enter your Trakt API Client ID');
        saveTraktAuth({ clientId: cid, clientSecret: String(clientSecret || getTraktAuth().clientSecret || '').trim() });

        const res = await fetch('https://api.trakt.tv/oauth/device/code', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ client_id: cid })
        });
        if (!res.ok) throw new Error(`Trakt device code request failed (HTTP ${res.status})`);
        return await res.json();
    }

    async function pollTraktDeviceToken(deviceCode, clientId, clientSecret = '') {
        const auth = getTraktAuth();
        const cid = String(clientId || auth.clientId || '').trim();
        const csec = String(clientSecret || auth.clientSecret || '').trim();
        const body = { code: deviceCode, client_id: cid };
        if (csec) body.client_secret = csec;

        const res = await fetch('https://api.trakt.tv/oauth/device/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        if (res.status === 400) return { pending: true };
        if (res.status === 404 || res.status === 409 || res.status === 410 || res.status === 418) {
            return { expired: true, status: res.status };
        }
        if (!res.ok) throw new Error(`Trakt token exchange failed (HTTP ${res.status})`);
        const tok = await res.json();
        const expiresAt = Date.now() + ((Number(tok.expires_in) || 7776000) * 1000);
        saveTraktAuth({
            accessToken: tok.access_token || '',
            refreshToken: tok.refresh_token || '',
            expiresAt
        });
        return { authenticated: true, accessToken: tok.access_token };
    }

    function traktHeaders(auth) {
        return {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${auth.accessToken}`,
            'trakt-api-version': '2',
            'trakt-api-key': auth.clientId
        };
    }

    function mapTraktEntryToLocal(entry, mediaType) {
        const obj = mediaType === 'movie' ? entry.movie : entry.show;
        if (!obj || !obj.ids) return null;
        const imdbId = obj.ids.imdb || null;
        const tmdbId = obj.ids.tmdb || null;
        const id = imdbId || (tmdbId ? String(tmdbId) : '');
        if (!id) return null;
        const updatedAt = entry.last_watched_at ? Date.parse(entry.last_watched_at) : (entry.listed_at ? Date.parse(entry.listed_at) : Date.now());
        return {
            id,
            stremioId: imdbId || `tmdb:${tmdbId}`,
            imdbId,
            tmdbId,
            title: obj.title || 'Untitled',
            year: obj.year ? String(obj.year) : '',
            type: mediaType === 'show' ? 'series' : 'movie',
            poster: imdbId ? `https://images.metahub.space/poster/medium/${imdbId}/img` : '',
            percent: 100,
            completed: true,
            updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now()
        };
    }

    async function syncWithTrakt() {
        const auth = getTraktAuth();
        if (!auth.accessToken || !auth.clientId) {
            throw new Error('Pair Trakt with Device Code first');
        }
        const headers = traktHeaders(auth);

        // 1. Pull watched movies, watched shows & watchlist from Trakt
        const [mRes, sRes, wRes] = await Promise.all([
            fetch('https://api.trakt.tv/sync/watched/movies', { headers }),
            fetch('https://api.trakt.tv/sync/watched/shows', { headers }),
            fetch('https://api.trakt.tv/sync/watchlist', { headers })
        ]);
        if (mRes.status === 401) throw new Error('Trakt token expired — please re-pair');
        if (!mRes.ok || !sRes.ok) throw new Error(`Trakt sync read error (HTTP ${mRes.status}/${sRes.status})`);

        const watchedMovies = await mRes.json();
        const watchedShows = await sRes.json();
        const traktWatchlist = wRes.ok ? await wRes.json() : [];

        const remoteHistory = [];
        for (const m of (Array.isArray(watchedMovies) ? watchedMovies : [])) {
            const mapped = mapTraktEntryToLocal(m, 'movie');
            if (mapped) remoteHistory.push(mapped);
        }
        for (const sh of (Array.isArray(watchedShows) ? watchedShows : [])) {
            const mapped = mapTraktEntryToLocal(sh, 'show');
            if (mapped) remoteHistory.push(mapped);
        }

        const remoteWatchlist = [];
        for (const w of (Array.isArray(traktWatchlist) ? traktWatchlist : [])) {
            if (w && (w.movie || w.show)) {
                const mapped = mapTraktEntryToLocal(w, w.movie ? 'movie' : 'show');
                if (mapped) remoteWatchlist.push(mapped);
            }
        }

        const localHistory = readJson('livetv_watch_history', []);
        const localWatchlist = readJson('livetv_watchlist', []);

        // 2. Push locally completed movies & local watchlist items to Trakt
        const completedMoviesPayload = (Array.isArray(localHistory) ? localHistory : [])
            .filter(h => h && h.type === 'movie' && (h.completed || Number(h.percent) >= 90) && (h.imdbId || /^tt\d+/.test(String(h.id || ''))))
            .map(h => ({ ids: { imdb: h.imdbId || h.id } }));

        const watchlistMoviesPayload = (Array.isArray(localWatchlist) ? localWatchlist : [])
            .filter(w => w && w.type !== 'series' && (w.imdbId || /^tt\d+/.test(String(w.id || ''))))
            .map(w => ({ ids: { imdb: w.imdbId || w.id } }));

        const watchlistShowsPayload = (Array.isArray(localWatchlist) ? localWatchlist : [])
            .filter(w => w && w.type === 'series' && (w.imdbId || /^tt\d+/.test(String(w.id || ''))))
            .map(w => ({ ids: { imdb: w.imdbId || w.id } }));

        if (completedMoviesPayload.length > 0) {
            await fetch('https://api.trakt.tv/sync/history', {
                method: 'POST',
                headers,
                body: JSON.stringify({ movies: completedMoviesPayload })
            }).catch(() => {});
        }
        if (watchlistMoviesPayload.length > 0 || watchlistShowsPayload.length > 0) {
            await fetch('https://api.trakt.tv/sync/watchlist', {
                method: 'POST',
                headers,
                body: JSON.stringify({ movies: watchlistMoviesPayload, shows: watchlistShowsPayload })
            }).catch(() => {});
        }

        const mergedHistory = mergeWatchHistory(localHistory, remoteHistory);
        const mergedWatchlist = mergeIdUnion(localWatchlist, remoteWatchlist, i => String(i.imdbId || i.id || ''));
        writeJson('livetv_watch_history', mergedHistory);
        writeJson('livetv_watchlist', mergedWatchlist);
        saveTraktAuth({ lastSyncAt: Date.now() });

        return {
            historyCount: mergedHistory.length,
            watchlistCount: mergedWatchlist.length,
            pulledHistory: remoteHistory.length,
            pulledWatchlist: remoteWatchlist.length
        };
    }

    const SyncEngine = {
        encryptPayload,
        decryptPayload,
        buildLocalSnapshot,
        mergeWatchHistory,
        mergeSnapshots,
        applyMergedSnapshotToStorage,
        getGistConfig,
        saveGistConfig,
        syncWithGist,
        getTraktAuth,
        saveTraktAuth,
        clearTraktAuth,
        startTraktDeviceAuth,
        pollTraktDeviceToken,
        syncWithTrakt
    };

    root.SyncEngine = SyncEngine;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = SyncEngine;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
