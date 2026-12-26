package org.streamsutra.app;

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
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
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
        final String userAgent;
        final String initialReferer;
        final long totalBytes;
        volatile String resolvedUrl;
        volatile boolean closed = false;
        final AtomicLong upstreamBytesRead = new AtomicLong(0L);
        final AtomicLong highestByteOffset = new AtomicLong(0L);

        Session(long playSeq, String originalUrl, String resolvedUrl, String userAgent, String initialReferer, long totalBytes) {
            this.playSeq = playSeq;
            this.originalUrl = originalUrl;
            this.resolvedUrl = resolvedUrl;
            this.userAgent = userAgent;
            this.initialReferer = initialReferer;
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

    private ServerSocket mServerSocket;
    private int mPort = -1;
    private volatile Session mActiveSession = null;
    private final ExecutorService mAcceptExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService mConnExecutor = Executors.newCachedThreadPool();
    private final ExecutorService mChunkExecutor = Executors.newFixedThreadPool(3);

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
        Session prev = mActiveSession;
        if (prev != null) {
            prev.close();
        }
        Session s = new Session(playSeq, originalUrl, resolvedUrl, userAgent, referer, totalBytes);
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

    static ProbeResult probeRangeSupport(String cleanUrl, String userAgent, String referer) {
        if (cleanUrl == null || (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://"))) {
            return new ProbeResult(cleanUrl, -1L, false);
        }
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
                if (userAgent != null && !userAgent.isEmpty()) {
                    conn.setRequestProperty("User-Agent", userAgent);
                }
                if (referer != null && !referer.isEmpty() && !isPresignedStorageUrl(cur)) {
                    conn.setRequestProperty("Referer", referer);
                }
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (loc == null || loc.isEmpty()) break;
                    cur = new URL(new URL(cur), loc).toString();
                    if (!MainActivity.isAllowedHttpUrl(cur)) break;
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
                    long len = conn.getContentLengthLong();
                    if (len > 4096L) total = len;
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

    private void handleClient(Socket client) {
        AtomicBoolean reqCancelled = new AtomicBoolean(false);
        Future<byte[]> lookaheadFuture = null;
        try {
            client.setSoTimeout(30000);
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
            long lookaheadOffset = -1L;
            while (offset <= endByte && !session.closed && !reqCancelled.get()) {
                long chunkEnd = Math.min(endByte, offset + CHUNK_SIZE_BYTES - 1L);

                // Kick off lookahead for the next 4 MiB chunk in parallel
                long nextChunkStart = chunkEnd + 1L;
                if (lookaheadFuture == null && nextChunkStart <= endByte && !session.closed && !reqCancelled.get()) {
                    long nextChunkEnd = Math.min(endByte, nextChunkStart + CHUNK_SIZE_BYTES - 1L);
                    lookaheadOffset = nextChunkStart;
                    final long lStart = nextChunkStart;
                    final long lEnd = nextChunkEnd;
                    lookaheadFuture = mChunkExecutor.submit(() -> fetchRangeChunkToBytes(session, lStart, lEnd, reqCancelled));
                }

                if (lookaheadFuture != null && lookaheadOffset == offset) {
                    Future<byte[]> curFuture = lookaheadFuture;
                    lookaheadFuture = null;
                    lookaheadOffset = -1L;
                    // Immediately schedule the following lookahead chunk while writing this one
                    if (nextChunkStart <= endByte && !session.closed && !reqCancelled.get()) {
                        long nextChunkEnd = Math.min(endByte, nextChunkStart + CHUNK_SIZE_BYTES - 1L);
                        lookaheadOffset = nextChunkStart;
                        final long lStart = nextChunkStart;
                        final long lEnd = nextChunkEnd;
                        lookaheadFuture = mChunkExecutor.submit(() -> fetchRangeChunkToBytes(session, lStart, lEnd, reqCancelled));
                    }
                    byte[] chunkData = curFuture.get();
                    if (chunkData == null || chunkData.length == 0 || session.closed || reqCancelled.get()) {
                        break;
                    }
                    rawOut.write(chunkData);
                    rawOut.flush();
                    offset += chunkData.length;
                } else {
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
            if (lookaheadFuture != null) lookaheadFuture.cancel(true);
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
                        if (!MainActivity.isAllowedHttpUrl(cur)) return written;
                        continue;
                    }
                    if ((code == 403 || code == 410) && !refreshedUrl && !session.originalUrl.equals(session.resolvedUrl)) {
                        conn.disconnect();
                        conn = null;
                        refreshedUrl = true;
                        ProbeResult fresh = probeRangeSupport(session.originalUrl, session.userAgent, session.initialReferer);
                        if (fresh.resolvedUrl != null && !fresh.resolvedUrl.isEmpty()) {
                            session.resolvedUrl = fresh.resolvedUrl;
                        }
                        break;
                    }
                    if (code != 206) {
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

    private byte[] fetchRangeChunkToBytes(Session session, long startByte, long endByte, AtomicBoolean cancelled) {
        boolean refreshedUrl = false;
        for (int attempt = 0; attempt < 3; attempt++) {
            if (session.closed || cancelled.get()) return null;
            HttpURLConnection conn = null;
            try {
                String cur = session.resolvedUrl;
                for (int hop = 0; hop < 5; hop++) {
                    if (session.closed || cancelled.get()) return null;
                    conn = openRangeConnection(cur, startByte, endByte, session);
                    int code = conn.getResponseCode();
                    if (code >= 300 && code < 400) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (loc == null || loc.isEmpty()) break;
                        cur = new URL(new URL(cur), loc).toString();
                        if (!MainActivity.isAllowedHttpUrl(cur)) return null;
                        continue;
                    }
                    if ((code == 403 || code == 410) && !refreshedUrl && !session.originalUrl.equals(session.resolvedUrl)) {
                        conn.disconnect();
                        conn = null;
                        refreshedUrl = true;
                        ProbeResult fresh = probeRangeSupport(session.originalUrl, session.userAgent, session.initialReferer);
                        if (fresh.resolvedUrl != null && !fresh.resolvedUrl.isEmpty()) {
                            session.resolvedUrl = fresh.resolvedUrl;
                        }
                        break;
                    }
                    if (code != 206) {
                        throw new IOException("Expected 206 Partial Content, got " + code);
                    }
                    long maxBytes = (endByte - startByte) + 1L;
                    ByteArrayOutputStream baos = new ByteArrayOutputStream((int) Math.min(CHUNK_SIZE_BYTES + 1024L, maxBytes));
                    byte[] buf = new byte[32768];
                    long readSoFar = 0L;
                    try (InputStream is = conn.getInputStream()) {
                        int n;
                        while (readSoFar < maxBytes && (n = is.read(buf, 0, (int) Math.min(buf.length, maxBytes - readSoFar))) != -1) {
                            if (session.closed || cancelled.get()) return null;
                            baos.write(buf, 0, n);
                            readSoFar += n;
                            session.upstreamBytesRead.addAndGet(n);
                        }
                    }
                    byte[] out = baos.toByteArray();
                    if (out.length == 0) {
                        throw new IOException("Empty lookahead chunk");
                    }
                    return out;
                }
            } catch (Exception e) {
                if (session.closed || cancelled.get()) return null;
                if (attempt == 2) {
                    MainActivity.AppLogger.log("VodProxy", "Lookahead chunk " + startByte + "-" + endByte + " failed: " + e.getMessage());
                } else {
                    try { Thread.sleep(250L); } catch (InterruptedException ie) { return null; }
                }
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
            }
        }
        return null;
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
        if (session.userAgent != null && !session.userAgent.isEmpty()) {
            conn.setRequestProperty("User-Agent", session.userAgent);
        }
        if (session.initialReferer != null && !session.initialReferer.isEmpty() && !isPresignedStorageUrl(urlStr)) {
            conn.setRequestProperty("Referer", session.initialReferer);
        }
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
