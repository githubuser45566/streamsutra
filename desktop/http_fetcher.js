/**
 * StreamSutra Desktop - CORS-Free HTTP/HTTPS Fetcher
 * Mirrors Android WebAppInterface.fetchUrl* with redirect, gzip/deflate, and custom header support.
 */

'use strict';

const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
const net = require('node:net');
const zlib = require('node:zlib');

const DEFAULT_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 32 * 1024 * 1024; // 32 MiB cap for text/M3U/JSON payloads
const SENSITIVE_REDIRECT_HEADERS = new Set(['authorization', 'cookie', 'origin', 'referer']);

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 16 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 16 });

function stripSensitiveHeadersForCrossOrigin(opts = {}) {
    let sanitizedExtra = null;
    if (opts.extraHeadersJson && String(opts.extraHeadersJson).trim()) {
        try {
            const parsed = JSON.parse(opts.extraHeadersJson);
            if (parsed && typeof parsed === 'object') {
                const filtered = {};
                for (const [k, v] of Object.entries(parsed)) {
                    if (k && v !== undefined && v !== null && !SENSITIVE_REDIRECT_HEADERS.has(String(k).toLowerCase())) {
                        filtered[String(k)] = String(v);
                    }
                }
                if (Object.keys(filtered).length > 0) {
                    sanitizedExtra = JSON.stringify(filtered);
                }
            }
        } catch (e) {}
    }
    return {
        userAgent: opts.userAgent || null,
        referer: null,
        extraHeadersJson: sanitizedExtra,
        timeoutMs: opts.timeoutMs
    };
}

function normalizeHostLiteral(rawHost) {
    let h = String(rawHost || '').trim().toLowerCase();
    if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
    const zoneIdx = h.indexOf('%');
    if (zoneIdx >= 0) h = h.slice(0, zoneIdx);
    return h;
}

function isBlockedMetadataHostLiteral(host) {
    const h = normalizeHostLiteral(host);
    if (!h) return true;
    return (
        h === '169.254.169.254' ||
        h.startsWith('169.254.') ||
        h === 'fd00:ec2::254' ||
        h === 'metadata.google.internal' ||
        h === 'metadata.goog' ||
        h === 'metadata.azure.internal'
    );
}

function isLoopbackIp(ip) {
    const norm = normalizeHostLiteral(ip);
    if (norm === '::1') return true;
    if (norm.startsWith('::ffff:')) {
        return isLoopbackIp(norm.slice('::ffff:'.length));
    }
    return /^127\./.test(norm);
}

function isDisallowedIpAddress(ip, allowLoopback = true) {
    const norm = normalizeHostLiteral(ip);
    if (!norm) return true;
    if (norm === '0.0.0.0' || norm === '::') return true;
    if (norm.startsWith('169.254.') || /^fe[89ab][0-9a-f]:/i.test(norm)) return true;
    if (norm.startsWith('::ffff:')) {
        return isDisallowedIpAddress(norm.slice('::ffff:'.length), allowLoopback);
    }
    if (!allowLoopback && isLoopbackIp(norm)) return true;
    return false;
}

async function checkSafeDestination(hostname, initialIsLoopback = false) {
    const h = normalizeHostLiteral(hostname);
    if (!h || isBlockedMetadataHostLiteral(h)) return false;
    const ipType = net.isIP(h);
    if (ipType) {
        return !isDisallowedIpAddress(h, initialIsLoopback);
    }
    if (h === 'localhost') {
        return Boolean(initialIsLoopback);
    }
    try {
        const records = await dns.promises.lookup(h, { all: true });
        if (!Array.isArray(records) || records.length === 0) return true;
        for (const rec of records) {
            if (rec && rec.address && isDisallowedIpAddress(rec.address, initialIsLoopback)) {
                return false;
            }
        }
    } catch (e) {}
    return true;
}

function isAllowedHttpUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
    try {
        const parsed = new URL(rawUrl.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
        return !isBlockedMetadataHostLiteral(parsed.hostname);
    } catch (e) {
        return false;
    }
}

function buildRequestHeaders(userAgent, referer, extraHeadersJson) {
    const headers = {
        'User-Agent': (userAgent && String(userAgent).trim()) || DEFAULT_UA,
        'Accept': '*/*',
        'Accept-Encoding': 'gzip, deflate, br'
    };
    if (referer && String(referer).trim()) {
        headers['Referer'] = String(referer).trim();
    }
    if (extraHeadersJson && String(extraHeadersJson).trim()) {
        try {
            const extra = JSON.parse(extraHeadersJson);
            if (extra && typeof extra === 'object') {
                for (const [k, v] of Object.entries(extra)) {
                    if (k && v !== undefined && v !== null) {
                        headers[String(k)] = String(v);
                    }
                }
            }
        } catch (e) {}
    }
    return headers;
}

async function fetchBuffer(urlStr, opts = {}, redirectCount = 0) {
    if (!isAllowedHttpUrl(urlStr)) {
        return { ok: false, status: 0, buffer: Buffer.alloc(0), error: 'Disallowed URL scheme or metadata host' };
    }
    if (redirectCount > MAX_REDIRECTS) {
        return { ok: false, status: 0, buffer: Buffer.alloc(0), error: 'Too many redirects' };
    }

    let parsed;
    try {
        parsed = new URL(urlStr.trim());
    } catch (e) {
        return { ok: false, status: 0, buffer: Buffer.alloc(0), error: e.message };
    }

    const parsedHost = normalizeHostLiteral(parsed.hostname);
    const initialLoopback = opts._initialLoopback !== undefined
        ? Boolean(opts._initialLoopback)
        : (parsedHost === 'localhost' || isLoopbackIp(parsedHost));
    if (!(await checkSafeDestination(parsedHost, initialLoopback))) {
        return { ok: false, status: 0, buffer: Buffer.alloc(0), error: 'Blocked SSRF destination' };
    }

    return new Promise((resolve) => {
        const mod = parsed.protocol === 'https:' ? https : http;
        const agent = parsed.protocol === 'https:' ? httpsAgent : httpAgent;
        const headers = buildRequestHeaders(opts.userAgent, opts.referer, opts.extraHeadersJson);
        const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 12000;

        const req = mod.request(parsed, {
            method: 'GET',
            agent,
            headers,
            timeout: timeoutMs
        }, (res) => {
            const status = res.statusCode || 0;
            if (status >= 300 && status < 400 && res.headers.location) {
                res.resume();
                try {
                    const nextUrl = new URL(res.headers.location, parsed).toString();
                    const nextParsed = new URL(nextUrl);
                    // Strip sensitive headers (authorization, cookie, origin, referer) on cross-origin 3xx redirects.
                    const nextOpts = nextParsed.origin === parsed.origin
                        ? { ...opts, _initialLoopback: initialLoopback }
                        : { ...stripSensitiveHeadersForCrossOrigin(opts), _initialLoopback: initialLoopback };
                    return resolve(fetchBuffer(nextUrl, nextOpts, redirectCount + 1));
                } catch (err) {
                    return resolve({ ok: false, status, buffer: Buffer.alloc(0), error: err.message });
                }
            }

            let stream = res;
            const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
            if (encoding.includes('gzip')) {
                stream = res.pipe(zlib.createGunzip());
            } else if (encoding.includes('deflate')) {
                stream = res.pipe(zlib.createInflate());
            } else if (encoding.includes('br') && typeof zlib.createBrotliDecompress === 'function') {
                stream = res.pipe(zlib.createBrotliDecompress());
            }

            const chunks = [];
            let total = 0;
            let settled = false;

            const finish = (payload) => {
                if (settled) return;
                settled = true;
                resolve(payload);
            };

            if (stream !== res) {
                res.on('error', (err) => {
                    stream.destroy(err);
                    finish({ ok: false, status, buffer: Buffer.alloc(0), error: err.message });
                });
            }

            stream.on('data', (chunk) => {
                total += chunk.length;
                if (total > MAX_BODY_BYTES) {
                    req.destroy();
                    return finish({ ok: false, status, buffer: Buffer.alloc(0), error: 'Payload exceeded size limit' });
                }
                chunks.push(chunk);
            });

            stream.on('end', () => {
                const buf = Buffer.concat(chunks);
                finish({
                    ok: status >= 200 && status < 400,
                    status,
                    buffer: buf,
                    headers: res.headers,
                    error: status >= 200 && status < 400 ? '' : `HTTP ${status}`
                });
            });

            stream.on('error', (err) => {
                finish({ ok: false, status, buffer: Buffer.alloc(0), error: err.message });
            });
        });

        req.on('timeout', () => {
            req.destroy();
            resolve({ ok: false, status: 0, buffer: Buffer.alloc(0), error: 'Request timed out' });
        });

        req.on('error', (err) => {
            resolve({ ok: false, status: 0, buffer: Buffer.alloc(0), error: err.message });
        });

        req.end();
    });
}

async function fetchText(urlStr, userAgent = null, referer = null, extraHeadersJson = null, timeoutMs = 12000) {
    const res = await fetchBuffer(urlStr, { userAgent, referer, extraHeadersJson, timeoutMs });
    return {
        status: res.status || 0,
        body: res.ok ? res.buffer.toString('utf8') : '',
        error: res.error || ''
    };
}

module.exports = {
    DEFAULT_UA,
    isAllowedHttpUrl,
    checkSafeDestination,
    fetchBuffer,
    fetchText
};
