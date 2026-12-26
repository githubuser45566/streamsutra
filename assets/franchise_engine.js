/**
 * StreamSutra Franchise & Universe Engine
 * Resolves connected movies & series (e.g. Dune, John Wick, LOTR, Baahubali, MCU)
 * across TMDb Collections and zero-key Stremio Cinemeta catalogs, and manages custom universes.
 */
(function (root) {
    'use strict';

    const STORAGE_KEY_CUSTOM = 'streamsutra_custom_franchises';
    const STORAGE_KEY_PINNED = 'streamsutra_pinned_franchises';

    // Curated cross-format seeds ensure zero-key BYOC mode resolves major universes (Movies + Series) cleanly
    const CURATED_UNIVERSES = [
        {
            id: 'universe:dune',
            name: 'Dune Universe',
            aliases: ['dune', 'dune part one', 'dune part two', 'dune part three', 'dune messiah', 'dune prophecy'],
            parts: [
                { id: 'tt0087182', imdbId: 'tt0087182', type: 'movie', title: 'Dune (1984)', year: '1984', order: 1 },
                { id: 'tt1160419', imdbId: 'tt1160419', type: 'movie', title: 'Dune: Part One', year: '2021', order: 2 },
                { id: 'tt15239678', imdbId: 'tt15239678', type: 'movie', title: 'Dune: Part Two', year: '2024', order: 3 },
                { id: 'tt10466872', imdbId: 'tt10466872', type: 'series', title: 'Dune: Prophecy', year: '2024', order: 4 },
                { id: 'tt15239679', imdbId: 'tt15239679', type: 'movie', title: 'Dune: Part Three', year: '2026', order: 5, upcoming: true }
            ]
        },
        {
            id: 'universe:johnwick',
            name: 'John Wick Universe',
            aliases: ['john wick', 'ballerina', 'the continental'],
            parts: [
                { id: 'tt2911666', imdbId: 'tt2911666', type: 'movie', title: 'John Wick', year: '2014', order: 1 },
                { id: 'tt4425200', imdbId: 'tt4425200', type: 'movie', title: 'John Wick: Chapter 2', year: '2017', order: 2 },
                { id: 'tt6146586', imdbId: 'tt6146586', type: 'movie', title: 'John Wick: Chapter 3 - Parabellum', year: '2019', order: 3 },
                { id: 'tt10366206', imdbId: 'tt10366206', type: 'movie', title: 'John Wick: Chapter 4', year: '2023', order: 4 },
                { id: 'tt6486762', imdbId: 'tt6486762', type: 'series', title: 'The Continental', year: '2023', order: 5 },
                { id: 'tt7181546', imdbId: 'tt7181546', type: 'movie', title: 'Ballerina', year: '2025', order: 6 }
            ]
        },
        {
            id: 'universe:lotr',
            name: 'Middle-earth Saga',
            aliases: ['lord of the rings', 'the hobbit', 'rings of power'],
            parts: [
                { id: 'tt0120737', imdbId: 'tt0120737', type: 'movie', title: 'The Lord of the Rings: The Fellowship of the Ring', year: '2001', order: 1 },
                { id: 'tt0167261', imdbId: 'tt0167261', type: 'movie', title: 'The Lord of the Rings: The Two Towers', year: '2002', order: 2 },
                { id: 'tt0167260', imdbId: 'tt0167260', type: 'movie', title: 'The Lord of the Rings: The Return of the King', year: '2003', order: 3 },
                { id: 'tt0903624', imdbId: 'tt0903624', type: 'movie', title: 'The Hobbit: An Unexpected Journey', year: '2012', order: 4 },
                { id: 'tt1170358', imdbId: 'tt1170358', type: 'movie', title: 'The Hobbit: The Desolation of Smaug', year: '2013', order: 5 },
                { id: 'tt2310332', imdbId: 'tt2310332', type: 'movie', title: 'The Hobbit: The Battle of the Five Armies', year: '2014', order: 6 },
                { id: 'tt7631058', imdbId: 'tt7631058', type: 'series', title: 'The Lord of the Rings: The Rings of Power', year: '2022', order: 7 }
            ]
        },
        {
            id: 'universe:baahubali',
            name: 'Baahubali Saga',
            aliases: ['baahubali', 'bahubali'],
            parts: [
                { id: 'tt2631186', imdbId: 'tt2631186', type: 'movie', title: 'Baahubali: The Beginning', year: '2015', order: 1 },
                { id: 'tt4849438', imdbId: 'tt4849438', type: 'movie', title: 'Baahubali 2: The Conclusion', year: '2017', order: 2 }
            ]
        },
        {
            id: 'universe:kgf',
            name: 'K.G.F / Prashanth Neel Universe',
            aliases: ['k.g.f', 'kgf', 'salaar'],
            parts: [
                { id: 'tt7838252', imdbId: 'tt7838252', type: 'movie', title: 'K.G.F: Chapter 1', year: '2018', order: 1 },
                { id: 'tt10698680', imdbId: 'tt10698680', type: 'movie', title: 'K.G.F: Chapter 2', year: '2022', order: 2 },
                { id: 'tt13927994', imdbId: 'tt13927994', type: 'movie', title: 'Salaar: Part 1 - Ceasefire', year: '2023', order: 3 }
            ]
        },
        {
            id: 'universe:maddock',
            name: 'Maddock Supernatural Universe',
            aliases: ['stree', 'bhediya', 'munjya', 'roohi', 'thama'],
            parts: [
                { id: 'tt8108202', imdbId: 'tt8108202', type: 'movie', title: 'Stree', year: '2018', order: 1 },
                { id: 'tt10098288', imdbId: 'tt10098288', type: 'movie', title: 'Roohi', year: '2021', order: 2 },
                { id: 'tt14099334', imdbId: 'tt14099334', type: 'movie', title: 'Bhediya', year: '2022', order: 3 },
                { id: 'tt27995594', imdbId: 'tt27995594', type: 'movie', title: 'Munjya', year: '2024', order: 4 },
                { id: 'tt27510174', imdbId: 'tt27510174', type: 'movie', title: 'Stree 2: Sarkate Ka Aatank', year: '2024', order: 5 }
            ]
        }
    ];

    function getStorage() {
        try {
            return (typeof localStorage !== 'undefined') ? localStorage : null;
        } catch (e) {
            return null;
        }
    }

    function normalizeTitleKey(str) {
        return String(str || '')
            .toLowerCase()
            .replace(/\(\d{4}\)/g, ' ')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
    }

    function extractFranchiseRoot(rawTitle) {
        let s = String(rawTitle || '').trim();
        if (!s) return '';
        s = s.replace(/\s*\(\d{4}\)\s*$/g, '').trim();
        // Strip ": Part Two", ": Chapter 3", ": Reloaded", etc.
        const colonIdx = s.indexOf(':');
        if (colonIdx > 2) {
            const left = s.slice(0, colonIdx).trim();
            if (left.length >= 3 && !/^(the|a|an|marvel|dc)$/i.test(left)) {
                s = left;
            }
        }
        s = s
            .replace(/\b(part|chapter|vol\.?|volume|episode|book)\s*([0-9]+|one|two|three|four|five|six|i|ii|iii|iv|v|vi)\b.*$/i, '')
            .replace(/\s+(?:i{1,3}|iv|v|vi{0,3}|ix|x|[2-9])$/i, '')
            .replace(/[^a-zA-Z0-9\s]+$/g, '')
            .trim();
        return s.toLowerCase();
    }

    function itemMatchKey(item) {
        if (!item) return '';
        if (item.imdbId && /^tt\d+/i.test(String(item.imdbId))) return String(item.imdbId).toLowerCase();
        if (item.id && /^tt\d+/i.test(String(item.id))) return String(item.id).toLowerCase();
        return `${item.type || 'movie'}:${normalizeTitleKey(item.title)}:${item.year || ''}`;
    }

    function itemsMatch(a, b) {
        if (!a || !b) return false;
        const aImdb = (a.imdbId || (String(a.id || '').startsWith('tt') ? a.id : '') || '').toLowerCase();
        const bImdb = (b.imdbId || (String(b.id || '').startsWith('tt') ? b.id : '') || '').toLowerCase();
        if (aImdb && bImdb && aImdb === bImdb) return true;
        if (a.id != null && b.id != null && String(a.id) === String(b.id) && (a.type || 'movie') === (b.type || 'movie')) {
            return true;
        }
        const aTitle = normalizeTitleKey(a.title);
        const bTitle = normalizeTitleKey(b.title);
        return Boolean(aTitle && bTitle && aTitle === bTitle && (!a.year || !b.year || String(a.year) === String(b.year)));
    }

    function sortPartsChronologically(parts) {
        const currentYear = new Date().getFullYear();
        return (parts || []).slice().sort((a, b) => {
            if (typeof a.order === 'number' && typeof b.order === 'number' && a.order !== b.order) {
                return a.order - b.order;
            }
            const da = String(a.releaseDate || (a.year ? `${a.year}-01-01` : '9999-99-99'));
            const db = String(b.releaseDate || (b.year ? `${b.year}-01-01` : '9999-99-99'));
            if (da !== db) return da.localeCompare(db);
            const ya = parseInt(a.year || '9999', 10) || (currentYear + 5);
            const yb = parseInt(b.year || '9999', 10) || (currentYear + 5);
            if (ya !== yb) return ya - yb;
            return String(a.title || '').localeCompare(String(b.title || ''));
        });
    }

    function dedupeAndMergeParts(primaryParts, extraParts) {
        const out = [];
        for (const raw of [...(primaryParts || []), ...(extraParts || [])]) {
            if (!raw || !raw.title) continue;
            const existing = out.find(p => itemsMatch(p, raw));
            if (existing) {
                if (!existing.poster && raw.poster) existing.poster = raw.poster;
                if (!existing.backdrop && raw.backdrop) existing.backdrop = raw.backdrop;
                if (!existing.rating && raw.rating) existing.rating = raw.rating;
                if (!existing.year && raw.year) existing.year = raw.year;
                if (!existing.imdbId && raw.imdbId) existing.imdbId = raw.imdbId;
                if (!existing.tmdbId && raw.tmdbId) existing.tmdbId = raw.tmdbId;
                if (!existing.stremioId && raw.stremioId) existing.stremioId = raw.stremioId;
                if (!existing.releaseDate && raw.releaseDate) existing.releaseDate = raw.releaseDate;
                if (typeof raw.order === 'number' && typeof existing.order !== 'number') existing.order = raw.order;
            } else {
                out.push({
                    ...raw,
                    type: raw.type || 'movie',
                    stremioId: raw.stremioId || raw.imdbId || (typeof raw.id === 'string' && !/^\d+$/.test(raw.id) ? raw.id : undefined)
                });
            }
        }
        return sortPartsChronologically(out);
    }

    function readJsonArray(key) {
        const ls = getStorage();
        if (!ls) return [];
        try {
            const parsed = JSON.parse(ls.getItem(key) || '[]');
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [];
        }
    }

    function writeJsonArray(key, arr) {
        const ls = getStorage();
        if (!ls) return false;
        try {
            ls.setItem(key, JSON.stringify(Array.isArray(arr) ? arr : []));
            return true;
        } catch (e) {
            return false;
        }
    }

    function getCustomFranchises() {
        return readJsonArray(STORAGE_KEY_CUSTOM);
    }

    function saveCustomFranchises(list) {
        return writeJsonArray(STORAGE_KEY_CUSTOM, list);
    }

    function getPinnedFranchises() {
        return readJsonArray(STORAGE_KEY_PINNED);
    }

    function savePinnedFranchises(list) {
        return writeJsonArray(STORAGE_KEY_PINNED, list);
    }

    function createCustomFranchise(name, initialItem = null) {
        const cleanName = String(name || '').trim();
        if (!cleanName) return null;
        const list = getCustomFranchises();
        const existing = list.find(f => String(f.name || '').toLowerCase() === cleanName.toLowerCase());
        if (existing) {
            if (initialItem) addItemToFranchise(existing.id, initialItem);
            return existing;
        }
        const entry = {
            id: `custom:${Date.now().toString(36)}`,
            name: cleanName,
            isCustom: true,
            updatedAt: Date.now(),
            parts: initialItem ? [compactPart(initialItem, 1)] : []
        };
        list.unshift(entry);
        saveCustomFranchises(list);
        return entry;
    }

    function fallbackPosterForPart(part) {
        if (part && part.poster) return part.poster;
        const imdb = part && (part.imdbId || (String(part.id || '').startsWith('tt') ? part.id : ''));
        if (imdb && /^tt\d+$/i.test(String(imdb))) {
            return `https://images.metahub.space/poster/medium/${imdb}/img`;
        }
        return 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?auto=format&fit=crop&w=600&h=900&q=80';
    }

    function compactPart(item, orderNum) {
        const imdb = item.imdbId || (String(item.id || '').startsWith('tt') ? item.id : undefined);
        const poster = fallbackPosterForPart({ ...item, imdbId: imdb });
        return {
            id: item.id,
            stremioId: item.stremioId || imdb || (typeof item.id === 'string' && !/^\d+$/.test(item.id) ? item.id : undefined),
            imdbId: imdb,
            tmdbId: item.tmdbId || (/^\d+$/.test(String(item.id || '')) ? item.id : undefined),
            type: item.type === 'series' ? 'series' : 'movie',
            title: item.title || 'Untitled',
            year: item.year || '',
            releaseDate: item.releaseDate || (item.year ? `${item.year}-01-01` : ''),
            poster,
            backdrop: item.backdrop || poster,
            rating: item.rating || '8.0',
            genre: Array.isArray(item.genre) ? item.genre : [],
            upcoming: Boolean(item.upcoming),
            order: typeof orderNum === 'number' ? orderNum : undefined
        };
    }

    function addItemToFranchise(franchiseId, item) {
        if (!franchiseId || !item) return false;
        const list = getCustomFranchises();
        const target = list.find(f => f.id === franchiseId);
        if (!target) return false;
        target.parts = Array.isArray(target.parts) ? target.parts : [];
        if (!target.parts.some(p => itemsMatch(p, item))) {
            target.parts.push(compactPart(item, target.parts.length + 1));
            target.updatedAt = Date.now();
            saveCustomFranchises(list);
            return true;
        }
        return false;
    }

    function removeItemFromFranchise(franchiseId, itemOrId) {
        const list = getCustomFranchises();
        const target = list.find(f => f.id === franchiseId);
        if (!target || !Array.isArray(target.parts)) return false;
        const needle = (typeof itemOrId === 'object') ? itemOrId : { id: itemOrId };
        const before = target.parts.length;
        target.parts = target.parts.filter(p => !itemsMatch(p, needle) && String(p.id) !== String(itemOrId));
        target.parts.forEach((p, idx) => { p.order = idx + 1; });
        target.updatedAt = Date.now();
        saveCustomFranchises(list);
        return target.parts.length !== before;
    }

    function moveItemInFranchise(franchiseId, itemId, direction) {
        const list = getCustomFranchises();
        const target = list.find(f => f.id === franchiseId);
        if (!target || !Array.isArray(target.parts)) return false;
        const idx = target.parts.findIndex(p => String(p.id) === String(itemId) || (p.imdbId && String(p.imdbId) === String(itemId)));
        if (idx < 0) return false;
        const nextIdx = idx + (direction < 0 ? -1 : 1);
        if (nextIdx < 0 || nextIdx >= target.parts.length) return false;
        const tmp = target.parts[idx];
        target.parts[idx] = target.parts[nextIdx];
        target.parts[nextIdx] = tmp;
        target.parts.forEach((p, i) => { p.order = i + 1; });
        target.updatedAt = Date.now();
        saveCustomFranchises(list);
        return true;
    }

    function deleteCustomFranchise(franchiseId) {
        const custom = getCustomFranchises();
        const nextCustom = custom.filter(f => f.id !== franchiseId);
        if (nextCustom.length !== custom.length) {
            saveCustomFranchises(nextCustom);
            return true;
        }
        const pinned = getPinnedFranchises();
        const nextPinned = pinned.filter(f => f.id !== franchiseId);
        if (nextPinned.length !== pinned.length) {
            savePinnedFranchises(nextPinned);
            return true;
        }
        return false;
    }

    function pinFranchise(franchise) {
        if (!franchise || !franchise.name || !Array.isArray(franchise.parts) || franchise.parts.length === 0) return false;
        const list = getPinnedFranchises().filter(f => f.id !== franchise.id && f.name.toLowerCase() !== franchise.name.toLowerCase());
        list.unshift({
            id: franchise.id || `pinned:${normalizeTitleKey(franchise.name)}`,
            name: franchise.name,
            isCustom: false,
            updatedAt: Date.now(),
            parts: franchise.parts.map(p => compactPart(p, p.order))
        });
        savePinnedFranchises(list);
        return true;
    }

    function isFranchisePinned(franchiseIdOrName) {
        if (!franchiseIdOrName) return false;
        const needle = String(franchiseIdOrName).toLowerCase();
        return getPinnedFranchises().some(f => String(f.id).toLowerCase() === needle || String(f.name || '').toLowerCase() === needle);
    }

    function matchCuratedUniverse(item) {
        if (!item) return null;
        const titleNorm = normalizeTitleKey(item.title);
        const root = extractFranchiseRoot(item.title);
        for (const u of CURATED_UNIVERSES) {
            if (u.parts.some(p => itemsMatch(p, item))) {
                return { ...u, parts: u.parts.map(p => ({ ...p })) };
            }
            if (u.aliases.some(al => titleNorm === al || root === al || titleNorm.startsWith(`${al} `))) {
                return { ...u, parts: u.parts.map(p => ({ ...p })) };
            }
        }
        return null;
    }

    function computeFranchiseProgress(parts, watchHistory = []) {
        const list = Array.isArray(parts) ? parts : [];
        const hist = Array.isArray(watchHistory) ? watchHistory : [];
        const currentYear = new Date().getFullYear();
        let releasedCount = 0;
        let watchedCount = 0;
        let nextCandidate = null;

        const enriched = list.map((part, idx) => {
            const yr = parseInt(part.year || '0', 10);
            const isUpcoming = Boolean(part.upcoming || (yr > currentYear));
            const h = hist.find(entry => itemsMatch(entry, part));
            const percent = h ? Math.max(0, Math.min(100, Number(h.percent) || 0)) : 0;
            const isWatched = Boolean(percent >= 90 || (h && h.completed));
            if (!isUpcoming) releasedCount++;
            if (isWatched) watchedCount++;
            if (!isUpcoming && !isWatched && !nextCandidate) {
                nextCandidate = { ...part, progressPercent: percent, history: h || null };
            }
            return {
                ...part,
                poster: fallbackPosterForPart(part),
                partNumber: idx + 1,
                isUpcoming,
                isWatched,
                progressPercent: percent,
                history: h || null
            };
        });

        return {
            parts: enriched,
            totalCount: enriched.length,
            releasedCount,
            watchedCount,
            nextToWatch: nextCandidate || (enriched[0] || null)
        };
    }

    function findNextInFranchise(franchise, currentItem) {
        if (!franchise || !Array.isArray(franchise.parts) || !currentItem) return null;
        const idx = franchise.parts.findIndex(p => itemsMatch(p, currentItem));
        if (idx < 0) return null;
        const currentYear = new Date().getFullYear();
        for (let i = idx + 1; i < franchise.parts.length; i++) {
            const cand = franchise.parts[i];
            const yr = parseInt(cand.year || '0', 10);
            if (cand.upcoming || (yr > currentYear)) continue;
            return cand;
        }
        return null;
    }

    function isLikelySameFranchiseTitle(root, candidateTitle) {
        if (!root || root.length < 3 || !candidateTitle) return false;
        const candNorm = normalizeTitleKey(candidateTitle);
        if (!candNorm) return false;
        if (candNorm === root) return true;
        if (candNorm.startsWith(`${root} `)) {
            const suffix = candNorm.slice(root.length).trim();
            if (/^(part|chapter|vol|volume|episode|book|prophecy|messiah|awakening|reloaded|revolutions|resurrection|returns|rises|forever|beyond|origins|legacy|begins|endgame|infinity|[0-9]+|i{1,3}|iv|v|vi{0,3})\b/.test(suffix)) {
                return true;
            }
        }
        const rawLower = String(candidateTitle || '').toLowerCase().trim();
        return rawLower.startsWith(`${root}:`) || rawLower.startsWith(`${root} -`);
    }

    async function resolveFranchiseForItem(item, { tmdb = null, hasTmdbKey = false, stremioAddons = null } = {}) {
        if (!item || !item.title) return null;
        const customHit = getCustomFranchises().find(cf => Array.isArray(cf.parts) && cf.parts.some(p => itemsMatch(p, item)));
        const curated = matchCuratedUniverse(item);
        const root = extractFranchiseRoot(item.title);
        let name = curated ? curated.name : '';
        let collectionId = (item.collection && item.collection.id) ? item.collection.id : null;
        let parts = curated ? curated.parts : [];

        // 1. Official TMDb Collection + cross-format TV spin-off search when API key is available
        if (hasTmdbKey && tmdb) {
            try {
                if (collectionId && typeof tmdb.getCollection === 'function') {
                    const col = await tmdb.getCollection(collectionId);
                    if (col && Array.isArray(col.parts) && col.parts.length > 0) {
                        name = col.name || name;
                        parts = dedupeAndMergeParts(col.parts, parts);
                    }
                }
                if ((curated || collectionId || root.length >= 4) && typeof tmdb.search === 'function') {
                    const queryWord = curated ? curated.aliases[0] : root;
                    const hits = await tmdb.search(queryWord);
                    const matchedCross = (hits || []).filter(h => {
                        if (h.type === 'series' && isLikelySameFranchiseTitle(root, h.title)) return true;
                        if (!collectionId && h.type === 'movie' && isLikelySameFranchiseTitle(root, h.title)) return true;
                        return false;
                    });
                    if (matchedCross.length > 0) {
                        parts = dedupeAndMergeParts(parts, matchedCross);
                    }
                }
            } catch (e) {
                console.warn('[FranchiseEngine] TMDb resolution error:', e && e.message);
            }
        }

        // 2. Zero-Key Stremio/Cinemeta Enrichment (Hydrates posters/IDs on curated parts AND discovers unlisted franchises)
        if (stremioAddons && typeof stremioAddons.searchCatalogs === 'function') {
            const searchTerm = curated ? curated.aliases[0] : root;
            if (searchTerm && searchTerm.length >= 3) {
                try {
                    const [movieHits, seriesHits] = await Promise.allSettled([
                        stremioAddons.searchCatalogs(searchTerm, 'movie'),
                        stremioAddons.searchCatalogs(searchTerm, 'series')
                    ]);
                    const combinedHits = [
                        ...(movieHits.status === 'fulfilled' && Array.isArray(movieHits.value) ? movieHits.value : []),
                        ...(seriesHits.status === 'fulfilled' && Array.isArray(seriesHits.value) ? seriesHits.value : [])
                    ];
                    const filtered = combinedHits.filter(h => {
                        if (curated && curated.parts.some(p => itemsMatch(p, h))) return true;
                        return isLikelySameFranchiseTitle(root, h.title);
                    });
                    if (filtered.length > 0) {
                        parts = dedupeAndMergeParts(parts, filtered);
                    }
                } catch (e) {
                    console.warn('[FranchiseEngine] Cinemeta resolution error:', e && e.message);
                }
            }
        }

        if (customHit) {
            if (parts.length >= 2) {
                return {
                    id: customHit.id,
                    name: customHit.name,
                    isCustom: true,
                    parts: customHit.parts,
                    relatedCollection: { id: collectionId || `franchise:${root}`, name: name || `${root} Collection`, parts }
                };
            }
            return { id: customHit.id, name: customHit.name, isCustom: true, parts: customHit.parts };
        }

        if (!parts || parts.length < 2) {
            return null;
        }
        if (!name) {
            const prettyRoot = root.replace(/\b\w/g, c => c.toUpperCase());
            name = `${prettyRoot} Universe`;
        }
        return {
            id: (curated && curated.id) || (collectionId ? `tmdb:col:${collectionId}` : `franchise:${root.replace(/\s+/g, '-')}`),
            name,
            isCustom: false,
            parts: parts.map(p => ({ ...p, poster: fallbackPosterForPart(p) }))
        };
    }

    async function resolveSearchUniverse(query, initialResults = [], opts = {}) {
        const qNorm = normalizeTitleKey(query);
        if (!qNorm || qNorm.length < 3) return null;
        const curated = matchCuratedUniverse({ title: query });
        if (curated) {
            const rep = curated.parts.find(p => !p.upcoming) || curated.parts[0];
            return await resolveFranchiseForItem({ ...rep, title: rep.title }, opts);
        }
        const root = extractFranchiseRoot(query);
        const matching = (initialResults || []).filter(r => isLikelySameFranchiseTitle(root, r.title));
        if (matching.length >= 2) {
            return await resolveFranchiseForItem(matching[0], opts);
        }
        if (matching.length === 1 && matching[0].collection) {
            return await resolveFranchiseForItem(matching[0], opts);
        }
        return null;
    }

    function getAllLibraryFranchises() {
        const custom = getCustomFranchises().map(f => ({ ...f, isCustom: true }));
        const pinned = getPinnedFranchises().map(f => ({ ...f, isCustom: false }));
        const seen = new Set(custom.map(f => f.id));
        const merged = [...custom];
        for (const p of pinned) {
            if (!seen.has(p.id)) {
                seen.add(p.id);
                merged.push(p);
            }
        }
        return merged;
    }

    function getFeaturedCollectionEntries() {
        return CURATED_UNIVERSES.map(u => {
            const rep = u.parts.find(p => !p.upcoming && p.type === 'movie') || u.parts[0];
            const poster = fallbackPosterForPart(rep);
            return {
                id: rep.id,
                stremioId: rep.imdbId,
                imdbId: rep.imdbId,
                type: rep.type,
                title: u.name,
                poster,
                backdrop: poster,
                year: `${u.parts[0].year}${u.parts.length > 1 ? `–${u.parts[u.parts.length - 1].year}` : ''}`,
                rating: 'Saga',
                genre: [`${u.parts.length} Titles`, 'Franchise'],
                overview: `${u.name}: ${u.parts.map(p => p.title).join(' → ')}`,
                franchiseId: u.id
            };
        });
    }

    const FranchiseEngine = {
        CURATED_UNIVERSES,
        fallbackPosterForPart,
        extractFranchiseRoot,
        normalizeTitleKey,
        itemsMatch,
        itemMatchKey,
        sortPartsChronologically,
        dedupeAndMergeParts,
        getCustomFranchises,
        saveCustomFranchises,
        getPinnedFranchises,
        savePinnedFranchises,
        createCustomFranchise,
        addItemToFranchise,
        removeItemFromFranchise,
        moveItemInFranchise,
        deleteCustomFranchise,
        pinFranchise,
        isFranchisePinned,
        matchCuratedUniverse,
        computeFranchiseProgress,
        findNextInFranchise,
        isLikelySameFranchiseTitle,
        resolveFranchiseForItem,
        resolveSearchUniverse,
        getAllLibraryFranchises,
        getFeaturedCollectionEntries
    };

    root.FranchiseEngine = FranchiseEngine;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = FranchiseEngine;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
