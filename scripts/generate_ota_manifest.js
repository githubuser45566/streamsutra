#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT, 'assets');
const MANIFEST_PATH = path.join(ASSETS_DIR, 'ota_manifest.json');
const INDEX_PATH = path.join(ASSETS_DIR, 'index.html');

const OTA_FILES = [
    'index.html',
    'styles/app.css',
    'stremio_addons.js',
    'discovery_engine.js',
    'franchise_engine.js',
    'source_ranker.js',
    'sync_engine.js',
    'media_server_engine.js',
    'sources_engine.js',
    'tmdb_engine.js',
    'epg_data.js',
    'playlist.m3u'
];

function readExistingManifest() {
    try {
        return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    } catch (e) {
        return null;
    }
}

function readIndexVersion() {
    const html = fs.readFileSync(INDEX_PATH, 'utf8');
    const verMatch = html.match(/const APP_VERSION = '([^']+)'/);
    const buildMatch = html.match(/const WEB_BUILD = (\d+)/);
    return {
        webVersion: verMatch ? verMatch[1] : '1.5.0',
        webBuild: buildMatch ? parseInt(buildMatch[1], 10) : 1
    };
}

function main() {
    const args = process.argv.slice(2);
    const bumpBuild = args.includes('--bump-build');
    const notesIdx = args.indexOf('--notes');
    const customNotes = (notesIdx !== -1 && args[notesIdx + 1]) ? args[notesIdx + 1] : null;
    const minNativeIdx = args.indexOf('--min-native');
    const prev = readExistingManifest();
    const idxMeta = readIndexVersion();

    let webBuild = idxMeta.webBuild;
    if (prev && typeof prev.webBuild === 'number') {
        webBuild = Math.max(webBuild, prev.webBuild);
    }
    if (bumpBuild) {
        webBuild += 1;
        let html = fs.readFileSync(INDEX_PATH, 'utf8');
        html = html.replace(/const WEB_BUILD = \d+;/, `const WEB_BUILD = ${webBuild};`);
        fs.writeFileSync(INDEX_PATH, html, 'utf8');
    }

    const minNativeVersionCode = (minNativeIdx !== -1 && args[minNativeIdx + 1])
        ? parseInt(args[minNativeIdx + 1], 10)
        : ((prev && prev.minNativeVersionCode) || 6);

    const files = OTA_FILES.map((relPath) => {
        const abs = path.join(ASSETS_DIR, relPath);
        const buf = fs.readFileSync(abs);
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        return {
            path: relPath,
            sha256,
            bytes: buf.length
        };
    });

    const prevNotes = prev && typeof prev.notes === 'string' ? prev.notes.trim() : '';
    const expectedPrefix = `v${idxMeta.webVersion} (webBuild ${webBuild}):`;
    const resolvedNotes = customNotes
        || (prevNotes.startsWith(expectedPrefix) ? prevNotes : `${expectedPrefix} Web bundle, security hardening, and playback/UX updates`);

    const manifest = {
        webVersion: idxMeta.webVersion,
        webBuild,
        minNativeVersionCode,
        updatedAt: new Date().toISOString(),
        notes: resolvedNotes,
        baseRawUrl: 'https://raw.githubusercontent.com/githubuser45566/streamsutra/main/assets/',
        files
    };

    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    console.log(`Generated ${MANIFEST_PATH}: webVersion=${manifest.webVersion} webBuild=${manifest.webBuild} files=${files.length}`);
}

main();
