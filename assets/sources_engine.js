/**
 * StreamSutra - Sources & Stream Discovery Engine
 * Bring-Your-Own-Content (BYOC) Open Architecture
 *
 * Bridges:
 * 1. Full Stremio v3 Addons (window.StremioAddons)
 * 2. Legacy user-configured P2P & Web Server entries
 * 3. Unified stream normalization (Direct HTTP/HLS, Torrents, Subtitles)
 */

(function(window) {
    'use strict';

    function getTmdbApiKey() {
        try {
            return (window.TmdbEngine && typeof window.TmdbEngine.getApiKey === 'function')
                ? window.TmdbEngine.getApiKey()
                : (localStorage.getItem('streamsutra_tmdb_api_key') || localStorage.getItem('tmdb_api_key') || '');
        } catch (e) {
            return '';
        }
    }

    function getTorrentProviderBase() {
        try {
            return localStorage.getItem('streamsutra_torrent_provider') || '';
        } catch (e) {
            return '';
        }
    }

    const DEFAULT_TRACKERS = [
        'udp://tracker.opentrackr.org:1337/announce',
        'udp://open.stealth.si:80/announce',
        'udp://tracker.torrent.eu.org:451/announce',
        'udp://explodie.org:6969/announce',
        'udp://tracker.dler.org:6969/announce',
        'udp://tracker.coppersurfer.tk:6969/announce'
    ];

    const SourcesEngine = {
        getTorrentProvider: getTorrentProviderBase,
        setTorrentProvider(url) {
            try {
                localStorage.setItem('streamsutra_torrent_provider', (url || '').trim());
                return true;
            } catch (e) {
                return false;
            }
        },

        async _fetchLegacyAddonStreams({ type = 'movie', imdbId, tmdbId, stremioId, season, episode, title = '' }) {
            const providerBase = getTorrentProviderBase().replace(/\/manifest\.json$/i, '').replace(/\/+$/, '');
            if (!providerBase) return { direct: [], torrent: [], external: [] };

            let targetId = '';
            const rawStremio = stremioId != null ? String(stremioId).trim() : '';
            const isNumericStremio = /^\d+$/.test(rawStremio);
            const effectiveTmdbId = tmdbId || (isNumericStremio ? rawStremio : '');

            if (window.StremioAddons && typeof window.StremioAddons.resolveStreamTargetId === 'function') {
                targetId = await window.StremioAddons.resolveStreamTargetId({
                    type,
                    stremioId: isNumericStremio ? undefined : stremioId,
                    imdbId,
                    tmdbId: effectiveTmdbId || null,
                    season,
                    episode
                });
            } else {
                let id = (!isNumericStremio && rawStremio) ? rawStremio : (imdbId || '');
                if (!id && effectiveTmdbId) {
                    const apiKey = getTmdbApiKey();
                    if (apiKey) {
                        try {
                            const endpoint = (type === 'movie')
                                ? `https://api.themoviedb.org/3/movie/${effectiveTmdbId}/external_ids?api_key=${apiKey}`
                                : `https://api.themoviedb.org/3/tv/${effectiveTmdbId}/external_ids?api_key=${apiKey}`;
                            const res = await fetch(endpoint);
                            if (res.ok) {
                                const ext = await res.json();
                                id = ext.imdb_id;
                            }
                        } catch (e) {}
                    }
                }
                if (!id && effectiveTmdbId) {
                    id = `tmdb:${effectiveTmdbId}`;
                }
                if (id) {
                    targetId = (type === 'series' && !/:\d+:\d+$/.test(id) && !id.startsWith('open:'))
                        ? `${id}:${season || 1}:${episode || 1}`
                        : id;
                }
            }
            if (!targetId) return { direct: [], torrent: [], external: [] };

            const queryPath = `/stream/${encodeURIComponent(type)}/${encodeURIComponent(targetId)}.json`;
            const url = `${providerBase}${queryPath}`;

            try {
                let data = null;
                try {
                    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
                    const timeoutId = controller ? setTimeout(() => controller.abort(), 6000) : null;
                    const response = await fetch(url, controller ? { signal: controller.signal } : {});
                    if (timeoutId) clearTimeout(timeoutId);
                    if (response && response.ok) {
                        data = await response.json();
                    }
                } catch (fetchErr) {}

                if (!data && typeof window.__nativeFetchAsync === 'function') {
                    try {
                        const nativeRes = await window.__nativeFetchAsync(url, { timeoutMs: 7000 });
                        if (nativeRes && nativeRes.body && nativeRes.body.trim()) {
                            data = JSON.parse(nativeRes.body);
                        }
                    } catch (e) {}
                } else if (!data && window.AndroidBridge) {
                    const nativeTxt = typeof window.AndroidBridge.fetchUrlWithHeaders === 'function'
                        ? window.AndroidBridge.fetchUrlWithHeaders(url, null, null)
                        : (typeof window.AndroidBridge.fetchUrl === 'function' ? window.AndroidBridge.fetchUrl(url) : '');
                    if (nativeTxt && nativeTxt.trim()) {
                        data = JSON.parse(nativeTxt);
                    }
                }
                if (!data || !Array.isArray(data.streams)) return { direct: [], torrent: [], external: [] };

                const addonMeta = { id: 'legacy-provider', name: 'BYOC Addon', logo: '' };
                const direct = [];
                const torrent = [];
                const external = [];
                for (const s of data.streams) {
                    if (window.StremioAddons && typeof window.StremioAddons.parseStremioStream === 'function') {
                        const parsed = window.StremioAddons.parseStremioStream(s, addonMeta, title);
                        if (!parsed) continue;
                        if (parsed.streamType === 'direct') direct.push(parsed);
                        else if (parsed.streamType === 'torrent') torrent.push(parsed);
                        else external.push(parsed);
                    } else {
                        const t = this.parseTorrentStream(s, title);
                        if (t) torrent.push(t);
                    }
                }
                return { direct, torrent, external };
            } catch (err) {
                console.warn('[SourcesEngine] Legacy provider fetch error:', err);
                return { direct: [], torrent: [], external: [] };
            }
        },

        /**
         * Unified Stremio Addons + Legacy BYOC stream resolution
         */
        async getAllStreams({ type = 'movie', imdbId, tmdbId, stremioId, season = 1, episode = 1, title = '' }) {
            let directStreams = [];
            let torrentStreams = [];
            let externalStreams = [];
            let errors = [];
            let targetId = stremioId || imdbId || '';

            const [stremioRes, mediaServerMatches] = await Promise.all([
                (window.StremioAddons && typeof window.StremioAddons.fetchStreams === 'function')
                    ? window.StremioAddons.fetchStreams({
                        type,
                        stremioId,
                        imdbId,
                        tmdbId,
                        season,
                        episode,
                        title
                    })
                    : Promise.resolve({ targetId, directStreams: [], torrentStreams: [], externalStreams: [], errors: [] }),
                (window.MediaServerEngine && typeof window.MediaServerEngine.findMatchingStreams === 'function')
                    ? window.MediaServerEngine.findMatchingStreams({ type, imdbId, tmdbId, title, season, episode }).catch(() => [])
                    : Promise.resolve([])
            ]);

            if (stremioRes) {
                targetId = stremioRes.targetId || targetId;
                directStreams = (stremioRes.directStreams || []).slice();
                torrentStreams = (stremioRes.torrentStreams || []).slice();
                externalStreams = (stremioRes.externalStreams || []).slice();
                errors = (stremioRes.errors || []).slice();
            }
            if (Array.isArray(mediaServerMatches) && mediaServerMatches.length > 0) {
                directStreams.unshift(...mediaServerMatches);
            }

            // Merge legacy single provider URL if set and not duplicated in StremioAddons
            const legacyBase = getTorrentProviderBase().replace(/\/manifest\.json$/i, '').replace(/\/+$/, '');
            const alreadyInAddons = legacyBase && window.StremioAddons && window.StremioAddons.getAddons().some(a => a.baseUrl === legacyBase);
            if (legacyBase && !alreadyInAddons) {
                const legacy = await this._fetchLegacyAddonStreams({ type, imdbId, tmdbId, stremioId, season, episode, title });
                directStreams.push(...legacy.direct);
                torrentStreams.push(...legacy.torrent);
                externalStreams.push(...legacy.external);
            }

            // Append custom user web server embeds if configured
            const webServers = this.getWebStreams({ type, tmdbId, imdbId, season, episode });
            for (const ws of webServers) {
                directStreams.push({
                    addonId: 'legacy-web',
                    addonName: ws.badge || 'Custom Server',
                    label: ws.name,
                    name: ws.name,
                    quality: 'HD',
                    streamType: 'embed',
                    url: ws.url,
                    playbackUrl: ws.url
                });
            }

            if (typeof window !== 'undefined' && window.SourceRanker && typeof window.SourceRanker.rankAndFilterStreams === 'function') {
                directStreams = window.SourceRanker.rankAndFilterStreams(directStreams);
                torrentStreams = window.SourceRanker.rankAndFilterStreams(torrentStreams);
                externalStreams = window.SourceRanker.rankAndFilterStreams(externalStreams);
            } else {
                torrentStreams.sort((a, b) => (b.seeds || 0) - (a.seeds || 0));
            }
            return { targetId, directStreams, torrentStreams, externalStreams, errors };
        },

        /**
         * Backward-compatible Torrent/Magnet query helper
         */
        async getTorrents(params) {
            const all = await this.getAllStreams(params || {});
            return all.torrentStreams;
        },

        /**
         * Parse raw Stremio/torrent stream object (delegates to StremioAddons when loaded)
         */
        parseTorrentStream(s, defaultTitle) {
            if (!s || !s.infoHash) return null;
            if (window.StremioAddons && typeof window.StremioAddons.parseStremioStream === 'function') {
                return window.StremioAddons.parseStremioStream(s, { id: 'byoc', name: 'BYOC', logo: '' }, defaultTitle);
            }
            const nameLine = (s.title || '').split('\n')[0] || (s.behaviorHints && s.behaviorHints.filename) || defaultTitle;
            const streamTrackers = (s.sources || []).filter(src => src.startsWith('tracker:')).map(src => src.replace('tracker:', ''));
            const trackers = Array.from(new Set([...streamTrackers, ...DEFAULT_TRACKERS]));
            let magnet = `magnet:?xt=urn:btih:${s.infoHash}&dn=${encodeURIComponent(nameLine)}`;
            for (const tr of trackers) magnet += `&tr=${encodeURIComponent(tr)}`;
            return { hash: s.infoHash, name: nameLine, seeds: 0, size: 'Unknown', provider: 'BYOC', quality: 'HD', audioBadge: '', audioLanguages: [], magnet };
        },

        /**
         * Get user-configured direct web embed servers (strict BYOC)
         */
        getWebStreams({ type = 'movie', tmdbId, imdbId, season = 1, episode = 1 }) {
            const id = imdbId || tmdbId;
            try {
                const stored = localStorage.getItem('streamsutra_web_servers');
                if (stored) {
                    const parsed = JSON.parse(stored);
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        return parsed.map(s => ({
                            name: s.name || 'Custom Server',
                            badge: s.badge || 'BYOC Server',
                            color: s.color || '#00d2ff',
                            url: (s.url || '')
                                .replace('{tmdbId}', tmdbId || '')
                                .replace('{imdbId}', imdbId || '')
                                .replace('{id}', id || '')
                                .replace('{season}', season)
                                .replace('{episode}', episode)
                        }));
                    }
                }
            } catch (e) {
                console.warn('[SourcesEngine] Error parsing custom web servers:', e);
            }
            return [];
        }
    };

    window.SourcesEngine = SourcesEngine;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = SourcesEngine;
    }

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
