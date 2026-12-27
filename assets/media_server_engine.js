/**
 * StreamSutra Personal Media Server Engine (Phase 3 — Strict BYOC)
 * Shared by Android APK & Linux Desktop Electron.
 *
 * Connects to user's own local/self-hosted servers:
 * - Jellyfin & Emby REST APIs (Auth/API Key, Movies, Series, Seasons/Episodes, Search & Direct Play)
 * - WebDAV & HTTP Directory NAS Folders (PROPFIND XML + HTML directory fallback + Basic Auth)
 */
(function (root) {
    'use strict';

    const STORAGE_KEY = 'streamsutra_media_servers';
    const VIDEO_EXT_RE = /\.(mkv|mp4|m4v|webm|avi|mov|ts|m2ts|m3u8|mpd|flv|wmv)$/i;

    function getServers() {
        try {
            if (typeof localStorage === 'undefined') return [];
            const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
            return Array.isArray(raw) ? raw : [];
        } catch (e) {
            return [];
        }
    }

    function saveServers(list) {
        try {
            if (typeof localStorage === 'undefined') return false;
            localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.isArray(list) ? list : []));
            return true;
        } catch (e) {
            return false;
        }
    }

    function normalizeBaseUrl(rawUrl) {
        return String(rawUrl || '').trim().replace(/\/+$/, '');
    }

    function encodeBasicAuth(username, password) {
        const raw = `${username || ''}:${password || ''}`;
        if (typeof Buffer !== 'undefined') return `Basic ${Buffer.from(raw, 'utf8').toString('base64')}`;
        return `Basic ${btoa(unescape(encodeURIComponent(raw)))}`;
    }

    function embyAuthHeader(token = '') {
        const base = 'MediaBrowser Client="StreamSutra", Device="Android/Desktop", DeviceId="streamsutra-client", Version="1.5.5"';
        return token ? `${base}, Token="${token}"` : base;
    }

    async function httpText(url, { method = 'GET', headers = {}, body = null, timeoutMs = 9000 } = {}) {
        try {
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
            const init = { method, headers };
            if (body != null) init.body = body;
            if (controller) init.signal = controller.signal;
            const res = await fetch(url, init);
            if (timer) clearTimeout(timer);
            const text = await res.text();
            return { ok: res.ok, status: res.status, text };
        } catch (err) {
            // Non-blocking native fallback for Android LAN HTTP Mixed Content / CORS
            if (method === 'GET' && typeof root !== 'undefined' && typeof root.__nativeFetchAsync === 'function') {
                const nat = await root.__nativeFetchAsync(url, { extraHeaders: headers, timeoutMs });
                if (nat && nat.status > 0) {
                    return { ok: nat.status >= 200 && nat.status < 400, status: nat.status, text: nat.body || '' };
                }
            }
            throw err;
        }
    }

    async function httpJson(url, opts = {}) {
        const res = await httpText(url, opts);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return JSON.parse(res.text || '{}');
    }

    async function addOrUpdateServer(config) {
        const baseUrl = normalizeBaseUrl(config.baseUrl);
        if (!/^https?:\/\//i.test(baseUrl)) {
            throw new Error('Server URL must start with http:// or https://');
        }
        const type = ['jellyfin', 'emby', 'webdav'].includes(config.type) ? config.type : 'jellyfin';
        const entry = {
            id: config.id || `srv_${Date.now().toString(36)}`,
            type,
            name: String(config.name || (type === 'webdav' ? 'WebDAV / NAS' : `${type[0].toUpperCase()}${type.slice(1)} Server`)).trim(),
            baseUrl,
            username: String(config.username || '').trim(),
            password: String(config.password || ''),
            apiKey: String(config.apiKey || '').trim(),
            token: String(config.token || config.apiKey || '').trim(),
            userId: String(config.userId || '').trim()
        };

        if (type === 'jellyfin' || type === 'emby') {
            if (!entry.token && entry.username) {
                const authRes = await httpJson(`${baseUrl}/Users/AuthenticateByName`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Emby-Authorization': embyAuthHeader('')
                    },
                    body: JSON.stringify({ Username: entry.username, Pw: entry.password || '' })
                });
                entry.token = authRes.AccessToken || '';
                entry.userId = (authRes.User && authRes.User.Id) || entry.userId;
            }
            if (!entry.token) {
                throw new Error('Provide an API Key or valid Username/Password');
            }
            if (!entry.userId) {
                const users = await httpJson(`${baseUrl}/Users`, {
                    headers: { 'X-Emby-Authorization': embyAuthHeader(entry.token), 'X-Emby-Token': entry.token }
                });
                if (Array.isArray(users) && users.length > 0) {
                    const match = entry.username
                        ? users.find(u => String(u.Name || '').toLowerCase() === entry.username.toLowerCase())
                        : null;
                    entry.userId = (match || users[0]).Id || '';
                }
            }
            if (!entry.userId) {
                throw new Error('Connected to server, but could not resolve User ID');
            }
        } else {
            // Validate WebDAV / HTTP directory is reachable
            await listWebDavDirectory(entry, '');
        }

        const servers = getServers().filter(s => s.id !== entry.id && !(s.baseUrl === entry.baseUrl && s.type === entry.type));
        servers.unshift(entry);
        saveServers(servers);
        return entry;
    }

    function removeServer(serverId) {
        const next = getServers().filter(s => s.id !== serverId);
        saveServers(next);
        return next;
    }

    function buildJellyfinHeaders(server) {
        const tok = server.token || server.apiKey || '';
        return {
            'X-Emby-Authorization': embyAuthHeader(tok),
            'X-Emby-Token': tok
        };
    }

    function normalizeJellyfinItem(raw, server) {
        if (!raw || !raw.Id || !server) return null;
        const tok = encodeURIComponent(server.token || server.apiKey || '');
        const isSeries = raw.Type === 'Series';
        const isEpisode = raw.Type === 'Episode';
        const baseId = isEpisode && raw.SeriesId ? raw.SeriesId : raw.Id;
        const poster = `${server.baseUrl}/Items/${encodeURIComponent(baseId)}/Images/Primary?maxWidth=500&api_key=${tok}`;
        const backdrop = (raw.BackdropImageTags && raw.BackdropImageTags.length > 0)
            ? `${server.baseUrl}/Items/${encodeURIComponent(baseId)}/Images/Backdrop/0?maxWidth=1280&api_key=${tok}`
            : poster;
        const imdbId = raw.ProviderIds && (raw.ProviderIds.Imdb || raw.ProviderIds.imdb) ? String(raw.ProviderIds.Imdb || raw.ProviderIds.imdb) : undefined;
        const tmdbId = raw.ProviderIds && (raw.ProviderIds.Tmdb || raw.ProviderIds.tmdb) ? String(raw.ProviderIds.Tmdb || raw.ProviderIds.tmdb) : undefined;
        const year = raw.ProductionYear ? String(raw.ProductionYear) : '';
        const runMin = raw.RunTimeTicks ? Math.round(Number(raw.RunTimeTicks) / 600000000) : 0;

        return {
            id: `ms:${server.id}:${raw.Id}`,
            serverId: server.id,
            serverType: server.type,
            serverName: server.name,
            serverItemId: raw.Id,
            stremioId: imdbId || (tmdbId ? `tmdb:${tmdbId}` : undefined),
            imdbId,
            tmdbId,
            type: isSeries ? 'series' : 'movie',
            title: isEpisode ? (raw.SeriesName || raw.Name) : raw.Name,
            year,
            rating: raw.CommunityRating ? Number(raw.CommunityRating).toFixed(1) : 'NAS',
            duration: runMin > 0 ? `${runMin}m` : (isSeries ? 'Series' : 'Direct'),
            overview: raw.Overview || `Hosted on ${server.name}`,
            genre: Array.isArray(raw.Genres) && raw.Genres.length > 0 ? raw.Genres : [server.name],
            poster,
            backdrop,
            mediaServerStreamUrl: isSeries ? '' : buildJellyfinStreamUrl(server, raw.Id)
        };
    }

    function buildJellyfinStreamUrl(server, itemId) {
        const tok = encodeURIComponent(server.token || server.apiKey || '');
        const cleanId = encodeURIComponent(itemId);
        return `${server.baseUrl}/Videos/${cleanId}/stream?static=true&MediaSourceId=${cleanId}&api_key=${tok}`;
    }

    async function fetchJellyfinLibrary(server, { kind = 'Movie', limit = 30 } = {}) {
        if (!server || !server.userId) return [];
        const headers = buildJellyfinHeaders(server);
        let url;
        if (kind === 'Resume') {
            url = `${server.baseUrl}/Users/${encodeURIComponent(server.userId)}/Items/Resume?Limit=${limit}&Recursive=true&IncludeItemTypes=Movie,Episode&Fields=Overview,Genres,ProviderIds,RunTimeTicks,ProductionYear`;
        } else {
            const includeTypes = kind === 'Series' ? 'Series' : 'Movie';
            url = `${server.baseUrl}/Users/${encodeURIComponent(server.userId)}/Items?IncludeItemTypes=${includeTypes}&Recursive=true&SortBy=DateCreated,SortName&SortOrder=Descending&Limit=${limit}&Fields=Overview,Genres,ProviderIds,RunTimeTicks,ProductionYear`;
        }
        const data = await httpJson(url, { headers });
        const items = Array.isArray(data.Items) ? data.Items : [];
        return items.map(it => normalizeJellyfinItem(it, server)).filter(Boolean);
    }

    async function fetchJellyfinSeriesDetails(server, seriesItemId) {
        if (!server || !server.userId || !seriesItemId) return null;
        const headers = buildJellyfinHeaders(server);
        const [showData, seasonsData, epsData] = await Promise.all([
            httpJson(`${server.baseUrl}/Users/${encodeURIComponent(server.userId)}/Items/${encodeURIComponent(seriesItemId)}`, { headers }),
            httpJson(`${server.baseUrl}/Shows/${encodeURIComponent(seriesItemId)}/Seasons?userId=${encodeURIComponent(server.userId)}`, { headers }),
            httpJson(`${server.baseUrl}/Shows/${encodeURIComponent(seriesItemId)}/Episodes?userId=${encodeURIComponent(server.userId)}&Fields=Overview,RunTimeTicks`, { headers })
        ]);
        const base = normalizeJellyfinItem(showData, server);
        if (!base) return null;

        const seasonsList = (Array.isArray(seasonsData.Items) ? seasonsData.Items : []).map((s, idx) => ({
            seasonNumber: Number(s.IndexNumber || (idx + 1)),
            name: s.Name || `Season ${s.IndexNumber || (idx + 1)}`
        })).filter(s => s.seasonNumber > 0);

        const episodesBySeason = {};
        for (const ep of (Array.isArray(epsData.Items) ? epsData.Items : [])) {
            const sNum = Number(ep.ParentIndexNumber || 1);
            const eNum = Number(ep.IndexNumber || 1);
            if (!episodesBySeason[sNum]) episodesBySeason[sNum] = [];
            episodesBySeason[sNum].push({
                epNumber: eNum,
                title: ep.Name || `Episode ${eNum}`,
                overview: ep.Overview || '',
                streamUrl: buildJellyfinStreamUrl(server, ep.Id),
                serverItemId: ep.Id
            });
        }
        Object.keys(episodesBySeason).forEach(k => {
            episodesBySeason[k].sort((a, b) => a.epNumber - b.epNumber);
        });

        base.seasonsList = seasonsList.length > 0 ? seasonsList : Object.keys(episodesBySeason).map(n => ({ seasonNumber: Number(n), name: `Season ${n}` }));
        base.episodesBySeason = episodesBySeason;
        base.totalSeasons = base.seasonsList.length;
        return base;
    }

    async function findMatchingStreams({ type = 'movie', imdbId, tmdbId, title = '', season = 1, episode = 1 } = {}) {
        const servers = getServers().filter(s => s.type === 'jellyfin' || s.type === 'emby');
        if (servers.length === 0) return [];
        const results = [];

        await Promise.allSettled(servers.map(async (srv) => {
            if (!srv.userId) return;
            const headers = buildJellyfinHeaders(srv);
            if (type === 'movie') {
                const qp = new URLSearchParams({
                    IncludeItemTypes: 'Movie',
                    Recursive: 'true',
                    Limit: '8',
                    Fields: 'ProviderIds,MediaSources'
                });
                if (imdbId) qp.set('AnyProviderIdEquals', `imdb.${imdbId}`);
                else if (tmdbId) qp.set('AnyProviderIdEquals', `tmdb.${tmdbId}`);
                else if (title) qp.set('SearchTerm', title);
                else return;

                const data = await httpJson(`${srv.baseUrl}/Users/${encodeURIComponent(srv.userId)}/Items?${qp.toString()}`, { headers });
                const list = Array.isArray(data.Items) ? data.Items : [];
                for (const item of list) {
                    if (!imdbId && !tmdbId && title && String(item.Name || '').toLowerCase() !== title.toLowerCase()) continue;
                    const ms = Array.isArray(item.MediaSources) && item.MediaSources[0];
                    const url = buildJellyfinStreamUrl(srv, item.Id);
                    results.push({
                        addonId: srv.id,
                        addonName: `🗄️ ${srv.name}`,
                        name: (ms && ms.Name) || item.Name || title,
                        description: `${srv.type.toUpperCase()} Direct Play${ms && ms.Container ? ' • ' + ms.Container.toUpperCase() : ''}`,
                        streamType: 'direct',
                        url,
                        playbackUrl: url,
                        sizeBytes: (ms && Number(ms.Size)) || 0,
                        quality: 'Direct'
                    });
                }
            } else if (type === 'series' && title) {
                const qp = new URLSearchParams({
                    IncludeItemTypes: 'Series',
                    Recursive: 'true',
                    Limit: '3',
                    SearchTerm: title,
                    Fields: 'ProviderIds'
                });
                const shows = await httpJson(`${srv.baseUrl}/Users/${encodeURIComponent(srv.userId)}/Items?${qp.toString()}`, { headers });
                const showHit = (Array.isArray(shows.Items) ? shows.Items : []).find(s =>
                    (imdbId && s.ProviderIds && (s.ProviderIds.Imdb === imdbId || s.ProviderIds.imdb === imdbId))
                    || String(s.Name || '').toLowerCase() === title.toLowerCase()
                );
                if (showHit) {
                    const eps = await httpJson(`${srv.baseUrl}/Shows/${encodeURIComponent(showHit.Id)}/Episodes?userId=${encodeURIComponent(srv.userId)}&Season=${season}&Fields=MediaSources`, { headers });
                    const epHit = (Array.isArray(eps.Items) ? eps.Items : []).find(e => Number(e.IndexNumber) === Number(episode));
                    if (epHit) {
                        const url = buildJellyfinStreamUrl(srv, epHit.Id);
                        results.push({
                            addonId: srv.id,
                            addonName: `🗄️ ${srv.name}`,
                            name: `${showHit.Name} S${season}E${episode}: ${epHit.Name || ''}`,
                            description: `${srv.type.toUpperCase()} Direct Play`,
                            streamType: 'direct',
                            url,
                            playbackUrl: url,
                            quality: 'Direct'
                        });
                    }
                }
            }
        }));

        return results;
    }

    // =========================================================================
    // WEBDAV & HTTP DIRECTORY PARSING
    // =========================================================================
    function parseWebDavXml(xmlText, baseDirUrl) {
        const out = [];
        const respBlocks = String(xmlText || '').match(/<[^>]*:?response\b[^>]*>[\s\S]*?<\/[^>]*:?response>/gi) || [];
        let basePath = '';
        try { basePath = new URL(baseDirUrl).pathname.replace(/\/+$/, ''); } catch (e) {}

        for (const block of respBlocks) {
            const hrefMatch = block.match(/<[^>]*:?href[^>]*>([\s\S]*?)<\/[^>]*:?href>/i);
            if (!hrefMatch) continue;
            let rawHref = hrefMatch[1].trim();
            let resolvedUrl;
            try { resolvedUrl = new URL(rawHref, baseDirUrl).toString(); } catch (e) { continue; }
            let resolvedPath = '';
            try { resolvedPath = new URL(resolvedUrl).pathname.replace(/\/+$/, ''); } catch (e) {}
            if (resolvedPath === basePath) continue; // skip self directory entry

            const isDir = /<[^>]*:?collection\b/i.test(block) || rawHref.endsWith('/');
            if (!isDir && !VIDEO_EXT_RE.test(resolvedPath)) continue;

            const dispMatch = block.match(/<[^>]*:?displayname[^>]*>([\s\S]*?)<\/[^>]*:?displayname>/i);
            const lenMatch = block.match(/<[^>]*:?getcontentlength[^>]*>(\d+)<\/[^>]*:?getcontentlength>/i);
            const segName = decodeURIComponent((resolvedPath.split('/').filter(Boolean).pop()) || rawHref);
            const name = (dispMatch && dispMatch[1].trim()) ? dispMatch[1].trim() : segName;
            const sizeBytes = lenMatch ? parseInt(lenMatch[1], 10) : 0;
            out.push({ name, isDir, url: resolvedUrl, sizeBytes });
        }
        return out;
    }

    function parseHtmlDirectory(htmlText, baseDirUrl) {
        const out = [];
        const hrefRe = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
        let m;
        while ((m = hrefRe.exec(String(htmlText || ''))) !== null) {
            const rawHref = m[1].trim();
            if (!rawHref || rawHref.startsWith('?') || rawHref.startsWith('#') || rawHref === '../' || rawHref === '/') continue;
            let resolvedUrl;
            try { resolvedUrl = new URL(rawHref, baseDirUrl).toString(); } catch (e) { continue; }
            const isDir = rawHref.endsWith('/');
            if (!isDir && !VIDEO_EXT_RE.test(rawHref)) continue;
            const cleanText = m[2].replace(/<[^>]+>/g, '').trim() || decodeURIComponent(rawHref.split('/').filter(Boolean).pop() || rawHref);
            if (/^parent directory$/i.test(cleanText)) continue;
            out.push({ name: cleanText, isDir, url: resolvedUrl, sizeBytes: 0 });
        }
        return out;
    }

    function decorateWebDavPlaybackUrl(server, fileUrl) {
        if (!server || (!server.username && !server.password)) return fileUrl;
        const auth = encodeBasicAuth(server.username, server.password);
        const hdrBundle = encodeURIComponent(JSON.stringify({ Authorization: auth }));
        return `${fileUrl}${fileUrl.includes('?') ? '&' : '?'}__hdrs=${hdrBundle}`;
    }

    async function listWebDavDirectory(server, folderUrl = '') {
        const target = normalizeBaseUrl(folderUrl || server.baseUrl) + '/';
        const headers = {};
        if (server.username || server.password) {
            headers.Authorization = encodeBasicAuth(server.username, server.password);
        }

        let res;
        try {
            res = await httpText(target, {
                method: 'PROPFIND',
                headers: { ...headers, Depth: '1' },
                timeoutMs: 9000
            });
        } catch (err) {
            res = await httpText(target, { method: 'GET', headers, timeoutMs: 9000 });
        }

        if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
        const text = res.text || '';
        const items = /<\s*(?:[a-z0-9]+:)?multistatus\b/i.test(text)
            ? parseWebDavXml(text, target)
            : parseHtmlDirectory(text, target);

        items.sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)));
        return items.map(it => ({
            ...it,
            playbackUrl: it.isDir ? '' : decorateWebDavPlaybackUrl(server, it.url)
        }));
    }

    const MediaServerEngine = {
        getServers,
        saveServers,
        addOrUpdateServer,
        removeServer,
        fetchJellyfinLibrary,
        fetchJellyfinSeriesDetails,
        findMatchingStreams,
        parseWebDavXml,
        parseHtmlDirectory,
        listWebDavDirectory,
        decorateWebDavPlaybackUrl,
        buildJellyfinStreamUrl
    };

    root.MediaServerEngine = MediaServerEngine;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = MediaServerEngine;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
