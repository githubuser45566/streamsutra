/**
 * StreamSutra Desktop - CORS-Free HTTP/HTTPS Fetcher
 * Mirrors Android WebAppInterface.fetchUrl* with redirect, gzip/deflate, and custom header support.
 */

'use strict';

const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');

const DEFAULT_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 32 * 1024 * 1024; // 32 MiB cap for text/M3U/JSON payloads

function isAllowedHttpUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
    try {
        const parsed = new URL(rawUrl.trim());
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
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

function fetchBuffer(urlStr, opts = {}, redirectCount = 0) {
    return new Promise((resolve) => {
        if (!isAllowedHttpUrl(urlStr)) {
            return resolve({ ok: false, status: 0, buffer: Buffer.alloc(0), error: 'Disallowed URL scheme' });
        }
        if (redirectCount > MAX_REDIRECTS) {
            return resolve({ ok: false, status: 0, buffer: Buffer.alloc(0), error: 'Too many redirects' });
        }

        let parsed;
        try {
            parsed = new URL(urlStr.trim());
        } catch (e) {
            return resolve({ ok: false, status: 0, buffer: Buffer.alloc(0), error: e.message });
        }

        const mod = parsed.protocol === 'https:' ? https : http;
        const headers = buildRequestHeaders(opts.userAgent, opts.referer, opts.extraHeadersJson);
        const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 12000;

        const req = mod.request(parsed, {
            method: 'GET',
            headers,
            timeout: timeoutMs
        }, (res) => {
            const status = res.statusCode || 0;
            if (status >= 300 && status < 400 && res.headers.location) {
                res.resume();
                try {
                    const nextUrl = new URL(res.headers.location, parsed).toString();
                    const nextParsed = new URL(nextUrl);
                    // Custom authorization/referer headers must not cross an origin redirect.
                    const nextOpts = nextParsed.origin === parsed.origin
                        ? opts
                        : { timeoutMs };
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
    fetchBuffer,
    fetchText
};
