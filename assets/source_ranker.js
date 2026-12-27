/**
 * StreamSutra Smart Source Ranker & AIOStreams-Style Filter Engine
 * Shared by Android APK & Linux Desktop Electron.
 *
 * Strictly metadata/client-side scoring & deduplication:
 * - Extracts resolution, HDR/DV, video/audio codecs, language tags, size & cached hints
 * - Deduplicates identical URLs / torrent hashes across user-installed addons
 * - Supports filter chips & sort profiles (balanced, quality, speed, dual)
 */
(function (root) {
    'use strict';

    const PREFS_STORAGE_KEY = 'streamsutra_ranker_prefs';
    const DEFAULT_PREFS = {
        profile: 'balanced',
        preferDualAudio: false,
        hideCam: false,
        deduplicate: true
    };

    function getPrefs() {
        try {
            if (typeof localStorage === 'undefined') return { ...DEFAULT_PREFS };
            const raw = localStorage.getItem(PREFS_STORAGE_KEY);
            if (!raw) return { ...DEFAULT_PREFS };
            const parsed = JSON.parse(raw);
            return {
                profile: ['balanced', 'quality', 'speed', 'dual'].includes(parsed.profile) ? parsed.profile : 'balanced',
                preferDualAudio: Boolean(parsed.preferDualAudio),
                hideCam: Boolean(parsed.hideCam),
                deduplicate: parsed.deduplicate !== false
            };
        } catch (e) {
            return { ...DEFAULT_PREFS };
        }
    }

    function savePrefs(partial) {
        const next = { ...getPrefs(), ...(partial || {}) };
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
            }
        } catch (e) {}
        return next;
    }

    function parseSizeBytes(rawText) {
        if (typeof rawText === 'number' && Number.isFinite(rawText) && rawText > 0) {
            return rawText;
        }
        const str = String(rawText || '');
        const m = str.match(/(\d+(?:[.,]\d+)?)\s*(tib|tb|gib|gb|mib|mb|kib|kb)\b/i);
        if (!m) return 0;
        const val = parseFloat(m[1].replace(',', '.'));
        if (!Number.isFinite(val) || val <= 0) return 0;
        const unit = m[2].toLowerCase();
        if (unit.startsWith('t')) return Math.round(val * 1024 * 1024 * 1024 * 1024);
        if (unit.startsWith('g')) return Math.round(val * 1024 * 1024 * 1024);
        if (unit.startsWith('m')) return Math.round(val * 1024 * 1024);
        if (unit.startsWith('k')) return Math.round(val * 1024);
        return 0;
    }

    function formatBytesCompact(bytes) {
        const b = Number(bytes) || 0;
        if (b <= 0) return '';
        if (b >= 1024 * 1024 * 1024) return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
        if (b >= 1024 * 1024) return `${Math.round(b / (1024 * 1024))} MB`;
        return `${Math.round(b / 1024)} KB`;
    }

    function extractMeta(stream) {
        if (!stream) return null;
        const blob = [
            stream.name || '',
            stream.label || '',
            stream.description || '',
            stream.quality || '',
            stream.audioBadge || '',
            Array.isArray(stream.hdrTags) ? stream.hdrTags.join(' ') : '',
            stream.size || ''
        ].join(' ');
        const lower = blob.toLowerCase();

        let resolution = 'SD';
        let resolutionRank = 1;
        if (/\b(2160p|4k|uhd)\b/i.test(blob)) {
            resolution = '4K';
            resolutionRank = 4;
        } else if (/\b1080p\b|\bfhd\b/i.test(blob)) {
            resolution = '1080p';
            resolutionRank = 3;
        } else if (/\b720p\b/i.test(blob)) {
            resolution = '720p';
            resolutionRank = 2;
        } else if (/\b480p\b/i.test(blob)) {
            resolution = '480p';
            resolutionRank = 1;
        } else if (/\bhd\b/i.test(blob)) {
            resolution = 'HD';
            resolutionRank = 2;
        }

        const hdrTags = [];
        if (/\b(dovi|dolby[\s._-]*vision|\bdv\b)\b/i.test(blob)) hdrTags.push('DV');
        if (/\bhdr10\+/i.test(blob)) hdrTags.push('HDR10+');
        else if (/\bhdr10\b|\bhdr\b/i.test(blob)) hdrTags.push('HDR');
        if (/\b10[\s._-]?bit\b/i.test(blob)) hdrTags.push('10bit');

        let videoCodec = '';
        if (/\b(hevc|x265|h\.?265)\b/i.test(blob)) videoCodec = 'HEVC';
        else if (/\bav1\b/i.test(blob)) videoCodec = 'AV1';
        else if (/\b(x264|h\.?264|avc)\b/i.test(blob)) videoCodec = 'x264';

        let audioCodec = '';
        if (/\batmos\b/i.test(blob)) audioCodec = 'Atmos';
        else if (/\btruehd\b/i.test(blob)) audioCodec = 'TrueHD';
        else if (/\bdts[\s._-]*(?:hd|ma|x)\b/i.test(blob)) audioCodec = 'DTS-HD';
        else if (/\bddp|eac3|e-ac-3|dd\+|5\.1\b/i.test(blob)) audioCodec = '5.1';
        else if (/\b7\.1\b/i.test(blob)) audioCodec = '7.1';

        let sourceTag = '';
        if (/\bremux\b/i.test(blob)) sourceTag = 'Remux';
        else if (/\bblu[\s._-]?ray|bdrip\b/i.test(blob)) sourceTag = 'BluRay';
        else if (/\bweb[\s._-]?(?:dl|rip)\b/i.test(blob)) sourceTag = 'WEB-DL';

        const isCam = /\b(cam|camrip|hdcam|telesync|hdts|\bts\b|\btc\b|screener|dvdscr|predvd)\b/i.test(lower);
        const isDual = /\bdual[\s._-]*audio|\bdual\b/i.test(lower);
        const isMulti = /\bmulti[\s._-]*(?:audio|lang|sub)?\b/i.test(lower);
        const isHindi = /\b(hindi|hin)\b/i.test(lower);
        const isCached = Boolean(
            stream.streamType === 'direct'
            || /\[(?:⚡|rd\+|tb\+|ad\+|pm\+|cached)\]/i.test(blob)
            || /\bcached\b/i.test(lower)
        );

        const sizeBytes = Number(stream.sizeBytes) > 0
            ? Number(stream.sizeBytes)
            : parseSizeBytes(stream.size || blob);
        const sizeLabel = (stream.size && stream.size !== 'Unknown')
            ? stream.size
            : formatBytesCompact(sizeBytes);

        return {
            resolution,
            resolutionRank,
            hdrTags: Array.from(new Set([...(Array.isArray(stream.hdrTags) ? stream.hdrTags : []), ...hdrTags])),
            videoCodec,
            audioCodec,
            sourceTag,
            isCam,
            isDual,
            isMulti,
            isHindi,
            isCached,
            sizeBytes,
            sizeLabel
        };
    }

    function canonicalDedupKey(stream) {
        if (!stream) return '';
        if (stream.hash || stream.infoHash) {
            return `hash:${String(stream.hash || stream.infoHash).toLowerCase()}`;
        }
        const rawUrl = String(stream.playbackUrl || stream.url || '').trim();
        if (rawUrl) {
            return `url:${rawUrl}`;
        }
        return `meta:${stream.addonId || ''}:${stream.name || stream.label || ''}`;
    }

    function scoreStream(stream, meta, prefs) {
        const p = prefs || DEFAULT_PREFS;
        let score = 0;

        if (stream.streamType === 'direct') score += 450;
        else if (meta.isCached) score += 250;
        else if (stream.streamType === 'embed') score += 100;

        if (meta.isCam) score -= 500;

        const sizeGb = meta.sizeBytes > 0 ? (meta.sizeBytes / (1024 * 1024 * 1024)) : 0;

        if (p.profile === 'quality') {
            score += meta.resolutionRank * 140;
            score += meta.hdrTags.length * 35;
            if (meta.sourceTag === 'Remux') score += 60;
            else if (meta.sourceTag === 'BluRay') score += 40;
            else if (meta.sourceTag === 'WEB-DL') score += 25;
            if (meta.audioCodec === 'Atmos' || meta.audioCodec === 'TrueHD') score += 35;
            else if (meta.audioCodec) score += 18;
        } else if (p.profile === 'speed') {
            // Fast-start: 1080p/720p compact files prioritized; huge >8GB penalized
            score += (meta.resolutionRank === 3 ? 110 : (meta.resolutionRank === 2 ? 95 : (meta.resolutionRank === 4 ? 75 : 40)));
            if (sizeGb > 0 && sizeGb <= 2.5) score += 110;
            else if (sizeGb > 2.5 && sizeGb <= 5.0) score += 55;
            else if (sizeGb > 8.0) score -= 80;
            if (meta.videoCodec === 'HEVC' || meta.videoCodec === 'x264') score += 20;
        } else if (p.profile === 'dual') {
            if (meta.isHindi) score += 360;
            if (meta.isDual) score += 260;
            if (meta.isMulti) score += 160;
            score += meta.resolutionRank * 70;
            score += meta.hdrTags.length * 15;
        } else {
            // Balanced default: prefer 1080p/4K cleanly without blindly choosing massive 60GB remuxes over crisp 1080p
            score += meta.resolutionRank * 95;
            score += meta.hdrTags.length * 20;
            if (meta.videoCodec === 'HEVC' || meta.videoCodec === 'AV1') score += 15;
            if (sizeGb > 0 && sizeGb <= 6.0) score += 25;
            else if (sizeGb > 18.0) score -= 45;
        }

        if (p.preferDualAudio && (meta.isDual || meta.isMulti || meta.isHindi)) {
            score += 180;
        }

        const seeds = Number(stream.seeds) || 0;
        if (seeds > 0) {
            score += Math.min(120, Math.round(Math.log10(seeds + 1) * 40));
        }

        return score;
    }

    function matchesFilterChip(stream, meta, chipKey) {
        const key = String(chipKey || 'all').toLowerCase();
        if (key === 'all') return true;
        if (key === 'direct') return stream.streamType === 'direct' || stream.streamType === 'embed';
        if (key === 'cached') return meta.isCached;
        if (key === '4k') return meta.resolution === '4K';
        if (key === '1080p') return meta.resolution === '1080p';
        if (key === '720p') return meta.resolution === '720p';
        if (key === 'hdr') return meta.hdrTags.some(t => t === 'DV' || t === 'HDR' || t === 'HDR10+');
        if (key === 'dual') return meta.isDual || meta.isMulti;
        if (key === 'multi') return meta.isMulti;
        if (key === 'hindi') return meta.isHindi || (Array.isArray(stream.audioLanguages) && stream.audioLanguages.some(l => /hin/i.test(l)));
        if (key === 'small') return meta.sizeBytes > 0 && meta.sizeBytes <= (2.5 * 1024 * 1024 * 1024);
        return true;
    }

    function rankAndFilterStreams(streams, opts = {}) {
        const list = Array.isArray(streams) ? streams : [];
        const prefs = opts.prefs ? { ...DEFAULT_PREFS, ...opts.prefs } : getPrefs();
        const filter = opts.filter || 'all';
        const dedupe = opts.deduplicate !== undefined ? Boolean(opts.deduplicate) : prefs.deduplicate;

        const seen = new Set();
        const enriched = [];
        for (const s of list) {
            if (!s) continue;
            if (dedupe) {
                const key = canonicalDedupKey(s);
                if (key && seen.has(key)) continue;
                if (key) seen.add(key);
            }
            const meta = extractMeta(s);
            if (prefs.hideCam && meta.isCam) continue;
            if (!matchesFilterChip(s, meta, filter)) continue;
            const rankScore = scoreStream(s, meta, prefs);
            enriched.push({
                ...s,
                quality: (s.quality && s.quality !== 'HD') ? s.quality : meta.resolution,
                hdrTags: meta.hdrTags,
                sizeBytes: meta.sizeBytes || s.sizeBytes || 0,
                size: s.size || meta.sizeLabel || '',
                _rankMeta: meta,
                _rankScore: rankScore
            });
        }

        enriched.sort((a, b) => (b._rankScore - a._rankScore));
        return enriched;
    }

    const SourceRanker = {
        DEFAULT_PREFS,
        getPrefs,
        savePrefs,
        parseSizeBytes,
        formatBytesCompact,
        extractMeta,
        rankAndFilterStreams
    };

    root.SourceRanker = SourceRanker;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = SourceRanker;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
