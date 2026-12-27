/**
 * StreamSutra Native WebTorrent Sequential Streaming Engine
 * Converts magnet links into local HTTP streams for VLC and local playback
 */

let wtModule = null;
let wtClient = null;
let wtServer = null;
let clientInitPromise = null;
let streamRequestSeq = 0;
let activeTorrent = null;
let activeHttpUrl = null;
let activeCancelPending = null;

function safeDestroyTorrent(torrent) {
    if (!torrent) return;
    try {
        if (typeof torrent.removeAllListeners === 'function') {
            torrent.removeAllListeners('error');
            torrent.removeAllListeners('download');
            torrent.removeAllListeners('ready');
            torrent.removeAllListeners('metadata');
        }
    } catch (e) {}
    try {
        if (typeof torrent.on === 'function') {
            torrent.on('error', () => {});
        }
    } catch (e) {}
    try {
        torrent.destroy({ destroyStore: true }, () => {});
    } catch (e) {}
}

async function getClient() {
    if (wtClient && !wtClient.destroyed && wtServer) {
        return { client: wtClient, server: wtServer };
    }
    if (!clientInitPromise) {
        clientInitPromise = (async () => {
            try {
                if (!wtModule) {
                    wtModule = await import('webtorrent');
                }
                const WebTorrent = wtModule.default;
                if (!wtClient || wtClient.destroyed) {
                    const client = new WebTorrent({
                        maxConns: 55,
                        dht: true
                    });
                    const server = client.createServer();
                    try {
                        await new Promise((resolve, reject) => {
                            const onServerError = (err) => reject(err);
                            server.once('error', onServerError);
                            server.listen(0, '127.0.0.1', (err) => {
                                server.removeListener('error', onServerError);
                                if (err) return reject(err);
                                resolve();
                            });
                        });
                    } catch (listenErr) {
                        try { server.close(); } catch (e) {}
                        try { client.destroy(); } catch (e) {}
                        throw listenErr;
                    }
                    wtClient = client;
                    wtServer = server;
                }
                return { client: wtClient, server: wtServer };
            } finally {
                clientInitPromise = null;
            }
        })();
    }
    return clientInitPromise;
}

/**
 * Start streaming a torrent magnet link
 * Resolves with streaming info as soon as metadata is loaded and video file is identified
 */
async function startTorrentStream(magnetUri, onProgress) {
    stopCurrentTorrent();
    const reqSeq = ++streamRequestSeq;
    const { client, server } = await getClient();
    if (reqSeq !== streamRequestSeq) {
        throw new Error('Torrent stream superseded');
    }

    return new Promise((resolve, reject) => {
        let isSettled = false;
        let torrent = null;
        let onError = null;
        let onDownload = null;

        const cleanupListeners = () => {
            if (torrent) {
                try {
                    if (onError && typeof torrent.removeListener === 'function') {
                        torrent.removeListener('error', onError);
                    }
                    if (onDownload && typeof torrent.removeListener === 'function') {
                        torrent.removeListener('download', onDownload);
                    }
                } catch (e) {}
            }
        };

        const finish = (err, value) => {
            if (isSettled) return;
            isSettled = true;
            clearTimeout(timeout);
            if (activeCancelPending === cancelPending) {
                activeCancelPending = null;
            }
            if (err) {
                cleanupListeners();
                if (torrent) {
                    safeDestroyTorrent(torrent);
                    if (activeTorrent === torrent) activeTorrent = null;
                }
                activeHttpUrl = null;
                reject(err);
            } else {
                resolve(value);
            }
        };

        const cancelPending = (reason) => {
            finish(new Error(reason || 'Torrent stream stopped'));
        };
        activeCancelPending = cancelPending;

        const timeout = setTimeout(() => {
            finish(new Error('Swarm connection timeout. Could not find active peers within 25 seconds.'));
        }, 25000);

        try {
            torrent = client.add(magnetUri, (t) => {
                if (isSettled) {
                    safeDestroyTorrent(t);
                    return;
                }
                activeTorrent = t;

                // Find primary video file
                const videoExtensions = ['.mp4', '.mkv', '.avi', '.webm', '.ts', '.m4v', '.mov'];
                let chosenFile = t.files.find(f => videoExtensions.some(ext => f.name.toLowerCase().endsWith(ext)));
                if (!chosenFile && t.files.length > 0) {
                    chosenFile = t.files.reduce((max, f) => f.length > max.length ? f : max, t.files[0]);
                }
                if (!chosenFile) {
                    return finish(new Error('No streamable files found in torrent.'));
                }

                // Deselect other files so bandwidth is 100% dedicated to sequential video stream
                t.files.forEach(f => {
                    if (f !== chosenFile) f.deselect();
                });
                chosenFile.select();

                const port = server.address().port;
                const streamUrl = `http://127.0.0.1:${port}${chosenFile.streamURL}`;
                activeHttpUrl = streamUrl;

                finish(null, {
                    streamUrl: streamUrl,
                    fileName: chosenFile.name,
                    fileSize: chosenFile.length,
                    torrentName: t.name,
                    numPeers: t.numPeers
                });
            });

            if (torrent) {
                activeTorrent = torrent;
            }

            onError = (err) => {
                if (!isSettled) {
                    finish(err);
                } else {
                    cleanupListeners();
                    safeDestroyTorrent(torrent);
                    if (activeTorrent === torrent) {
                        activeTorrent = null;
                        activeHttpUrl = null;
                    }
                }
            };
            torrent.on('error', onError);

            if (onProgress) {
                onDownload = () => {
                    onProgress({
                        progress: torrent.progress,
                        downloadSpeed: torrent.downloadSpeed,
                        numPeers: torrent.numPeers,
                        downloaded: torrent.downloaded,
                        total: torrent.length
                    });
                };
                torrent.on('download', onDownload);
            }
        } catch (err) {
            finish(err);
        }
    });
}

function stopCurrentTorrent() {
    ++streamRequestSeq;
    if (typeof activeCancelPending === 'function') {
        const cancel = activeCancelPending;
        activeCancelPending = null;
        try { cancel('Torrent stream stopped'); } catch (e) {}
    }
    if (activeTorrent) {
        const t = activeTorrent;
        activeTorrent = null;
        activeHttpUrl = null;
        safeDestroyTorrent(t);
    } else {
        activeHttpUrl = null;
    }
}

module.exports = {
    startTorrentStream,
    stopCurrentTorrent,
    getActiveHttpUrl: () => activeHttpUrl
};
