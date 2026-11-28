package org.streamsutra.app;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.ClipboardManager;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.util.Rational;
import android.view.Gravity;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;
import org.videolan.libvlc.LibVLC;
import org.videolan.libvlc.Media;
import org.videolan.libvlc.MediaPlayer;
import org.videolan.libvlc.interfaces.IMedia;
import org.videolan.libvlc.interfaces.IVLCVout;
import org.xmlpull.v1.XmlPullParser;
import org.xmlpull.v1.XmlPullParserFactory;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.FileWriter;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.zip.GZIPInputStream;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {

    private WebView mWebView;
    private FrameLayout mVlcContainer;
    private TextureView mVlcTextureView;
    private LibVLC mLibVlc;
    private MediaPlayer mVlcPlayer;
    private Media mCurrentVlcMedia;
    private final Object mVlcMediaLock = new Object();
    private volatile boolean mVlcActive = false;
    private boolean mVlcResumeOnForeground = false;
    private volatile boolean mJsPlaybackActive = false;
    private volatile boolean mStoppedWhileInPip = false;
    private boolean mLastVlcIsSeekable = false;
    private int mVlcVolume = 100;
    private boolean mVlcMuted = false;
    private int mVlcVideoW = 0;
    private int mVlcVideoH = 0;
    private int mVlcSarNum = 1;
    private int mVlcSarDen = 1;
    private String mVlcAspectMode = "contain";
    private long mVlcLastProgressEmitMs = 0;
    private long mVlcLastTracksEmitMs = 0;
    private volatile String mLastVlcTracksJson = "{\"audio\":[],\"spu\":[],\"currentAudio\":-1,\"currentSpu\":-1}";
    private String mLastVlcRawUrl = "";
    private String mLastVlcCleanUrl = "";
    private String mLastVlcTitle = "";
    private long mLastVlcStartSec = 0;
    private String mLastVlcCustomRef = null;
    private String mLastVlcCustomHdrs = null;
    private boolean mVlcRetriedNoRef = false;
    private String mLastVlcBufferProfile = "fast-zap";
    private final Handler mWatchdogHandler = new Handler(Looper.getMainLooper());
    private volatile long mLastPtsMs = -1;
    private volatile long mLastPtsWallMs = 0;
    private volatile boolean mVlcIsPlaying = false;
    private int mPtsWatchdogRetries = 0;
    private int mOpeningWatchdogRetries = 0;
    private long mLastStallRecordedMs = 0;
    private volatile int mLastFetchHttpStatus = 0;
    private final ExecutorService mSubtitleExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService mVlcEngineExecutor = Executors.newSingleThreadExecutor();
    private volatile long mSubtitleLoadSeq = 0;
    private volatile long mVlcPlaySeq = 0;
    private volatile float mLastBufferingPct = -1f;
    private final List<Long> mVlcStallTimestamps = new ArrayList<>();
    private static final long PTS_STALL_TIMEOUT_MS = 4500L;
    private static final long PTS_STALL_TIMEOUT_VOD_MS = 15000L;
    private static final long OPENING_TIMEOUT_MS = 9000L;
    private static final long OPENING_TIMEOUT_VOD_MS = 25000L;
    private static final long STALL_COOLDOWN_MS = 2500L;
    private static final Set<String> ALLOWED_INTENT_SCHEMES = new HashSet<>(Arrays.asList("http", "https", "vlc", "stremio"));
    private static final Set<String> ALLOWED_VLC_STREAM_SCHEMES = new HashSet<>(Arrays.asList("http", "https", "vlc", "stremio", "rtsp", "rtmp", "udp", "rtp", "mms"));

    private FrameLayout mCustomViewContainer;
    private View mCustomView;
    private WebChromeClient.CustomViewCallback mCustomViewCallback;
    private ValueCallback<Uri[]> mFilePathCallback;
    private final static int FILE_CHOOSER_REQUEST_CODE = 1001;
    private long mLastBackTime = 0;
    private boolean mIsInPiP = false;
    private String mPendingStremioUrl = null;

    // =========================================================================
    // PERSISTENT LOGGER SYSTEM FOR TROUBLESHOOTING
    // =========================================================================
    public static class AppLogger {
        private static File internalLogFile = null;
        private static File publicLogFile = null;
        private static final SimpleDateFormat SDF = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.US);
        private static final ExecutorService LOG_EXECUTOR = Executors.newSingleThreadExecutor();
        private static final Object FILE_LOCK = new Object();

        public static void init(Context ctx) {
            try {
                File filesDir = ctx.getFilesDir();
                if (filesDir != null) {
                    internalLogFile = new File(filesDir, "streamsutra_debug.log");
                }
                File extDir = ctx.getExternalFilesDir(null);
                if (extDir != null) {
                    publicLogFile = new File(extDir, "streamsutra_debug.log");
                } else {
                    publicLogFile = new File("/sdcard/Download/streamsutra_debug.log");
                }
                log("Logger", "=== StreamSutra Logging Initialized (PID: " + android.os.Process.myPid() + ") ===");
            } catch (Exception e) {
                Log.e("StreamSutra", "Logger init error: " + e.getMessage());
            }
        }

        public static void log(String tag, String msg) {
            final String safeTag = tag != null ? tag : "Web";
            final String safeMsg = msg != null ? msg : "";
            final String time;
            synchronized (SDF) {
                time = SDF.format(new Date());
            }
            final String line = "[" + time + "] [" + safeTag + "] " + safeMsg + "\n";
            Log.i("StreamSutra/" + safeTag, safeMsg);
            try {
                LOG_EXECUTOR.execute(() -> {
                    synchronized (FILE_LOCK) {
                        writeToFile(internalLogFile, line);
                        writeToFile(publicLogFile, line);
                        try {
                            File dlLog = new File("/sdcard/Download/streamsutra_debug.log");
                            writeToFile(dlLog, line);
                        } catch (Exception ignored) {}
                    }
                });
            } catch (Exception ignored) {}
        }

        private static void writeToFile(File file, String line) {
            if (file == null) return;
            try {
                if (file.exists() && file.length() > 1024 * 1024) { // Rotate at 1MB
                    File oldFile = new File(file.getParent(), file.getName() + ".old");
                    file.renameTo(oldFile);
                }
                FileWriter fw = new FileWriter(file, true);
                fw.write(line);
                fw.close();
            } catch (Exception ignored) {}
        }

        public static String getRecentLogs(int maxLines) {
            try {
                LOG_EXECUTOR.submit(() -> {}).get();
            } catch (Exception ignored) {}
            synchronized (FILE_LOCK) {
                File target = (internalLogFile != null && internalLogFile.exists()) ? internalLogFile : publicLogFile;
                if (target == null || !target.exists()) return "No logs generated yet.";

                try {
                    List<String> list = new ArrayList<>();
                    BufferedReader br = new BufferedReader(new FileReader(target));
                    String l;
                    while ((l = br.readLine()) != null) {
                        list.add(l);
                        if (list.size() > maxLines) {
                            list.remove(0);
                        }
                    }
                    br.close();
                    StringBuilder sb = new StringBuilder();
                    for (String line : list) {
                        sb.append(line).append("\n");
                    }
                    return sb.toString();
                } catch (Exception e) {
                    return "Error reading log file: " + e.getMessage();
                }
            }
        }

        public static void clearLogs() {
            try {
                LOG_EXECUTOR.execute(() -> {
                    synchronized (FILE_LOCK) {
                        try {
                            if (internalLogFile != null && internalLogFile.exists()) internalLogFile.delete();
                            if (publicLogFile != null && publicLogFile.exists()) publicLogFile.delete();
                            File dlLog = new File("/sdcard/Download/streamsutra_debug.log");
                            if (dlLog.exists()) dlLog.delete();
                        } catch (Exception ignored) {}
                    }
                });
                log("Logger", "=== Logs cleared by user ===");
            } catch (Exception ignored) {}
        }
    }

    public void enterFullScreen() {
        runOnUiThread(() -> {
            AppLogger.log("Bridge", "enterFullScreen called");
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            hideSystemUI();
        });
    }

    public void exitFullScreen() {
        runOnUiThread(() -> {
            AppLogger.log("Bridge", "exitFullScreen called");
            if (mCustomView != null) {
                hideCustomFullscreenView();
            }
            if (!mIsInPiP) {
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                showSystemUI();
            }
            if (mWebView != null) {
                mWebView.evaluateJavascript("if (window.onExitFullscreenFromAndroid) window.onExitFullscreenFromAndroid();", null);
            }
        });
    }

    // =========================================================================
    // JAVASCRIPT TO NATIVE ANDROID BRIDGE
    // =========================================================================
    public class WebAppInterface {

        @JavascriptInterface
        public void enterFullScreen() {
            MainActivity.this.enterFullScreen();
        }

        @JavascriptInterface
        public void exitFullScreen() {
            MainActivity.this.exitFullScreen();
        }

        @JavascriptInterface
        public void toggleFullScreen() {
            runOnUiThread(() -> {
                AppLogger.log("Bridge", "toggleFullScreen called");
                if (mCustomView != null) {
                    hideCustomFullscreenView();
                    return;
                }
                int orientation = getRequestedOrientation();
                if (orientation == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    || orientation == ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
                    exitFullScreen();
                } else {
                    enterFullScreen();
                    if (mWebView != null) {
                        mWebView.evaluateJavascript("if (window.onEnterFullscreenFromAndroid) window.onEnterFullscreenFromAndroid();", null);
                    }
                }
            });
        }

        @JavascriptInterface
        public void enterPiPMode() {
            runOnUiThread(() -> {
                AppLogger.log("Bridge", "enterPiPMode called");
                enterPiP();
            });
        }

        @JavascriptInterface
        public boolean isLandscape() {
            int orientation = getRequestedOrientation();
            return (orientation == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                || orientation == ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
        }

        @JavascriptInterface
        public void showToast(String message) {
            runOnUiThread(() -> {
                AppLogger.log("Bridge", "Toast: " + message);
                Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show();
            });
        }

        @JavascriptInterface
        public void openEmail(String subject, String body) {
            runOnUiThread(() -> {
                try {
                    AppLogger.log("Bridge", "openEmail: " + subject);
                    Intent intent = new Intent(Intent.ACTION_SENDTO);
                    intent.setData(Uri.parse("mailto:"));
                    intent.putExtra(Intent.EXTRA_SUBJECT, subject);
                    intent.putExtra(Intent.EXTRA_TEXT, body);
                    startActivity(Intent.createChooser(intent, "Send Bug Report / Feedback"));
                } catch (Exception e) {
                    AppLogger.log("Bridge", "openEmail error: " + e.getMessage());
                    Toast.makeText(MainActivity.this, "No email app found", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void openUrl(String url) {
            if (!isAllowedUrlWithSchemes(url, ALLOWED_INTENT_SCHEMES)) {
                AppLogger.log("Security", "Blocked openUrl with disallowed scheme: " + url);
                return;
            }
            final String safeUrl = url.trim();
            runOnUiThread(() -> {
                try {
                    AppLogger.log("Bridge", "openUrl: " + safeUrl);
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception e) {
                    AppLogger.log("Bridge", "Cannot open URL: " + e.getMessage());
                    Toast.makeText(MainActivity.this, "Cannot open URL: " + e.getMessage(), Toast.LENGTH_SHORT).show();
                }
            });
        }

        /**
         * Open magnet link via explicit Flud app (sequential downloader/streamer)
         */
        @JavascriptInterface
        public void openInFlud(String magnetUrl) {
            if (!isAllowedMagnetUrl(magnetUrl)) {
                AppLogger.log("Security", "Blocked openInFlud with invalid magnet URI: " + magnetUrl);
                return;
            }
            final String safeMagnet = magnetUrl.trim();
            runOnUiThread(() -> {
                try {
                    AppLogger.log("Bridge", "openInFlud: " + safeMagnet);
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(safeMagnet));
                    intent.setPackage("com.delphicoder.flud");
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception e) {
                    AppLogger.log("Bridge", "Flud launch error: " + e.getMessage() + ", falling back to chooser");
                    openMagnet(safeMagnet);
                }
            });
        }

        /**
         * Open media stream or magnet link via VLC Media Player
         */
        @JavascriptInterface
        public void openInVlc(String streamUrlOrMagnet, String title) {
            if (streamUrlOrMagnet == null || streamUrlOrMagnet.trim().isEmpty()) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "No stream URL provided", Toast.LENGTH_SHORT).show());
                return;
            }
            final String trimmed = streamUrlOrMagnet.trim();
            if (trimmed.toLowerCase(Locale.US).startsWith("magnet:")) {
                if (!isAllowedMagnetUrl(trimmed)) {
                    AppLogger.log("Security", "Blocked openInVlc with invalid magnet URI");
                    return;
                }
                runOnUiThread(() -> {
                    AppLogger.log("Bridge", "openInVlc received magnet link, redirecting to Flud");
                    Toast.makeText(MainActivity.this, "VLC does not support magnet links; streaming in Flud...", Toast.LENGTH_SHORT).show();
                    openInFlud(trimmed);
                });
                return;
            }
            if (!isAllowedUrlWithSchemes(trimmed, ALLOWED_VLC_STREAM_SCHEMES)) {
                AppLogger.log("Security", "Blocked openInVlc with disallowed scheme: " + trimmed);
                return;
            }
            runOnUiThread(() -> {
                try {
                    AppLogger.log("Bridge", "openInVlc: " + title + " -> " + trimmed);
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    Uri uri = Uri.parse(trimmed);
                    intent.setDataAndType(uri, "video/*");
                    intent.setPackage("org.videolan.vlc");
                    intent.putExtra("title", title != null ? title : "Live TV Stream");
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception e) {
                    AppLogger.log("Bridge", "VLC direct launch failed, trying chooser: " + e.getMessage());
                    try {
                        Intent fallback = new Intent(Intent.ACTION_VIEW);
                        fallback.setDataAndType(Uri.parse(trimmed), "video/*");
                        fallback.putExtra("title", title != null ? title : "Live TV Stream");
                        fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(Intent.createChooser(fallback, "Play with..."));
                    } catch (Exception e2) {
                        Toast.makeText(MainActivity.this, "Cannot open VLC: " + e2.getMessage(), Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }

        /**
         * Generic magnet handler opening system app chooser
         */
        @JavascriptInterface
        public void openMagnet(String magnetUrl) {
            if (!isAllowedMagnetUrl(magnetUrl)) {
                AppLogger.log("Security", "Blocked openMagnet with invalid magnet URI");
                return;
            }
            final String safeMagnet = magnetUrl.trim();
            runOnUiThread(() -> {
                try {
                    AppLogger.log("Bridge", "openMagnet intent triggered: " + safeMagnet);
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(safeMagnet));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(Intent.createChooser(intent, "Download or Stream with Flud / Torrent App"));
                } catch (Exception e) {
                    AppLogger.log("Bridge", "openMagnet error: " + e.getMessage());
                    Toast.makeText(MainActivity.this, "No Torrent client found.", Toast.LENGTH_LONG).show();
                }
            });
        }

        /**
         * Open any stream in external player (MX Player, Just Player, VLC, etc.)
         */
        @JavascriptInterface
        public void openExternalPlayer(String url, String mimeType, String title) {
            if (!isAllowedUrlWithSchemes(url, ALLOWED_INTENT_SCHEMES)) {
                AppLogger.log("Security", "Blocked openExternalPlayer with disallowed scheme: " + url);
                return;
            }
            final String safeUrl = url.trim();
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    intent.setDataAndType(Uri.parse(safeUrl), mimeType != null ? mimeType : "video/*");
                    intent.putExtra("title", title != null ? title : "Stream");
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(Intent.createChooser(intent, "Play in External Player"));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Cannot launch external player: " + e.getMessage(), Toast.LENGTH_SHORT).show();
                }
            });
        }

        /**
         * Check if package is installed (e.g. org.videolan.vlc or com.delphicoder.flud)
         */
        @JavascriptInterface
        public boolean isPackageInstalled(String packageName) {
            try {
                getPackageManager().getPackageInfo(packageName, 0);
                return true;
            } catch (PackageManager.NameNotFoundException e) {
                return false;
            } catch (Exception e) {
                return false;
            }
        }

        /**
         * Copy text to system clipboard
         */
        @JavascriptInterface
        public void copyToClipboard(String text, String label) {
            runOnUiThread(() -> {
                try {
                    AppLogger.log("Bridge", "copyToClipboard: " + label);
                    ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                    ClipData clip = ClipData.newPlainText(label != null ? label : "Copied Text", text);
                    clipboard.setPrimaryClip(clip);
                    Toast.makeText(MainActivity.this, (label != null ? label : "Link") + " copied to clipboard!", Toast.LENGTH_SHORT).show();
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Copy failed: " + e.getMessage(), Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void log(String level, String tag, String msg) {
            AppLogger.log(tag != null ? tag : "Web", msg != null ? msg : "");
        }

        @JavascriptInterface
        public String getLogs() {
            return AppLogger.getRecentLogs(400);
        }

        @JavascriptInterface
        public void clearLogs() {
            AppLogger.clearLogs();
        }

        /**
         * Direct native network fetcher bypassing WebView CORS and Mixed Content restrictions.
         * Enables updating channels from any local network IP (e.g. 10.x.x.x, 192.168.x.x, localhost).
         */
        @JavascriptInterface
        public String fetchUrl(String urlStr) {
            return fetchUrlWithHeaders(urlStr, null, null);
        }

        @JavascriptInterface
        public int getLastFetchHttpStatus() {
            return mLastFetchHttpStatus;
        }

        @JavascriptInterface
        public String fetchUrlWithHeaders(String urlStr, String userAgent, String referer) {
            mLastFetchHttpStatus = 0;
            if (!isAllowedHttpUrl(urlStr)) {
                AppLogger.log("Security", "Blocked fetchUrlWithHeaders with disallowed scheme: " + urlStr);
                mLastFetchHttpStatus = -1;
                return "";
            }
            HttpURLConnection conn = null;
            try {
                AppLogger.log("Bridge", "Native fetchUrl starting for: " + urlStr);
                URL url = new URL(urlStr.trim());
                int code = -1;
                for (int redirects = 0; redirects < 6; redirects++) {
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setConnectTimeout(12000);
                    conn.setReadTimeout(18000);
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestProperty("User-Agent", (userAgent != null && !userAgent.isEmpty()) ? userAgent : "Mozilla/5.0 (Linux; Android 13; Mobile) StreamSutra/1.2");
                    if (referer != null && !referer.isEmpty()) {
                        conn.setRequestProperty("Referer", referer);
                    }
                    conn.setRequestProperty("Accept", "*/*");
                    conn.setRequestProperty("Accept-Encoding", "gzip");

                    code = conn.getResponseCode();
                    mLastFetchHttpStatus = code;
                    if (code == HttpURLConnection.HTTP_MOVED_PERM || code == HttpURLConnection.HTTP_MOVED_TEMP
                            || code == 303 || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (loc == null || loc.isEmpty()) break;
                        url = new URL(url, loc);
                        if (!isAllowedHttpUrl(url.toString())) {
                            AppLogger.log("Security", "Blocked redirect to disallowed URL: " + url);
                            mLastFetchHttpStatus = -1;
                            return "";
                        }
                        continue;
                    }
                    break;
                }

                if (conn != null && code >= 200 && code < 400) {
                    java.io.PushbackInputStream pbStream = new java.io.PushbackInputStream(conn.getInputStream(), 2);
                    byte[] magic = new byte[2];
                    int readBytes = pbStream.read(magic);
                    if (readBytes > 0) {
                        pbStream.unread(magic, 0, readBytes);
                    }
                    InputStream inStream = pbStream;
                    if (readBytes == 2 && (magic[0] & 0xFF) == 0x1F && (magic[1] & 0xFF) == 0x8B) {
                        inStream = new java.util.zip.GZIPInputStream(pbStream);
                    }
                    BufferedReader reader = new BufferedReader(new java.io.InputStreamReader(inStream, "UTF-8"));
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = reader.readLine()) != null) {
                        sb.append(line).append("\n");
                    }
                    reader.close();
                    conn.disconnect();
                    conn = null;
                    AppLogger.log("Bridge", "Native fetchUrl success (" + sb.length() + " chars) from: " + urlStr);
                    return sb.toString();
                } else {
                    if (conn != null) {
                        conn.disconnect();
                        conn = null;
                    }
                    AppLogger.log("Bridge", "Native fetchUrl HTTP " + code + " from: " + urlStr);
                    return "";
                }
            } catch (Exception e) {
                if (mLastFetchHttpStatus == 0) mLastFetchHttpStatus = -1;
                AppLogger.log("Bridge", "Native fetchUrl error: " + e.getMessage());
                return "";
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
            }
        }

        @JavascriptInterface
        public String parseXmltvToJson(String urlStr, String filterJson) {
            return parseXmltvFeedStreaming(urlStr, filterJson);
        }

        @JavascriptInterface
        public void vlcPlay(String streamUrl, String title, long startAtSec, String aspectMode) {
            String inferredProfile = (startAtSec > 0) ? "vod" : "fast-zap";
            vlcPlayWithProfile(streamUrl, title, startAtSec, aspectMode, inferredProfile);
        }

        @JavascriptInterface
        public void vlcPlayWithProfile(String streamUrl, String title, long startAtSec, String aspectMode, String bufferProfile) {
            if (!isAllowedUrlWithSchemes(streamUrl, ALLOWED_VLC_STREAM_SCHEMES)) {
                AppLogger.log("Security", "Blocked vlcPlay with disallowed URL scheme: " + streamUrl);
                return;
            }
            final String profile = (bufferProfile != null && !bufferProfile.trim().isEmpty()) ? bufferProfile.trim() : ((startAtSec > 0) ? "vod" : "fast-zap");
            runOnUiThread(() -> startVlcPlayback(streamUrl.trim(), title, startAtSec, aspectMode, profile));
        }

        @JavascriptInterface
        public void vlcStop() {
            runOnUiThread(() -> stopVlcPlayback(true));
        }

        @JavascriptInterface
        public void setPlaybackKeepScreenOn(boolean active) {
            mJsPlaybackActive = active;
            setPlayerKeepScreenOn(active);
        }

        @JavascriptInterface
        public void vlcSetVolume(int volume) {
            final int clamped = Math.max(0, Math.min(200, volume));
            runOnUiThread(() -> {
                mVlcVolume = clamped;
                if (mVlcPlayer != null && !mVlcPlayer.isReleased()) {
                    try {
                        mVlcPlayer.setVolume(mVlcMuted ? 0 : clamped);
                    } catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void vlcSetMute(boolean muted) {
            runOnUiThread(() -> {
                mVlcMuted = muted;
                if (mVlcPlayer != null && !mVlcPlayer.isReleased()) {
                    try {
                        mVlcPlayer.setVolume(muted ? 0 : mVlcVolume);
                    } catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void vlcPause(boolean pause) {
            final long seq = mVlcPlaySeq;
            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer player = mVlcPlayer;
                if (seq != mVlcPlaySeq || !mVlcActive || player == null || player.isReleased()) return;
                try {
                    if (pause && player.isPlaying()) {
                        player.pause();
                    } else if (!pause && !player.isPlaying()) {
                        mLastPtsWallMs = System.currentTimeMillis();
                        player.play();
                    }
                } catch (Exception e) {
                    AppLogger.log("LibVLC", "vlcPause error: " + e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void vlcSeekMs(long timeMs) {
            final long seq = mVlcPlaySeq;
            final long target = Math.max(0, timeMs);
            mLastPtsWallMs = System.currentTimeMillis();
            mLastPtsMs = target;
            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer player = mVlcPlayer;
                if (seq != mVlcPlaySeq || !mVlcActive || player == null || player.isReleased()) return;
                try {
                    player.setTime(target);
                } catch (Exception e) {
                    AppLogger.log("LibVLC", "vlcSeekMs error: " + e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void vlcSetRate(float rate) {
            final long seq = mVlcPlaySeq;
            final float clampedRate = Math.max(0.25f, Math.min(4.0f, rate));
            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer player = mVlcPlayer;
                if (seq != mVlcPlaySeq || player == null || player.isReleased()) return;
                try {
                    player.setRate(clampedRate);
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public boolean vlcSetAudioTrack(int trackId) {
            runOnUiThread(() -> {
                if (mVlcPlayer != null && !mVlcPlayer.isReleased()) {
                    try {
                        boolean res = mVlcPlayer.setAudioTrack(trackId);
                        AppLogger.log("LibVLC", "Switched audio track to id=" + trackId + " (" + res + ")");
                        emitVlcTracksToJs(true);
                    } catch (Exception e) {
                        AppLogger.log("LibVLC", "setAudioTrack error: " + e.getMessage());
                    }
                }
            });
            return true;
        }

        @JavascriptInterface
        public boolean vlcSetSubtitleTrack(int trackId) {
            runOnUiThread(() -> {
                if (mVlcPlayer != null && !mVlcPlayer.isReleased()) {
                    try {
                        if (trackId == -1 && mVlcPlayer.getSpuTrack() == -1) {
                            emitVlcTracksToJs(true);
                            return;
                        }
                        boolean res = mVlcPlayer.setSpuTrack(trackId);
                        AppLogger.log("LibVLC", "Switched subtitle track to id=" + trackId + " (" + res + ")");
                        emitVlcTracksToJs(true);
                    } catch (Exception e) {
                        AppLogger.log("LibVLC", "setSpuTrack error: " + e.getMessage());
                    }
                }
            });
            return true;
        }

        @JavascriptInterface
        public void vlcAddSubtitle(String subUrl, boolean select) {
            if (subUrl == null || subUrl.trim().isEmpty()) return;
            final String rawSubUrl = subUrl.trim();
            final String cleanSubUrl = stripInternalProxyParams(rawSubUrl);
            if (!isAllowedHttpUrl(cleanSubUrl)) {
                AppLogger.log("Security", "Blocked vlcAddSubtitle with disallowed scheme: " + subUrl);
                return;
            }
            final long seq = ++mSubtitleLoadSeq;
            final Uri parsedUri = Uri.parse(rawSubUrl);
            final String customUa = parsedUri.getQueryParameter("__ua");
            final String customRef = parsedUri.getQueryParameter("__ref");
            final String customHdrs = parsedUri.getQueryParameter("__hdrs");

            AppLogger.log("LibVLC", "Downloading external subtitle: " + cleanSubUrl);
            mSubtitleExecutor.execute(() -> {
                HttpURLConnection conn = null;
                try {
                    conn = openProxiedConnection(cleanSubUrl, null, customUa, customRef, customHdrs, 0);
                    int code = conn.getResponseCode();
                    if (code < 200 || code >= 400) {
                        AppLogger.log("LibVLC", "Subtitle HTTP " + code + ": " + cleanSubUrl);
                        notifySubtitleLoadResult(false, "Subtitle download failed (HTTP " + code + ")");
                        return;
                    }
                    String contentDisp = conn.getHeaderField("Content-Disposition");
                    String contentType = conn.getContentType();
                    String contentEnc = conn.getContentEncoding();
                    InputStream rawStream = conn.getInputStream();
                    if (contentEnc != null && contentEnc.toLowerCase(Locale.US).contains("gzip")) {
                        rawStream = new GZIPInputStream(rawStream);
                    }
                    byte[] rawBytes = readBoundedBytes(rawStream, 5 * 1024 * 1024);
                    if (rawBytes.length >= 2 && (rawBytes[0] & 0xFF) == 0x1F && (rawBytes[1] & 0xFF) == 0x8B) {
                        try (GZIPInputStream gzis = new GZIPInputStream(new ByteArrayInputStream(rawBytes))) {
                            rawBytes = readBoundedBytes(gzis, 5 * 1024 * 1024);
                        }
                    }
                    rawBytes = stripUtf8Bom(rawBytes);
                    if (rawBytes.length == 0) {
                        notifySubtitleLoadResult(false, "Downloaded subtitle file was empty");
                        return;
                    }
                    String ext = inferSubtitleExtension(cleanSubUrl, contentDisp, contentType, rawBytes);
                    File subFile = writeSubtitleCacheFile("sub_" + Integer.toHexString(cleanSubUrl.hashCode()) + ext, rawBytes);
                    attachCachedSubtitleFile(subFile, select, "External Subtitle (" + ext + ")", seq, cleanSubUrl);
                } catch (Exception e) {
                    AppLogger.log("LibVLC", "Subtitle download error: " + e.getMessage());
                    notifySubtitleLoadResult(false, "Subtitle error: " + e.getMessage());
                } finally {
                    if (conn != null) {
                        try { conn.disconnect(); } catch (Exception ignored) {}
                    }
                }
            });
        }

        @JavascriptInterface
        public void vlcLoadSubtitleContent(String content, String filename, boolean select) {
            if (content == null || content.trim().isEmpty()) {
                notifySubtitleLoadResult(false, "Subtitle file is empty");
                return;
            }
            if (content.length() > 5 * 1024 * 1024) {
                notifySubtitleLoadResult(false, "Subtitle file too large (>5MB)");
                return;
            }
            final long seq = ++mSubtitleLoadSeq;
            final String safeName = filename != null ? filename.trim() : "local.srt";
            mSubtitleExecutor.execute(() -> {
                try {
                    byte[] rawBytes = stripUtf8Bom(content.getBytes(StandardCharsets.UTF_8));
                    String ext = inferSubtitleExtension(safeName, null, null, rawBytes);
                    File subFile = writeSubtitleCacheFile("local_" + seq + ext, rawBytes);
                    attachCachedSubtitleFile(subFile, select, safeName, seq, "local://" + safeName);
                } catch (Exception e) {
                    AppLogger.log("LibVLC", "Local subtitle error: " + e.getMessage());
                    notifySubtitleLoadResult(false, "Local subtitle failed: " + e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void vlcSetAspect(String aspect) {
            runOnUiThread(() -> {
                mVlcAspectMode = (aspect != null && !aspect.isEmpty()) ? aspect : "contain";
                applyVlcAspectLayout();
            });
        }

        @JavascriptInterface
        public void vlcSetBounds(float normX, float normY, float normW, float normH, boolean visible) {
            runOnUiThread(() -> updateVlcContainerBounds(normX, normY, normW, normH, visible));
        }

        @JavascriptInterface
        public String vlcGetTracksJson() {
            return mLastVlcTracksJson;
        }
    }

    private static boolean isAllowedUrlWithSchemes(String rawUrl, Set<String> allowedSchemes) {
        if (rawUrl == null || allowedSchemes == null) return false;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty()) return false;
        try {
            Uri uri = Uri.parse(trimmed);
            String scheme = uri.getScheme();
            if (scheme == null) return false;
            String lower = scheme.toLowerCase(Locale.US);
            if (!allowedSchemes.contains(lower)) return false;
            if (("http".equals(lower) || "https".equals(lower)) && (uri.getHost() == null || uri.getHost().trim().isEmpty())) {
                return false;
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isAllowedHttpUrl(String rawUrl) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty()) return false;
        try {
            Uri uri = Uri.parse(trimmed);
            String scheme = uri.getScheme();
            if (scheme == null) return false;
            String lower = scheme.toLowerCase(Locale.US);
            return ("http".equals(lower) || "https".equals(lower)) && uri.getHost() != null && !uri.getHost().trim().isEmpty();
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isAllowedMagnetUrl(String rawUrl) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim();
        return trimmed.toLowerCase(Locale.US).startsWith("magnet:?");
    }

    private void setPlayerKeepScreenOn(final boolean keepOn) {
        runOnUiThread(() -> {
            if (mVlcContainer != null) mVlcContainer.setKeepScreenOn(keepOn);
            if (mVlcTextureView != null) mVlcTextureView.setKeepScreenOn(keepOn);
            if (mWebView != null) mWebView.setKeepScreenOn(keepOn);
        });
    }

    private final Runnable mPtsWatchdogRunnable = new Runnable() {
        @Override
        public void run() {
            if (!mVlcActive || !mVlcIsPlaying || mVlcPlayer == null || mVlcPlayer.isReleased()) {
                return;
            }
            long now = System.currentTimeMillis();
            long stallTimeoutMs = (mLastVlcIsSeekable || "vod".equals(mLastVlcBufferProfile))
                ? PTS_STALL_TIMEOUT_VOD_MS
                : PTS_STALL_TIMEOUT_MS;
            if (mLastPtsWallMs > 0 && (now - mLastPtsWallMs) > stallTimeoutMs) {
                long stalledMs = now - mLastPtsWallMs;
                mLastPtsWallMs = now;
                if (mPtsWatchdogRetries < 3) {
                    mPtsWatchdogRetries++;
                    if ("fast-zap".equals(mLastVlcBufferProfile)) {
                        mLastVlcBufferProfile = "jitter-shield";
                    }
                    AppLogger.log("LibVLC-Watchdog", "PTS stalled for " + stalledMs + "ms (retry " + mPtsWatchdogRetries + "/3, profile=" + mLastVlcBufferProfile + "), triggering clean auto-reconnect");
                    long resumeSec = (mLastVlcIsSeekable && mLastPtsMs > 10000) ? (mLastPtsMs / 1000) : mLastVlcStartSec;
                    startVlcPlaybackInternal(mLastVlcRawUrl, mLastVlcTitle, resumeSec, mVlcAspectMode, mVlcRetriedNoRef, mLastVlcBufferProfile);
                    return;
                } else {
                    AppLogger.log("LibVLC-Watchdog", "PTS remained stalled after 3 auto-reconnects");
                    stopPtsWatchdog();
                    setPlayerKeepScreenOn(false);
                    emitVlcJsEvent("error", 0, 0, true);
                    return;
                }
            }
            mWatchdogHandler.postDelayed(this, 1000);
        }
    };

    private final Runnable mOpeningWatchdogRunnable = new Runnable() {
        @Override
        public void run() {
            if (!mVlcActive || mVlcIsPlaying || mVlcPlayer == null || mVlcPlayer.isReleased()) {
                return;
            }
            if (mOpeningWatchdogRetries < 1) {
                mOpeningWatchdogRetries++;
                if ("fast-zap".equals(mLastVlcBufferProfile)) {
                    mLastVlcBufferProfile = "jitter-shield";
                }
                AppLogger.log("LibVLC-Watchdog", "Initial Opening timeout (>9s), retrying with profile=" + mLastVlcBufferProfile);
                long resumeSec = "vod".equals(mLastVlcBufferProfile) ? mLastVlcStartSec : 0;
                startVlcPlaybackInternal(mLastVlcRawUrl, mLastVlcTitle, resumeSec, mVlcAspectMode, mVlcRetriedNoRef, mLastVlcBufferProfile);
            } else {
                AppLogger.log("LibVLC-Watchdog", "Initial Opening timed out after retry, emitting error");
                stopOpeningWatchdog();
                setPlayerKeepScreenOn(false);
                emitVlcJsEvent("error", 0, 0, true);
            }
        }
    };

    private void startOpeningWatchdog() {
        mWatchdogHandler.removeCallbacks(mOpeningWatchdogRunnable);
        long timeoutMs = "vod".equals(mLastVlcBufferProfile) ? OPENING_TIMEOUT_VOD_MS : OPENING_TIMEOUT_MS;
        mWatchdogHandler.postDelayed(mOpeningWatchdogRunnable, timeoutMs);
    }

    private void stopOpeningWatchdog() {
        mWatchdogHandler.removeCallbacks(mOpeningWatchdogRunnable);
    }

    private void startPtsWatchdog() {
        mWatchdogHandler.removeCallbacks(mPtsWatchdogRunnable);
        mLastPtsWallMs = System.currentTimeMillis();
        mWatchdogHandler.postDelayed(mPtsWatchdogRunnable, 1000);
    }

    private void stopPtsWatchdog() {
        mWatchdogHandler.removeCallbacks(mPtsWatchdogRunnable);
    }

    private void recordVlcStallAndMaybeEscalate() {
        if (!mVlcIsPlaying || mLastPtsMs <= 0) return;
        long now = System.currentTimeMillis();
        if (now - mLastStallRecordedMs < STALL_COOLDOWN_MS) return;
        mLastStallRecordedMs = now;
        mVlcStallTimestamps.add(now);
        for (int i = mVlcStallTimestamps.size() - 1; i >= 0; i--) {
            if (now - mVlcStallTimestamps.get(i) > 60000L) {
                mVlcStallTimestamps.remove(i);
            }
        }
        if ("fast-zap".equals(mLastVlcBufferProfile) && mVlcStallTimestamps.size() >= 2) {
            mLastVlcBufferProfile = "jitter-shield";
            AppLogger.log("LibVLC", "Escalating buffer profile to jitter-shield (>=2 stalls in 60s)");
        }
    }

    private void ensureVlcPlayer() {
        if (mLibVlc == null) {
            ArrayList<String> options = new ArrayList<>();
            options.add("--network-caching=750");
            options.add("--live-caching=600");
            options.add("--file-caching=1500");
            options.add("--http-reconnect");
            options.add("--drop-late-frames");
            options.add("--skip-frames");
            mLibVlc = new LibVLC(this, options);
            mLibVlc.setUserAgent("StreamSutra", "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36");
            AppLogger.log("LibVLC", "Initialized native LibVLC engine: " + LibVLC.version());
        }
        if (mVlcPlayer == null) {
            mVlcPlayer = new MediaPlayer(mLibVlc);
            mVlcPlayer.setEventListener(event -> {
                if (mVlcPlayer == null || mVlcPlayer.isReleased()) return;
                switch (event.type) {
                    case MediaPlayer.Event.Opening:
                        startOpeningWatchdog();
                        emitVlcJsEvent("opening", 0, 0, false);
                        break;
                    case MediaPlayer.Event.Buffering:
                        float bufPct = event.getBuffering();
                        if (bufPct >= 0f && Math.abs(bufPct - mLastBufferingPct) >= 1f) {
                            mLastBufferingPct = bufPct;
                            // Reset PTS stall clock while network buffering makes active progress
                            mLastPtsWallMs = System.currentTimeMillis();
                        }
                        if (mVlcIsPlaying && mLastPtsMs > 0 && bufPct < 100f && !"vod".equals(mLastVlcBufferProfile)) {
                            recordVlcStallAndMaybeEscalate();
                        }
                        emitVlcJsEvent("buffering", Math.round(bufPct), mVlcPlayer.getLength(), !mVlcPlayer.isPlaying());
                        break;
                    case MediaPlayer.Event.Playing:
                        mVlcIsPlaying = true;
                        mOpeningWatchdogRetries = 0;
                        mLastBufferingPct = -1f;
                        stopOpeningWatchdog();
                        long totalLen = mVlcPlayer.getLength();
                        mLastVlcIsSeekable = mVlcPlayer.isSeekable() || totalLen > 0;
                        mLastPtsMs = mVlcPlayer.getTime();
                        mLastPtsWallMs = System.currentTimeMillis();
                        try {
                            mVlcPlayer.setVolume(mVlcMuted ? 0 : mVlcVolume);
                        } catch (Exception ignored) {}
                        setPlayerKeepScreenOn(true);
                        startPtsWatchdog();
                        emitVlcJsEvent("playing", mLastPtsMs, totalLen, false);
                        emitVlcTracksToJs(true);
                        break;
                    case MediaPlayer.Event.Paused:
                        mVlcIsPlaying = false;
                        stopOpeningWatchdog();
                        stopPtsWatchdog();
                        setPlayerKeepScreenOn(false);
                        emitVlcJsEvent("paused", mVlcPlayer.getTime(), mVlcPlayer.getLength(), true);
                        break;
                    case MediaPlayer.Event.EndReached:
                    case MediaPlayer.Event.Stopped:
                        mVlcIsPlaying = false;
                        stopOpeningWatchdog();
                        stopPtsWatchdog();
                        setPlayerKeepScreenOn(false);
                        emitVlcJsEvent(event.type == MediaPlayer.Event.EndReached ? "ended" : "stopped", mVlcPlayer.getTime(), mVlcPlayer.getLength(), true);
                        break;
                    case MediaPlayer.Event.EncounteredError:
                        mVlcIsPlaying = false;
                        stopOpeningWatchdog();
                        stopPtsWatchdog();
                        setPlayerKeepScreenOn(false);
                        AppLogger.log("LibVLC", "MediaPlayer encountered playback error (retryNoRef=" + mVlcRetriedNoRef + ", hasRef=" + (mLastVlcCustomRef != null && !mLastVlcCustomRef.isEmpty()) + ")");
                        probeUrlForDiagnostics(mLastVlcCleanUrl);
                        if (mVlcActive && !mVlcRetriedNoRef && mLastVlcCustomRef != null && !mLastVlcCustomRef.isEmpty()) {
                            mVlcRetriedNoRef = true;
                            AppLogger.log("LibVLC", "Retrying stream without custom Referer...");
                            runOnUiThread(() -> startVlcPlaybackInternal(mLastVlcCleanUrl, mLastVlcTitle, mLastVlcStartSec, mVlcAspectMode, true, mLastVlcBufferProfile));
                        } else {
                            emitVlcJsEvent("error", 0, 0, true);
                        }
                        break;
                    case MediaPlayer.Event.ESAdded:
                    case MediaPlayer.Event.ESDeleted:
                    case MediaPlayer.Event.ESSelected:
                        int esType = event.getEsChangedType();
                        emitVlcTracksToJs(esType == IMedia.Track.Type.Audio || esType == IMedia.Track.Type.Text);
                        break;
                    case MediaPlayer.Event.TimeChanged:
                        long curPts = event.getTimeChanged();
                        if (curPts <= 0) curPts = mVlcPlayer.getTime();
                        if (curPts != mLastPtsMs && curPts >= 0) {
                            mLastPtsMs = curPts;
                            mLastPtsWallMs = System.currentTimeMillis();
                            mPtsWatchdogRetries = 0;
                        }
                        long nowT = System.currentTimeMillis();
                        if (nowT - mVlcLastProgressEmitMs >= 250) {
                            mVlcLastProgressEmitMs = nowT;
                            emitVlcJsEvent("progress", curPts, mVlcPlayer.getLength(), !mVlcPlayer.isPlaying());
                        }
                        break;
                    case MediaPlayer.Event.LengthChanged:
                        mVlcLastProgressEmitMs = System.currentTimeMillis();
                        emitVlcJsEvent("progress", mVlcPlayer.getTime(), mVlcPlayer.getLength(), !mVlcPlayer.isPlaying());
                        break;
                    default:
                        break;
                }
            });
        }
    }

    private void attachVlcSurfaceIfNeeded() {
        if (mVlcPlayer == null || mVlcTextureView == null) return;
        IVLCVout vout = mVlcPlayer.getVLCVout();
        if (!vout.areViewsAttached()) {
            vout.setVideoView(mVlcTextureView);
            int w = mVlcContainer != null ? mVlcContainer.getWidth() : 0;
            int h = mVlcContainer != null ? mVlcContainer.getHeight() : 0;
            if (w > 0 && h > 0) {
                vout.setWindowSize(w, h);
            }
            vout.attachViews((vlcVout, width, height, visibleWidth, visibleHeight, sarNum, sarDen) -> {
                mVlcVideoW = visibleWidth > 0 ? visibleWidth : width;
                mVlcVideoH = visibleHeight > 0 ? visibleHeight : height;
                mVlcSarNum = sarNum > 0 ? sarNum : 1;
                mVlcSarDen = sarDen > 0 ? sarDen : 1;
                runOnUiThread(this::applyVlcAspectLayout);
            });
        }
    }

    private void probeUrlForDiagnostics(final String urlStr) {
        if (urlStr == null || (!urlStr.startsWith("http://") && !urlStr.startsWith("https://"))) return;
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(urlStr).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Range", "bytes=0-0");
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36");
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(6000);
                int code = conn.getResponseCode();
                String loc = conn.getHeaderField("Location");
                AppLogger.log("LibVLC-Probe", "HTTP " + code + (loc != null ? (" -> Redirect: " + loc) : ""));
            } catch (Exception e) {
                AppLogger.log("LibVLC-Probe", "Probe error: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private void startVlcPlayback(String rawUrl, String title, long startAtSec, String aspectMode, String bufferProfile) {
        mVlcRetriedNoRef = false;
        mPtsWatchdogRetries = 0;
        mOpeningWatchdogRetries = 0;
        mLastStallRecordedMs = 0;
        mLastVlcIsSeekable = false;
        mVlcStallTimestamps.clear();
        startVlcPlaybackInternal(rawUrl, title, startAtSec, aspectMode, false, bufferProfile);
    }

    private void startVlcPlaybackInternal(String rawUrl, String title, long startAtSec, String aspectMode, boolean skipReferer, String bufferProfile) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return;
        final long playSeq = ++mVlcPlaySeq;
        mSubtitleLoadSeq++;
        try {
            ensureVlcPlayer();
            stopPtsWatchdog();
            stopOpeningWatchdog();
            mVlcActive = true;
            mVlcIsPlaying = false;
            mLastPtsMs = -1;
            mLastPtsWallMs = 0;
            mLastBufferingPct = -1f;
            mVlcAspectMode = (aspectMode != null && !aspectMode.isEmpty()) ? aspectMode : "contain";
            if (mWebView != null) {
                if (!mIsInPiP) mWebView.setVisibility(View.VISIBLE);
                mWebView.setBackgroundColor(Color.TRANSPARENT);
            }
            if (mVlcContainer != null) {
                mVlcContainer.setVisibility(View.VISIBLE);
            }
            attachVlcSurfaceIfNeeded();

            Uri parsedUri = Uri.parse(rawUrl);
            String customUa = parsedUri.getQueryParameter("__ua");
            String customRef = skipReferer ? null : parsedUri.getQueryParameter("__ref");
            String customHdrs = parsedUri.getQueryParameter("__hdrs");
            if (customHdrs != null && !customHdrs.isEmpty()) {
                try {
                    JSONObject hdrObj = new JSONObject(customHdrs);
                    if ((customUa == null || customUa.isEmpty()) && hdrObj.has("User-Agent")) {
                        customUa = hdrObj.optString("User-Agent", "");
                    }
                    if (!skipReferer && (customRef == null || customRef.isEmpty()) && hdrObj.has("Referer")) {
                        customRef = hdrObj.optString("Referer", "");
                    }
                } catch (Exception ignored) {}
            }
            final String cleanUrl = stripInternalProxyParams(rawUrl);
            mLastVlcRawUrl = rawUrl;
            mLastVlcCleanUrl = cleanUrl;
            mLastVlcTitle = title != null ? title : "VOD";
            mLastVlcStartSec = startAtSec;
            mLastVlcCustomRef = customRef;
            mLastVlcCustomHdrs = customHdrs;
            final String effectiveProfile = (bufferProfile != null && !bufferProfile.isEmpty())
                ? bufferProfile
                : ((startAtSec > 0) ? "vod" : "fast-zap");
            mLastVlcBufferProfile = effectiveProfile;
            final String finalUa = (customUa != null && !customUa.isEmpty())
                ? customUa
                : "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
            final String finalRef = customRef;
            final String safeTitle = mLastVlcTitle;

            mVlcVideoW = 0;
            mVlcVideoH = 0;
            startOpeningWatchdog();

            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer player = mVlcPlayer;
                final LibVLC libVlc = mLibVlc;
                if (playSeq != mVlcPlaySeq || !mVlcActive || player == null || player.isReleased() || libVlc == null) {
                    return;
                }
                try {
                    if (player.isPlaying()) {
                        // Blocking native stop() runs on background thread so the UI thread never ANRs
                        player.stop();
                    }
                    if (playSeq != mVlcPlaySeq || !mVlcActive || player.isReleased()) {
                        return;
                    }
                    Media media;
                    synchronized (mVlcMediaLock) {
                        if (mCurrentVlcMedia != null) {
                            try { mCurrentVlcMedia.release(); } catch (Exception ignored) {}
                            mCurrentVlcMedia = null;
                        }
                        if (playSeq != mVlcPlaySeq || !mVlcActive) return;
                        media = new Media(libVlc, Uri.parse(cleanUrl));
                        media.setHWDecoderEnabled(true, false);
                        if ("vod".equals(effectiveProfile)) {
                            media.addOption(":network-caching=2500");
                            media.addOption(":file-caching=1500");
                        } else if ("jitter-shield".equals(effectiveProfile)) {
                            media.addOption(":network-caching=2000");
                            media.addOption(":live-caching=1800");
                        } else {
                            media.addOption(":network-caching=750");
                            media.addOption(":live-caching=600");
                        }
                        media.addOption(":http-reconnect");
                        media.addOption(":http-user-agent=" + finalUa);
                        if (finalRef != null && !finalRef.isEmpty()) {
                            media.addOption(":http-referrer=" + finalRef);
                        }
                        if (startAtSec > 10 && "vod".equals(effectiveProfile)) {
                            media.addOption(":start-time=" + startAtSec);
                        }
                        mCurrentVlcMedia = media;
                    }
                    if (playSeq != mVlcPlaySeq || !mVlcActive || player.isReleased()) return;
                    player.setMedia(media);
                    try {
                        player.setVolume(mVlcMuted ? 0 : mVlcVolume);
                    } catch (Exception ignored) {}
                    if (playSeq != mVlcPlaySeq || !mVlcActive || player.isReleased()) return;
                    player.play();
                    runOnUiThread(() -> {
                        if (playSeq == mVlcPlaySeq && mVlcActive) {
                            startOpeningWatchdog();
                        }
                    });
                    AppLogger.log("LibVLC", "Playing natively (" + safeTitle + ", profile=" + effectiveProfile + "): " + cleanUrl);
                } catch (Exception e) {
                    AppLogger.log("LibVLC", "startVlcPlayback failed: " + e.getMessage());
                    runOnUiThread(() -> {
                        if (playSeq == mVlcPlaySeq) {
                            stopOpeningWatchdog();
                            emitVlcJsEvent("error", 0, 0, true);
                        }
                    });
                }
            });
        } catch (Exception e) {
            AppLogger.log("LibVLC", "startVlcPlayback setup failed: " + e.getMessage());
            stopOpeningWatchdog();
            emitVlcJsEvent("error", 0, 0, true);
        }
    }

    private void stopVlcPlayback(boolean restoreOpaqueWebView) {
        final long stopSeq = ++mVlcPlaySeq;
        mSubtitleLoadSeq++;
        mVlcActive = false;
        mVlcIsPlaying = false;
        mVlcResumeOnForeground = false;
        mVlcRetriedNoRef = false;
        mPtsWatchdogRetries = 0;
        mOpeningWatchdogRetries = 0;
        mLastStallRecordedMs = 0;
        mLastVlcIsSeekable = false;
        mLastPtsMs = -1;
        mLastPtsWallMs = 0;
        mLastBufferingPct = -1f;
        stopOpeningWatchdog();
        stopPtsWatchdog();
        setPlayerKeepScreenOn(false);
        if (mVlcContainer != null) {
            mVlcContainer.setVisibility(View.GONE);
        }
        if (restoreOpaqueWebView && mWebView != null) {
            mWebView.setVisibility(View.VISIBLE);
            mWebView.setBackgroundColor(Color.parseColor("#0A0B10"));
        }
        mVlcEngineExecutor.execute(() -> {
            final MediaPlayer player = mVlcPlayer;
            if (player != null && !player.isReleased()) {
                try {
                    player.stop();
                } catch (Exception e) {
                    AppLogger.log("LibVLC", "stopVlcPlayback error: " + e.getMessage());
                }
                if (stopSeq == mVlcPlaySeq && !mVlcActive) {
                    runOnUiThread(() -> {
                        if (stopSeq == mVlcPlaySeq && !mVlcActive && mVlcPlayer != null && !mVlcPlayer.isReleased()) {
                            try {
                                IVLCVout vout = mVlcPlayer.getVLCVout();
                                if (vout.areViewsAttached()) {
                                    vout.detachViews();
                                }
                            } catch (Exception ignored) {}
                        }
                    });
                }
            }
            synchronized (mVlcMediaLock) {
                if (!mVlcActive && mCurrentVlcMedia != null) {
                    try { mCurrentVlcMedia.release(); } catch (Exception ignored) {}
                    mCurrentVlcMedia = null;
                }
            }
        });
    }

    private void updateVlcContainerBounds(float normX, float normY, float normW, float normH, boolean visible) {
        if (mVlcContainer == null || mWebView == null) return;
        if (!mVlcActive) {
            mVlcContainer.setVisibility(View.GONE);
            return;
        }
        if (!visible || normW <= 0.01f || normH <= 0.01f) {
            // Keep surface texture attached while hidden on non-Live tabs to prevent decoder teardown flicker
            mVlcContainer.setVisibility(View.INVISIBLE);
            return;
        }
        mVlcContainer.setVisibility(View.VISIBLE);

        boolean fullBounds = mIsInPiP || (normX <= 0.01f && normY <= 0.01f && normW >= 0.99f && normH >= 0.99f);
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) mVlcContainer.getLayoutParams();
        if (lp == null) {
            lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        }

        int voutW = 0;
        int voutH = 0;
        if (fullBounds) {
            if (lp.width != ViewGroup.LayoutParams.MATCH_PARENT
                    || lp.height != ViewGroup.LayoutParams.MATCH_PARENT
                    || lp.leftMargin != 0 || lp.topMargin != 0) {
                lp.width = ViewGroup.LayoutParams.MATCH_PARENT;
                lp.height = ViewGroup.LayoutParams.MATCH_PARENT;
                lp.leftMargin = 0;
                lp.topMargin = 0;
                lp.gravity = Gravity.CENTER;
                mVlcContainer.setLayoutParams(lp);
            }
            voutW = mVlcContainer.getWidth();
            voutH = mVlcContainer.getHeight();
        } else {
            int vw = mWebView.getWidth();
            int vh = mWebView.getHeight();
            if (vw <= 0 || vh <= 0) return;

            int left = Math.max(0, Math.round(normX * vw));
            int top = Math.max(0, Math.round(normY * vh));
            int width = Math.max(1, Math.round(normW * vw));
            int height = Math.max(1, Math.round(normH * vh));

            if (lp.width != width || lp.height != height || lp.leftMargin != left || lp.topMargin != top) {
                lp.width = width;
                lp.height = height;
                lp.leftMargin = left;
                lp.topMargin = top;
                lp.gravity = Gravity.TOP | Gravity.START;
                mVlcContainer.setLayoutParams(lp);
            }
            voutW = width;
            voutH = height;
        }

        if (voutW > 0 && voutH > 0 && mVlcPlayer != null && !mVlcPlayer.isReleased() && mVlcPlayer.getVLCVout().areViewsAttached()) {
            mVlcPlayer.getVLCVout().setWindowSize(voutW, voutH);
        }
        applyVlcAspectLayout();
    }

    private void applyVlcAspectLayout() {
        if (mVlcContainer == null || mVlcTextureView == null) return;
        int cw = mVlcContainer.getWidth();
        int ch = mVlcContainer.getHeight();
        if (cw <= 0 || ch <= 0) {
            FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) mVlcContainer.getLayoutParams();
            if (lp != null && lp.width > 0 && lp.height > 0) {
                cw = lp.width;
                ch = lp.height;
            }
        }
        if (cw <= 0 || ch <= 0) return;

        int targetW = cw;
        int targetH = ch;
        if (!"fill".equals(mVlcAspectMode) && mVlcVideoW > 0 && mVlcVideoH > 0) {
            double sar = (mVlcSarDen > 0) ? ((double) mVlcSarNum / mVlcSarDen) : 1.0;
            double videoAr = ((double) mVlcVideoW * sar) / mVlcVideoH;
            double viewAr = (double) cw / ch;
            if ("cover".equals(mVlcAspectMode)) {
                if (videoAr > viewAr) {
                    targetH = ch;
                    targetW = (int) Math.round(ch * videoAr);
                } else {
                    targetW = cw;
                    targetH = (int) Math.round(cw / videoAr);
                }
            } else { // "contain"
                if (videoAr > viewAr) {
                    targetW = cw;
                    targetH = (int) Math.round(cw / videoAr);
                } else {
                    targetH = ch;
                    targetW = (int) Math.round(ch * videoAr);
                }
            }
        }
        FrameLayout.LayoutParams tlp = (FrameLayout.LayoutParams) mVlcTextureView.getLayoutParams();
        if (tlp == null || tlp.width != targetW || tlp.height != targetH) {
            tlp = new FrameLayout.LayoutParams(targetW, targetH, Gravity.CENTER);
            mVlcTextureView.setLayoutParams(tlp);
        }
    }

    private JSONObject buildVlcTracksPayload() {
        JSONObject payload = new JSONObject();
        JSONArray audioArr = new JSONArray();
        JSONArray spuArr = new JSONArray();
        int currentAudio = -1;
        int currentSpu = -1;

        try {
            if (mVlcPlayer != null && !mVlcPlayer.isReleased()) {
                currentAudio = mVlcPlayer.getAudioTrack();
                currentSpu = mVlcPlayer.getSpuTrack();

                Map<Integer, IMedia.AudioTrack> audioMetaMap = new HashMap<>();
                Map<Integer, IMedia.SubtitleTrack> spuMetaMap = new HashMap<>();
                synchronized (mVlcMediaLock) {
                    if (mCurrentVlcMedia != null && !mCurrentVlcMedia.isReleased()) {
                        int count = mCurrentVlcMedia.getTrackCount();
                        for (int i = 0; i < count; i++) {
                            IMedia.Track t = mCurrentVlcMedia.getTrack(i);
                            if (t instanceof IMedia.AudioTrack) {
                                audioMetaMap.put(t.id, (IMedia.AudioTrack) t);
                            } else if (t instanceof IMedia.SubtitleTrack) {
                                spuMetaMap.put(t.id, (IMedia.SubtitleTrack) t);
                            }
                        }
                    }
                }

                MediaPlayer.TrackDescription[] audioTracks = mVlcPlayer.getAudioTracks();
                if (audioTracks != null) {
                    for (MediaPlayer.TrackDescription td : audioTracks) {
                        if (td.id == -1) continue;
                        JSONObject item = new JSONObject();
                        item.put("id", td.id);
                        IMedia.AudioTrack meta = audioMetaMap.get(td.id);
                        StringBuilder label = new StringBuilder();
                        if (td.name != null && !td.name.trim().isEmpty()) {
                            label.append(td.name.trim());
                        } else {
                            label.append("Audio Track ").append(td.id);
                        }
                        if (meta != null) {
                            if (meta.language != null && !meta.language.isEmpty() && !label.toString().toLowerCase(Locale.US).contains(meta.language.toLowerCase(Locale.US))) {
                                label.append(" [").append(meta.language.toUpperCase(Locale.US)).append("]");
                            }
                            if (meta.codec != null && !meta.codec.isEmpty()) {
                                label.append(" • ").append(meta.codec.toUpperCase(Locale.US));
                            }
                            if (meta.channels > 0) {
                                label.append(meta.channels >= 6 ? " 5.1" : (meta.channels == 2 ? " 2.0" : (" " + meta.channels + "ch")));
                            }
                        }
                        item.put("name", label.toString());
                        audioArr.put(item);
                    }
                }

                MediaPlayer.TrackDescription[] spuTracks = mVlcPlayer.getSpuTracks();
                if (spuTracks != null) {
                    for (MediaPlayer.TrackDescription td : spuTracks) {
                        if (td.id == -1) continue;
                        JSONObject item = new JSONObject();
                        item.put("id", td.id);
                        IMedia.SubtitleTrack meta = spuMetaMap.get(td.id);
                        StringBuilder label = new StringBuilder();
                        if (td.name != null && !td.name.trim().isEmpty()) {
                            label.append(td.name.trim());
                        } else {
                            label.append("Subtitle ").append(td.id);
                        }
                        if (meta != null && meta.language != null && !meta.language.isEmpty()
                                && !label.toString().toLowerCase(Locale.US).contains(meta.language.toLowerCase(Locale.US))) {
                            label.append(" [").append(meta.language.toUpperCase(Locale.US)).append("]");
                        }
                        item.put("name", label.toString());
                        spuArr.put(item);
                    }
                }
            }
            payload.put("audio", audioArr);
            payload.put("spu", spuArr);
            payload.put("currentAudio", currentAudio);
            payload.put("currentSpu", currentSpu);
        } catch (Exception e) {
            AppLogger.log("LibVLC", "buildVlcTracksPayload error: " + e.getMessage());
        }
        return payload;
    }

    private void emitVlcTracksToJs(boolean force) {
        long now = System.currentTimeMillis();
        if (!force && now - mVlcLastTracksEmitMs < 250) return;
        mVlcLastTracksEmitMs = now;
        if (mWebView == null || !mVlcActive) return;
        JSONObject payload = buildVlcTracksPayload();
        final String json = payload.toString();
        mLastVlcTracksJson = json;
        runOnUiThread(() -> {
            if (mWebView != null && mVlcActive) {
                mWebView.evaluateJavascript("if (window.onNativeVlcTracks) window.onNativeVlcTracks(" + json + ");", null);
            }
        });
    }

    private void emitVlcJsEvent(String type, long timeMs, long lengthMs, boolean paused) {
        if (mWebView == null) return;
        runOnUiThread(() -> {
            if (mWebView != null) {
                mWebView.evaluateJavascript(
                    "if (window.onNativeVlcEvent) window.onNativeVlcEvent('" + type + "', " + timeMs + ", " + lengthMs + ", " + paused + ");",
                    null
                );
            }
        });
    }

    private void notifySubtitleLoadResult(boolean ok, String message) {
        if (mWebView == null) return;
        final String safeMsg = (message != null ? message : "")
                .replace("\\", "\\\\")
                .replace("'", "\\'")
                .replace("\n", " ")
                .replace("\r", " ");
        runOnUiThread(() -> {
            if (mWebView != null) {
                mWebView.evaluateJavascript(
                    "if (window.onNativeVlcSubtitleLoaded) window.onNativeVlcSubtitleLoaded(" + ok + ", '" + safeMsg + "');",
                    null
                );
            }
        });
    }

    private static byte[] readBoundedBytes(InputStream is, int maxBytes) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int total = 0;
        int n;
        while ((n = is.read(buf)) != -1) {
            total += n;
            if (total > maxBytes) {
                throw new IOException("Subtitle exceeds max allowed size");
            }
            baos.write(buf, 0, n);
        }
        return baos.toByteArray();
    }

    private static byte[] stripUtf8Bom(byte[] data) {
        if (data != null && data.length >= 3
                && (data[0] & 0xFF) == 0xEF
                && (data[1] & 0xFF) == 0xBB
                && (data[2] & 0xFF) == 0xBF) {
            byte[] trimmed = new byte[data.length - 3];
            System.arraycopy(data, 3, trimmed, 0, trimmed.length);
            return trimmed;
        }
        return data != null ? data : new byte[0];
    }

    private static String inferSubtitleExtension(String pathOrName, String contentDisp, String contentType, byte[] rawBytes) {
        String[] nameSources = new String[]{contentDisp, pathOrName};
        for (String src : nameSources) {
            if (src == null) continue;
            String lower = src.toLowerCase(Locale.US);
            if (lower.contains(".vtt")) return ".vtt";
            if (lower.contains(".ass")) return ".ass";
            if (lower.contains(".ssa")) return ".ssa";
            if (lower.contains(".sub")) return ".sub";
            if (lower.contains(".srt")) return ".srt";
        }
        if (contentType != null) {
            String ct = contentType.toLowerCase(Locale.US);
            if (ct.contains("vtt")) return ".vtt";
            if (ct.contains("subrip") || ct.contains("srt")) return ".srt";
            if (ct.contains("ass") || ct.contains("ssa")) return ".ass";
        }
        if (rawBytes != null && rawBytes.length > 0) {
            int headLen = Math.min(rawBytes.length, 512);
            String head = new String(rawBytes, 0, headLen, StandardCharsets.UTF_8);
            if (head.startsWith("WEBVTT")) return ".vtt";
            if (head.contains("[Script Info]")) return ".ass";
            if (head.contains("-->")) {
                return head.contains(".") && !head.contains(",") ? ".vtt" : ".srt";
            }
        }
        return ".srt";
    }

    private File writeSubtitleCacheFile(String fileName, byte[] data) throws IOException {
        File subsDir = new File(getCacheDir(), "subs");
        if (!subsDir.exists()) subsDir.mkdirs();
        File[] existing = subsDir.listFiles();
        if (existing != null && existing.length > 20) {
            Arrays.sort(existing, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
            for (int i = 0; i < existing.length - 20; i++) {
                try { existing[i].delete(); } catch (Exception ignored) {}
            }
        }
        File outFile = new File(subsDir, fileName);
        try (FileOutputStream fos = new FileOutputStream(outFile, false)) {
            fos.write(data);
        }
        return outFile;
    }

    private void attachCachedSubtitleFile(File subFile, boolean select, String label, long seq, String sourceLabel) {
        runOnUiThread(() -> {
            if (seq != mSubtitleLoadSeq || !mVlcActive || mVlcPlayer == null || mVlcPlayer.isReleased()) {
                return;
            }
            try {
                boolean added = mVlcPlayer.addSlave(IMedia.Slave.Type.Subtitle, Uri.fromFile(subFile), select);
                AppLogger.log("LibVLC", "Attached cached subtitle (" + subFile.getName() + ", select=" + select + ", ok=" + added + "): " + sourceLabel);
                emitVlcTracksToJs(true);
                mWatchdogHandler.postDelayed(() -> {
                    if (seq != mSubtitleLoadSeq || !mVlcActive || mVlcPlayer == null || mVlcPlayer.isReleased()) return;
                    try {
                        if (select && mVlcPlayer.getSpuTrack() == -1) {
                            MediaPlayer.TrackDescription[] tracks = mVlcPlayer.getSpuTracks();
                            if (tracks != null) {
                                int targetId = -1;
                                for (MediaPlayer.TrackDescription td : tracks) {
                                    if (td != null && td.id != -1) targetId = td.id;
                                }
                                if (targetId != -1) {
                                    mVlcPlayer.setSpuTrack(targetId);
                                    AppLogger.log("LibVLC", "Auto-selected newly attached subtitle id=" + targetId);
                                }
                            }
                        }
                        emitVlcTracksToJs(true);
                    } catch (Exception ignored) {}
                }, 350);
                if (mWebView != null) {
                    mWebView.postDelayed(() -> emitVlcTracksToJs(true), 800);
                }
                notifySubtitleLoadResult(added, added ? ("✔ Subtitle active: " + label) : ("Could not load subtitle: " + label));
            } catch (Exception e) {
                AppLogger.log("LibVLC", "addSlave cached error: " + e.getMessage());
                notifySubtitleLoadResult(false, "Subtitle error: " + e.getMessage());
            }
        });
    }

    public void enterPiP() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                mIsInPiP = true;
                mStoppedWhileInPip = false;
                if (mCustomView != null) {
                    hideCustomFullscreenView();
                }
                if (mVlcActive) {
                    updateVlcContainerBounds(0f, 0f, 1f, 1f, true);
                    if (mWebView != null) {
                        mWebView.setVisibility(View.INVISIBLE);
                    }
                }
                if (mWebView != null) {
                    mWebView.onResume();
                    mWebView.resumeTimers();
                    mWebView.evaluateJavascript("if (window.onPiPChanged) window.onPiPChanged(true);", null);
                }
                PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder();
                Rational aspectRatio = new Rational(16, 9);
                builder.setAspectRatio(aspectRatio);
                View hintView = (mVlcActive && mVlcContainer != null) ? mVlcContainer : mWebView;
                if (hintView != null) {
                    Rect visibleRect = new Rect();
                    hintView.getGlobalVisibleRect(visibleRect);
                    if (visibleRect.width() > 0 && visibleRect.height() > 0) {
                        builder.setSourceRectHint(visibleRect);
                    }
                }
                enterPictureInPictureMode(builder.build());
            } catch (Exception e) {
                mIsInPiP = false;
                if (mWebView != null) mWebView.setVisibility(View.VISIBLE);
                AppLogger.log("PiP", "Error entering PiP: " + e.getMessage());
                Toast.makeText(MainActivity.this, "Picture-in-Picture error: " + e.getMessage(), Toast.LENGTH_SHORT).show();
            }
        } else {
            Toast.makeText(this, "Picture-in-Picture requires Android 8.0+", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        boolean shouldAutoPip = (mVlcActive && mVlcIsPlaying) || mJsPlaybackActive || mCustomView != null;
        if (!shouldAutoPip) {
            AppLogger.log("Nav", "Skipping auto-PiP on user leave: no active video playback");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            enterPiP();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        mIsInPiP = isInPictureInPictureMode;
        mLastPtsWallMs = System.currentTimeMillis();
        AppLogger.log("PiP", "onPictureInPictureModeChanged: " + isInPictureInPictureMode);
        if (isInPictureInPictureMode) {
            mStoppedWhileInPip = false;
        } else if (mStoppedWhileInPip) {
            mStoppedWhileInPip = false;
            AppLogger.log("PiP", "Floating PiP dismissed by user — stopping playback and closing app");
            stopVlcPlayback(false);
            if (mWebView != null) {
                try { mWebView.onPause(); } catch (Exception ignored) {}
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                finishAndRemoveTask();
            } else {
                finish();
            }
            return;
        }
        if (mVlcActive) {
            if (isInPictureInPictureMode) {
                if (mWebView != null) mWebView.setVisibility(View.INVISIBLE);
                updateVlcContainerBounds(0f, 0f, 1f, 1f, true);
                if (mVlcContainer != null) {
                    mVlcContainer.post(() -> {
                        updateVlcContainerBounds(0f, 0f, 1f, 1f, true);
                        applyVlcAspectLayout();
                    });
                }
            } else {
                if (mWebView != null) mWebView.setVisibility(View.VISIBLE);
            }
        }
        if (mWebView != null) {
            mWebView.onResume();
            mWebView.resumeTimers();
            mWebView.evaluateJavascript("if (window.onPiPChanged) window.onPiPChanged(" + isInPictureInPictureMode + ");", null);
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        AppLogger.init(this);
        AppLogger.log("Lifecycle", "onCreate");

        requestWindowFeature(Window.FEATURE_NO_TITLE);
        // Keep-screen-on is controlled dynamically on the player view hierarchy via setKeepScreenOn() during active playback

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            Window window = getWindow();
            window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            window.setStatusBarColor(Color.parseColor("#14161F"));
            window.setNavigationBarColor(Color.parseColor("#0A0B10"));
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0A0B10"));

        mVlcContainer = new FrameLayout(this);
        mVlcContainer.setBackgroundColor(Color.BLACK);
        mVlcContainer.setVisibility(View.GONE);
        mVlcTextureView = new TextureView(this);
        mVlcTextureView.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER
        ));
        mVlcContainer.addView(mVlcTextureView);
        mVlcContainer.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            int w = right - left;
            int h = bottom - top;
            if (w > 0 && h > 0 && (w != (oldRight - oldLeft) || h != (oldBottom - oldTop))) {
                if (mVlcPlayer != null && !mVlcPlayer.isReleased() && mVlcPlayer.getVLCVout().areViewsAttached()) {
                    mVlcPlayer.getVLCVout().setWindowSize(w, h);
                }
                applyVlcAspectLayout();
            }
        });
        root.addView(mVlcContainer, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        mWebView = new WebView(this);
        mWebView.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));
        root.addView(mWebView);

        mCustomViewContainer = new FrameLayout(this);
        mCustomViewContainer.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));
        mCustomViewContainer.setVisibility(View.GONE);
        mCustomViewContainer.setBackgroundColor(Color.BLACK);
        root.addView(mCustomViewContainer);

        setContentView(root);

        initWebView();
        mWebView.loadUrl("https://streamsutra.app/index.html");
        handleIncomingIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_VIEW.equals(action)) return;
        String dataStr = intent.getData().toString();
        if (dataStr.toLowerCase(Locale.US).startsWith("stremio://")) {
            AppLogger.log("DeepLink", "Received stremio:// intent: " + dataStr);
            mPendingStremioUrl = dataStr;
            if (mWebView != null) {
                String escaped = dataStr.replace("\\", "\\\\").replace("'", "\\'");
                mWebView.evaluateJavascript("if (window.handleStremioDeepLink) window.handleStremioDeepLink('" + escaped + "');", null);
            }
        }
    }

    private void initWebView() {
        WebSettings s = mWebView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(false);
        s.setUserAgentString("Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36");

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            cookieManager.setAcceptThirdPartyCookies(mWebView, true);
        }

        mWebView.addJavascriptInterface(new WebAppInterface(), "AndroidBridge");
        mWebView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request != null && request.getUrl() != null) {
                    Uri uri = request.getUrl();
                    if ("streamsutra.app".equals(uri.getHost())) {
                        String path = uri.getPath();
                        if (path == null || path.equals("/") || path.isEmpty()) {
                            path = "index.html";
                        } else if (path.startsWith("/")) {
                            path = path.substring(1);
                        }
                        try {
                            InputStream is = getAssets().open(path);
                            String mime = "text/html";
                            if (path.endsWith(".js")) mime = "application/javascript";
                            else if (path.endsWith(".css")) mime = "text/css";
                            else if (path.endsWith(".json")) mime = "application/json";
                            else if (path.endsWith(".png")) mime = "image/png";
                            else if (path.endsWith(".m3u")) mime = "audio/x-mpegurl";

                            Map<String, String> headers = new HashMap<>();
                            headers.put("Access-Control-Allow-Origin", "*");
                            headers.put("Access-Control-Allow-Methods", "GET, OPTIONS");
                            return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, is);
                        } catch (Exception e) {
                            AppLogger.log("AssetServer", "Failed to open asset: " + path + ": " + e.getMessage());
                        }
                    } else if ("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme())) {
                        String customUa = uri.getQueryParameter("__ua");
                        String customRef = uri.getQueryParameter("__ref");
                        String customHdrs = uri.getQueryParameter("__hdrs");
                        String proxyFlag = uri.getQueryParameter("__proxy");
                        boolean hasExplicitProxy = customUa != null || customRef != null || customHdrs != null || "1".equals(proxyFlag);
                        String uPathLower = uri.getPath() != null ? uri.getPath().toLowerCase(Locale.US) : "";
                        boolean isStaticImage = uPathLower.endsWith(".png") || uPathLower.endsWith(".jpg")
                                || uPathLower.endsWith(".jpeg") || uPathLower.endsWith(".gif")
                                || uPathLower.endsWith(".webp") || uPathLower.endsWith(".svg")
                                || uPathLower.endsWith(".ico");
                        boolean shouldProxy = hasExplicitProxy || ("http".equalsIgnoreCase(uri.getScheme()) && !isStaticImage);
                        if (!shouldProxy) {
                            return super.shouldInterceptRequest(view, request);
                        }
                        // Intercept streams to bypass Mixed Content, CORS, and apply custom stream headers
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
                            conn = null; // Ownership transferred to FilterInputStream.close()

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
                            headers.put("Access-Control-Allow-Origin", "*");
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
                            AppLogger.log("HttpProxy", "Error proxying stream: " + e.getMessage());
                        }
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (mPendingStremioUrl != null) {
                    String escaped = mPendingStremioUrl.replace("\\", "\\\\").replace("'", "\\'");
                    mPendingStremioUrl = null;
                    view.evaluateJavascript("if (window.handleStremioDeepLink) window.handleStremioDeepLink('" + escaped + "');", null);
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url != null && url.startsWith("magnet:")) {
                    new WebAppInterface().openMagnet(url);
                    return true;
                }
                return super.shouldOverrideUrlLoading(view, url);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request != null && request.getUrl() != null) {
                    String url = request.getUrl().toString();
                    if (url.startsWith("magnet:")) {
                        new WebAppInterface().openMagnet(url);
                        return true;
                    }
                }
                return super.shouldOverrideUrlLoading(view, request);
            }
        });
        attachWebChromeClient();
    }

    private String stripInternalProxyParams(String rawUrl) {
        if (rawUrl == null) return "";
        String cleaned = rawUrl
            .replaceAll("([?&])__(ua|ref|proxy|hdrs)=[^&]*&?", "$1")
            .replaceAll("[?&]+$", "");
        return cleaned;
    }

    private HttpURLConnection openProxiedConnection(String urlStr, WebResourceRequest request, String customUa, String customRef, String customHdrs, int redirects) throws Exception {
        if (!isAllowedHttpUrl(urlStr)) {
            AppLogger.log("Security", "Blocked proxied HTTP connection to disallowed URL: " + urlStr);
            throw new SecurityException("Blocked disallowed HTTP scheme");
        }
        URL streamUrl = new URL(urlStr);
        HttpURLConnection conn = (HttpURLConnection) streamUrl.openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(22000);

        if (request != null && request.getRequestHeaders() != null) {
            for (Map.Entry<String, String> entry : request.getRequestHeaders().entrySet()) {
                if (!"Host".equalsIgnoreCase(entry.getKey()) && !"Origin".equalsIgnoreCase(entry.getKey())) {
                    conn.setRequestProperty(entry.getKey(), entry.getValue());
                }
            }
        }
        if (customHdrs != null && !customHdrs.isEmpty()) {
            try {
                JSONObject hdrObj = new JSONObject(customHdrs);
                Iterator<String> keys = hdrObj.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String v = hdrObj.optString(k, "");
                    if (v != null && !v.isEmpty() && ("Origin".equalsIgnoreCase(k) || "Cookie".equalsIgnoreCase(k)
                            || "Authorization".equalsIgnoreCase(k) || "User-Agent".equalsIgnoreCase(k)
                            || "Referer".equalsIgnoreCase(k) || "Range".equalsIgnoreCase(k))) {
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
        if (customRef != null && !customRef.isEmpty()) {
            conn.setRequestProperty("Referer", customRef);
        }

        int code = conn.getResponseCode();
        if ((code == HttpURLConnection.HTTP_MOVED_PERM || code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == 303 || code == 307 || code == 308) && redirects < 5) {
            String location = conn.getHeaderField("Location");
            conn.disconnect();
            if (location != null && !location.isEmpty()) {
                String nextUrl = new URL(streamUrl, location).toString();
                if (!isAllowedHttpUrl(nextUrl)) {
                    AppLogger.log("Security", "Blocked proxy redirect to disallowed URL: " + nextUrl);
                    throw new SecurityException("Blocked disallowed proxy redirect scheme");
                }
                return openProxiedConnection(nextUrl, request, customUa, customRef, customHdrs, redirects + 1);
            }
        }
        return conn;
    }

    private static long parseXmltvTimestampToEpochSec(String raw) {
        if (raw == null) return 0;
        String trimmed = raw.trim();
        if (trimmed.length() < 12) return 0;
        try {
            // Format: YYYYMMDDHHMMSS [+-HHMM] or YYYYMMDDHHMM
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

            // Check optional offset e.g. +0530, -04:00, +0000
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("([+-])(\\d{2}):?(\\d{2})$").matcher(trimmed);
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

    private String parseXmltvFeedStreaming(String urlStr, String filterJson) {
        if (!isAllowedHttpUrl(urlStr)) {
            AppLogger.log("Security", "Blocked XMLTV fetch with disallowed scheme: " + urlStr);
            return "";
        }
        HttpURLConnection conn = null;
        try {
            Set<String> filterTvgIds = new HashSet<>();
            Set<String> filterTitles = new HashSet<>();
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
                            if (!v.isEmpty()) filterTvgIds.add(v);
                        }
                    }
                    JSONArray tArr = fObj.optJSONArray("titles");
                    if (tArr != null) {
                        for (int i = 0; i < tArr.length(); i++) {
                            String v = tArr.optString(i, "").trim().toLowerCase(Locale.US);
                            if (!v.isEmpty()) filterTitles.add(v);
                        }
                    }
                    if (fObj.optLong("windowStart", 0) > 0) windowStart = fObj.optLong("windowStart");
                    if (fObj.optLong("windowEnd", 0) > 0) windowEnd = fObj.optLong("windowEnd");
                } catch (Exception ignored) {}
            }
            boolean hasFilter = !filterTvgIds.isEmpty() || !filterTitles.isEmpty();

            URL url = new URL(urlStr.trim());
            int code = -1;
            for (int redirects = 0; redirects < 5; redirects++) {
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13; Mobile) StreamSutra/1.2");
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
                    if (!isAllowedHttpUrl(url.toString())) {
                        AppLogger.log("Security", "Blocked XMLTV redirect to disallowed URL: " + url);
                        return "";
                    }
                    continue;
                }
                break;
            }
            if (conn == null || code < 200 || code >= 400) {
                AppLogger.log("EPG", "Native XMLTV HTTP " + code + " from: " + urlStr);
                return "";
            }

            java.io.PushbackInputStream pbStream = new java.io.PushbackInputStream(conn.getInputStream(), 2);
            byte[] magic = new byte[2];
            int readBytes = pbStream.read(magic);
            if (readBytes > 0) pbStream.unread(magic, 0, readBytes);
            InputStream inStream = pbStream;
            if (readBytes == 2 && (magic[0] & 0xFF) == 0x1F && (magic[1] & 0xFF) == 0x8B) {
                inStream = new java.util.zip.GZIPInputStream(pbStream);
            }

            XmlPullParserFactory factory = XmlPullParserFactory.newInstance();
            XmlPullParser parser = factory.newPullParser();
            parser.setInput(inStream, "UTF-8");

            Map<String, String> chIdToDispName = new HashMap<>();
            Map<String, List<JSONObject>> epgMap = new HashMap<>();
            Set<String> matchedChannelIds = new HashSet<>();

            String curChannelId = null;
            String curDispName = null;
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

            int eventType = parser.getEventType();
            while (eventType != XmlPullParser.END_DOCUMENT) {
                if (eventType == XmlPullParser.START_TAG) {
                    String tag = parser.getName();
                    curTag = tag;
                    if ("channel".equalsIgnoreCase(tag)) {
                        inChannel = true;
                        curChannelId = parser.getAttributeValue(null, "id");
                        curDispName = null;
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
                        if (inChannel && "display-name".equalsIgnoreCase(curTag) && curDispName == null) {
                            curDispName = txt.trim();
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
                    if ("channel".equalsIgnoreCase(tag)) {
                        if (curChannelId != null && curDispName != null && !curDispName.isEmpty()) {
                            String idNorm = curChannelId.trim().toLowerCase(Locale.US);
                            String nameNorm = curDispName.trim().toLowerCase(Locale.US);
                            chIdToDispName.put(idNorm, nameNorm);
                            if (hasFilter && (filterTvgIds.contains(idNorm) || filterTitles.contains(nameNorm))) {
                                matchedChannelIds.add(idNorm);
                            }
                        }
                        inChannel = false;
                        curChannelId = null;
                        curDispName = null;
                    } else if ("programme".equalsIgnoreCase(tag)) {
                        if (progChannel != null && progTitle != null && !progTitle.trim().isEmpty()
                                && progStart > 0 && progStop > progStart
                                && progStop >= windowStart && progStart <= windowEnd) {
                            String cidNorm = progChannel.trim().toLowerCase(Locale.US);
                            String dispNorm = chIdToDispName.get(cidNorm);
                            boolean keep = !hasFilter || matchedChannelIds.contains(cidNorm)
                                    || filterTvgIds.contains(cidNorm)
                                    || (dispNorm != null && filterTitles.contains(dispNorm));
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
                }
                eventType = parser.next();
            }

            JSONObject epgJson = new JSONObject();
            for (Map.Entry<String, List<JSONObject>> entry : epgMap.entrySet()) {
                JSONArray arr = new JSONArray(entry.getValue());
                epgJson.put(entry.getKey(), arr);
                String dispNorm = chIdToDispName.get(entry.getKey());
                if (dispNorm != null && !dispNorm.isEmpty() && !epgJson.has(dispNorm)) {
                    epgJson.put(dispNorm, arr);
                }
            }

            JSONObject root = new JSONObject();
            root.put("epg", epgJson);
            root.put("progCount", progCount);
            root.put("totalScanned", totalScanned);
            AppLogger.log("EPG", "Native XmlPullParser mapped " + progCount + " programs (scanned=" + totalScanned + ") from " + urlStr);
            return root.toString();
        } catch (Exception e) {
            AppLogger.log("EPG", "Native XMLTV parse error: " + e.getMessage());
            return "";
        } finally {
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
        }
    }

    private void attachWebChromeClient() {
        mWebView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                AppLogger.log("WebChrome", "onPermissionRequest: " + (request != null && request.getResources() != null ? java.util.Arrays.toString(request.getResources()) : "null"));
                if (request != null) {
                    runOnUiThread(() -> request.grant(request.getResources()));
                }
            }

            private boolean mMixedContentLogged = false;

            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                String msg = cm.message();
                if (msg != null && msg.contains("Mixed Content:")) {
                    if (!mMixedContentLogged) {
                        AppLogger.log("JS-Info", "Mixed Content: Insecure HTTP stream traffic active (allowed by MIXED_CONTENT_ALWAYS_ALLOW)");
                        mMixedContentLogged = true;
                    }
                    return true;
                }
                AppLogger.log("JS-" + cm.messageLevel().name(), 
                    cm.message() + " (" + cm.sourceId() + ":" + cm.lineNumber() + ")");
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                AppLogger.log("FileChooser", "onShowFileChooser triggered");
                if (mFilePathCallback != null) {
                    mFilePathCallback.onReceiveValue(null);
                    mFilePathCallback = null;
                }
                mFilePathCallback = filePathCallback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                String[] mimetypes = {"text/*", "application/*", "*/*"};
                intent.putExtra(Intent.EXTRA_MIME_TYPES, mimetypes);
                try {
                    String[] accepts = fileChooserParams != null ? fileChooserParams.getAcceptTypes() : null;
                    boolean isSubChooser = false;
                    if (accepts != null) {
                        for (String a : accepts) {
                            if (a != null && (a.contains("srt") || a.contains("vtt") || a.contains("ass") || a.contains("sub"))) {
                                isSubChooser = true;
                                break;
                            }
                        }
                    }
                    String pickerTitle = isSubChooser ? "Select Subtitle File (.srt, .vtt, .ass)" : "Select File";
                    startActivityForResult(Intent.createChooser(intent, pickerTitle), FILE_CHOOSER_REQUEST_CODE);
                    return true;
                } catch (Exception e) {
                    AppLogger.log("FileChooser", "Error launching chooser: " + e.getMessage());
                    if (mFilePathCallback != null) {
                        mFilePathCallback.onReceiveValue(null);
                        mFilePathCallback = null;
                    }
                    return false;
                }
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                AppLogger.log("WebChrome", "onShowCustomView (Delegating to in-app custom fullscreen)");
                if (callback != null) {
                    try {
                        callback.onCustomViewHidden();
                    } catch (Exception e) {}
                }
                runOnUiThread(() -> {
                    enterFullScreen();
                    if (mWebView != null) {
                        mWebView.evaluateJavascript("if (window.enterFullscreenUI) window.enterFullscreenUI(false);", null);
                    }
                });
            }

            @Override
            public void onHideCustomView() {
                hideCustomFullscreenView();
            }
        });
    }

    public void hideCustomFullscreenView() {
        runOnUiThread(() -> {
            if (mCustomView == null) return;
            AppLogger.log("WebChrome", "hideCustomFullscreenView invoked");
            mCustomViewContainer.setVisibility(View.GONE);
            mCustomViewContainer.removeView(mCustomView);
            mCustomView = null;
            if (mCustomViewCallback != null) {
                try {
                    mCustomViewCallback.onCustomViewHidden();
                } catch (Exception e) {}
                mCustomViewCallback = null;
            }
            if (!mIsInPiP) {
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                showSystemUI();
            }
            if (mWebView != null) {
                mWebView.evaluateJavascript("if (window.onExitFullscreenFromAndroid) window.onExitFullscreenFromAndroid();", null);
            }
        });
    }

    private void hideSystemUI() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_FULLSCREEN
        );
    }

    private void showSystemUI() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        );
    }

    // =========================================================================
    // INTUITIVE BACK BUTTON & GESTURE NAVIGATION
    // =========================================================================
    @Override
    public void onBackPressed() {
        AppLogger.log("Nav", "onBackPressed triggered");

        // 1. If currently in HTML5 video fullscreen view, exit it directly
        if (mCustomView != null) {
            AppLogger.log("Nav", "Closing custom fullscreen view");
            hideCustomFullscreenView();
            return;
        }

        // 2. If in landscape, first check if JS has an open Artplayer setting / modal / drawer to close
        int orientation = getRequestedOrientation();
        if (orientation == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            || orientation == ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE) {
            mWebView.evaluateJavascript("try { (window.hasOpenModalOrDrawer && window.hasOpenModalOrDrawer()) ? (window.handleAndroidBack && window.handleAndroidBack()) : false; } catch(e) { false; }", value -> {
                boolean consumedByModal = "true".equals(value) || "\"true\"".equals(value);
                if (consumedByModal) {
                    AppLogger.log("Nav", "Closed modal/setting in landscape without exiting fullscreen");
                    return;
                }
                runOnUiThread(() -> {
                    AppLogger.log("Nav", "Rotating back to portrait from landscape");
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                    showSystemUI();
                    mWebView.evaluateJavascript("if (window.onExitFullscreenFromAndroid) window.onExitFullscreenFromAndroid();", null);
                });
            });
            return;
        }

        // 3. Evaluate if JavaScript has an open modal, active stream, or non-home tab to navigate back
        mWebView.evaluateJavascript("try { window.handleAndroidBack ? window.handleAndroidBack() : false; } catch(e) { false; }", value -> {
            boolean handled = "true".equals(value) || "\"true\"".equals(value);
            AppLogger.log("Nav", "handleAndroidBack returned: " + handled);
            if (handled) {
                // Successfully consumed by closing a modal, player or sub-tab
                return;
            }

            // 4. Double-back to exit only when already on the main Live TV screen
            runOnUiThread(() -> {
                long now = System.currentTimeMillis();
                if (now - mLastBackTime < 2500) {
                    AppLogger.log("Nav", "Exiting application on double-back");
                    finish();
                } else {
                    mLastBackTime = now;
                    Toast.makeText(MainActivity.this, "Press BACK again to exit Live TV", Toast.LENGTH_SHORT).show();
                }
            });
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        AppLogger.log("Lifecycle", "onPause (PiP: " + mIsInPiP + ")");
        boolean inPip = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            inPip = isInPictureInPictureMode();
        }
        if (!inPip && !mIsInPiP) {
            stopOpeningWatchdog();
            stopPtsWatchdog();
            setPlayerKeepScreenOn(false);
            if (mWebView != null) {
                mWebView.onPause();
            }
            if (mVlcActive && mVlcPlayer != null && !mVlcPlayer.isReleased() && mVlcIsPlaying) {
                mVlcResumeOnForeground = true;
                final long seq = mVlcPlaySeq;
                mVlcEngineExecutor.execute(() -> {
                    final MediaPlayer player = mVlcPlayer;
                    if (seq == mVlcPlaySeq && player != null && !player.isReleased()) {
                        try {
                            if (player.isPlaying()) player.pause();
                        } catch (Exception ignored) {}
                    }
                });
            }
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        mStoppedWhileInPip = false;
    }

    @Override
    protected void onStop() {
        super.onStop();
        AppLogger.log("Lifecycle", "onStop (PiP: " + mIsInPiP + ")");
        boolean inPip = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            inPip = isInPictureInPictureMode();
        }
        if (inPip || mIsInPiP) {
            mStoppedWhileInPip = true;
        } else {
            stopOpeningWatchdog();
            stopPtsWatchdog();
            setPlayerKeepScreenOn(false);
            if (mWebView != null) {
                mWebView.onPause();
            }
            if (mVlcActive && mVlcPlayer != null && !mVlcPlayer.isReleased() && mVlcIsPlaying) {
                mVlcResumeOnForeground = true;
                final long seq = mVlcPlaySeq;
                mVlcEngineExecutor.execute(() -> {
                    final MediaPlayer player = mVlcPlayer;
                    if (seq == mVlcPlaySeq && player != null && !player.isReleased()) {
                        try {
                            if (player.isPlaying()) player.pause();
                        } catch (Exception ignored) {}
                    }
                });
            }
        }
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level == TRIM_MEMORY_UI_HIDDEN || level >= TRIM_MEMORY_RUNNING_LOW) {
            AppLogger.log("Memory", "onTrimMemory(level=" + level + ") - clearing non-essential WebView caches & buffers");
            runOnUiThread(() -> {
                if (mWebView != null) {
                    mWebView.clearCache(false);
                    try {
                        mWebView.freeMemory();
                    } catch (Throwable ignored) {}
                    mWebView.evaluateJavascript("if (window.onAndroidTrimMemory) window.onAndroidTrimMemory(" + level + ");", null);
                }
                synchronized (mVlcMediaLock) {
                    if (!mVlcActive && mCurrentVlcMedia != null) {
                        try { mCurrentVlcMedia.release(); } catch (Exception ignored) {}
                        mCurrentVlcMedia = null;
                    }
                }
            });
        }
    }

    @Override
    public void onLowMemory() {
        super.onLowMemory();
        onTrimMemory(TRIM_MEMORY_RUNNING_CRITICAL);
    }

    @Override
    protected void onResume() {
        super.onResume();
        AppLogger.log("Lifecycle", "onResume");
        if (mWebView != null) {
            mWebView.setVisibility(View.VISIBLE);
            mWebView.onResume();
            mWebView.resumeTimers();
            if (mIsInPiP) {
                mIsInPiP = false;
                mWebView.evaluateJavascript("if (window.onPiPChanged) window.onPiPChanged(false);", null);
            }
        }
        if (mVlcActive && mVlcResumeOnForeground && mVlcPlayer != null && !mVlcPlayer.isReleased()) {
            mVlcResumeOnForeground = false;
            boolean isLiveStream = !mLastVlcIsSeekable && !"vod".equals(mLastVlcBufferProfile);
            if (isLiveStream && mLastVlcRawUrl != null && !mLastVlcRawUrl.isEmpty()) {
                AppLogger.log("LibVLC", "Reconnecting live stream on foreground resume: " + mLastVlcTitle);
                startVlcPlaybackInternal(mLastVlcRawUrl, mLastVlcTitle, 0, mVlcAspectMode, mVlcRetriedNoRef, mLastVlcBufferProfile);
            } else {
                final long seq = mVlcPlaySeq;
                mLastPtsWallMs = System.currentTimeMillis();
                mVlcEngineExecutor.execute(() -> {
                    final MediaPlayer player = mVlcPlayer;
                    if (seq == mVlcPlaySeq && mVlcActive && player != null && !player.isReleased()) {
                        try { player.play(); } catch (Exception ignored) {}
                    }
                });
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQUEST_CODE) {
            if (mFilePathCallback != null) {
                Uri[] results = null;
                if (resultCode == Activity.RESULT_OK && data != null) {
                    String dataString = data.getDataString();
                    ClipData clipData = data.getClipData();
                    if (clipData != null) {
                        results = new Uri[clipData.getItemCount()];
                        for (int i = 0; i < clipData.getItemCount(); i++) {
                            results[i] = clipData.getItemAt(i).getUri();
                        }
                    } else if (dataString != null) {
                        results = new Uri[]{Uri.parse(dataString)};
                    } else if (data.getData() != null) {
                        results = new Uri[]{data.getData()};
                    }
                }
                AppLogger.log("FileChooser", "File chooser completed with " + (results != null ? results.length : 0) + " items");
                mFilePathCallback.onReceiveValue(results);
                mFilePathCallback = null;
            }
        }
    }

    @Override
    protected void onDestroy() {
        AppLogger.log("Lifecycle", "onDestroy");
        ++mVlcPlaySeq;
        mSubtitleLoadSeq++;
        mVlcActive = false;
        mVlcIsPlaying = false;
        mSubtitleExecutor.shutdownNow();
        mWatchdogHandler.removeCallbacksAndMessages(null);
        final MediaPlayer playerToRelease = mVlcPlayer;
        final LibVLC libToRelease = mLibVlc;
        mVlcPlayer = null;
        mLibVlc = null;
        mVlcEngineExecutor.execute(() -> {
            if (playerToRelease != null) {
                try {
                    if (!playerToRelease.isReleased()) {
                        playerToRelease.stop();
                        playerToRelease.release();
                    }
                } catch (Exception ignored) {}
            }
            synchronized (mVlcMediaLock) {
                if (mCurrentVlcMedia != null) {
                    try { mCurrentVlcMedia.release(); } catch (Exception ignored) {}
                    mCurrentVlcMedia = null;
                }
            }
            if (libToRelease != null) {
                try {
                    if (!libToRelease.isReleased()) libToRelease.release();
                } catch (Exception ignored) {}
            }
        });
        mVlcEngineExecutor.shutdown();
        if (mWebView != null) {
            mWebView.destroy();
        }
        super.onDestroy();
    }
}
