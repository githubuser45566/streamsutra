/**
 * StreamSutra Native WebTorrent Sequential Streaming Engine
 * Converts magnet links into local HTTP streams for VLC and local playback
 */

let wtModule = null;
let wtClient = null;
let wtServer = null;
let activeTorrent = null;
let activeHttpUrl = null;

async function getClient() {
    if (!wtModule) {
        wtModule = await import('webtorrent');
    }
    const WebTorrent = wtModule.default;
    if (!wtClient || wtClient.destroyed) {
        wtClient = new WebTorrent({
            maxConns: 55,
            dht: true
        });
        wtServer = wtClient.createServer();
        await new Promise((resolve, reject) => {
            wtServer.listen(0, '127.0.0.1', (err) => {
                if (err) return reject(err);
                resolve();
            });
        });
    }
    return { client: wtClient, server: wtServer };
}

/**
 * Start streaming a torrent magnet link
 * Resolves with streaming info as soon as metadata is loaded and video file is identified
 */
async function startTorrentStream(magnetUri, onProgress) {
    const { client, server } = await getClient();

    // If an existing torrent is running, destroy it to free memory and bandwidth
    if (activeTorrent) {
        try {
            activeTorrent.destroy({ destroyStore: true });
        } catch (e) {}
        activeTorrent = null;
    }

    return new Promise((resolve, reject) => {
        let isResolved = false;
        let torrent = null;
        const timeout = setTimeout(() => {
            if (!isResolved) {
                isResolved = true;
                if (torrent) {
                    try { torrent.destroy({ destroyStore: true }); } catch (e) {}
                    if (activeTorrent === torrent) activeTorrent = null;
                }
                reject(new Error('Swarm connection timeout. Could not find active peers within 25 seconds.'));
            }
        }, 25000);

        try {
            torrent = client.add(magnetUri, (t) => {
                activeTorrent = t;

                // Find primary video file
                const videoExtensions = ['.mp4', '.mkv', '.avi', '.webm', '.ts', '.m4v', '.mov'];
                let chosenFile = t.files.find(f => videoExtensions.some(ext => f.name.toLowerCase().endsWith(ext)));
                if (!chosenFile) {
                    chosenFile = t.files.reduce((max, f) => f.length > max.length ? f : max, t.files[0]);
                }

                // Deselect other files so bandwidth is 100% dedicated to sequential video stream
                t.files.forEach(f => {
                    if (f !== chosenFile) f.deselect();
                });
                chosenFile.select();

                const port = server.address().port;
                const streamUrl = `http://127.0.0.1:${port}${chosenFile.streamURL}`;
                activeHttpUrl = streamUrl;

                if (!isResolved) {
                    isResolved = true;
                    clearTimeout(timeout);
                    resolve({
                        streamUrl: streamUrl,
                        fileName: chosenFile.name,
                        fileSize: chosenFile.length,
                        torrentName: t.name,
                        numPeers: t.numPeers
                    });
                }
            });

            torrent.on('error', (err) => {
                if (!isResolved) {
                    isResolved = true;
                    clearTimeout(timeout);
                    if (activeTorrent === torrent) activeTorrent = null;
                    reject(err);
                }
            });

            if (onProgress) {
                torrent.on('download', () => {
                    onProgress({
                        progress: torrent.progress,
                        downloadSpeed: torrent.downloadSpeed,
                        numPeers: torrent.numPeers,
                        downloaded: torrent.downloaded,
                        total: torrent.length
                    });
                });
            }
        } catch (err) {
            clearTimeout(timeout);
            if (torrent) {
                try { torrent.destroy({ destroyStore: true }); } catch (e) {}
            }
            reject(err);
        }
    });
}

function stopCurrentTorrent() {
    if (activeTorrent) {
        try {
            activeTorrent.destroy({ destroyStore: true });
        } catch (e) {}
        activeTorrent = null;
        activeHttpUrl = null;
    }
}

module.exports = {
    startTorrentStream,
    stopCurrentTorrent,
    getActiveHttpUrl: () => activeHttpUrl
};
