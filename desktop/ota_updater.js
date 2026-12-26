/**
 * StreamSutra Desktop - SHA-256 Verified Instant OTA Web Bundle Updater
 * Mirrors Android MainActivity.java OTA protocol for unified web upgrades across Android & Linux.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fetchBuffer, fetchText } = require('./http_fetcher');

const DEFAULT_OTA_API = 'https://api.github.com/repos/githubuser45566/streamsutra/contents/assets/ota_manifest.json';
const FALLBACK_OTA_URL = 'https://raw.githubusercontent.com/githubuser45566/streamsutra/main/assets/ota_manifest.json';

function compareSemverStrings(a, b) {
    const pa = String(a || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const pb = String(b || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const diff = (pa[i] || 0) - (pb[i] || 0);
        if (diff !== 0) return diff;
    }
    return 0;
}

function normalizeAssetPath(rel) {
    return String(rel || '')
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')
        .replace(/\/+/g, '/');
}

function isAllowedHttpsUrl(urlStr) {
    try {
        return new URL(urlStr).protocol === 'https:';
    } catch (e) {
        return false;
    }
}

class DesktopOtaManager {
    constructor({ userDataDir, bundledAssetsDir, versionName, versionCode, logger }) {
        this.userDataDir = userDataDir;
        this.bundledAssetsDir = path.resolve(bundledAssetsDir);
        this.versionName = versionName || '1.5.3';
        this.versionCode = Number(versionCode) || 9;
        this.log = typeof logger === 'function' ? logger : () => {};

        this.otaRootDir = path.join(this.userDataDir, 'ota');
        this.activeDir = path.join(this.otaRootDir, 'ota_active');
        this.stagingDir = path.join(this.otaRootDir, 'ota_staging');
        this.statePath = path.join(this.otaRootDir, 'ota_state.json');

        this.otaActive = false;
        this.activePaths = new Set();
        this.inFlight = false;
        this.activeWebVersion = this.versionName;
        this.activeWebBuild = 1;

        this._initFromDisk();
    }

    _readJsonSafe(filePath) {
        try {
            if (fs.existsSync(filePath)) {
                return JSON.parse(fs.readFileSync(filePath, 'utf8'));
            }
        } catch (e) {}
        return null;
    }

    _writeState(state) {
        try {
            fs.mkdirSync(this.otaRootDir, { recursive: true });
            fs.writeFileSync(this.statePath, JSON.stringify(state, null, 2), 'utf8');
        } catch (e) {}
    }

    _clearOta(reason) {
        this.otaActive = false;
        this.activePaths.clear();
        try { fs.rmSync(this.activeDir, { recursive: true, force: true }); } catch (e) {}
        try { fs.rmSync(this.stagingDir, { recursive: true, force: true }); } catch (e) {}
        this._writeState({ active: false, bootFailCount: 0 });
        if (reason) this.log('OTA', `Cleared desktop OTA bundle: ${reason}`);
    }

    _initFromDisk() {
        const bundledManifest = this._readJsonSafe(path.join(this.bundledAssetsDir, 'ota_manifest.json'));
        const bundledVer = (bundledManifest && bundledManifest.webVersion) || this.versionName;
        const bundledBuild = (bundledManifest && Number(bundledManifest.webBuild)) || 1;

        this.activeWebVersion = bundledVer;
        this.activeWebBuild = bundledBuild;

        const state = this._readJsonSafe(this.statePath);
        if (!state || !state.active) return;

        if ((state.bootFailCount || 0) >= 2) {
            this._clearOta('Boot watchdog limit exceeded');
            return;
        }

        const activeManifest = this._readJsonSafe(path.join(this.activeDir, 'ota_manifest.json'));
        if (!activeManifest || !Array.isArray(activeManifest.files)) {
            this._clearOta('Missing or corrupt active OTA manifest');
            return;
        }

        const otaBuild = Number(activeManifest.webBuild) || 0;
        const otaVer = activeManifest.webVersion || '';
        const minNative = Number(activeManifest.minNativeVersionCode) || 1;

        const isNewerThanBundled = (otaBuild > bundledBuild) ||
            (otaBuild === bundledBuild && compareSemverStrings(otaVer, bundledVer) > 0);

        if (!isNewerThanBundled || minNative > this.versionCode) {
            this._clearOta('Local assets are up to date or newer');
            return;
        }

        const validPaths = new Set();
        const activeCanonical = path.resolve(this.activeDir);
        for (const entry of activeManifest.files) {
            const rel = normalizeAssetPath(entry && entry.path);
            const expectedSha = String((entry && entry.sha256) || '').toLowerCase().trim();
            if (!rel || expectedSha.length !== 64) {
                this._clearOta(`Invalid OTA entry ${rel}`);
                return;
            }
            const fileAbs = path.resolve(this.activeDir, rel);
            if (!fileAbs.startsWith(activeCanonical + path.sep) || !fs.existsSync(fileAbs)) {
                this._clearOta(`Missing OTA file ${rel}`);
                return;
            }
            const actualSha = crypto.createHash('sha256').update(fs.readFileSync(fileAbs)).digest('hex');
            if (actualSha !== expectedSha) {
                this._clearOta(`Checksum mismatch on ${rel}`);
                return;
            }
            validPaths.add(rel);
        }

        this.otaActive = true;
        this.activePaths = validPaths;
        this.activeWebVersion = otaVer || bundledVer;
        this.activeWebBuild = otaBuild;

        this._writeState({
            ...state,
            bootFailCount: (state.bootFailCount || 0) + 1
        });
        this.log('OTA', `Loaded active desktop OTA bundle v${this.activeWebVersion} (build ${this.activeWebBuild})`);
    }

    markHealthy() {
        const state = this._readJsonSafe(this.statePath);
        if (state && (state.bootFailCount || 0) !== 0) {
            this._writeState({ ...state, bootFailCount: 0 });
        }
    }

    rollback() {
        this._clearOta('User triggered rollback');
    }

    resolveAssetFile(relPath) {
        const cleanRel = normalizeAssetPath(relPath);
        if (this.otaActive && this.activePaths.has(cleanRel)) {
            const otaCandidate = path.resolve(this.activeDir, cleanRel);
            if (otaCandidate.startsWith(path.resolve(this.activeDir) + path.sep) && fs.existsSync(otaCandidate)) {
                return otaCandidate;
            }
        }
        const bundledCandidate = path.resolve(this.bundledAssetsDir, cleanRel);
        if (bundledCandidate.startsWith(path.resolve(this.bundledAssetsDir) + path.sep)) {
            return bundledCandidate;
        }
        return null;
    }

    getAppMetaJson({ hasVlc = false, hasJioTv = false } = {}) {
        return JSON.stringify({
            platform: 'linux-electron',
            isDesktop: true,
            packageName: 'org.streamsutra.app',
            versionName: this.versionName,
            versionCode: this.versionCode,
            webVersion: this.activeWebVersion,
            webBuild: this.activeWebBuild,
            otaActive: this.otaActive,
            hasVlc: Boolean(hasVlc),
            hasJioTv: Boolean(hasJioTv)
        });
    }

    async checkAndInstall(manifestUrl, emitProgress) {
        if (this.inFlight) return;
        this.inFlight = true;
        const emit = (state, payload = {}) => {
            if (typeof emitProgress === 'function') emitProgress(state, payload);
        };

        emit('checking', {});
        try {
            const targetUrl = (manifestUrl && String(manifestUrl).trim()) || DEFAULT_OTA_API;
            if (!isAllowedHttpsUrl(targetUrl)) throw new Error('Disallowed OTA manifest URL');

            let res = await fetchText(targetUrl, null, null, JSON.stringify({
                Accept: 'application/vnd.github.raw, application/json'
            }), 12000);
            if (!res.body && targetUrl !== FALLBACK_OTA_URL) {
                res = await fetchText(`${FALLBACK_OTA_URL}?t=${Date.now()}`, null, null, JSON.stringify({
                    Accept: 'application/json'
                }), 12000);
            }
            if (!res.body) throw new Error(res.error || `Manifest fetch failed (HTTP ${res.status})`);

            const manifest = JSON.parse(res.body);
            const remoteVer = String(manifest.webVersion || '').trim();
            const remoteBuild = Number(manifest.webBuild) || 0;
            const minNative = Number(manifest.minNativeVersionCode) || 1;

            if (!remoteVer || remoteBuild <= 0) throw new Error('Invalid OTA manifest metadata');
            if (minNative > this.versionCode) {
                emit('requires_apk', manifest);
                return;
            }

            const isNewer = (remoteBuild > this.activeWebBuild) ||
                (remoteBuild === this.activeWebBuild && compareSemverStrings(remoteVer, this.activeWebVersion) > 0);
            if (!isNewer) {
                emit('up_to_date', manifest);
                return;
            }

            let baseRaw = String(manifest.baseRawUrl || 'https://raw.githubusercontent.com/githubuser45566/streamsutra/main/assets/');
            if (!baseRaw.endsWith('/')) baseRaw += '/';
            if (!isAllowedHttpsUrl(baseRaw)) throw new Error('Disallowed baseRawUrl');

            const files = Array.isArray(manifest.files) ? manifest.files : [];
            if (files.length === 0) throw new Error('Empty OTA manifest file list');

            fs.rmSync(this.stagingDir, { recursive: true, force: true });
            fs.mkdirSync(this.stagingDir, { recursive: true });
            const stagingCanonical = path.resolve(this.stagingDir);
            const downloadedPaths = new Set();

            for (let i = 0; i < files.length; i++) {
                const entry = files[i] || {};
                const relPath = normalizeAssetPath(entry.path);
                const expectedSha = String(entry.sha256 || '').toLowerCase().trim();
                if (!relPath || expectedSha.length !== 64) throw new Error(`Invalid manifest entry at index ${i}`);

                const dest = path.resolve(this.stagingDir, relPath);
                if (!dest.startsWith(stagingCanonical + path.sep)) {
                    throw new Error(`Invalid destination path: ${relPath}`);
                }

                emit('downloading', {
                    current: i + 1,
                    total: files.length,
                    file: relPath,
                    webVersion: remoteVer
                });

                const fileUrl = `${baseRaw}${relPath}?v=${remoteBuild}`;
                const fileRes = await fetchBuffer(fileUrl, { timeoutMs: 20000 });
                if (!fileRes.ok || !fileRes.buffer) {
                    throw new Error(`Failed downloading ${relPath} (HTTP ${fileRes.status})`);
                }
                const actualSha = crypto.createHash('sha256').update(fileRes.buffer).digest('hex');
                if (actualSha !== expectedSha) {
                    throw new Error(`Checksum mismatch for ${relPath}`);
                }

                fs.mkdirSync(path.dirname(dest), { recursive: true });
                fs.writeFileSync(dest, fileRes.buffer);
                downloadedPaths.add(relPath);
            }

            fs.writeFileSync(path.join(this.stagingDir, 'ota_manifest.json'), res.body, 'utf8');

            const oldDir = path.join(this.otaRootDir, 'ota_old');
            fs.rmSync(oldDir, { recursive: true, force: true });
            if (fs.existsSync(this.activeDir)) {
                fs.renameSync(this.activeDir, oldDir);
            }
            fs.renameSync(this.stagingDir, this.activeDir);
            fs.rmSync(oldDir, { recursive: true, force: true });

            this.otaActive = true;
            this.activePaths = downloadedPaths;
            this.activeWebVersion = remoteVer;
            this.activeWebBuild = remoteBuild;

            this._writeState({
                active: true,
                webVersion: remoteVer,
                webBuild: remoteBuild,
                versionCode: this.versionCode,
                bootFailCount: 0
            });
            this.log('OTA', `Installed instant desktop OTA bundle v${remoteVer} (build ${remoteBuild})`);
            emit('ready', manifest);
        } catch (err) {
            try { fs.rmSync(this.stagingDir, { recursive: true, force: true }); } catch (e) {}
            this.log('OTA', `Desktop OTA update error: ${err.message}`);
            emit('error', { message: err.message || 'OTA update failed' });
        } finally {
            this.inFlight = false;
        }
    }
}

module.exports = DesktopOtaManager;
