package org.streamsutra.app;

import org.json.JSONArray;
import org.json.JSONObject;
import org.xmlpull.v1.XmlPullParser;
import org.xmlpull.v1.XmlPullParserFactory;

import java.io.InputStream;
import java.io.PushbackInputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;

/**
 * Streaming XMLTV parser & conservative channel matcher.
 * Keeps uncertain or short/ambiguous channel names unattached so wrong programs are never shown.
 */
final class EpgParser {

    private static final Pattern XMLTV_TZ_PATTERN = Pattern.compile("([+-])(\\d{2}):?(\\d{2})$");
    private static final Pattern FEED_SUFFIX_PATTERN = Pattern.compile("@(sd|hd|fhd|uhd|4k|hevc|east|west)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern BRACKET_TAG_PATTERN = Pattern.compile("\\([^)]*\\)|\\[[^\\]]*\\]");
    private static final Pattern QUALITY_TOKEN_PATTERN = Pattern.compile("\\b(1080p|720p|576p|480p|2160p|uhd|fhd|hevc|h264|h265|x264|x265|4k|hd|sd)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern NON_ALNUM_PATTERN = Pattern.compile("[^a-z0-9]");

    private EpgParser() {}

    static long parseXmltvTimestampToEpochSec(String raw) {
        if (raw == null) return 0;
        String trimmed = raw.trim();
        if (trimmed.length() < 12) return 0;
        try {
            String digits = trimmed.replaceAll("^(\\d{12,14}).*$", "$1");
            if (digits.length() < 12) return 0;
            int y = Integer.parseInt(digits.substring(0, 4));
            int mo = Integer.parseInt(digits.substring(4, 6)) - 1;
            int d = Integer.parseInt(digits.substring(6, 8));
            int h = Integer.parseInt(digits.substring(8, 10));
            int mi = Integer.parseInt(digits.substring(10, 12));
            int s = digits.length() >= 14 ? Integer.parseInt(digits.substring(12, 14)) : 0;

            Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"), Locale.US);
            cal.clear();
            cal.set(y, mo, d, h, mi, s);
            long utcMs = cal.getTimeInMillis();

            Matcher m = XMLTV_TZ_PATTERN.matcher(trimmed);
            if (m.find()) {
                int sign = "+".equals(m.group(1)) ? 1 : -1;
                int oh = Integer.parseInt(m.group(2));
                int om = Integer.parseInt(m.group(3));
                long offsetMs = sign * ((oh * 3600L) + (om * 60L)) * 1000L;
                utcMs -= offsetMs;
            }
            return utcMs / 1000L;
        } catch (Exception e) {
            return 0;
        }
    }

    /** Strips only XMLTV quality/region feed qualifiers like @SD/@HD while preserving channel id & TLD. */
    static String stripFeedSuffix(String idRaw) {
        if (idRaw == null) return "";
        String norm = idRaw.trim().toLowerCase(Locale.US);
        if (norm.isEmpty()) return "";
        return FEED_SUFFIX_PATTERN.matcher(norm).replaceFirst("").trim();
    }

    /**
     * Conservative display title normalization: removes bracket tags and technical quality words,
     * preserves all brand words and digits, and enforces >= 3 chars to avoid false-positive collisions.
     */
    static String normalizeStrictTitleKey(String titleRaw) {
        if (titleRaw == null) return "";
        String cleaned = titleRaw.toLowerCase(Locale.US);
        cleaned = BRACKET_TAG_PATTERN.matcher(cleaned).replaceAll(" ");
        cleaned = cleaned.replace("&", " and ");
        cleaned = QUALITY_TOKEN_PATTERN.matcher(cleaned).replaceAll(" ");
        cleaned = NON_ALNUM_PATTERN.matcher(cleaned).replaceAll("");
        return cleaned.length() >= 3 ? cleaned : "";
    }

    static String parseXmltvFeedStreaming(String urlStr, String filterJson, String defaultUa) {
        if (!MainActivity.isAllowedHttpUrl(urlStr)) {
            MainActivity.AppLogger.log("Security", "Blocked XMLTV fetch with disallowed scheme: " + urlStr);
            return "";
        }
        HttpURLConnection conn = null;
        try {
            Set<String> filterTvgIds = new HashSet<>();
            Set<String> filterTvgBaseIds = new HashSet<>();
            Set<String> filterTitlesExact = new HashSet<>();
            Set<String> filterTitlesStrict = new HashSet<>();

            long nowSec = System.currentTimeMillis() / 1000L;
            long windowStart = nowSec - (6 * 3600L);
            long windowEnd = nowSec + (48 * 3600L);

            if (filterJson != null && !filterJson.trim().isEmpty()) {
                try {
                    JSONObject fObj = new JSONObject(filterJson);
                    JSONArray idArr = fObj.optJSONArray("tvgIds");
                    if (idArr != null) {
                        for (int i = 0; i < idArr.length(); i++) {
                            String v = idArr.optString(i, "").trim().toLowerCase(Locale.US);
                            if (!v.isEmpty()) {
                                filterTvgIds.add(v);
                                String base = stripFeedSuffix(v);
                                if (!base.isEmpty()) filterTvgBaseIds.add(base);
                            }
                        }
                    }
                    JSONArray tArr = fObj.optJSONArray("titles");
                    if (tArr != null) {
                        for (int i = 0; i < tArr.length(); i++) {
                            String v = tArr.optString(i, "").trim().toLowerCase(Locale.US);
                            if (!v.isEmpty()) {
                                filterTitlesExact.add(v);
                                String strict = normalizeStrictTitleKey(v);
                                if (!strict.isEmpty()) filterTitlesStrict.add(strict);
                            }
                        }
                    }
                    if (fObj.optLong("windowStart", 0) > 0) windowStart = fObj.optLong("windowStart");
                    if (fObj.optLong("windowEnd", 0) > 0) windowEnd = fObj.optLong("windowEnd");
                } catch (Exception ignored) {}
            }
            boolean hasFilter = !filterTvgIds.isEmpty() || !filterTitlesExact.isEmpty();

            URL url = new URL(urlStr.trim());
            int code = -1;
            for (int redirects = 0; redirects < 5; redirects++) {
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("User-Agent", defaultUa);
                conn.setRequestProperty("Accept", "*/*");
                conn.setRequestProperty("Accept-Encoding", "gzip");
                code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_PERM || code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (loc == null || loc.isEmpty()) break;
                    url = new URL(url, loc);
                    if (!MainActivity.isAllowedHttpUrl(url.toString())) {
                        MainActivity.AppLogger.log("Security", "Blocked XMLTV redirect to disallowed URL: " + url);
                        return "";
                    }
                    continue;
                }
                break;
            }
            if (conn == null || code < 200 || code >= 400) {
                if (conn != null) {
                    try (InputStream err = conn.getErrorStream()) {
                        if (err != null) {
                            byte[] errBuf = new byte[4096];
                            int errTotal = 0;
                            int r;
                            while (errTotal < 65536 && (r = err.read(errBuf)) != -1) {
                                errTotal += r;
                            }
                        }
                    } catch (Exception ignored) {}
                }
                MainActivity.AppLogger.log("EPG", "Native XMLTV HTTP " + code + " from: " + urlStr);
                return "";
            }

            PushbackInputStream pbStream = new PushbackInputStream(conn.getInputStream(), 2);
            byte[] magic = new byte[2];
            int readBytes = pbStream.read(magic);
            if (readBytes > 0) pbStream.unread(magic, 0, readBytes);
            InputStream inStream = pbStream;
            if (readBytes == 2 && (magic[0] & 0xFF) == 0x1F && (magic[1] & 0xFF) == 0x8B) {
                inStream = new GZIPInputStream(pbStream);
            }

            XmlPullParserFactory factory = XmlPullParserFactory.newInstance();
            XmlPullParser parser = factory.newPullParser();

            Map<String, List<String>> chIdToDispNames = new HashMap<>();
            Map<String, List<JSONObject>> epgMap = new HashMap<>();
            Set<String> matchedChannelIds = new HashSet<>();

            String curChannelId = null;
            List<String> curDispNames = new ArrayList<>();
            StringBuilder curTextBuf = new StringBuilder();
            String progChannel = null;
            long progStart = 0;
            long progStop = 0;
            String progTitle = null;
            String progDesc = null;
            String curTag = null;
            int totalScanned = 0;
            int progCount = 0;
            boolean inChannel = false;
            boolean inProgramme = false;

            try {
                parser.setInput(inStream, "UTF-8");

                int eventType = parser.getEventType();
                while (eventType != XmlPullParser.END_DOCUMENT) {
                    if (eventType == XmlPullParser.START_TAG) {
                        String tag = parser.getName();
                        curTag = tag;
                        curTextBuf.setLength(0);
                        if ("channel".equalsIgnoreCase(tag)) {
                            inChannel = true;
                            curChannelId = parser.getAttributeValue(null, "id");
                            curDispNames.clear();
                        } else if ("programme".equalsIgnoreCase(tag)) {
                            inProgramme = true;
                            progChannel = parser.getAttributeValue(null, "channel");
                            progStart = parseXmltvTimestampToEpochSec(parser.getAttributeValue(null, "start"));
                            progStop = parseXmltvTimestampToEpochSec(parser.getAttributeValue(null, "stop"));
                            progTitle = null;
                            progDesc = null;
                            totalScanned++;
                        }
                    } else if (eventType == XmlPullParser.TEXT) {
                        String txt = parser.getText();
                        if (txt != null && !txt.isEmpty()) {
                            if (inChannel && "display-name".equalsIgnoreCase(curTag)) {
                                curTextBuf.append(txt);
                            } else if (inProgramme) {
                                if ("title".equalsIgnoreCase(curTag)) {
                                    progTitle = (progTitle == null ? "" : progTitle) + txt;
                                } else if ("desc".equalsIgnoreCase(curTag)) {
                                    progDesc = (progDesc == null ? "" : progDesc) + txt;
                                }
                            }
                        }
                    } else if (eventType == XmlPullParser.END_TAG) {
                        String tag = parser.getName();
                        if (inChannel && "display-name".equalsIgnoreCase(tag)) {
                            String dn = curTextBuf.toString().trim();
                            if (!dn.isEmpty()) curDispNames.add(dn);
                        } else if ("channel".equalsIgnoreCase(tag)) {
                            if (curChannelId != null && !curChannelId.trim().isEmpty()) {
                                String idNorm = curChannelId.trim().toLowerCase(Locale.US);
                                String idBase = stripFeedSuffix(idNorm);
                                boolean matched = !hasFilter
                                        || filterTvgIds.contains(idNorm)
                                        || (!idBase.isEmpty() && filterTvgBaseIds.contains(idBase));

                                if (!curDispNames.isEmpty()) {
                                    List<String> normNames = new ArrayList<>();
                                    for (String dn : curDispNames) {
                                        String nameNorm = dn.toLowerCase(Locale.US);
                                        normNames.add(nameNorm);
                                        if (!matched) {
                                            if (filterTitlesExact.contains(nameNorm)) {
                                                matched = true;
                                            } else {
                                                String strict = normalizeStrictTitleKey(nameNorm);
                                                if (!strict.isEmpty() && filterTitlesStrict.contains(strict)) {
                                                    matched = true;
                                                }
                                            }
                                        }
                                    }
                                    chIdToDispNames.put(idNorm, normNames);
                                }
                                if (matched) matchedChannelIds.add(idNorm);
                            }
                            inChannel = false;
                            curChannelId = null;
                            curDispNames.clear();
                        } else if ("programme".equalsIgnoreCase(tag)) {
                            if (progChannel != null && progTitle != null && !progTitle.trim().isEmpty()
                                    && progStart > 0 && progStop > progStart
                                    && progStop >= windowStart && progStart <= windowEnd) {
                                String cidNorm = progChannel.trim().toLowerCase(Locale.US);
                                String cidBase = stripFeedSuffix(cidNorm);
                                String cidStrict = normalizeStrictTitleKey(cidNorm);
                                boolean keep = !hasFilter
                                        || matchedChannelIds.contains(cidNorm)
                                        || filterTvgIds.contains(cidNorm)
                                        || (!cidBase.isEmpty() && filterTvgBaseIds.contains(cidBase))
                                        || filterTitlesExact.contains(cidNorm)
                                        || (!cidStrict.isEmpty() && filterTitlesStrict.contains(cidStrict));

                                if (keep) {
                                    JSONObject progObj = new JSONObject();
                                    progObj.put("t", progTitle.trim());
                                    if (progDesc != null && !progDesc.trim().isEmpty()) {
                                        progObj.put("d", progDesc.trim());
                                    }
                                    progObj.put("s", progStart);
                                    progObj.put("e", progStop);
                                    List<JSONObject> bucket = epgMap.get(cidNorm);
                                    if (bucket == null) {
                                        bucket = new ArrayList<>();
                                        epgMap.put(cidNorm, bucket);
                                    }
                                    if (bucket.size() < 64) {
                                        bucket.add(progObj);
                                        progCount++;
                                    }
                                }
                            }
                            inProgramme = false;
                            progChannel = null;
                        }
                        curTag = null;
                        curTextBuf.setLength(0);
                    }
                    eventType = parser.next();
                }
            } finally {
                try { inStream.close(); } catch (Exception ignored) {}
            }

            JSONObject epgJson = new JSONObject();
            for (Map.Entry<String, List<JSONObject>> entry : epgMap.entrySet()) {
                String cid = entry.getKey();
                List<JSONObject> progs = entry.getValue();
                Collections.sort(progs, (a, b) -> {
                    int cmp = Long.compare(a.optLong("s", 0L), b.optLong("s", 0L));
                    return cmp != 0 ? cmp : Long.compare(a.optLong("e", 0L), b.optLong("e", 0L));
                });
                JSONArray arr = new JSONArray(progs);
                epgJson.put(cid, arr);
                String cidBase = stripFeedSuffix(cid);
                if (!cidBase.isEmpty() && !epgJson.has(cidBase)) {
                    epgJson.put(cidBase, arr);
                }
                List<String> dispList = chIdToDispNames.get(cid);
                if (dispList != null) {
                    for (String dispNorm : dispList) {
                        if (dispNorm != null && !dispNorm.isEmpty() && !epgJson.has(dispNorm)) {
                            epgJson.put(dispNorm, arr);
                        }
                    }
                }
            }

            JSONObject root = new JSONObject();
            root.put("epg", epgJson);
            root.put("progCount", progCount);
            root.put("totalScanned", totalScanned);
            MainActivity.AppLogger.log("EPG", "Native XmlPullParser mapped " + progCount + " programs (scanned=" + totalScanned + ", channels=" + epgMap.size() + ") from " + urlStr);
            return root.toString();
        } catch (Exception e) {
            MainActivity.AppLogger.log("EPG", "Native XMLTV parse error: " + e.getMessage());
            return "";
        } finally {
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
        }
    }
}
