/**
 * StreamSutra - Desktop Preload Script & AndroidBridge Emulator
 *
 * Maps Android WebAppInterface calls (window.AndroidBridge) to Linux / Electron APIs:
 * - CORS-free synchronous fetchUrl / fetchUrlWithHeaders / fetchUrlWithRequestHeaders
 * - Streaming XMLTV EPG parser (parseXmltvToJson)
 * - In-app Desktop OTA updater (checkAndInstallOtaUpdate / applyOtaAndReload / rollbackOtaUpdate)
 * - VLC spawning + WebTorrent sequential streaming bridge
 * - Picture-in-Picture, Fullscreen, Clipboard, Screen Wake Lock, Keyboard Shortcuts
 * - Optional local JioTV Go companion management
 */

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

let inMemoryLogs = [];

function emitLog(msg) {
    const time = new Date().toLocaleTimeString();
    const formatted = `[${time}] ${msg}`;
    inMemoryLogs.push(formatted);
    if (inMemoryLogs.length > 500) inMemoryLogs.shift();
    ipcRenderer.send('app:log', msg);
}

function dispatchPageEvent(name, detail) {
    document.dispatchEvent(new CustomEvent(name, { detail }));
}

function showPageToast(msg) {
    dispatchPageEvent('streamsutra:toast', String(msg));
}

const AndroidBridge = {
    getAppMetaJson: function() {
        try {
            return ipcRenderer.sendSync('app:get-app-meta-sync') || '{}';
        } catch (e) {
            return '{}';
        }
    },

    markWebBundleHealthy: function() {
        ipcRenderer.send('app:ota-mark-healthy');
    },

    checkAndInstallOtaUpdate: function(manifestUrl) {
        ipcRenderer.send('app:ota-check-install', manifestUrl || '');
    },

    applyOtaAndReload: function() {
        ipcRenderer.send('app:ota-apply-reload');
    },

    rollbackOtaUpdate: function() {
        ipcRenderer.send('app:ota-rollback');
    },

    enterFullScreen: function() {
        emitLog('AndroidBridge.enterFullScreen()');
        ipcRenderer.send('app:enter-fullscreen');
    },

    exitFullScreen: function() {
        emitLog('AndroidBridge.exitFullScreen()');
        ipcRenderer.send('app:exit-fullscreen');
    },

    toggleFullScreen: function() {
        emitLog('AndroidBridge.toggleFullScreen()');
        ipcRenderer.send('app:toggle-fullscreen');
    },

    enterPiPMode: function() {
        emitLog('AndroidBridge.enterPiPMode()');
        ipcRenderer.send('app:toggle-pip');
    },

    isLandscape: function() {
        return window.innerWidth >= window.innerHeight;
    },

    showToast: function(msg) {
        emitLog('Toast: ' + msg);
        ipcRenderer.send('app:show-toast', msg);
        showPageToast(msg);
    },

    openInVlc: function(url, title) {
        let source = 'unknown source';
        try { source = new URL(url).origin; } catch (e) {}
        emitLog(`openInVlc: ${title || 'Stream'} -> ${source}`);
        ipcRenderer.send('app:open-in-vlc', { url, title });
    },

    openExternalPlayer: function(url, _mimeType, title) {
        this.openInVlc(url, title);
    },

    openInFlud: function(magnet) {
        emitLog('openMagnet: ' + String(magnet || '').substring(0, 40) + '...');
        ipcRenderer.send('app:open-magnet', magnet);
    },

    openMagnet: function(magnet) {
        emitLog('openMagnet: ' + String(magnet || '').substring(0, 40) + '...');
        ipcRenderer.send('app:open-magnet', magnet);
    },

    streamTorrent: function(magnet, title) {
        emitLog(`streamTorrent: ${title || 'Torrent'}`);
        return ipcRenderer.invoke('app:stream-torrent', { magnet, title });
    },

    stopTorrentStream: function() {
        return ipcRenderer.invoke('app:stop-torrent-stream');
    },

    isPackageInstalled: function(packageName) {
        try {
            return Boolean(ipcRenderer.sendSync('app:is-package-installed-sync', packageName));
        } catch (e) {
            return false;
        }
    },

    openUrl: function(url) {
        let source = 'unknown source';
        try { source = new URL(url).origin; } catch (e) {}
        emitLog('openUrl: ' + source);
        ipcRenderer.send('app:open-url', url);
    },

    copyToClipboard: function(text, label) {
        emitLog('copyToClipboard: ' + (label || 'Item'));
        ipcRenderer.send('app:copy-to-clipboard', text);
        showPageToast((label || 'Item') + ' copied to clipboard!');
    },

    openEmail: function(subject, body) {
        emitLog('openEmail: ' + subject);
        ipcRenderer.send('app:open-email', { subject, body });
    },

    fetchUrl: function(urlStr) {
        return this.fetchUrlWithRequestHeaders(urlStr, null, null, null);
    },

    fetchUrlWithHeaders: function(urlStr, userAgent, referer) {
        return this.fetchUrlWithRequestHeaders(urlStr, userAgent, referer, null);
    },

    fetchUrlWithRequestHeaders: function(urlStr, userAgent, referer, extraHeadersJson) {
        try {
            return ipcRenderer.sendSync('app:fetch-url-sync', {
                url: urlStr,
                userAgent: userAgent || null,
                referer: referer || null,
                extraHeadersJson: extraHeadersJson || null
            }) || '';
        } catch (e) {
            return '';
        }
    },

    getLastFetchHttpStatus: function() {
        try {
            return Number(ipcRenderer.sendSync('app:get-last-fetch-status-sync')) || 0;
        } catch (e) {
            return 0;
        }
    },

    parseXmltvToJson: function(urlStr, filterJson) {
        try {
            return ipcRenderer.sendSync('app:parse-xmltv-sync', {
                url: urlStr,
                filterJson: filterJson || ''
            }) || '';
        } catch (e) {
            return '';
        }
    },

    setPlaybackKeepScreenOn: function(active) {
        ipcRenderer.send('app:set-keep-screen-on', Boolean(active));
    },

    getLogs: function() {
        try {
            const fileLogs = ipcRenderer.sendSync('app:get-logs-sync');
            if (fileLogs && fileLogs.trim()) return fileLogs;
        } catch (e) {}
        return inMemoryLogs.join('\n') || '=== StreamSutra Linux Session Active ===';
    },

    log: function(levelOrMsg, tag, msg) {
        if (arguments.length >= 3) {
            emitLog(`[${tag || levelOrMsg}] ${msg || ''}`);
        } else {
            emitLog(levelOrMsg);
        }
    },

    clearLogs: function() {
        inMemoryLogs = [];
        ipcRenderer.invoke('app:clear-logs').catch(() => {});
        emitLog('=== Logs cleared by user ===');
    },

    // Optional JioTV Go Local Companion
    jioTvStatus: function() {
        return ipcRenderer.invoke('app:jiotv-status');
    },
    jioTvStart: function() {
        emitLog('Starting JioTV Go server from UI...');
        return ipcRenderer.invoke('app:jiotv-start');
    },
    jioTvStop: function() {
        emitLog('Stopping JioTV Go server from UI...');
        return ipcRenderer.invoke('app:jiotv-stop');
    },
    jioTvOpenLogin: function() {
        emitLog('Opening JioTV Go login UI...');
        return ipcRenderer.invoke('app:jiotv-open-login');
    },
    jioTvSendOtp: function(number) {
        return ipcRenderer.invoke('app:jiotv-send-otp', number);
    },
    jioTvVerifyOtp: function(number, otp) {
        return ipcRenderer.invoke('app:jiotv-verify-otp', { number, otp });
    },
    jioTvLogout: function() {
        emitLog('Logging out JioTV Go session...');
        return ipcRenderer.invoke('app:jiotv-logout');
    },
    jioTvFetchPlaylist: function(queryParams) {
        emitLog('Fetching JioTV playlist via main process...');
        return ipcRenderer.invoke('app:jiotv-fetch-playlist', queryParams);
    }
};

AndroidBridge.onPiPChanged = (callback) => {
    ipcRenderer.on('app:pip-state-changed', (_event, state) => callback(Boolean(state)));
};
AndroidBridge.onJioTvStateChanged = (callback) => {
    ipcRenderer.on('app:jiotv-state-changed', (_event, state) => callback(Boolean(state)));
};
AndroidBridge.onJioTvLoginClosed = (callback) => {
    ipcRenderer.on('app:jiotv-login-closed', () => callback());
};

contextBridge.exposeInMainWorld('AndroidBridge', AndroidBridge);

ipcRenderer.on('app:show-toast', (_event, msg) => {
    showPageToast(msg);
});
ipcRenderer.on('app:pip-state-changed', (_event, isInPiP) => {
    emitLog(`PiP state changed: ${isInPiP}`);
});
ipcRenderer.on('app:jiotv-state-changed', (_event, isRunning) => {
    emitLog(`JioTV state changed: ${isRunning}`);
});
ipcRenderer.on('app:jiotv-login-closed', () => {
    emitLog('JioTV login window closed');
});

// Desktop Keyboard Shortcuts & UX Enhancements
window.addEventListener('DOMContentLoaded', () => {
    emitLog('DOM content loaded, initializing desktop controls');

    window.addEventListener('keydown', (e) => {
        const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
        if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select' || document.activeElement?.isContentEditable) {
            if (e.key === 'Escape') document.activeElement.blur();
            return;
        }

        const vid = document.getElementById('videoPlayer');

        switch (e.key) {
            case 'f':
            case 'F':
            case 'F11':
                e.preventDefault();
                AndroidBridge.toggleFullScreen();
                break;

            case 'Escape':
                e.preventDefault();
                if (document.body.classList.contains('is-player-fullscreen') || document.body.querySelector('.player-container.is-fullscreen') || document.fullscreenElement) {
                    dispatchPageEvent('streamsutra:exit-fullscreen');
                } else if (document.body.classList.contains('is-pip')) {
                    AndroidBridge.enterPiPMode();
                } else {
                    const activeModal = document.querySelector('.modal-overlay.active, .detail-modal-overlay.active, .sources-modal-overlay.active');
                    if (activeModal) {
                        activeModal.classList.remove('active');
                    } else if (document.body.classList.contains('is-movie-playing')) {
                        dispatchPageEvent('streamsutra:close-stream');
                    }
                }
                break;

            case ' ':
                e.preventDefault();
                if (vid) {
                    if (vid.paused) vid.play().catch(() => {});
                    else vid.pause();
                }
                break;

            case 'm':
            case 'M':
                e.preventDefault();
                if (vid) {
                    vid.muted = !vid.muted;
                    showPageToast(vid.muted ? '🔇 Muted' : '🔊 Unmuted');
                }
                break;

            case 'p':
            case 'P':
                e.preventDefault();
                dispatchPageEvent('streamsutra:trigger-pip');
                break;

            case 'v':
            case 'V':
                e.preventDefault();
                dispatchPageEvent('streamsutra:open-vlc');
                break;

            case 'ArrowUp':
                e.preventDefault();
                if (vid) {
                    vid.volume = Math.min(1, Math.round((vid.volume + 0.1) * 10) / 10);
                    showPageToast(`Volume: ${Math.round(vid.volume * 100)}%`);
                }
                break;

            case 'ArrowDown':
                e.preventDefault();
                if (vid) {
                    vid.volume = Math.max(0, Math.round((vid.volume - 0.1) * 10) / 10);
                    showPageToast(`Volume: ${Math.round(vid.volume * 100)}%`);
                }
                break;
        }
    });

    document.body.addEventListener('dblclick', (e) => {
        if (document.body.classList.contains('is-pip') && !e.target.closest('button, input, select')) {
            e.preventDefault();
            e.stopPropagation();
            AndroidBridge.enterPiPMode();
        }
    }, true);

    const desktopStyle = document.createElement('style');
    desktopStyle.textContent = `
        ::-webkit-scrollbar { width: 8px; height: 8px; }
        ::-webkit-scrollbar-track { background: rgba(0, 0, 0, 0.2); }
        ::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.22); border-radius: 4px; }
        ::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.38); }
        .channel-card:hover {
            transform: translateY(-2px);
            border-color: rgba(255, 255, 255, 0.25);
            box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
        }
        .media-card:hover {
            transform: scale(1.03);
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
            z-index: 10;
        }
        body.is-pip::after {
            content: "Double-click to restore window";
            position: fixed;
            bottom: 8px;
            right: 10px;
            background: rgba(0, 0, 0, 0.72);
            color: #cbd5e1;
            font-size: 10px;
            padding: 3px 8px;
            border-radius: 4px;
            opacity: 0;
            transition: opacity 0.25s;
            pointer-events: none;
            z-index: 9999999;
        }
        body.is-pip:hover::after { opacity: 1; }
    `;
    document.head.appendChild(desktopStyle);
});
