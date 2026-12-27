/**
 * StreamSutra Desktop - Streaming XMLTV EPG Parser
 * Mirrors src/org/streamsutra/app/EpgParser.java in Node.js for large remote XML/XML.GZ feeds.
 */

'use strict';

const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');
const { DEFAULT_UA, isAllowedHttpUrl } = require('./http_fetcher');

const XMLTV_TZ_RE = /([+-])(\d{2}):?(\d{2})$/;
const FEED_SUFFIX_RE = /@(sd|hd|fhd|uhd|4k|hevc|east|west)$/i;
const BRACKET_TAG_RE = /\([^)]*\)|\[[^\]]*\]/g;
const QUALITY_TOKEN_RE = /\b(1080p|720p|576p|480p|2160p|uhd|fhd|hevc|h264|h265|x264|x265|4k|hd|sd)\b/gi;
const NON_ALNUM_RE = /[^a-z0-9]/g;

function decodeXmlEntities(str) {
    if (!str || !str.includes('&')) return str || '';
    return str
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, d) => {
            const code = parseInt(d, 10);
            if (!Number.isFinite(code) || code < 0 || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) {
                return _;
            }
            return String.fromCodePoint(code);
        })
        .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
            const code = parseInt(h, 16);
            if (!Number.isFinite(code) || code < 0 || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) {
                return _;
            }
            return String.fromCodePoint(code);
        });
}

function stripCdata(str) {
    if (!str) return '';
    return str.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

function extractAttr(attrText, name) {
    if (!attrText) return '';
    const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
    const m = attrText.match(re);
    return decodeXmlEntities((m && (m[1] ?? m[2])) || '');
}

function parseXmltvTimestampToEpochSec(raw) {
    if (!raw) return 0;
    const trimmed = String(raw).trim();
    if (trimmed.length < 12) return 0;
    const digitsMatch = trimmed.match(/^(\d{12,14})/);
    if (!digitsMatch) return 0;
    const digits = digitsMatch[1];

    const y = parseInt(digits.slice(0, 4), 10);
    const mo = parseInt(digits.slice(4, 6), 10) - 1;
    const d = parseInt(digits.slice(6, 8), 10);
    const h = parseInt(digits.slice(8, 10), 10);
    const mi = parseInt(digits.slice(10, 12), 10);
    const s = digits.length >= 14 ? parseInt(digits.slice(12, 14), 10) : 0;

    let utcMs = Date.UTC(y, mo, d, h, mi, s);
    if (!Number.isFinite(utcMs)) return 0;

    const tzMatch = trimmed.match(XMLTV_TZ_RE);
    if (tzMatch) {
        const sign = tzMatch[1] === '+' ? 1 : -1;
        const oh = parseInt(tzMatch[2], 10);
        const om = parseInt(tzMatch[3], 10);
        utcMs -= sign * (oh * 3600 + om * 60) * 1000;
    }
    return Math.floor(utcMs / 1000);
}

function stripFeedSuffix(idRaw) {
    if (!idRaw) return '';
    const norm = String(idRaw).trim().toLowerCase();
    return norm ? norm.replace(FEED_SUFFIX_RE, '').trim() : '';
}

function normalizeStrictTitleKey(titleRaw) {
    if (!titleRaw) return '';
    const cleaned = String(titleRaw)
        .toLowerCase()
        .replace(BRACKET_TAG_RE, ' ')
        .replace(/&/g, ' and ')
        .replace(QUALITY_TOKEN_RE, ' ')
        .replace(NON_ALNUM_RE, '');
    return cleaned.length >= 3 ? cleaned : '';
}

function openXmltvStream(urlStr, redirectCount = 0) {
    return new Promise((resolve, reject) => {
        if (!isAllowedHttpUrl(urlStr)) return reject(new Error('Disallowed XMLTV URL'));
        if (redirectCount > 5) return reject(new Error('Too many redirects'));

        const parsed = new URL(urlStr.trim());
        const mod = parsed.protocol === 'https:' ? https : http;
        const req = mod.request(parsed, {
            method: 'GET',
            headers: {
                'User-Agent': DEFAULT_UA,
                'Accept': '*/*',
                'Accept-Encoding': 'gzip, deflate'
            },
            timeout: 25000
        }, (res) => {
            const status = res.statusCode || 0;
            if (status >= 300 && status < 400 && res.headers.location) {
                res.resume();
                try {
                    const nextUrl = new URL(res.headers.location, parsed).toString();
                    return openXmltvStream(nextUrl, redirectCount + 1).then(resolve, reject);
                } catch (err) {
                    return reject(err);
                }
            }
            if (status < 200 || status >= 400) {
                res.resume();
                return reject(new Error(`XMLTV HTTP ${status}`));
            }

            const enc = String(res.headers['content-encoding'] || '').toLowerCase();
            if (enc.includes('gzip') || /\.gz(\?|$)/i.test(parsed.pathname)) {
                const gunzip = zlib.createGunzip();
                res.on('error', (err) => gunzip.destroy(err));
                res.pipe(gunzip);
                return resolve(gunzip);
            }
            if (enc.includes('deflate')) {
                const inflate = zlib.createInflate();
                res.on('error', (err) => inflate.destroy(err));
                res.pipe(inflate);
                return resolve(inflate);
            }
            // Sniff gzip magic header even without .gz extension (buffer until >= 2 bytes or end)
            const { PassThrough } = require('node:stream');
            const sniffChunks = [];
            let sniffBytes = 0;
            let decided = false;

            const cleanupSniff = () => {
                res.removeListener('data', onSniffData);
                res.removeListener('end', onSniffEnd);
                res.removeListener('error', onSniffError);
            };

            const decideStream = (isEnd) => {
                if (decided) return;
                decided = true;
                if (typeof res.pause === 'function') res.pause();
                cleanupSniff();
                const head = Buffer.concat(sniffChunks);
                const isGzip = head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b;
                const targetStream = isGzip ? zlib.createGunzip() : new PassThrough();
                res.on('error', (err) => targetStream.destroy(err));
                if (head.length > 0) targetStream.write(head);
                if (isEnd) {
                    targetStream.end();
                } else {
                    res.pipe(targetStream);
                }
                resolve(targetStream);
            };

            const onSniffData = (chunk) => {
                const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                sniffChunks.push(buf);
                sniffBytes += buf.length;
                if (sniffBytes >= 2) {
                    decideStream(false);
                }
            };
            const onSniffEnd = () => {
                decideStream(true);
            };
            const onSniffError = (err) => {
                if (decided) return;
                decided = true;
                cleanupSniff();
                reject(err);
            };

            res.on('data', onSniffData);
            res.on('end', onSniffEnd);
            res.on('error', onSniffError);
        });
        req.on('timeout', () => {
            req.destroy();
            reject(new Error('XMLTV request timed out'));
        });
        req.on('error', reject);
        req.end();
    });
}

async function parseXmltvFeedStreaming(urlStr, filterJson) {
    const filterTvgIds = new Set();
    const filterTvgBaseIds = new Set();
    const filterTitlesExact = new Set();
    const filterTitlesStrict = new Set();

    const nowSec = Math.floor(Date.now() / 1000);
    let windowStart = nowSec - (6 * 3600);
    let windowEnd = nowSec + (48 * 3600);

    if (filterJson && String(filterJson).trim()) {
        try {
            const fObj = JSON.parse(filterJson);
            if (Array.isArray(fObj.tvgIds)) {
                for (const raw of fObj.tvgIds) {
                    const v = String(raw || '').trim().toLowerCase();
                    if (!v) continue;
                    filterTvgIds.add(v);
                    const base = stripFeedSuffix(v);
                    if (base) filterTvgBaseIds.add(base);
                }
            }
            if (Array.isArray(fObj.titles)) {
                for (const raw of fObj.titles) {
                    const v = String(raw || '').trim().toLowerCase();
                    if (!v) continue;
                    filterTitlesExact.add(v);
                    const strict = normalizeStrictTitleKey(v);
                    if (strict) filterTitlesStrict.add(strict);
                }
            }
            if (Number(fObj.windowStart) > 0) windowStart = Number(fObj.windowStart);
            if (Number(fObj.windowEnd) > 0) windowEnd = Number(fObj.windowEnd);
        } catch (e) {}
    }

    const hasFilter = filterTvgIds.size > 0 || filterTitlesExact.size > 0;
    const chIdToDispNames = new Map();
    const epgMap = new Map();
    const matchedChannelIds = new Set();
    let totalScanned = 0;
    let progCount = 0;

    function processChannelBlock(block) {
        const openMatch = block.match(/<channel\b([^>]*)>/i);
        if (!openMatch) return;
        const cid = extractAttr(openMatch[1], 'id').trim();
        if (!cid) return;

        const idNorm = cid.toLowerCase();
        const idBase = stripFeedSuffix(idNorm);
        let matched = !hasFilter || filterTvgIds.has(idNorm) || (idBase && filterTvgBaseIds.has(idBase));

        const dispNames = [];
        const dispRe = /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi;
        let dm;
        while ((dm = dispRe.exec(block)) !== null) {
            const dn = decodeXmlEntities(stripCdata(dm[1])).trim();
            if (!dn) continue;
            const normDn = dn.toLowerCase();
            dispNames.push(normDn);
            if (!matched) {
                if (filterTitlesExact.has(normDn)) {
                    matched = true;
                } else {
                    const strict = normalizeStrictTitleKey(normDn);
                    if (strict && filterTitlesStrict.has(strict)) matched = true;
                }
            }
        }
        if (dispNames.length > 0) chIdToDispNames.set(idNorm, dispNames);
        if (matched) matchedChannelIds.add(idNorm);
    }

    function processProgrammeBlock(block) {
        totalScanned++;
        const openMatch = block.match(/<programme\b([^>]*)>/i);
        if (!openMatch) return;

        const attrs = openMatch[1];
        const progChannel = extractAttr(attrs, 'channel').trim();
        if (!progChannel) return;

        const progStart = parseXmltvTimestampToEpochSec(extractAttr(attrs, 'start'));
        const progStop = parseXmltvTimestampToEpochSec(extractAttr(attrs, 'stop'));
        if (!(progStart > 0 && progStop > progStart && progStop >= windowStart && progStart <= windowEnd)) {
            return;
        }

        const cidNorm = progChannel.toLowerCase();
        const cidBase = stripFeedSuffix(cidNorm);
        const cidStrict = normalizeStrictTitleKey(cidNorm);
        const keep = !hasFilter
            || matchedChannelIds.has(cidNorm)
            || filterTvgIds.has(cidNorm)
            || (cidBase && filterTvgBaseIds.has(cidBase))
            || filterTitlesExact.has(cidNorm)
            || (cidStrict && filterTitlesStrict.has(cidStrict));

        if (!keep) return;

        const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
        if (!titleMatch) return;
        const progTitle = decodeXmlEntities(stripCdata(titleMatch[1])).trim();
        if (!progTitle) return;

        const descMatch = block.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i);
        const progDesc = descMatch ? decodeXmlEntities(stripCdata(descMatch[1])).trim() : '';

        const entry = { t: progTitle, s: progStart, e: progStop };
        if (progDesc) entry.d = progDesc;

        let bucket = epgMap.get(cidNorm);
        if (!bucket) {
            bucket = [];
            epgMap.set(cidNorm, bucket);
        }
        if (bucket.length < 64) {
            bucket.push(entry);
            progCount++;
        }
    }

    const stream = await openXmltvStream(urlStr);
    let buffer = '';

    await new Promise((resolve, reject) => {
        stream.on('data', (chunk) => {
            buffer += chunk.toString('utf8');

            // Drain complete <channel>...</channel> and <programme>...</programme> blocks incrementally
            while (true) {
                const chEndIdx = buffer.indexOf('</channel>');
                const prEndIdx = buffer.indexOf('</programme>');

                let nextEnd = -1;
                let type = '';
                if (chEndIdx !== -1 && (prEndIdx === -1 || chEndIdx < prEndIdx)) {
                    nextEnd = chEndIdx;
                    type = 'channel';
                } else if (prEndIdx !== -1) {
                    nextEnd = prEndIdx;
                    type = 'programme';
                }

                if (nextEnd === -1) {
                    // Guard against malformed/unclosed multi-megabyte lines
                    if (buffer.length > 2 * 1024 * 1024) {
                        const lastOpen = Math.max(buffer.lastIndexOf('<channel'), buffer.lastIndexOf('<programme'));
                        buffer = lastOpen > 0 ? buffer.slice(lastOpen) : '';
                    }
                    break;
                }

                const closeLen = type === 'channel' ? '</channel>'.length : '</programme>'.length;
                const openTag = type === 'channel' ? '<channel' : '<programme';
                const startIdx = buffer.lastIndexOf(openTag, nextEnd);
                if (startIdx !== -1) {
                    const block = buffer.slice(startIdx, nextEnd + closeLen);
                    if (type === 'channel') processChannelBlock(block);
                    else processProgrammeBlock(block);
                }
                buffer = buffer.slice(nextEnd + closeLen);
            }
        });
        stream.on('end', resolve);
        stream.on('error', reject);
    });

    const epgObj = {};
    for (const [cid, arr] of epgMap.entries()) {
        arr.sort((a, b) => a.s - b.s);
        epgObj[cid] = arr;
        const cidBase = stripFeedSuffix(cid);
        if (cidBase && !epgObj[cidBase]) {
            epgObj[cidBase] = arr;
        }
        const dispList = chIdToDispNames.get(cid);
        if (dispList) {
            for (const dispNorm of dispList) {
                if (dispNorm && !epgObj[dispNorm]) {
                    epgObj[dispNorm] = arr;
                }
            }
        }
    }

    return JSON.stringify({
        epg: epgObj,
        progCount,
        totalScanned
    });
}

module.exports = {
    parseXmltvFeedStreaming,
    parseXmltvTimestampToEpochSec,
    stripFeedSuffix,
    normalizeStrictTitleKey
};
