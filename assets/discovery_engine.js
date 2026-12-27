/**
 * StreamSutra Discovery Engine
 * Unified BYOC (Stremio / Cinemeta) + Optional TMDb Discovery, Filtering & Card Rendering
 */
(function (root) {
    'use strict';

    function escapeHtmlSafe(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function buildSkeletonGridHtml(count = 6) {
        let html = '';
        for (let i = 0; i < count; i++) {
            html += `
                <div class="discovery-card skeleton-card" aria-hidden="true">
                    <div class="discovery-card-poster-wrap skeleton-shimmer"></div>
                    <div class="discovery-card-info">
                        <span class="skeleton-line skeleton-shimmer" style="width: 82%; height: 12px;"></span>
                        <span class="skeleton-line skeleton-shimmer" style="width: 55%; height: 10px; margin-top: 4px;"></span>
                    </div>
                </div>`;
        }
        return html;
    }

    function buildDiscoveryCardHtml(item) {
        const genresStr = (item.genre || []).slice(0, 2).join(' • ');
        const poster = escapeHtmlSafe(item.poster || '');
        return `
            <div class="discovery-card" data-id="${escapeHtmlSafe(String(item.id))}" data-type="${escapeHtmlSafe(item.type || 'movie')}">
                <div class="discovery-card-poster-wrap">
                    <img class="discovery-card-poster" src="${poster}" alt="${escapeHtmlSafe(item.title)}" loading="lazy" decoding="async">
                    <span class="discovery-card-badge">★ ${escapeHtmlSafe(item.rating || '8.0')}</span>
                    ${item.year ? `<span class="discovery-card-year">${escapeHtmlSafe(item.year)}</span>` : ''}
                </div>
                <div class="discovery-card-info">
                    <span class="discovery-card-title">${escapeHtmlSafe(item.title)}</span>
                    <span class="discovery-card-genre">${escapeHtmlSafe(genresStr || (item.type === 'series' ? 'TV Series' : 'Movie'))}</span>
                </div>
            </div>
        `;
    }

    function buildMediaRailHtml(title, items, icon = '🎬') {
        const cardsHtml = (items || []).map(item => {
            const subParts = [];
            if (item.rating) subParts.push(`★ ${item.rating}`);
            if (item.year) subParts.push(item.year);
            const firstGenre = Array.isArray(item.genre) && item.genre[0] ? item.genre[0] : '';
            if (firstGenre) subParts.push(firstGenre);
            return `
                <div class="media-card" data-id="${escapeHtmlSafe(String(item.id))}" data-type="${escapeHtmlSafe(item.type || 'movie')}">
                    <div class="media-poster-wrap">
                        <img class="media-poster" src="${escapeHtmlSafe(item.poster || '')}" alt="${escapeHtmlSafe(item.title)}" loading="lazy" decoding="async">
                        <span class="media-rating-badge">★ ${escapeHtmlSafe(item.rating || '8.0')}</span>
                        ${item.year ? `<span class="media-year-badge">${escapeHtmlSafe(item.year)}</span>` : ''}
                    </div>
                    <div class="media-meta-info">
                        <h4 class="media-title">${escapeHtmlSafe(item.title)}</h4>
                        <span class="media-genre-text">${escapeHtmlSafe(subParts.join(' • '))}</span>
                    </div>
                </div>
            `;
        }).join('');

        return `
            <div class="media-rail">
                <div class="rail-header">
                    <h3 class="rail-title">${escapeHtmlSafe(icon)} ${escapeHtmlSafe(title)}</h3>
                    <span class="rail-badge">${(items || []).length} titles</span>
                </div>
                <div class="rail-track">
                    ${cardsHtml}
                </div>
            </div>
        `;
    }

    const LANG_LABELS = {
        hi: 'Hindi / Bollywood',
        en: 'English',
        te: 'Telugu',
        ta: 'Tamil',
        ml: 'Malayalam',
        kn: 'Kannada',
        bn: 'Bengali',
        ko: 'K-Dramas / Korean',
        ja: 'Japanese / Anime'
    };

    function resolveFilterHeading(type, state) {
        const isSeries = type === 'series';
        const noun = isSeries ? 'Series' : 'Movies';
        const parts = [];

        if (state.quickType === 'trending') parts.push(`🔥 Trending ${noun}`);
        else if (state.quickType === 'dual') parts.push(`🎧 Dual Audio ${noun}`);
        else if (state.quickType === 'south') parts.push(`🦁 South Indian ${noun}`);
        else if (state.quickType === 'bollywood') parts.push(`🏛️ Bollywood ${noun}`);
        else if (state.quickType === 'latest') parts.push(isSeries ? '✨ On The Air / Latest Series' : '✨ Latest Releases');
        else if (state.quickType === 'top_rated') parts.push(`🌟 IMDb Top Rated ${noun}`);
        else if (state.language && LANG_LABELS[state.language]) parts.push(LANG_LABELS[state.language]);

        if (state.genreName) parts.push(state.genreName.replace(/^[^A-Za-z]+/, '').trim());
        if (state.year) parts.push(String(state.year));
        if (parts.length === 0) parts.push(`Discovered ${noun}`);
        return parts.join(' • ');
    }

    async function executeDiscoveryFilter({
        type = 'movie',
        filterState = {},
        hasTmdbKey = false,
        tmdb = null,
        stremioAddons = null
    } = {}) {
        const mediaType = (type === 'series' || type === 'tv') ? 'series' : 'movie';
        const tmdbType = mediaType === 'series' ? 'tv' : 'movie';
        const state = filterState || {};
        const filterTitle = resolveFilterHeading(mediaType, state);

        if (!hasTmdbKey && stremioAddons && typeof stremioAddons.discoverCatalogs === 'function') {
            const res = await stremioAddons.discoverCatalogs({
                type: mediaType,
                quickType: state.quickType || '',
                genreName: state.genreName || '',
                language: state.language || '',
                year: state.year || '',
                sortBy: state.sortBy || 'popularity.desc'
            });
            const items = Array.isArray(res && res.items) ? res.items : [];
            const sourceHint = (res && res.usedAddonCatalog)
                ? res.sourceLabel
                : ((res && res.sourceLabel) || 'Cinemeta BYOC');
            return {
                items,
                title: filterTitle,
                countText: `${items.length} ${mediaType === 'series' ? 'series' : 'titles'} • ${sourceHint}`,
                mode: 'byoc'
            };
        }

        if (!tmdb) {
            return { items: [], title: filterTitle, countText: '0 titles found', mode: 'none' };
        }

        const hasExtraFilters = Boolean(state.genre || state.year || (state.sortBy && state.sortBy !== 'popularity.desc'));
        let items = [];

        if (state.quickType === 'dual') {
            items = await tmdb.getDualAudio(tmdbType, {
                genre: state.genre || '',
                language: state.language || '',
                year: state.year || '',
                sortBy: state.sortBy || 'popularity.desc'
            });
        } else if (state.quickType === 'south') {
            items = await tmdb.getSouthIndian(tmdbType, {
                genre: state.genre || '',
                language: state.language || '',
                year: state.year || '',
                sortBy: state.sortBy || 'popularity.desc'
            });
        } else if (state.quickType === 'bollywood') {
            items = await tmdb.getBollywood(tmdbType, {
                genre: state.genre || '',
                year: state.year || '',
                sortBy: state.sortBy || 'popularity.desc'
            });
        } else if (state.quickType === 'trending' && !hasExtraFilters && !state.language) {
            items = await tmdb.getTrending(tmdbType, 'week');
        } else if (state.quickType === 'latest' && !hasExtraFilters && !state.language) {
            items = await tmdb.getLatest(tmdbType);
        } else if (state.quickType === 'top_rated' && !hasExtraFilters && !state.language) {
            items = await tmdb.getTopRated(tmdbType);
        } else {
            items = await tmdb.discover({
                type: tmdbType,
                genre: state.genre || '',
                language: state.language || '',
                year: state.year || '',
                sortBy: state.sortBy || 'popularity.desc'
            });
        }

        return {
            items: Array.isArray(items) ? items : [],
            title: filterTitle,
            countText: `${(items || []).length} ${mediaType === 'series' ? 'series' : 'titles'} • TMDb`,
            mode: 'tmdb'
        };
    }

    async function fetchDefaultByocRails(type, stremioAddons) {
        const catalogs = stremioAddons ? stremioAddons.getCatalogs(type) : [];
        if (catalogs.length === 0) return [];
        const curYear = String(new Date().getFullYear());
        const settled = await Promise.allSettled(
            catalogs.slice(0, 6).map(cat => {
                const extra = (cat.id === 'year') ? { genre: curYear } : {};
                return stremioAddons.fetchCatalog(cat.addonId, type, cat.id, extra).then(items => ({ cat, items }));
            })
        );
        const out = [];
        for (const r of settled) {
            if (r.status === 'fulfilled' && Array.isArray(r.value.items) && r.value.items.length > 0) {
                out.push(r.value);
            }
        }
        return out;
    }

    const DiscoveryEngine = {
        buildSkeletonGridHtml,
        buildDiscoveryCardHtml,
        buildMediaRailHtml,
        resolveFilterHeading,
        executeDiscoveryFilter,
        fetchDefaultByocRails
    };

    if (root) {
        root.DiscoveryEngine = DiscoveryEngine;
    }
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = DiscoveryEngine;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
