package org.streamsutra.app;

import android.net.Uri;
import android.os.Build;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;

/**
 * Proxies HTTP streams & custom-header requests intercepted from WebView to bypass Mixed Content / CORS.
 */
final class HttpProxyHelper {

    private HttpProxyHelper() {}

    static String stripInternalProxyParams(String rawUrl) {
        if (rawUrl == null) return "";
        return rawUrl
                .replaceAll("([?&])__(ua|ref|proxy|hdrs)=[^&]*&?", "$1")
                .replaceAll("[?&]+$", "");
    }

    static long getContentLengthSafe(HttpURLConnection conn) {
        if (conn == null) return -1L;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            return conn.getContentLengthLong();
        }
        String raw = conn.getHeaderField("Content-Length");
        if (raw == null) return -1L;
        try {
            long val = Long.parseLong(raw.trim());
            return val >= 0L ? val : -1L;
        } catch (NumberFormatException ignored) {
            return -1L;
        }
    }

    private static String stripSensitiveCustomHeaders(String customHdrs) {
        if (customHdrs == null || customHdrs.isEmpty()) return customHdrs;
        try {
            JSONObject hdrObj = new JSONObject(customHdrs);
            JSONObject filtered = new JSONObject();
            Iterator<String> keys = hdrObj.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                if ("Authorization".equalsIgnoreCase(k) || "Cookie".equalsIgnoreCase(k)
                        || "Origin".equalsIgnoreCase(k) || "Referer".equalsIgnoreCase(k)) {
                    continue;
                }
                filtered.put(k, hdrObj.opt(k));
            }
            return filtered.toString();
        } catch (Exception ignored) {
            return null;
        }
    }

    static HttpURLConnection openProxiedConnection(String urlStr, WebResourceRequest request, String customUa, String customRef, String customHdrs, int redirects) throws Exception {
        String initialOrigin = VodRangeProxy.extractOriginKey(urlStr);
        return openProxiedConnection(urlStr, initialOrigin, request, customUa, customRef, customHdrs, redirects);
    }

    private static HttpURLConnection openProxiedConnection(String urlStr, String initialOrigin, WebResourceRequest request, String customUa, String customRef, String customHdrs, int redirects) throws Exception {
        if (!MainActivity.isAllowedHttpUrl(urlStr) || !MainActivity.isSafeResolvedHttpDestination(urlStr, urlStr)) {
            MainActivity.AppLogger.log("Security", "Blocked proxied HTTP connection to disallowed URL: " + urlStr);
            throw new SecurityException("Blocked disallowed HTTP scheme or SSRF destination");
        }
        String curOrigin = VodRangeProxy.extractOriginKey(urlStr);
        boolean sameOrigin = (initialOrigin != null && !initialOrigin.isEmpty() && initialOrigin.equals(curOrigin));
        URL streamUrl = new URL(urlStr);
        HttpURLConnection conn = (HttpURLConnection) streamUrl.openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(22000);

        if (request != null && request.getRequestHeaders() != null) {
            for (Map.Entry<String, String> entry : request.getRequestHeaders().entrySet()) {
                String key = entry.getKey();
                if ("Host".equalsIgnoreCase(key) || "Origin".equalsIgnoreCase(key)) {
                    continue;
                }
                if (!sameOrigin && ("Authorization".equalsIgnoreCase(key)
                        || "Cookie".equalsIgnoreCase(key)
                        || "Referer".equalsIgnoreCase(key))) {
                    continue;
                }
                conn.setRequestProperty(key, entry.getValue());
            }
        }
        if (customHdrs != null && !customHdrs.isEmpty()) {
            try {
                JSONObject hdrObj = new JSONObject(customHdrs);
                Iterator<String> keys = hdrObj.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String v = hdrObj.optString(k, "");
                    if (v == null || v.isEmpty()) continue;
                    boolean isSensitive = "Origin".equalsIgnoreCase(k) || "Cookie".equalsIgnoreCase(k)
                            || "Authorization".equalsIgnoreCase(k) || "Referer".equalsIgnoreCase(k);
                    if (!sameOrigin && isSensitive) continue;
                    if (isSensitive || "User-Agent".equalsIgnoreCase(k) || "Range".equalsIgnoreCase(k)) {
                        conn.setRequestProperty(k, v);
                    }
                }
            } catch (Exception ignored) {}
        }
        if (customUa != null && !customUa.isEmpty()) {
            conn.setRequestProperty("User-Agent", customUa);
        } else if (conn.getRequestProperty("User-Agent") == null) {
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13; Mobile) VLC/3.5.4");
        }
        if (sameOrigin && customRef != null && !customRef.isEmpty()) {
            conn.setRequestProperty("Referer", customRef);
        }

        int code = conn.getResponseCode();
        if ((code == HttpURLConnection.HTTP_MOVED_PERM || code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == 303 || code == 307 || code == 308) && redirects < 5) {
            String location = conn.getHeaderField("Location");
            conn.disconnect();
            if (location != null && !location.isEmpty()) {
                String nextUrl = new URL(streamUrl, location).toString();
                if (!MainActivity.isAllowedHttpUrl(nextUrl) || !MainActivity.isSafeResolvedHttpDestination(urlStr, nextUrl)) {
                    MainActivity.AppLogger.log("Security", "Blocked proxy redirect to disallowed URL: " + nextUrl);
                    throw new SecurityException("Blocked disallowed proxy redirect");
                }
                String nextOrigin = VodRangeProxy.extractOriginKey(nextUrl);
                boolean nextSameOrigin = (initialOrigin != null && !initialOrigin.isEmpty() && initialOrigin.equals(nextOrigin));
                String nextInitialOrigin = nextSameOrigin ? initialOrigin : "";
                String nextCustomRef = nextSameOrigin ? customRef : null;
                String nextCustomHdrs = nextSameOrigin ? customHdrs : stripSensitiveCustomHeaders(customHdrs);
                return openProxiedConnection(nextUrl, nextInitialOrigin, request, customUa, nextCustomRef, nextCustomHdrs, redirects + 1);
            }
        }
        return conn;
    }

    private static String getHeaderIgnoreCase(Map<String, String> headers, String target) {
        if (headers == null || target == null) return null;
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            if (target.equalsIgnoreCase(entry.getKey())) {
                return entry.getValue();
            }
        }
        return null;
    }

    static WebResourceResponse tryProxyRequest(WebResourceRequest request, Uri uri) {
        String customUa = uri.getQueryParameter("__ua");
        String customRef = uri.getQueryParameter("__ref");
        String customHdrs = uri.getQueryParameter("__hdrs");
        String proxyFlag = uri.getQueryParameter("__proxy");
        boolean hasExplicitProxy = customUa != null || customRef != null || customHdrs != null || "1".equals(proxyFlag);
        String origin = request != null ? getHeaderIgnoreCase(request.getRequestHeaders(), "Origin") : null;
        if (origin != null && !origin.trim().isEmpty() && !"https://streamsutra.app".equalsIgnoreCase(origin.trim())) {
            MainActivity.AppLogger.log("Security", "Blocked cross-origin proxy request from Origin: " + origin);
            return null;
        }
        if (hasExplicitProxy && request != null) {
            String ref = getHeaderIgnoreCase(request.getRequestHeaders(), "Referer");
            if (ref != null && !ref.trim().isEmpty() && !ref.trim().toLowerCase(Locale.US).startsWith("https://streamsutra.app/")) {
                MainActivity.AppLogger.log("Security", "Blocked explicit proxy request from non-app Referer");
                return null;
            }
        }
        String uPathLower = uri.getPath() != null ? uri.getPath().toLowerCase(Locale.US) : "";
        boolean isStaticImage = uPathLower.endsWith(".png") || uPathLower.endsWith(".jpg")
                || uPathLower.endsWith(".jpeg") || uPathLower.endsWith(".gif")
                || uPathLower.endsWith(".webp") || uPathLower.endsWith(".svg")
                || uPathLower.endsWith(".ico");
        boolean shouldProxy = hasExplicitProxy || ("http".equalsIgnoreCase(uri.getScheme()) && !isStaticImage);
        if (!shouldProxy) {
            return null;
        }
        HttpURLConnection conn = null;
        try {
            String targetUrl = stripInternalProxyParams(uri.toString());
            conn = openProxiedConnection(targetUrl, request, customUa, customRef, customHdrs, 0);
            int responseCode = conn.getResponseCode();

            InputStream rawStream = (responseCode >= 200 && responseCode < 400) ? conn.getInputStream() : conn.getErrorStream();
            if (rawStream == null) {
                rawStream = new ByteArrayInputStream(new byte[0]);
            }
            final HttpURLConnection boundConn = conn;
            InputStream is = new FilterInputStream(rawStream) {
                private boolean closed = false;
                @Override
                public void close() throws IOException {
                    if (!closed) {
                        closed = true;
                        try {
                            super.close();
                        } finally {
                            try { boundConn.disconnect(); } catch (Exception ignored) {}
                        }
                    }
                }
            };
            conn = null;

            String mime = boundConn.getContentType();
            if (mime == null || mime.isEmpty()) {
                String uPath = uri.getPath();
                if (uPath != null && uPath.endsWith(".m3u8")) mime = "application/vnd.apple.mpegurl";
                else if (uPath != null && uPath.endsWith(".ts")) mime = "video/mp2t";
                else if (uPath != null && uPath.endsWith(".mp4")) mime = "video/mp4";
                else if (uPath != null && uPath.endsWith(".mkv")) mime = "video/x-matroska";
                else if (uPath != null && uPath.endsWith(".webm")) mime = "video/webm";
                else if (uPath != null && uPath.endsWith(".vtt")) mime = "text/vtt";
                else if (uPath != null && uPath.endsWith(".srt")) mime = "text/plain";
                else mime = "application/octet-stream";
            }
            if (mime.contains(";")) {
                mime = mime.split(";")[0].trim();
            }

            Map<String, String> headers = new HashMap<>();
            headers.put("Access-Control-Allow-Origin", "https://streamsutra.app");
            headers.put("Vary", "Origin");
            headers.put("Access-Control-Allow-Methods", "GET, OPTIONS, HEAD");
            headers.put("Access-Control-Allow-Headers", "*");
            String range = boundConn.getHeaderField("Content-Range");
            if (range != null) headers.put("Content-Range", range);
            String acceptRanges = boundConn.getHeaderField("Accept-Ranges");
            if (acceptRanges != null) headers.put("Accept-Ranges", acceptRanges);
            String contentLen = boundConn.getHeaderField("Content-Length");
            if (contentLen != null) headers.put("Content-Length", contentLen);

            return new WebResourceResponse(mime, "UTF-8", responseCode, boundConn.getResponseMessage() != null ? boundConn.getResponseMessage() : "OK", headers, is);
        } catch (Exception e) {
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
            MainActivity.AppLogger.log("HttpProxy", "Error proxying stream: " + e.getMessage());
            return null;
        }
    }
}
