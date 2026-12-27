package org.streamsutra.app;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Local loopback HTTP/1.1 Range proxy for seekable HTTP VOD streams.
 * Streams in 4 MiB byte-range chunks with 1 parallel lookahead chunk so
 * single-connection CDN throttles/idle drops never starve playback.
 */
final class VodRangeProxy {

    static final int CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MiB per range request
    private static final Pattern RANGE_REQ_PATTERN = Pattern.compile("bytes=(\\d*)-(\\d*)");
    private static final Pattern CONTENT_RANGE_TOTAL_PATTERN = Pattern.compile("bytes\\s+\\d+-\\d+/(\\d+)");

    static final class Session {
        final long playSeq;
        final String originalUrl;
        final String initialOrigin;
        final String userAgent;
        final String initialReferer;
        final String extraHeadersJson;
        final Map<String, String> sanitizedExtraHeaders;
        final long totalBytes;
        volatile String resolvedUrl;
        volatile boolean closed = false;
        final AtomicLong upstreamBytesRead = new AtomicLong(0L);
        final AtomicLong highestByteOffset = new AtomicLong(0L);

        Session(long playSeq, String originalUrl, String resolvedUrl, String userAgent, String initialReferer, long totalBytes) {
            this(playSeq, originalUrl, resolvedUrl, userAgent, initialReferer, null, totalBytes);
        }

        Session(long playSeq, String originalUrl, String resolvedUrl, String userAgent, String initialReferer, String extraHeadersJson, long totalBytes) {
            this.playSeq = playSeq;
            this.originalUrl = originalUrl;
            this.initialOrigin = extractOriginKey(originalUrl);
            this.resolvedUrl = resolvedUrl;
            this.userAgent = userAgent;
            this.initialReferer = initialReferer;
            this.extraHeadersJson = extraHeadersJson;
            this.sanitizedExtraHeaders = parseSanitizedExtraHeaders(extraHeadersJson);
            this.totalBytes = totalBytes;
        }

        void close() {
            closed = true;
        }
    }

    static final class ProbeResult {
        final String resolvedUrl;
        final long totalBytes;
        final boolean supportsRanges;

        ProbeResult(String resolvedUrl, long totalBytes, boolean supportsRanges) {
            this.resolvedUrl = resolvedUrl;
            this.totalBytes = totalBytes;
            this.supportsRanges = supportsRanges;
        }
    }

    private volatile ServerSocket mServerSocket;
    private int mPort = -1;
    private volatile Session mActiveSession = null;
    private final ExecutorService mAcceptExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService mConnExecutor = Executors.newCachedThreadPool();
    private final ThreadPoolExecutor mChunkExecutor = new ThreadPoolExecutor(
            4,
            8,
            30L,
            TimeUnit.SECONDS,
            new SynchronousQueue<>(),
            (r, executor) -> {
                if (r instanceof LookaheadTask) {
                    StreamingChunk curChunk = ((LookaheadTask) r).chunk;
                    curChunk.poolRejected = true;
                    curChunk.error = new IOException("Lookahead pool saturated");
                    curChunk.blocks.offer(EOF_SENTINEL);
                }
            }
    );

    synchronized boolean ensureStarted() {
        if (mServerSocket != null && !mServerSocket.isClosed() && mPort > 0) {
            return true;
        }
        try {
            mServerSocket = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
            mPort = mServerSocket.getLocalPort();
            mAcceptExecutor.execute(this::acceptLoop);
            MainActivity.AppLogger.log("VodProxy", "Local VOD range proxy listening on 127.0.0.1:" + mPort);
            return true;
        } catch (Exception e) {
            MainActivity.AppLogger.log("VodProxy", "Failed to start local proxy: " + e.getMessage());
            return false;
        }
    }

    Session openSession(long playSeq, String originalUrl, String resolvedUrl, String userAgent, String referer, long totalBytes) {
        return openSession(playSeq, originalUrl, resolvedUrl, userAgent, referer, null, totalBytes);
    }

    Session openSession(long playSeq, String originalUrl, String resolvedUrl, String userAgent, String referer, String extraHeadersJson, long totalBytes) {
        Session prev = mActiveSession;
        if (prev != null) {
            prev.close();
        }
        Session s = new Session(playSeq, originalUrl, resolvedUrl, userAgent, referer, extraHeadersJson, totalBytes);
        mActiveSession = s;
        return s;
    }

    Session getActiveSession() {
        return mActiveSession;
    }

    void closeActiveSession() {
        Session prev = mActiveSession;
        mActiveSession = null;
        if (prev != null) {
            prev.close();
        }
    }

    String buildLocalStreamUrl(long playSeq) {
        return "http://127.0.0.1:" + mPort + "/vod?seq=" + playSeq;
    }

    synchronized void shutdown() {
        closeActiveSession();
        if (mServerSocket != null) {
            try { mServerSocket.close(); } catch (Exception ignored) {}
            mServerSocket = null;
        }
        mAcceptExecutor.shutdownNow();
        mConnExecutor.shutdownNow();
        mChunkExecutor.shutdownNow();
    }

    static boolean isPresignedStorageUrl(String urlStr) {
        if (urlStr == null) return false;
        return urlStr.contains("X-Amz-Signature=") || urlStr.contains("r2.cloudflarestorage.com");
    }

    static String extractOriginKey(String urlStr) {
        if (urlStr == null || urlStr.isEmpty()) return null;
        try {
            URL u = new URL(urlStr);
            String proto = u.getProtocol();
            String host = u.getHost();
            if (proto == null || host == null || host.isEmpty()) return null;
            int port = u.getPort();
            if (port == -1) port = u.getDefaultPort();
            return proto.toLowerCase(Locale.US) + "://" + host.toLowerCase(Locale.US) + ":" + port;
        } catch (Exception ignored) {
            return null;
        }
    }

    static Map<String, String> parseSanitizedExtraHeaders(String extraHeadersJson) {
        if (extraHeadersJson == null || extraHeadersJson.trim().isEmpty()) {
            return Collections.emptyMap();
        }
        Map<String, String> out = new HashMap<>();
        try {
            JSONObject obj = new JSONObject(extraHeadersJson);
            Iterator<String> keys = obj.keys();
            while (keys.hasNext()) {
                String rawKey = keys.next();
                if (rawKey == null) continue;
                String cleanKey = rawKey.replaceAll("[\\r\\n:]", "").trim();
                if (cleanKey.isEmpty()) continue;
                if ("Host".equalsIgnoreCase(cleanKey)
                        || "Range".equalsIgnoreCase(cleanKey)
                        || "Content-Length".equalsIgnoreCase(cleanKey)
                        || "Connection".equalsIgnoreCase(cleanKey)) {
                    continue;
                }
                String canonicalKey = null;
                if ("Authorization".equalsIgnoreCase(cleanKey)) canonicalKey = "Authorization";
                else if ("Cookie".equalsIgnoreCase(cleanKey)) canonicalKey = "Cookie";
                else if ("Origin".equalsIgnoreCase(cleanKey)) canonicalKey = "Origin";
                else if ("Referer".equalsIgnoreCase(cleanKey)) canonicalKey = "Referer";
                else if ("User-Agent".equalsIgnoreCase(cleanKey)) canonicalKey = "User-Agent";
                if (canonicalKey == null) continue;

                String rawVal = obj.optString(rawKey, "");
                if (rawVal == null) continue;
                String cleanVal = rawVal.replaceAll("[\\r\\n]", "").trim();
                if (!cleanVal.isEmpty()) {
                    out.put(canonicalKey, cleanVal);
                }
            }
        } catch (Exception ignored) {}
        return out.isEmpty() ? Collections.emptyMap() : Collections.unmodifiableMap(out);
    }

    private static void applyRequestHeaders(HttpURLConnection conn, String targetUrl, String initialOrigin, String userAgent, String referer, Map<String, String> extraHeaders) {
        String curOrigin = extractOriginKey(targetUrl);
        boolean sameOrigin = (initialOrigin != null && initialOrigin.equals(curOrigin));
        boolean presigned = isPresignedStorageUrl(targetUrl);

        String effectiveUa = (userAgent != null && !userAgent.isEmpty()) ? userAgent : null;
        if (effectiveUa == null && extraHeaders != null) {
            effectiveUa = extraHeaders.get("User-Agent");
        }
        if (effectiveUa != null && !effectiveUa.isEmpty()) {
            conn.setRequestProperty("User-Agent", effectiveUa.replaceAll("[\\r\\n]", "").trim());
        }

        if (sameOrigin) {
            if (extraHeaders != null && !extraHeaders.isEmpty()) {
                for (Map.Entry<String, String> entry : extraHeaders.entrySet()) {
                    String k = entry.getKey();
                    if ("User-Agent".equalsIgnoreCase(k)) continue;
                    if ("Referer".equalsIgnoreCase(k) && presigned) continue;
                    if ("Authorization".equalsIgnoreCase(k)
                            || "Cookie".equalsIgnoreCase(k)
                            || "Origin".equalsIgnoreCase(k)
                            || "Referer".equalsIgnoreCase(k)) {
                        conn.setRequestProperty(k, entry.getValue());
                    }
                }
            }
            if (referer != null && !referer.isEmpty() && !presigned) {
                conn.setRequestProperty("Referer", referer.replaceAll("[\\r\\n]", "").trim());
            }
        }
    }

    private static void drainAndCloseErrorStream(HttpURLConnection conn) {
        if (conn == null) return;
        InputStream err = null;
        try {
            err = conn.getErrorStream();
            if (err != null) {
                byte[] buf = new byte[4096];
                int total = 0;
                int n;
                while (total < 65536 && (n = err.read(buf)) != -1) {
                    total += n;
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (err != null) {
                try { err.close(); } catch (Exception ignored) {}
            }
        }
    }

    static ProbeResult probeRangeSupport(String cleanUrl, String userAgent, String referer) {
        return probeRangeSupport(cleanUrl, userAgent, referer, null);
    }

    static ProbeResult probeRangeSupport(String cleanUrl, String userAgent, String referer, String extraHeadersJson) {
        if (!MainActivity.isAllowedHttpUrl(cleanUrl) || !MainActivity.isSafeResolvedHttpDestination(cleanUrl, cleanUrl)) {
            return new ProbeResult(cleanUrl, -1L, false);
        }
        final String initialOrigin = extractOriginKey(cleanUrl);
        final Map<String, String> extraHeaders = parseSanitizedExtraHeaders(extraHeadersJson);
        HttpURLConnection conn = null;
        try {
            String cur = cleanUrl;
            for (int hop = 0; hop < 6; hop++) {
                conn = (HttpURLConnection) new URL(cur).openConnection();
                conn.setRequestMethod("GET");
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(7000);
                conn.setReadTimeout(7000);
                conn.setRequestProperty("Range", "bytes=0-0");
                applyRequestHeaders(conn, cur, initialOrigin, userAgent, referer, extraHeaders);
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) {
                    String loc = conn.getHeaderField("Location");
                    drainAndCloseErrorStream(conn);
                    conn.disconnect();
                    conn = null;
                    if (loc == null || loc.isEmpty()) break;
                    cur = new URL(new URL(cur), loc).toString();
                    if (!MainActivity.isAllowedHttpUrl(cur) || !MainActivity.isSafeResolvedHttpDestination(cleanUrl, cur)) break;
                    continue;
                }
                long total = -1L;
                boolean supportsRanges = false;
                if (code == 206) {
                    String cr = conn.getHeaderField("Content-Range");
                    if (cr != null) {
                        Matcher m = CONTENT_RANGE_TOTAL_PATTERN.matcher(cr);
                        if (m.find()) {
                            try { total = Long.parseLong(m.group(1)); } catch (Exception ignored) {}
                        }
                    }
                    supportsRanges = (total > 65536L);
                } else if (code == 200) {
                    long len = HttpProxyHelper.getContentLengthSafe(conn);
                    if (len > 4096L) total = len;
                } else {
                    drainAndCloseErrorStream(conn);
                }
                return new ProbeResult(cur, total, supportsRanges);
            }
        } catch (Exception e) {
            MainActivity.AppLogger.log("VodProxy", "Probe fallback (" + e.getMessage() + ")");
        } finally {
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
        }
        return new ProbeResult(cleanUrl, -1L, false);
    }

    private void acceptLoop() {
        while (mServerSocket != null && !mServerSocket.isClosed()) {
            try {
                final Socket client = mServerSocket.accept();
                mConnExecutor.execute(() -> handleClient(client));
            } catch (IOException e) {
                if (mServerSocket == null || mServerSocket.isClosed()) break;
            } catch (Exception ignored) {}
        }
    }

    private static final byte[] EOF_SENTINEL = new byte[0];

    private static final class StreamingChunk {
        final long startByte;
        final BlockingQueue<byte[]> blocks = new LinkedBlockingQueue<>();
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        volatile IOException error = null;
        volatile boolean poolRejected = false;
        volatile HttpURLConnection activeConn = null;
        volatile InputStream activeStream = null;

        StreamingChunk(long startByte) {
            this.startByte = startByte;
        }

        void cancel() {
            cancelled.set(true);
            HttpURLConnection conn = activeConn;
            activeConn = null;
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
            InputStream is = activeStream;
            activeStream = null;
            if (is != null) {
                try { is.close(); } catch (Exception ignored) {}
            }
            blocks.offer(EOF_SENTINEL);
        }
    }

    private static final class LookaheadTask implements Runnable {
        final StreamingChunk chunk;
        private final Runnable task;

        LookaheadTask(StreamingChunk chunk, Runnable task) {
            this.chunk = chunk;
            this.task = task;
        }

        @Override
        public void run() {
            task.run();
        }
    }

    private StreamingChunk startLookaheadChunk(Session session, long startByte, long endByte, AtomicBoolean reqCancelled) {
        final StreamingChunk sc = new StreamingChunk(startByte);
        mChunkExecutor.execute(new LookaheadTask(sc, () -> streamLookaheadBlocks(session, startByte, endByte, reqCancelled, sc)));
        return sc;
    }

    private void handleClient(Socket client) {
        AtomicBoolean reqCancelled = new AtomicBoolean(false);
        StreamingChunk nextChunk = null;
        try {
            client.setSoTimeout(30000);
            try { client.setTcpNoDelay(true); } catch (Exception ignored) {}
            try { client.setSendBufferSize(65536); } catch (Exception ignored) {}
            BufferedInputStream in = new BufferedInputStream(client.getInputStream());
            String requestLine = readAsciiLine(in);
            if (requestLine == null || requestLine.isEmpty()) {
                return;
            }
            String[] parts = requestLine.split("\\s+");
            String method = parts.length >= 1 ? parts[0].toUpperCase(Locale.US) : "GET";
            String path = parts.length >= 2 ? parts[1] : "/";
            String rangeHeader = null;
            String line;
            while ((line = readAsciiLine(in)) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0 && "range".equalsIgnoreCase(line.substring(0, colon).trim())) {
                    rangeHeader = line.substring(colon + 1).trim();
                }
            }

            long requestedSeq = -1L;
            int seqIdx = path.indexOf("seq=");
            if (seqIdx >= 0) {
                String tail = path.substring(seqIdx + 4).replaceAll("[^0-9].*$", "");
                try { requestedSeq = Long.parseLong(tail); } catch (Exception ignored) {}
            }

            Session session = mActiveSession;
            OutputStream rawOut = new BufferedOutputStream(client.getOutputStream(), 65536);
            if (session == null || session.closed || session.totalBytes <= 0L || (requestedSeq > 0 && requestedSeq != session.playSeq)) {
                rawOut.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes("US-ASCII"));
                rawOut.flush();
                return;
            }

            long total = session.totalBytes;
            long startByte = 0L;
            long endByte = total - 1L;
            boolean hasRange = false;
            if (rangeHeader != null) {
                Matcher rm = RANGE_REQ_PATTERN.matcher(rangeHeader.toLowerCase(Locale.US));
                if (rm.find()) {
                    hasRange = true;
                    String sStr = rm.group(1);
                    String eStr = rm.group(2);
                    try {
                        if (sStr != null && !sStr.isEmpty()) {
                            startByte = Long.parseLong(sStr);
                            endByte = (eStr != null && !eStr.isEmpty()) ? Math.min(total - 1L, Long.parseLong(eStr)) : (total - 1L);
                        } else if (eStr != null && !eStr.isEmpty()) {
                            long suffixLen = Long.parseLong(eStr);
                            startByte = Math.max(0L, total - suffixLen);
                            endByte = total - 1L;
                        }
                    } catch (NumberFormatException nfe) {
                        startByte = -1L;
                    }
                }
            }

            if (startByte < 0L || startByte >= total || endByte < startByte) {
                String hdr = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */" + total + "\r\nConnection: close\r\n\r\n";
                rawOut.write(hdr.getBytes("US-ASCII"));
                rawOut.flush();
                return;
            }

            long contentLen = (endByte - startByte) + 1L;
            StringBuilder respHdr = new StringBuilder();
            if (hasRange) {
                respHdr.append("HTTP/1.1 206 Partial Content\r\n");
                respHdr.append("Content-Range: bytes ").append(startByte).append("-").append(endByte).append("/").append(total).append("\r\n");
            } else {
                respHdr.append("HTTP/1.1 200 OK\r\n");
            }
            respHdr.append("Content-Type: application/octet-stream\r\n");
            respHdr.append("Accept-Ranges: bytes\r\n");
            respHdr.append("Content-Length: ").append(contentLen).append("\r\n");
            respHdr.append("Connection: close\r\n\r\n");
            rawOut.write(respHdr.toString().getBytes("US-ASCII"));
            rawOut.flush();

            if ("HEAD".equals(method)) {
                return;
            }

            long offset = startByte;
            while (offset <= endByte && !session.closed && !reqCancelled.get()) {
                long chunkEnd = Math.min(endByte, offset + CHUNK_SIZE_BYTES - 1L);
                long followingStart = chunkEnd + 1L;

                if (nextChunk != null && nextChunk.startByte == offset) {
                    StreamingChunk curChunk = nextChunk;
                    nextChunk = null;
                    long streamedFromQueue = 0L;
                    boolean chunkFinished = false;
                    try {
                        if (followingStart <= endByte && !session.closed && !reqCancelled.get()) {
                            long followingEnd = Math.min(endByte, followingStart + CHUNK_SIZE_BYTES - 1L);
                            nextChunk = startLookaheadChunk(session, followingStart, followingEnd, reqCancelled);
                        }
                        while (!session.closed && !reqCancelled.get()) {
                            byte[] block = curChunk.blocks.poll(250L, TimeUnit.MILLISECONDS);
                            if (block == null) {
                                try {
                                    rawOut.flush();
                                } catch (IOException clientErr) {
                                    reqCancelled.set(true);
                                    throw clientErr;
                                }
                                continue;
                            }
                            if (block == EOF_SENTINEL) {
                                chunkFinished = true;
                                break;
                            }
                            try {
                                rawOut.write(block);
                                if (curChunk.blocks.isEmpty()) {
                                    rawOut.flush();
                                }
                                streamedFromQueue += block.length;
                            } catch (IOException clientErr) {
                                reqCancelled.set(true);
                                throw clientErr;
                            }
                        }
                        try {
                            rawOut.flush();
                        } catch (IOException clientErr) {
                            reqCancelled.set(true);
                            throw clientErr;
                        }
                    } finally {
                        if (!chunkFinished) {
                            curChunk.cancel();
                        }
                    }
                    if (curChunk.poolRejected && streamedFromQueue == 0L) {
                        long streamed = streamRangeChunkDirect(session, offset, chunkEnd, rawOut, reqCancelled);
                        if (streamed <= 0L) {
                            break;
                        }
                        offset += streamed;
                    } else {
                        if (streamedFromQueue <= 0L || curChunk.error != null) {
                            break;
                        }
                        offset += streamedFromQueue;
                    }
                } else {
                    if (nextChunk == null && followingStart <= endByte && !session.closed && !reqCancelled.get()) {
                        long followingEnd = Math.min(endByte, followingStart + CHUNK_SIZE_BYTES - 1L);
                        nextChunk = startLookaheadChunk(session, followingStart, followingEnd, reqCancelled);
                    }
                    long streamed = streamRangeChunkDirect(session, offset, chunkEnd, rawOut, reqCancelled);
                    if (streamed <= 0L) {
                        break;
                    }
                    offset += streamed;
                }

                long prevMax = session.highestByteOffset.get();
                if (offset > prevMax) {
                    session.highestByteOffset.compareAndSet(prevMax, offset);
                }
            }
        } catch (Exception ignored) {
        } finally {
            reqCancelled.set(true);
            if (nextChunk != null) nextChunk.cancel();
            try { client.close(); } catch (Exception ignored) {}
        }
    }

    private long streamRangeChunkDirect(Session session, long startByte, long endByte, OutputStream out, AtomicBoolean cancelled) throws IOException {
        boolean refreshedUrl = false;
        long written = 0L;
        for (int attempt = 0; attempt < 3; attempt++) {
            if (session.closed || cancelled.get()) return written;
            long curStart = startByte + written;
            if (curStart > endByte) return written;
            HttpURLConnection conn = null;
            try {
                String cur = session.resolvedUrl;
                for (int hop = 0; hop < 5; hop++) {
                    if (session.closed || cancelled.get()) return written;
                    conn = openRangeConnection(cur, curStart, endByte, session);
                    int code = conn.getResponseCode();
                    if (code >= 300 && code < 400) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (loc == null || loc.isEmpty()) break;
                        cur = new URL(new URL(cur), loc).toString();
                        if (!MainActivity.isAllowedHttpUrl(cur) || !MainActivity.isSafeResolvedHttpDestination(session.originalUrl, cur)) return written;
                        continue;
                    }
                    if ((code == 403 || code == 410) && !refreshedUrl && !session.originalUrl.equals(session.resolvedUrl)) {
                        drainAndCloseErrorStream(conn);
                        conn.disconnect();
                        conn = null;
                        refreshedUrl = true;
                        ProbeResult fresh = probeRangeSupport(session.originalUrl, session.userAgent, session.initialReferer, session.extraHeadersJson);
                        if (fresh.resolvedUrl != null && !fresh.resolvedUrl.isEmpty()) {
                            session.resolvedUrl = fresh.resolvedUrl;
                        }
                        break;
                    }
                    if (code != 206) {
                        drainAndCloseErrorStream(conn);
                        throw new IOException("Expected 206 Partial Content, got " + code);
                    }
                    byte[] buf = new byte[32768];
                    long maxToRead = (endByte - curStart) + 1L;
                    try (InputStream is = conn.getInputStream()) {
                        int n;
                        while (written < ((endByte - startByte) + 1L) && (n = is.read(buf, 0, (int) Math.min(buf.length, maxToRead))) != -1) {
                            if (session.closed || cancelled.get()) return written;
                            try {
                                out.write(buf, 0, n);
                            } catch (IOException clientErr) {
                                cancelled.set(true);
                                throw clientErr;
                            }
                            written += n;
                            maxToRead -= n;
                            session.upstreamBytesRead.addAndGet(n);
                        }
                    }
                    try {
                        out.flush();
                    } catch (IOException clientErr) {
                        cancelled.set(true);
                        throw clientErr;
                    }
                    if (curStart + written > endByte) {
                        return written;
                    }
                    throw new IOException("Short 206 read (" + written + "/" + ((endByte - startByte) + 1L) + ")");
                }
            } catch (IOException ioe) {
                if (cancelled.get() || session.closed) throw ioe;
                if (attempt == 2) {
                    MainActivity.AppLogger.log("VodProxy", "Direct chunk " + curStart + "-" + endByte + " failed: " + ioe.getMessage());
                    throw ioe;
                }
                try { Thread.sleep(250L); } catch (InterruptedException ie) { return written; }
            } catch (Exception e) {
                if (session.closed || cancelled.get()) return written;
                if (attempt == 2) {
                    MainActivity.AppLogger.log("VodProxy", "Direct chunk " + curStart + "-" + endByte + " failed: " + e.getMessage());
                } else {
                    try { Thread.sleep(250L); } catch (InterruptedException ie) { return written; }
                }
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
            }
        }
        return written;
    }

    private void streamLookaheadBlocks(Session session, long startByte, long endByte, AtomicBoolean reqCancelled, StreamingChunk outChunk) {
        boolean refreshedUrl = false;
        long totalNeeded = (endByte - startByte) + 1L;
        long readTotal = 0L;
        try {
            for (int attempt = 0; attempt < 3; attempt++) {
                if (session.closed || reqCancelled.get() || outChunk.cancelled.get() || readTotal >= totalNeeded) return;
                long curStart = startByte + readTotal;
                HttpURLConnection conn = null;
                try {
                    String cur = session.resolvedUrl;
                    for (int hop = 0; hop < 5; hop++) {
                        if (session.closed || reqCancelled.get() || outChunk.cancelled.get()) return;
                        conn = openRangeConnection(cur, curStart, endByte, session);
                        outChunk.activeConn = conn;
                        if (outChunk.cancelled.get()) return;
                        int code = conn.getResponseCode();
                        if (code >= 300 && code < 400) {
                            String loc = conn.getHeaderField("Location");
                            drainAndCloseErrorStream(conn);
                            outChunk.activeConn = null;
                            conn.disconnect();
                            conn = null;
                            if (loc == null || loc.isEmpty()) break;
                            cur = new URL(new URL(cur), loc).toString();
                            if (!MainActivity.isAllowedHttpUrl(cur) || !MainActivity.isSafeResolvedHttpDestination(session.originalUrl, cur)) return;
                            continue;
                        }
                        if ((code == 403 || code == 410) && !refreshedUrl && !session.originalUrl.equals(session.resolvedUrl)) {
                            drainAndCloseErrorStream(conn);
                            outChunk.activeConn = null;
                            conn.disconnect();
                            conn = null;
                            refreshedUrl = true;
                            ProbeResult fresh = probeRangeSupport(session.originalUrl, session.userAgent, session.initialReferer, session.extraHeadersJson);
                            if (fresh.resolvedUrl != null && !fresh.resolvedUrl.isEmpty()) {
                                session.resolvedUrl = fresh.resolvedUrl;
                            }
                            break;
                        }
                        if (code != 206) {
                            drainAndCloseErrorStream(conn);
                            throw new IOException("Expected 206 Partial Content, got " + code);
                        }
                        byte[] buf = new byte[32768];
                        try (InputStream is = conn.getInputStream()) {
                            outChunk.activeStream = is;
                            int n;
                            while (readTotal < totalNeeded && (n = is.read(buf, 0, (int) Math.min(buf.length, totalNeeded - readTotal))) != -1) {
                                if (session.closed || reqCancelled.get() || outChunk.cancelled.get()) return;
                                byte[] slice = new byte[n];
                                System.arraycopy(buf, 0, slice, 0, n);
                                outChunk.blocks.offer(slice);
                                readTotal += n;
                                session.upstreamBytesRead.addAndGet(n);
                            }
                        } finally {
                            outChunk.activeStream = null;
                        }
                        if (readTotal >= totalNeeded) {
                            return;
                        }
                        throw new IOException("Short 206 lookahead read (" + readTotal + "/" + totalNeeded + ")");
                    }
                } catch (Exception e) {
                    if (session.closed || reqCancelled.get() || outChunk.cancelled.get()) return;
                    if (attempt == 2) {
                        outChunk.error = (e instanceof IOException) ? (IOException) e : new IOException(e.getMessage(), e);
                        MainActivity.AppLogger.log("VodProxy", "Lookahead chunk " + curStart + "-" + endByte + " failed: " + e.getMessage());
                    } else {
                        try { Thread.sleep(250L); } catch (InterruptedException ie) { return; }
                    }
                } finally {
                    outChunk.activeStream = null;
                    outChunk.activeConn = null;
                    if (conn != null) {
                        try { conn.disconnect(); } catch (Exception ignored) {}
                    }
                }
            }
        } finally {
            outChunk.blocks.offer(EOF_SENTINEL);
        }
    }

    private static HttpURLConnection openRangeConnection(String urlStr, long startByte, long endByte, Session session) throws IOException {
        if (!MainActivity.isAllowedHttpUrl(urlStr)) {
            throw new IOException("Blocked disallowed URL scheme in range proxy");
        }
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("GET");
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(7000);
        conn.setReadTimeout(12000);
        conn.setRequestProperty("Range", "bytes=" + startByte + "-" + endByte);
        applyRequestHeaders(conn, urlStr, session.initialOrigin, session.userAgent, session.initialReferer, session.sanitizedExtraHeaders);
        return conn;
    }

    private static String readAsciiLine(InputStream in) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream(128);
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') baos.write(b);
            if (baos.size() > 8192) throw new IOException("HTTP header too long");
        }
        if (b == -1 && baos.size() == 0) return null;
        return baos.toString("US-ASCII");
    }
}
