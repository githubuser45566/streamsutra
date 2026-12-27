package org.streamsutra.app;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.BroadcastReceiver;
import android.content.ClipboardManager;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Rect;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import androidx.core.content.FileProvider;
import android.util.Rational;
import android.view.Gravity;
import android.view.KeyEvent;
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

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.FileWriter;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Collections;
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
import java.util.concurrent.TimeUnit;

public class MainActivity extends Activity {

    private static final int MAX_NATIVE_TEXT_RESPONSE_CHARS = 16 * 1024 * 1024;

    private WebView mWebView;
    private FrameLayout mVlcContainer;
    private TextureView mVlcTextureView;
    private LibVLC mLibVlc;
    private volatile MediaPlayer mVlcPlayer;
    private Media mCurrentVlcMedia;
    private final Object mVlcMediaLock = new Object();
    private volatile boolean mVlcActive = false;
    private boolean mVlcResumeOnForeground = false;
    private volatile boolean mJsPlaybackActive = false;
    private volatile boolean mJsMediaSessionLoaded = false;
    private volatile boolean mStoppedWhileInPip = false;
    private boolean mLastVlcIsSeekable = false;
    private volatile int mVlcVolume = 100;
    private volatile boolean mVlcMuted = false;
    private volatile long mVlcSpuDelayMs = 0L;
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
    private volatile long mPlaybackStableSinceMs = 0;
    private volatile boolean mVlcIsPlaying = false;
    private volatile int mPtsWatchdogRetries = 0;
    private volatile int mOpeningWatchdogRetries = 0;
    private volatile long mLastStallRecordedMs = 0;
    private AudioManager mAudioManager;
    private AudioFocusRequest mAudioFocusRequest;
    private volatile boolean mHasAudioFocus = false;
    private volatile boolean mPausedByAudioFocus = false;
    private volatile boolean mDuckedByAudioFocus = false;
    private volatile boolean mNoisyReceiverRegistered = false;
    private final Set<Integer> mInterceptedMediaKeys = new HashSet<>();
    private volatile int mLastFetchHttpStatus = 0;
    private final ExecutorService mSubtitleExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService mVlcEngineExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService mVlcDisposeExecutor = Executors.newCachedThreadPool();
    private final ExecutorService mUpdaterExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService mNetStatsExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService mNativeHttpExecutor = Executors.newFixedThreadPool(6);
    private final VodRangeProxy mVodRangeProxy = new VodRangeProxy();
    private volatile long mVlcTotalBytes = -1L;
    private volatile long mPrevStatsReadBytes = 0L;
    private volatile long mPrevStatsWallMs = 0L;
    private volatile double mSmoothedBps = 0d;
    private final long[] mStatsRingTimes = new long[4];
    private final long[] mStatsRingBytes = new long[4];
    private int mStatsRingIdx = 0;
    private int mStatsRingCount = 0;
    private volatile long mSubtitleLoadSeq = 0;
    private volatile long mVlcPlaySeq = 0;
    private volatile long mPendingStartSeekMs = 0;
    private volatile boolean mAppliedStartSeekForSeq = false;
    private volatile int mSeekVerifyRetriesForSeq = 0;
    private volatile long mChaptersEmittedForSeq = -1;
    private volatile int mChapterPollRetriesForSeq = 0;
    private volatile float mLastBufferingPct = -1f;
    private volatile String mDefaultHttpUserAgent = null;

    private String getDefaultHttpUserAgent() {
        if (mDefaultHttpUserAgent != null) {
            return mDefaultHttpUserAgent;
        }
        String ver = "1.5.5";
        try {
            String pkgVer = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            if (pkgVer != null && !pkgVer.trim().isEmpty()) {
                ver = pkgVer.trim();
            }
        } catch (Exception ignored) {}
        mDefaultHttpUserAgent = "Mozilla/5.0 (Linux; Android 13; Mobile) StreamSutra/" + ver;
        return mDefaultHttpUserAgent;
    }
    private final List<Long> mVlcStallTimestamps = new ArrayList<>();
    private static final long PTS_STALL_TIMEOUT_MS = 4500L;
    private static final long PTS_STALL_TIMEOUT_VOD_MS = 15000L;
    private static final long OPENING_TIMEOUT_MS = 9000L;
    private static final long OPENING_TIMEOUT_VOD_MS = 25000L;
    private static final long STALL_COOLDOWN_MS = 2500L;
    private static final Set<String> ALLOWED_INTENT_SCHEMES = new HashSet<>(Arrays.asList("http", "https", "vlc", "stremio"));
    private static final Set<String> ALLOWED_SUBFRAME_SCHEMES = new HashSet<>(Arrays.asList("http", "https", "about"));
    private static final Set<String> ALLOWED_VLC_STREAM_SCHEMES = new HashSet<>(Arrays.asList("http", "https", "vlc", "stremio", "rtsp", "rtmp", "udp", "rtp", "mms"));
    private static final Set<String> ALLOWED_UPDATE_HOSTS = new HashSet<>(Arrays.asList(
            "github.com",
            "api.github.com",
            "raw.githubusercontent.com",
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com",
            "codeload.github.com"
    ));

    private final String mBridgeAuthToken = generateBridgeToken();
    private final WebAppInterface mWebBridge = new WebAppInterface();
    private volatile long mLastBridgeRejectLogMs = 0L;

    private FrameLayout mCustomViewContainer;
    private View mCustomView;
    private WebChromeClient.CustomViewCallback mCustomViewCallback;
    private ValueCallback<Uri[]> mFilePathCallback;
    private final static int FILE_CHOOSER_REQUEST_CODE = 1001;
    private long mLastBackTime = 0;
    private boolean mIsInPiP = false;
    private String mPendingStremioUrl = null;

    // =========================================================================
    // IN-APP OTA WEB ASSET UPDATER & APK INSTALLER STATE
    // =========================================================================
    private static final String BUNDLED_WEB_VERSION = "1.5.5";
    private static final int BUNDLED_WEB_BUILD = 12;
    private static final String OTA_PREFS_NAME = "streamsutra_ota";
    private static final String OTA_DEFAULT_MANIFEST_URL = "https://api.github.com/repos/githubuser45566/streamsutra/contents/assets/ota_manifest.json";
    private static final String OTA_FALLBACK_MANIFEST_URL = "https://raw.githubusercontent.com/githubuser45566/streamsutra/main/assets/ota_manifest.json";
    private volatile boolean mOtaActive = false;
    private volatile String mOtaActiveDirCanonical = "";
    private volatile Set<String> mOtaServedPaths = Collections.emptySet();
    private volatile String mActiveWebVersion = BUNDLED_WEB_VERSION;
    private volatile int mActiveWebBuild = BUNDLED_WEB_BUILD;
    private volatile File mPendingApkInstallFile = null;
    private volatile boolean mOtaUpdateInFlight = false;
    private volatile boolean mApkDownloadInFlight = false;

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
                String verLabel = "unknown";
                try {
                    android.content.pm.PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
                    if (pi != null) {
                        long vCode = (Build.VERSION.SDK_INT >= 28) ? pi.getLongVersionCode() : pi.versionCode;
                        verLabel = "v" + (pi.versionName != null ? pi.versionName : "1.4.0") + " (build " + vCode + ")";
                    }
                } catch (Exception ignored) {}
                log("Logger", "=== StreamSutra " + verLabel + " Logging Initialized (PID: " + android.os.Process.myPid() + ") ===");
            } catch (Exception e) {
                Log.e("StreamSutra", "Logger init error: " + e.getMessage());
            }
        }

        static String redactSecrets(String raw) {
            if (raw == null || raw.isEmpty()) return "";
            String out = raw.replaceAll(
                "(?i)([?&](?:X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token|__hdrs|token|access_token|refresh_token|api_key|apikey|password|passwd|secret|sig)=)[^&\\s\"']+",
                "$1[REDACTED]"
            );
            out = out.replaceAll("(?i)(\\bAuthorization\\b\\s*[:=]\\s*(?:Bearer|Basic)\\s+)[A-Za-z0-9._~+/=-]+", "$1[REDACTED]");
            out = out.replaceAll("(?i)(\\bBearer\\s+)[A-Za-z0-9._~+/=-]{16,}", "$1[REDACTED]");
            return out;
        }

        public static void log(String tag, String msg) {
            final String safeTag = tag != null ? tag : "Web";
            final String safeMsg = redactSecrets(msg);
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

        public void enterFullScreen() {
            MainActivity.this.enterFullScreen();
        }

        public String getAppMetaJson() {
            JSONObject obj = new JSONObject();
            try {
                PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
                long vCode = (Build.VERSION.SDK_INT >= 28) ? pi.getLongVersionCode() : pi.versionCode;
                obj.put("versionName", pi.versionName != null ? pi.versionName : BUNDLED_WEB_VERSION);
                obj.put("versionCode", vCode);
            } catch (Exception e) {
                try {
                    obj.put("versionName", BUNDLED_WEB_VERSION);
                    obj.put("versionCode", 11);
                } catch (Exception ignored) {}
            }
            try {
                obj.put("webVersion", mActiveWebVersion);
                obj.put("webBuild", mActiveWebBuild);
                obj.put("bundledWebVersion", BUNDLED_WEB_VERSION);
                obj.put("bundledWebBuild", BUNDLED_WEB_BUILD);
                obj.put("otaActive", mOtaActive);
            } catch (Exception ignored) {}
            return obj.toString();
        }

        public void markWebBundleHealthy() {
            try {
                SharedPreferences prefs = getSharedPreferences(OTA_PREFS_NAME, MODE_PRIVATE);
                if (prefs.getInt("boot_fail_count", 0) != 0) {
                    prefs.edit().putInt("boot_fail_count", 0).apply();
                }
            } catch (Exception ignored) {}
        }

        public void checkAndInstallOtaUpdate(String manifestUrl) {
            final String targetUrl = (manifestUrl != null && !manifestUrl.trim().isEmpty())
                ? manifestUrl.trim()
                : OTA_DEFAULT_MANIFEST_URL;
            MainActivity.this.startOtaUpdate(targetUrl);
        }

        public void applyOtaAndReload() {
            runOnUiThread(() -> {
        if (mWebView != null) {
                    AppLogger.log("OTA", "Reloading WebView to apply instant OTA update v" + mActiveWebVersion + " (build " + mActiveWebBuild + ")");
                    mWebView.clearCache(false);
                    mWebView.loadUrl("https://streamsutra.app/index.html");
                }
            });
        }

        public void rollbackOtaUpdate() {
            MainActivity.this.clearOtaBundle("User/UI triggered rollback");
            runOnUiThread(() -> {
        if (mWebView != null) {
                    mWebView.clearCache(false);
                    mWebView.loadUrl("https://streamsutra.app/index.html");
                }
            });
        }

        public void downloadAndInstallApk(String apkUrl) {
            MainActivity.this.startApkDownloadAndInstall(apkUrl);
        }

        public void exitFullScreen() {
            MainActivity.this.exitFullScreen();
        }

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

        public void enterPiPMode() {
            runOnUiThread(() -> {
                AppLogger.log("Bridge", "enterPiPMode called");
                enterPiP();
            });
        }

        public boolean isLandscape() {
            int orientation = getRequestedOrientation();
            return (orientation == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                || orientation == ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
        }

        public void showToast(String message) {
            runOnUiThread(() -> {
                AppLogger.log("Bridge", "Toast: " + message);
                Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show();
            });
        }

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

        public void log(String level, String tag, String msg) {
            AppLogger.log(tag != null ? tag : "Web", msg != null ? msg : "");
        }

        public String getLogs() {
            return AppLogger.getRecentLogs(400);
        }

        public void clearLogs() {
            AppLogger.clearLogs();
        }

        /**
         * Direct native network fetcher bypassing WebView CORS and Mixed Content restrictions.
         * Enables updating channels from any local network IP (e.g. 10.x.x.x, 192.168.x.x, localhost).
         */
        public String fetchUrl(String urlStr) {
            return fetchUrlWithHeaders(urlStr, null, null);
        }

        public int getLastFetchHttpStatus() {
            return mLastFetchHttpStatus;
        }

        public String fetchUrlWithHeaders(String urlStr, String userAgent, String referer) {
            return fetchUrlWithRequestHeaders(urlStr, userAgent, referer, null);
        }

        public String fetchUrlWithRequestHeaders(String urlStr, String userAgent, String referer, String extraHeadersJson) {
            NativeFetchResult res = fetchUrlInternal(urlStr, userAgent, referer, extraHeadersJson, 9500);
            mLastFetchHttpStatus = res.status;
            return res.body;
        }

        public void fetchUrlAsync(final String reqId, final String urlStr, final String userAgent, final String referer, final String extraHeadersJson, final int timeoutMs) {
            mNativeHttpExecutor.execute(() -> {
                NativeFetchResult res = fetchUrlInternal(urlStr, userAgent, referer, extraHeadersJson, timeoutMs);
                dispatchAsyncBridgeResult(reqId, res.status, res.body);
            });
        }

        public String parseXmltvToJson(String urlStr, String filterJson) {
            return EpgParser.parseXmltvFeedStreaming(urlStr, filterJson, getDefaultHttpUserAgent());
        }

        public void parseXmltvToJsonAsync(final String reqId, final String urlStr, final String filterJson) {
            mNativeHttpExecutor.execute(() -> {
                String json = "";
                int status = 200;
                try {
                    json = EpgParser.parseXmltvFeedStreaming(urlStr, filterJson, getDefaultHttpUserAgent());
                    if (json == null || json.isEmpty()) status = -1;
                } catch (Exception e) {
                    status = -1;
                }
                dispatchAsyncBridgeResult(reqId, status, json != null ? json : "");
            });
        }

        public void vlcPlay(String streamUrl, String title, long startAtSec, String aspectMode) {
            String inferredProfile = (startAtSec > 0) ? "vod" : "fast-zap";
            vlcPlayWithProfile(streamUrl, title, startAtSec, aspectMode, inferredProfile);
        }

        public void vlcPlayWithProfile(String streamUrl, String title, long startAtSec, String aspectMode, String bufferProfile) {
            if (!isAllowedUrlWithSchemes(streamUrl, ALLOWED_VLC_STREAM_SCHEMES)) {
                AppLogger.log("Security", "Blocked vlcPlay with disallowed URL scheme: " + streamUrl);
                return;
            }
            final String profile = (bufferProfile != null && !bufferProfile.trim().isEmpty()) ? bufferProfile.trim() : ((startAtSec > 0) ? "vod" : "fast-zap");
            runOnUiThread(() -> startVlcPlayback(streamUrl.trim(), title, startAtSec, aspectMode, profile));
        }

        public void vlcStop() {
            runOnUiThread(() -> stopVlcPlayback(true));
        }

        public void setPlaybackKeepScreenOn(boolean active) {
            mJsPlaybackActive = active;
            if (active) {
                mJsMediaSessionLoaded = true;
                mPausedByAudioFocus = false;
                runOnUiThread(MainActivity.this::requestAppAudioFocus);
            } else {
                runOnUiThread(() -> {
                    if (mWebView != null) {
                        mWebView.evaluateJavascript(
                            "try { Boolean(((typeof currentChannel !== 'undefined' && currentChannel) || (typeof activeStreamSession !== 'undefined' && activeStreamSession)) && !(document.getElementById('playerStageHost') && document.getElementById('playerStageHost').classList.contains('is-dock-dismissed'))); } catch(e) { false; }",
                            val -> {
                                boolean stillLoaded = "true".equals(val) || "\"true\"".equals(val);
                                if (!mJsPlaybackActive) {
                                    mJsMediaSessionLoaded = stillLoaded;
                                }
                                if (!stillLoaded && !mVlcActive && !mIsInPiP) {
                                    abandonAppAudioFocus();
                                }
                            }
                        );
                    }
                });
            }
            setPlayerKeepScreenOn(active);
        }

        public void vlcSetVolume(int volume) {
            final int clamped = Math.max(0, Math.min(200, volume));
            mVlcVolume = clamped;
            final long seq = mVlcPlaySeq;
            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer player = mVlcPlayer;
                if (seq == mVlcPlaySeq && player != null && !player.isReleased()) {
                    try {
                        player.setVolume(mVlcMuted ? 0 : clamped);
                    } catch (Exception ignored) {}
                }
            });
        }

        public void vlcSetMute(boolean muted) {
            mVlcMuted = muted;
            final long seq = mVlcPlaySeq;
            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer player = mVlcPlayer;
                if (seq == mVlcPlaySeq && player != null && !player.isReleased()) {
                    try {
                        player.setVolume(muted ? 0 : mVlcVolume);
                    } catch (Exception ignored) {}
                }
            });
        }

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

        public boolean vlcSetAudioTrack(int trackId) {
            final long seq = mVlcPlaySeq;
            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer player = mVlcPlayer;
                if (seq == mVlcPlaySeq && mVlcActive && player != null && !player.isReleased()) {
                    try {
                        boolean res = player.setAudioTrack(trackId);
                        AppLogger.log("LibVLC", "Switched audio track to id=" + trackId + " (" + res + ")");
                        emitVlcTracksToJs(true);
                    } catch (Exception e) {
                        AppLogger.log("LibVLC", "setAudioTrack error: " + e.getMessage());
                    }
                }
            });
            return true;
        }

        public boolean vlcSetSubtitleTrack(int trackId) {
            final long seq = mVlcPlaySeq;
            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer player = mVlcPlayer;
                if (seq == mVlcPlaySeq && mVlcActive && player != null && !player.isReleased()) {
                    try {
                        if (trackId == -1 && player.getSpuTrack() == -1) {
                            emitVlcTracksToJs(true);
                            return;
                        }
                        boolean res = player.setSpuTrack(trackId);
                        if (res && mVlcSpuDelayMs != 0L) {
                            try { player.setSpuDelay(mVlcSpuDelayMs * 1000L); } catch (Exception ignored) {}
                        }
                        AppLogger.log("LibVLC", "Switched subtitle track to id=" + trackId + " (" + res + ")");
                        emitVlcTracksToJs(true);
                    } catch (Exception e) {
                        AppLogger.log("LibVLC", "setSpuTrack error: " + e.getMessage());
                    }
                }
            });
            return true;
        }

        public boolean vlcSetSubtitleDelayMs(long delayMs) {
            final long clamped = Math.max(-120000L, Math.min(120000L, delayMs));
            mVlcSpuDelayMs = clamped;
            final long seq = mVlcPlaySeq;
            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer player = mVlcPlayer;
                if (seq == mVlcPlaySeq && mVlcActive && player != null && !player.isReleased()) {
                    try {
                        player.setSpuDelay(clamped * 1000L);
                        AppLogger.log("LibVLC", "Applied subtitle sync offset: " + clamped + "ms");
                    } catch (Exception e) {
                        AppLogger.log("LibVLC", "setSpuDelay error: " + e.getMessage());
                    }
                }
            });
            return true;
        }

        public long vlcGetSubtitleDelayMs() {
            return mVlcSpuDelayMs;
        }

        public void vlcAddSubtitle(String subUrl, boolean select) {
            if (subUrl == null || subUrl.trim().isEmpty()) return;
            final String rawSubUrl = subUrl.trim();
            final String cleanSubUrl = HttpProxyHelper.stripInternalProxyParams(rawSubUrl);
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
                    conn = HttpProxyHelper.openProxiedConnection(cleanSubUrl, null, customUa, customRef, customHdrs, 0);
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

        public void vlcSetAspect(String aspect) {
            runOnUiThread(() -> {
                mVlcAspectMode = (aspect != null && !aspect.isEmpty()) ? aspect : "contain";
                applyVlcAspectLayout();
            });
        }

        public void vlcSetBounds(float normX, float normY, float normW, float normH, boolean visible) {
            runOnUiThread(() -> updateVlcContainerBounds(normX, normY, normW, normH, visible));
        }

        public String vlcGetTracksJson() {
            return mLastVlcTracksJson;
        }
    }

    private static final class NativeFetchResult {
        final int status;
        final String body;
        NativeFetchResult(int status, String body) {
            this.status = status;
            this.body = body != null ? body : "";
        }
    }

    private void dispatchAsyncBridgeResult(final String reqId, final int status, final String body) {
        if (mWebView == null || reqId == null) return;
        try {
            JSONObject payload = new JSONObject();
            payload.put("reqId", reqId);
            payload.put("status", status);
            payload.put("body", body != null ? body : "");
            final String jsArg = payload.toString()
                    .replace("\u2028", "\\u2028")
                    .replace("\u2029", "\\u2029");
            runOnUiThread(() -> {
                if (mWebView != null) {
                    mWebView.evaluateJavascript("if (window.__resolveNativeFetch) window.__resolveNativeFetch(" + jsArg + ");", null);
                }
            });
        } catch (Exception ignored) {}
    }

    private static void drainAndCloseStream(InputStream stream) {
        if (stream == null) return;
        try {
            byte[] buf = new byte[4096];
            int total = 0;
            int n;
            while (total < 65536 && (n = stream.read(buf)) != -1) {
                total += n;
            }
        } catch (Exception ignored) {
        } finally {
            try { stream.close(); } catch (Exception ignored) {}
        }
    }

    private NativeFetchResult fetchUrlInternal(String urlStr, String userAgent, String referer, String extraHeadersJson, int timeoutMs) {
        if (!isAllowedHttpUrl(urlStr)) {
            AppLogger.log("Security", "Blocked fetchUrlWithHeaders with disallowed scheme: " + urlStr);
            return new NativeFetchResult(-1, "");
        }
        if (!isSafeResolvedHttpDestination(urlStr, urlStr)) {
            AppLogger.log("Security", "Blocked fetchUrlWithHeaders SSRF/metadata destination: " + urlStr);
            return new NativeFetchResult(-1, "");
        }
        final String initialUrlStr = urlStr.trim();
        int clampedTimeout = (timeoutMs > 0) ? Math.max(2500, Math.min(18000, timeoutMs)) : 9500;
        int connectTimeout = Math.min(clampedTimeout, 7500);
        HttpURLConnection conn = null;
        try {
            AppLogger.log("Bridge", "Native fetchUrl starting for: " + urlStr);
            URL url = new URL(urlStr.trim());
            final String customHeadersOrigin = url.getProtocol() + "://" + url.getAuthority();
            org.json.JSONObject extraHdrs = null;
            if (extraHeadersJson != null && !extraHeadersJson.trim().isEmpty()) {
                try { extraHdrs = new org.json.JSONObject(extraHeadersJson); } catch (Exception ignored) {}
            }
            int code = -1;
            for (int redirects = 0; redirects < 6; redirects++) {
                boolean sameOrigin = (url.getProtocol() + "://" + url.getAuthority()).equalsIgnoreCase(customHeadersOrigin);
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(connectTimeout);
                conn.setReadTimeout(clampedTimeout);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("User-Agent", (userAgent != null && !userAgent.isEmpty()) ? userAgent : getDefaultHttpUserAgent());
                if (sameOrigin && referer != null && !referer.isEmpty()) {
                    conn.setRequestProperty("Referer", referer);
                }
                if (sameOrigin && extraHdrs != null) {
                    java.util.Iterator<String> keys = extraHdrs.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        String v = extraHdrs.optString(k, "");
                        if (k != null && !k.trim().isEmpty() && !v.isEmpty()) {
                            String cleanK = k.replaceAll("[\\r\\n:]", "").trim();
                            String cleanV = v.replaceAll("[\\r\\n]", "").trim();
                            if (!cleanK.isEmpty() && !cleanV.isEmpty()) {
                                conn.setRequestProperty(cleanK, cleanV);
                            }
                        }
                    }
                }
                conn.setRequestProperty("Accept", "*/*");
                conn.setRequestProperty("Accept-Encoding", "gzip");

                code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_PERM || code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    drainAndCloseStream(conn.getErrorStream());
                    conn.disconnect();
                    conn = null;
                    if (loc == null || loc.isEmpty()) break;
                    url = new URL(url, loc);
                    if (!isAllowedHttpUrl(url.toString()) || !isSafeResolvedHttpDestination(initialUrlStr, url.toString())) {
                        AppLogger.log("Security", "Blocked redirect to disallowed/SSRF URL: " + url);
                        return new NativeFetchResult(-1, "");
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
                StringBuilder sb = new StringBuilder();
                try (BufferedReader reader = new BufferedReader(new java.io.InputStreamReader(inStream, StandardCharsets.UTF_8))) {
                    char[] buffer = new char[8192];
                    int count;
                    while ((count = reader.read(buffer)) != -1) {
                        if (sb.length() + count > MAX_NATIVE_TEXT_RESPONSE_CHARS) {
                            AppLogger.log("Security", "Native fetch response exceeded text limit: " + urlStr);
                            return new NativeFetchResult(-2, "");
                        }
                        sb.append(buffer, 0, count);
                    }
                }
                conn.disconnect();
                conn = null;
                AppLogger.log("Bridge", "Native fetchUrl success (" + sb.length() + " chars) from: " + urlStr);
                return new NativeFetchResult(code, sb.toString());
            } else {
                if (conn != null) {
                    drainAndCloseStream(conn.getErrorStream());
                    conn.disconnect();
                    conn = null;
                }
                AppLogger.log("Bridge", "Native fetchUrl HTTP " + code + " from: " + urlStr);
                return new NativeFetchResult(code, "");
            }
        } catch (Exception e) {
            AppLogger.log("Bridge", "Native fetchUrl error: " + e.getMessage());
            return new NativeFetchResult(-1, "");
        } finally {
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
        }
    }

    private static String generateBridgeToken() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        StringBuilder sb = new StringBuilder(64);
        for (byte b : bytes) {
            sb.append(Character.forDigit((b >>> 4) & 0xF, 16));
            sb.append(Character.forDigit(b & 0xF, 16));
        }
        return sb.toString();
    }

    private boolean isValidBridgeToken(String token) {
        if (token == null || token.length() != mBridgeAuthToken.length()) {
            return false;
        }
        return MessageDigest.isEqual(
                mBridgeAuthToken.getBytes(StandardCharsets.UTF_8),
                token.getBytes(StandardCharsets.UTF_8)
        );
    }

    private void logUnauthorizedBridgeCall(String methodName) {
        long now = System.currentTimeMillis();
        if (now - mLastBridgeRejectLogMs >= 5000L) {
            mLastBridgeRejectLogMs = now;
            AppLogger.log("Security", "Rejected unauthorized native bridge call: " + methodName);
        }
    }

    private String buildAndroidBridgeBootstrapJs() {
        String qToken = JSONObject.quote(mBridgeAuthToken);
        return "(function(){"
                + "var n=window.__ssNative;"
                + "if(!n)return;"
                + "try{delete window.__ssNative;}catch(e){}"
                + "try{Object.defineProperty(window,'__ssNative',{value:undefined,configurable:false,writable:false,enumerable:false});}catch(e){}"
                + "var t=" + qToken + ";"
                + "var b=Object.freeze({"
                + "enterFullScreen:function(){return n.enterFullScreen(t);},"
                + "getAppMetaJson:function(){return n.getAppMetaJson(t);},"
                + "markWebBundleHealthy:function(){return n.markWebBundleHealthy(t);},"
                + "checkAndInstallOtaUpdate:function(a){return n.checkAndInstallOtaUpdate(t,a);},"
                + "applyOtaAndReload:function(){return n.applyOtaAndReload(t);},"
                + "rollbackOtaUpdate:function(){return n.rollbackOtaUpdate(t);},"
                + "downloadAndInstallApk:function(a){return n.downloadAndInstallApk(t,a);},"
                + "exitFullScreen:function(){return n.exitFullScreen(t);},"
                + "toggleFullScreen:function(){return n.toggleFullScreen(t);},"
                + "enterPiPMode:function(){return n.enterPiPMode(t);},"
                + "isLandscape:function(){return n.isLandscape(t);},"
                + "showToast:function(a){return n.showToast(t,a);},"
                + "openEmail:function(a,c){return n.openEmail(t,a,c);},"
                + "openUrl:function(a){return n.openUrl(t,a);},"
                + "openInFlud:function(a){return n.openInFlud(t,a);},"
                + "openInVlc:function(a,c){return n.openInVlc(t,a,c);},"
                + "openMagnet:function(a){return n.openMagnet(t,a);},"
                + "openExternalPlayer:function(a,c,d){return n.openExternalPlayer(t,a,c,d);},"
                + "isPackageInstalled:function(a){return n.isPackageInstalled(t,a);},"
                + "copyToClipboard:function(a,c){return n.copyToClipboard(t,a,c);},"
                + "log:function(a,c,d){return n.log(t,a,c,d);},"
                + "getLogs:function(){return n.getLogs(t);},"
                + "clearLogs:function(){return n.clearLogs(t);},"
                + "fetchUrl:function(a){return n.fetchUrl(t,a);},"
                + "getLastFetchHttpStatus:function(){return n.getLastFetchHttpStatus(t);},"
                + "fetchUrlWithHeaders:function(a,c,d){return n.fetchUrlWithHeaders(t,a,c,d);},"
                + "fetchUrlWithRequestHeaders:function(a,c,d,e){return n.fetchUrlWithRequestHeaders(t,a,c,d,e);},"
                + "fetchUrlAsync:function(a,c,d,e,f,g){return n.fetchUrlAsync(t,a,c,d,e,f,g);},"
                + "parseXmltvToJson:function(a,c){return n.parseXmltvToJson(t,a,c);},"
                + "parseXmltvToJsonAsync:function(a,c,d){return n.parseXmltvToJsonAsync(t,a,c,d);},"
                + "vlcPlay:function(a,c,d,e){return n.vlcPlay(t,a,c,d,e);},"
                + "vlcPlayWithProfile:function(a,c,d,e,f){return n.vlcPlayWithProfile(t,a,c,d,e,f);},"
                + "vlcStop:function(){return n.vlcStop(t);},"
                + "setPlaybackKeepScreenOn:function(a){return n.setPlaybackKeepScreenOn(t,a);},"
                + "vlcSetVolume:function(a){return n.vlcSetVolume(t,a);},"
                + "vlcSetMute:function(a){return n.vlcSetMute(t,a);},"
                + "vlcPause:function(a){return n.vlcPause(t,a);},"
                + "vlcSeekMs:function(a){return n.vlcSeekMs(t,a);},"
                + "vlcSetRate:function(a){return n.vlcSetRate(t,a);},"
                + "vlcSetAudioTrack:function(a){return n.vlcSetAudioTrack(t,a);},"
                + "vlcSetSubtitleTrack:function(a){return n.vlcSetSubtitleTrack(t,a);},"
                + "vlcSetSubtitleDelayMs:function(a){return n.vlcSetSubtitleDelayMs(t,a);},"
                + "vlcGetSubtitleDelayMs:function(){return n.vlcGetSubtitleDelayMs(t);},"
                + "vlcAddSubtitle:function(a,c){return n.vlcAddSubtitle(t,a,c);},"
                + "vlcLoadSubtitleContent:function(a,c,d){return n.vlcLoadSubtitleContent(t,a,c,d);},"
                + "vlcSetAspect:function(a){return n.vlcSetAspect(t,a);},"
                + "vlcSetBounds:function(a,c,d,e,f){return n.vlcSetBounds(t,a,c,d,e,f);},"
                + "vlcGetTracksJson:function(){return n.vlcGetTracksJson(t);}"
                + "});"
                + "Object.defineProperty(window,'AndroidBridge',{value:b,configurable:false,writable:false,enumerable:true});"
                + "})();";
    }

    private byte[] injectBridgeBootstrap(byte[] rawHtml) {
        String html = new String(rawHtml, StandardCharsets.UTF_8);
        String snippet = "<script>" + buildAndroidBridgeBootstrapJs() + "</script>";
        String lower = html.substring(0, Math.min(html.length(), 2048)).toLowerCase(Locale.US);
        int headIdx = lower.indexOf("<head>");
        String outHtml;
        if (headIdx >= 0) {
            int insertAt = headIdx + "<head>".length();
            outHtml = html.substring(0, insertAt) + "\n    " + snippet + html.substring(insertAt);
        } else {
            outHtml = snippet + "\n" + html;
        }
        return outHtml.getBytes(StandardCharsets.UTF_8);
    }

    /**
     * Token-authenticated WebView bridge facade. Chromium injects addJavascriptInterface objects into every
     * subframe too; gating every native entrypoint behind a per-launch 256-bit closure token bound only
     * inside the main-frame top document prevents cross-origin iframe embeds from calling native APIs.
     */
    private final class SecureNativeBridge {
        @JavascriptInterface public void enterFullScreen(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("enterFullScreen"); return; } mWebBridge.enterFullScreen(); }
        @JavascriptInterface public String getAppMetaJson(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("getAppMetaJson"); return "{}"; } return mWebBridge.getAppMetaJson(); }
        @JavascriptInterface public void markWebBundleHealthy(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("markWebBundleHealthy"); return; } mWebBridge.markWebBundleHealthy(); }
        @JavascriptInterface public void checkAndInstallOtaUpdate(String token, String manifestUrl) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("checkAndInstallOtaUpdate"); return; } mWebBridge.checkAndInstallOtaUpdate(manifestUrl); }
        @JavascriptInterface public void applyOtaAndReload(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("applyOtaAndReload"); return; } mWebBridge.applyOtaAndReload(); }
        @JavascriptInterface public void rollbackOtaUpdate(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("rollbackOtaUpdate"); return; } mWebBridge.rollbackOtaUpdate(); }
        @JavascriptInterface public void downloadAndInstallApk(String token, String apkUrl) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("downloadAndInstallApk"); return; } mWebBridge.downloadAndInstallApk(apkUrl); }
        @JavascriptInterface public void exitFullScreen(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("exitFullScreen"); return; } mWebBridge.exitFullScreen(); }
        @JavascriptInterface public void toggleFullScreen(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("toggleFullScreen"); return; } mWebBridge.toggleFullScreen(); }
        @JavascriptInterface public void enterPiPMode(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("enterPiPMode"); return; } mWebBridge.enterPiPMode(); }
        @JavascriptInterface public boolean isLandscape(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("isLandscape"); return false; } return mWebBridge.isLandscape(); }
        @JavascriptInterface public void showToast(String token, String message) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("showToast"); return; } mWebBridge.showToast(message); }
        @JavascriptInterface public void openEmail(String token, String subject, String body) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("openEmail"); return; } mWebBridge.openEmail(subject, body); }
        @JavascriptInterface public void openUrl(String token, String url) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("openUrl"); return; } mWebBridge.openUrl(url); }
        @JavascriptInterface public void openInFlud(String token, String magnetUrl) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("openInFlud"); return; } mWebBridge.openInFlud(magnetUrl); }
        @JavascriptInterface public void openInVlc(String token, String streamUrlOrMagnet, String title) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("openInVlc"); return; } mWebBridge.openInVlc(streamUrlOrMagnet, title); }
        @JavascriptInterface public void openMagnet(String token, String magnetUrl) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("openMagnet"); return; } mWebBridge.openMagnet(magnetUrl); }
        @JavascriptInterface public void openExternalPlayer(String token, String url, String mimeType, String title) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("openExternalPlayer"); return; } mWebBridge.openExternalPlayer(url, mimeType, title); }
        @JavascriptInterface public boolean isPackageInstalled(String token, String packageName) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("isPackageInstalled"); return false; } return mWebBridge.isPackageInstalled(packageName); }
        @JavascriptInterface public void copyToClipboard(String token, String text, String label) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("copyToClipboard"); return; } mWebBridge.copyToClipboard(text, label); }
        @JavascriptInterface public void log(String token, String level, String tag, String msg) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("log"); return; } mWebBridge.log(level, tag, msg); }
        @JavascriptInterface public String getLogs(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("getLogs"); return ""; } return mWebBridge.getLogs(); }
        @JavascriptInterface public void clearLogs(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("clearLogs"); return; } mWebBridge.clearLogs(); }
        @JavascriptInterface public String fetchUrl(String token, String urlStr) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("fetchUrl"); return ""; } return mWebBridge.fetchUrl(urlStr); }
        @JavascriptInterface public int getLastFetchHttpStatus(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("getLastFetchHttpStatus"); return 0; } return mWebBridge.getLastFetchHttpStatus(); }
        @JavascriptInterface public String fetchUrlWithHeaders(String token, String urlStr, String userAgent, String referer) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("fetchUrlWithHeaders"); return ""; } return mWebBridge.fetchUrlWithHeaders(urlStr, userAgent, referer); }
        @JavascriptInterface public String fetchUrlWithRequestHeaders(String token, String urlStr, String userAgent, String referer, String extraHeadersJson) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("fetchUrlWithRequestHeaders"); return ""; } return mWebBridge.fetchUrlWithRequestHeaders(urlStr, userAgent, referer, extraHeadersJson); }
        @JavascriptInterface public void fetchUrlAsync(String token, String reqId, String urlStr, String userAgent, String referer, String extraHeadersJson, int timeoutMs) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("fetchUrlAsync"); return; } mWebBridge.fetchUrlAsync(reqId, urlStr, userAgent, referer, extraHeadersJson, timeoutMs); }
        @JavascriptInterface public String parseXmltvToJson(String token, String urlStr, String filterJson) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("parseXmltvToJson"); return ""; } return mWebBridge.parseXmltvToJson(urlStr, filterJson); }
        @JavascriptInterface public void parseXmltvToJsonAsync(String token, String reqId, String urlStr, String filterJson) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("parseXmltvToJsonAsync"); return; } mWebBridge.parseXmltvToJsonAsync(reqId, urlStr, filterJson); }
        @JavascriptInterface public void vlcPlay(String token, String streamUrl, String title, long startAtSec, String aspectMode) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcPlay"); return; } mWebBridge.vlcPlay(streamUrl, title, startAtSec, aspectMode); }
        @JavascriptInterface public void vlcPlayWithProfile(String token, String streamUrl, String title, long startAtSec, String aspectMode, String bufferProfile) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcPlayWithProfile"); return; } mWebBridge.vlcPlayWithProfile(streamUrl, title, startAtSec, aspectMode, bufferProfile); }
        @JavascriptInterface public void vlcStop(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcStop"); return; } mWebBridge.vlcStop(); }
        @JavascriptInterface public void setPlaybackKeepScreenOn(String token, boolean active) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("setPlaybackKeepScreenOn"); return; } mWebBridge.setPlaybackKeepScreenOn(active); }
        @JavascriptInterface public void vlcSetVolume(String token, int volume) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcSetVolume"); return; } mWebBridge.vlcSetVolume(volume); }
        @JavascriptInterface public void vlcSetMute(String token, boolean muted) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcSetMute"); return; } mWebBridge.vlcSetMute(muted); }
        @JavascriptInterface public void vlcPause(String token, boolean pause) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcPause"); return; } mWebBridge.vlcPause(pause); }
        @JavascriptInterface public void vlcSeekMs(String token, long timeMs) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcSeekMs"); return; } mWebBridge.vlcSeekMs(timeMs); }
        @JavascriptInterface public void vlcSetRate(String token, float rate) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcSetRate"); return; } mWebBridge.vlcSetRate(rate); }
        @JavascriptInterface public boolean vlcSetAudioTrack(String token, int trackId) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcSetAudioTrack"); return false; } return mWebBridge.vlcSetAudioTrack(trackId); }
        @JavascriptInterface public boolean vlcSetSubtitleTrack(String token, int trackId) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcSetSubtitleTrack"); return false; } return mWebBridge.vlcSetSubtitleTrack(trackId); }
        @JavascriptInterface public boolean vlcSetSubtitleDelayMs(String token, long delayMs) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcSetSubtitleDelayMs"); return false; } return mWebBridge.vlcSetSubtitleDelayMs(delayMs); }
        @JavascriptInterface public long vlcGetSubtitleDelayMs(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcGetSubtitleDelayMs"); return 0L; } return mWebBridge.vlcGetSubtitleDelayMs(); }
        @JavascriptInterface public void vlcAddSubtitle(String token, String subUrl, boolean select) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcAddSubtitle"); return; } mWebBridge.vlcAddSubtitle(subUrl, select); }
        @JavascriptInterface public void vlcLoadSubtitleContent(String token, String content, String filename, boolean select) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcLoadSubtitleContent"); return; } mWebBridge.vlcLoadSubtitleContent(content, filename, select); }
        @JavascriptInterface public void vlcSetAspect(String token, String aspect) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcSetAspect"); return; } mWebBridge.vlcSetAspect(aspect); }
        @JavascriptInterface public void vlcSetBounds(String token, float normX, float normY, float normW, float normH, boolean visible) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcSetBounds"); return; } mWebBridge.vlcSetBounds(normX, normY, normW, normH, visible); }
        @JavascriptInterface public String vlcGetTracksJson(String token) { if (!isValidBridgeToken(token)) { logUnauthorizedBridgeCall("vlcGetTracksJson"); return "{}"; } return mWebBridge.vlcGetTracksJson(); }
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

    private static String normalizeHostLiteral(String rawHost) {
        if (rawHost == null) return "";
        String h = rawHost.trim().toLowerCase(Locale.US);
        if (h.startsWith("[") && h.endsWith("]") && h.length() >= 2) {
            h = h.substring(1, h.length() - 1);
        }
        int zoneIdx = h.indexOf('%');
        if (zoneIdx >= 0) h = h.substring(0, zoneIdx);
        return h;
    }

    private static boolean isBlockedMetadataHostLiteral(String host) {
        String h = normalizeHostLiteral(host);
        if (h.isEmpty()) return true;
        return "169.254.169.254".equals(h)
            || h.startsWith("169.254.")
            || "fd00:ec2::254".equals(h)
            || "metadata.google.internal".equals(h)
            || "metadata.goog".equals(h)
            || "metadata.azure.internal".equals(h);
    }

    private static boolean isLoopbackHostOrLiteral(String host) {
        String h = normalizeHostLiteral(host);
        if ("localhost".equals(h) || "127.0.0.1".equals(h) || "::1".equals(h)) return true;
        try {
            java.net.InetAddress[] addrs = java.net.InetAddress.getAllByName(h);
            for (java.net.InetAddress addr : addrs) {
                if (addr.isLoopbackAddress()) return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    /**
     * Validates DNS-resolved IP addresses to block cloud metadata / link-local endpoints (169.254/16, fe80::/10)
     * and prevents external URLs from redirecting onto loopback (127.0.0.1 / ::1), while preserving
     * user-approved BYOC LAN access (192.168/16, 10/8) and direct local endpoints (e.g. TorrServe).
     */
    static boolean isSafeResolvedHttpDestination(String initialUrl, String targetUrl) {
        if (!isAllowedHttpUrl(targetUrl)) return false;
        try {
            String targetHost = normalizeHostLiteral(Uri.parse(targetUrl.trim()).getHost());
            if (isBlockedMetadataHostLiteral(targetHost)) return false;
            boolean initialLoopback = false;
            if (initialUrl != null && !initialUrl.trim().isEmpty()) {
                String initHost = normalizeHostLiteral(Uri.parse(initialUrl.trim()).getHost());
                initialLoopback = isLoopbackHostOrLiteral(initHost);
            }
            java.net.InetAddress[] resolved = java.net.InetAddress.getAllByName(targetHost);
            if (resolved == null || resolved.length == 0) return false;
            for (java.net.InetAddress addr : resolved) {
                if (addr.isLinkLocalAddress() || addr.isAnyLocalAddress() || addr.isMulticastAddress()) {
                    return false;
                }
                if (!initialLoopback && addr.isLoopbackAddress()) {
                    return false;
                }
            }
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    static boolean isAllowedHttpUrl(String rawUrl) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty()) return false;
        try {
            Uri uri = Uri.parse(trimmed);
            String scheme = uri.getScheme();
            if (scheme == null) return false;
            String lower = scheme.toLowerCase(Locale.US);
            String host = uri.getHost();
            return ("http".equals(lower) || "https".equals(lower))
                && host != null
                && !host.trim().isEmpty()
                && !isBlockedMetadataHostLiteral(host);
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

    private static boolean isVodBufferProfile(String profile) {
        return "vod".equals(profile) || "vod-shield".equals(profile);
    }

    private final Runnable mPtsWatchdogRunnable = new Runnable() {
        @Override
        public void run() {
            if (!mVlcActive || !mVlcIsPlaying || mVlcPlayer == null || mVlcPlayer.isReleased()) {
                return;
            }
            long now = System.currentTimeMillis();
            long stallTimeoutMs = "vod-shield".equals(mLastVlcBufferProfile)
                ? 26000L
                : ((mLastVlcIsSeekable || isVodBufferProfile(mLastVlcBufferProfile))
                    ? PTS_STALL_TIMEOUT_VOD_MS
                    : PTS_STALL_TIMEOUT_MS);
            if (mLastPtsWallMs > 0 && (now - mLastPtsWallMs) > stallTimeoutMs) {
                long stalledMs = now - mLastPtsWallMs;
                mLastPtsWallMs = now;
                if (mPtsWatchdogRetries < 3) {
                    mPtsWatchdogRetries++;
                    if ("vod".equals(mLastVlcBufferProfile)) {
                        mLastVlcBufferProfile = "vod-shield";
                    } else if ("fast-zap".equals(mLastVlcBufferProfile)) {
                        mLastVlcBufferProfile = "jitter-shield";
                    }
                    AppLogger.log("LibVLC-Watchdog", "PTS stalled for " + stalledMs + "ms (retry " + mPtsWatchdogRetries + "/3, profile=" + mLastVlcBufferProfile + "), triggering clean auto-reconnect");
                    long resumeSec = (mLastVlcIsSeekable && mLastPtsMs > 10000) ? (mLastPtsMs / 1000) : mLastVlcStartSec;
                    startVlcPlaybackInternal(mLastVlcRawUrl, mLastVlcTitle, resumeSec, mVlcAspectMode, mVlcRetriedNoRef, mLastVlcBufferProfile);
                    return;
                } else {
                    AppLogger.log("LibVLC-Watchdog", "PTS remained stalled after 3 auto-reconnects");
                    stopPtsWatchdog();
                    mVlcIsPlaying = false;
                    mVodRangeProxy.closeActiveSession();
                    mVlcEngineExecutor.execute(() -> {
                        final MediaPlayer p = mVlcPlayer;
                        if (p != null && !p.isReleased()) {
                            try { p.stop(); } catch (Exception ignored) {}
                        }
                    });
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
                if ("vod".equals(mLastVlcBufferProfile)) {
                    mLastVlcBufferProfile = "vod-shield";
                } else if ("fast-zap".equals(mLastVlcBufferProfile)) {
                    mLastVlcBufferProfile = "jitter-shield";
                }
                AppLogger.log("LibVLC-Watchdog", "Initial Opening timeout (profile=" + mLastVlcBufferProfile + "), retrying");
                long resumeSec = isVodBufferProfile(mLastVlcBufferProfile) ? mLastVlcStartSec : 0;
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
        long timeoutMs = isVodBufferProfile(mLastVlcBufferProfile) ? OPENING_TIMEOUT_VOD_MS : OPENING_TIMEOUT_MS;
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
        synchronized (mVlcStallTimestamps) {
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
    }

    private void recreateVlcTextureView() {
        if (mVlcContainer == null) return;
        TextureView oldTex = mVlcTextureView;
        TextureView freshTex = new TextureView(this);
        freshTex.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER
        ));
        freshTex.setKeepScreenOn(mVlcActive);
        freshTex.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            int w = right - left;
            int h = bottom - top;
            if (w > 0 && h > 0 && (w != (oldRight - oldLeft) || h != (oldBottom - oldTop))) {
                applyVlcAspectLayout();
            }
        });
        mVlcTextureView = freshTex;
        if (oldTex != null && oldTex.getParent() == mVlcContainer) {
            mVlcContainer.removeView(oldTex);
        }
        mVlcContainer.addView(freshTex, 0);
    }

    private void detachingDisposeCurrentPlayer() {
        final MediaPlayer stalePlayer = mVlcPlayer;
        mVlcPlayer = null;
        if (stalePlayer == null) return;
        try {
            stalePlayer.setEventListener(null);
        } catch (Exception ignored) {}
        recreateVlcTextureView();
        mVlcDisposeExecutor.execute(() -> {
            try {
                if (!stalePlayer.isReleased()) {
                    try { stalePlayer.stop(); } catch (Exception ignored) {}
                    try {
                        IVLCVout vout = stalePlayer.getVLCVout();
                        if (vout != null && vout.areViewsAttached()) {
                            vout.detachViews();
                        }
                    } catch (Exception ignored) {}
                    try { stalePlayer.release(); } catch (Exception ignored) {}
                }
            } catch (Exception ignored) {}
        });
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
            final MediaPlayer player = new MediaPlayer(mLibVlc);
            mVlcPlayer = player;
            player.setEventListener(event -> {
                if (player != mVlcPlayer || player.isReleased()) return;
                switch (event.type) {
                    case MediaPlayer.Event.Opening:
                        startOpeningWatchdog();
                        emitVlcJsEvent("opening", 0, 0, false);
                        break;
                    case MediaPlayer.Event.Buffering:
                        float bufPct = event.getBuffering();
                        if (bufPct >= 0f && Math.abs(bufPct - mLastBufferingPct) >= 0.25f) {
                            mLastBufferingPct = bufPct;
                            // Reset PTS stall clock while network buffering makes active progress
                            mLastPtsWallMs = System.currentTimeMillis();
                        }
                        if (mVlcIsPlaying && mLastPtsMs > 0 && bufPct < 100f && !isVodBufferProfile(mLastVlcBufferProfile)) {
                            recordVlcStallAndMaybeEscalate();
                        }
                        emitVlcJsEvent("buffering", Math.round(bufPct), player.getLength(), !player.isPlaying());
                        break;
                    case MediaPlayer.Event.Playing:
                        mVlcIsPlaying = true;
                        mOpeningWatchdogRetries = 0;
                        mPausedByAudioFocus = false;
                        mLastBufferingPct = -1f;
                        stopOpeningWatchdog();
                        long totalLen = player.getLength();
                        mLastVlcIsSeekable = player.isSeekable() || totalLen > 0;
                        mLastPtsMs = player.getTime();
                        mLastPtsWallMs = System.currentTimeMillis();
                        mPlaybackStableSinceMs = mLastPtsWallMs;
                        final int targetVol = mVlcMuted ? 0 : (mDuckedByAudioFocus ? Math.max(10, Math.round(mVlcVolume * 0.25f)) : mVlcVolume);
                        try {
                            player.setVolume(targetVol);
                        } catch (Exception ignored) {}
                        runOnUiThread(this::requestAppAudioFocus);
                        setPlayerKeepScreenOn(true);
                        startPtsWatchdog();
                        if (mPendingStartSeekMs > 20000L && mLastVlcIsSeekable
                                && (totalLen <= 0 || mPendingStartSeekMs < totalLen - 3000L)
                                && (mLastPtsMs < 0 || mLastPtsMs < mPendingStartSeekMs - 12000L)
                                && !mAppliedStartSeekForSeq) {
                            mAppliedStartSeekForSeq = true;
                            final long targetSeekMs = mPendingStartSeekMs;
                            final long playSeqSnapshot = mVlcPlaySeq;
                            mVlcEngineExecutor.execute(() -> {
                                final MediaPlayer p = mVlcPlayer;
                                if (playSeqSnapshot == mVlcPlaySeq && mVlcActive && p != null && !p.isReleased()) {
                                    try {
                                        mLastPtsWallMs = System.currentTimeMillis();
                                        p.setTime(targetSeekMs);
                                        AppLogger.log("LibVLC", "Applied fallback start seek to " + (targetSeekMs / 1000L) + "s");
                                    } catch (Exception ignored) {}
                                }
                            });
                        }
                        emitVlcJsEvent("playing", mLastPtsMs, totalLen, false);
                        emitVlcTracksToJs(true);
                        emitVlcChaptersToJs(mVlcPlaySeq, totalLen);
                        runOnUiThread(this::applyVlcAspectLayout);
                        break;
                    case MediaPlayer.Event.Paused:
                        mVlcIsPlaying = false;
                        stopOpeningWatchdog();
                        stopPtsWatchdog();
                        setPlayerKeepScreenOn(false);
                        emitVlcJsEvent("paused", player.getTime(), player.getLength(), true);
                        break;
                    case MediaPlayer.Event.EndReached:
                    case MediaPlayer.Event.Stopped:
                        mVlcIsPlaying = false;
                        stopOpeningWatchdog();
                        stopPtsWatchdog();
                        setPlayerKeepScreenOn(false);
                        emitVlcJsEvent(event.type == MediaPlayer.Event.EndReached ? "ended" : "stopped", player.getTime(), player.getLength(), true);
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
                        if (curPts <= 0) curPts = player.getTime();
                        long totalLenTc = player.getLength();
                        if (totalLenTc > 0) mLastVlcIsSeekable = true;
                        long nowTc = System.currentTimeMillis();
                        if (curPts != mLastPtsMs && curPts >= 0) {
                            mLastPtsMs = curPts;
                            mLastPtsWallMs = nowTc;
                            if (curPts > 10000L) {
                                mLastVlcStartSec = curPts / 1000L;
                            }
                            if (mPlaybackStableSinceMs > 0L && (nowTc - mPlaybackStableSinceMs) >= 8000L) {
                                mPtsWatchdogRetries = 0;
                            }
                        }
                        if (mPendingStartSeekMs > 2000L) {
                            maybeRetryPendingStartSeek(curPts, totalLenTc);
                        }
                        long nowT = System.currentTimeMillis();
                        if (mChaptersEmittedForSeq != mVlcPlaySeq) {
                            emitVlcChaptersToJs(mVlcPlaySeq, totalLenTc);
                        }
                        if (nowT - mVlcLastProgressEmitMs >= 250) {
                            mVlcLastProgressEmitMs = nowT;
                            emitVlcJsEvent("progress", curPts, totalLenTc, !player.isPlaying());
                        }
                        break;
                    case MediaPlayer.Event.LengthChanged:
                        long lenChangedMs = player.getLength();
                        long curPtsLen = player.getTime();
                        if (lenChangedMs > 0) mLastVlcIsSeekable = true;
                        if (mChaptersEmittedForSeq != mVlcPlaySeq) {
                            emitVlcChaptersToJs(mVlcPlaySeq, lenChangedMs);
                        }
                        if (mPendingStartSeekMs > 2000L) {
                            maybeRetryPendingStartSeek(curPtsLen, lenChangedMs);
                        }
                        mVlcLastProgressEmitMs = System.currentTimeMillis();
                        emitVlcJsEvent("progress", curPtsLen, lenChangedMs, !player.isPlaying());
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
            mVlcTextureView.setTransform(null);
            vout.setVideoView(mVlcTextureView);
            int w = mVlcTextureView.getWidth() > 0 ? mVlcTextureView.getWidth() : (mVlcContainer != null ? mVlcContainer.getWidth() : 0);
            int h = mVlcTextureView.getHeight() > 0 ? mVlcTextureView.getHeight() : (mVlcContainer != null ? mVlcContainer.getHeight() : 0);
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
        if (!isAllowedHttpUrl(urlStr) || mNetStatsExecutor.isShutdown()) return;
        mNetStatsExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(urlStr).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Range", "bytes=0-0");
                conn.setRequestProperty("User-Agent", getDefaultHttpUserAgent());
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
        });
    }

    private final Runnable mNetStatsRunnable = new Runnable() {
        @Override
        public void run() {
            if (!mVlcActive || mVlcPlayer == null) return;
            final long seqSnapshot = mVlcPlaySeq;
            mNetStatsExecutor.execute(() -> {
                if (!mVlcActive || seqSnapshot != mVlcPlaySeq) return;
                IMedia.Stats stats = null;
                synchronized (mVlcMediaLock) {
                    if (seqSnapshot == mVlcPlaySeq && mCurrentVlcMedia != null && !mCurrentVlcMedia.isReleased()) {
                        try {
                            stats = mCurrentVlcMedia.getStats();
                        } catch (Exception ignored) {}
                    }
                }
                if (stats == null || !mVlcActive || seqSnapshot != mVlcPlaySeq) return;
                long nowMs = System.currentTimeMillis();
                long vlcRead = stats.readBytes & 0xFFFFFFFFL;
                VodRangeProxy.Session proxySess = mVodRangeProxy.getActiveSession();
                long unsignedRead = (proxySess != null && !proxySess.closed && proxySess.playSeq == seqSnapshot)
                    ? Math.max(proxySess.upstreamBytesRead.get(), vlcRead)
                    : vlcRead;
                double rollingBps = 0d;
                if (mStatsRingCount > 0) {
                    int oldestSlot = (mStatsRingCount < mStatsRingTimes.length) ? 0 : mStatsRingIdx;
                    long oldestTime = mStatsRingTimes[oldestSlot];
                    long oldestBytes = mStatsRingBytes[oldestSlot];
                    long spanMs = nowMs - oldestTime;
                    if (spanMs > 200L && unsignedRead >= oldestBytes) {
                        rollingBps = ((unsignedRead - oldestBytes) * 1000.0) / (double) spanMs;
                    } else if (mPrevStatsWallMs > 0L && nowMs > mPrevStatsWallMs && unsignedRead >= mPrevStatsReadBytes) {
                        rollingBps = ((unsignedRead - mPrevStatsReadBytes) * 1000.0) / (double) (nowMs - mPrevStatsWallMs);
                    }
                }
                mStatsRingTimes[mStatsRingIdx] = nowMs;
                mStatsRingBytes[mStatsRingIdx] = unsignedRead;
                mStatsRingIdx = (mStatsRingIdx + 1) % mStatsRingTimes.length;
                if (mStatsRingCount < mStatsRingTimes.length) mStatsRingCount++;
                mSmoothedBps = rollingBps;
                mPrevStatsReadBytes = unsignedRead;
                mPrevStatsWallMs = nowMs;

                long totalBytes = mVlcTotalBytes;
                double downloadedPct = -1.0;
                if (totalBytes > 0L) {
                    downloadedPct = Math.min(100.0, Math.max(0.0, (unsignedRead * 100.0) / (double) totalBytes));
                }
                double bufPct = mLastBufferingPct >= 0f ? Math.min(100.0, Math.max(0.0, (double) mLastBufferingPct)) : -1.0;
                long bpsRounded = Math.max(0L, Math.round(mSmoothedBps));

                try {
                    JSONObject payload = new JSONObject();
                    payload.put("bytesPerSec", bpsRounded);
                    payload.put("downloadedBytes", unsignedRead);
                    payload.put("totalBytes", totalBytes);
                    payload.put("downloadedPct", downloadedPct);
                    payload.put("bufferPct", bufPct);
                    payload.put("reconnecting", mPtsWatchdogRetries > 0 || mOpeningWatchdogRetries > 0);
                    payload.put("buffering", !mVlcIsPlaying || (mLastBufferingPct >= 0f && mLastBufferingPct < 100f));
                    payload.put("engine", "libvlc");
                    final String json = payload.toString();
                    runOnUiThread(() -> {
                        if (mWebView != null && mVlcActive && seqSnapshot == mVlcPlaySeq) {
                            mWebView.evaluateJavascript("if (window.onStreamNetworkStats) window.onStreamNetworkStats(" + json + ");", null);
                        }
                    });
                } catch (Exception ignored) {}
            });
            mWatchdogHandler.postDelayed(this, 1000L);
        }
    };

    private void startNetStatsTicker() {
        mWatchdogHandler.removeCallbacks(mNetStatsRunnable);
        mWatchdogHandler.postDelayed(mNetStatsRunnable, 1000L);
    }

    private void stopNetStatsTicker() {
        mWatchdogHandler.removeCallbacks(mNetStatsRunnable);
    }

    private void probeVlcContentLengthAsync(final long playSeq, final String cleanUrl, final String userAgent, final String referer) {
        probeVlcContentLengthAsync(playSeq, cleanUrl, userAgent, referer, null);
    }

    private void probeVlcContentLengthAsync(final long playSeq, final String cleanUrl, final String userAgent, final String referer, final String extraHeadersJson) {
        if (cleanUrl == null || (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://"))) return;
        String lower = cleanUrl.toLowerCase(Locale.US);
        if (lower.contains(".m3u8") || lower.contains(".mpd")) return;
        final String initialOrigin = VodRangeProxy.extractOriginKey(cleanUrl);
        final Map<String, String> extraHeaders = VodRangeProxy.parseSanitizedExtraHeaders(extraHeadersJson);
        mNetStatsExecutor.execute(() -> {
            if (playSeq != mVlcPlaySeq || !mVlcActive) return;
            HttpURLConnection conn = null;
            try {
                String cur = cleanUrl;
                for (int hop = 0; hop < 4; hop++) {
                    if (playSeq != mVlcPlaySeq || !mVlcActive) return;
                    String curOrigin = VodRangeProxy.extractOriginKey(cur);
                    boolean sameOrigin = (initialOrigin != null && initialOrigin.equals(curOrigin));
                    boolean presigned = VodRangeProxy.isPresignedStorageUrl(cur);
                    conn = (HttpURLConnection) new URL(cur).openConnection();
                    conn.setRequestMethod("GET");
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(6000);
                    conn.setReadTimeout(6000);
                    conn.setRequestProperty("Range", "bytes=0-0");
                    String effectiveUa = (userAgent != null && !userAgent.isEmpty()) ? userAgent : extraHeaders.get("User-Agent");
                    if (effectiveUa != null && !effectiveUa.isEmpty()) {
                        conn.setRequestProperty("User-Agent", effectiveUa);
                    }
                    if (sameOrigin) {
                        for (Map.Entry<String, String> entry : extraHeaders.entrySet()) {
                            String k = entry.getKey();
                            if ("User-Agent".equalsIgnoreCase(k)) continue;
                            if ("Referer".equalsIgnoreCase(k) && presigned) continue;
                            conn.setRequestProperty(k, entry.getValue());
                        }
                        if (referer != null && !referer.isEmpty() && !presigned) {
                            conn.setRequestProperty("Referer", referer);
                        }
                    }
                    int code = conn.getResponseCode();
                    if (code >= 300 && code < 400) {
                        String loc = conn.getHeaderField("Location");
                        drainAndCloseStream(conn.getErrorStream());
                        conn.disconnect();
                        conn = null;
                        if (loc == null || loc.isEmpty()) return;
                        cur = new URL(new URL(cur), loc).toString();
                        if (!isAllowedHttpUrl(cur)) {
                            AppLogger.log("Security", "Blocked VLC length probe redirect to disallowed URL: " + cur);
                            return;
                        }
                        continue;
                    }
                    long total = -1L;
                    String contentRange = conn.getHeaderField("Content-Range");
                    if (contentRange != null) {
                        int slashIdx = contentRange.lastIndexOf('/');
                        if (slashIdx >= 0 && slashIdx + 1 < contentRange.length()) {
                            String totalStr = contentRange.substring(slashIdx + 1).trim();
                            if (!"*".equals(totalStr)) {
                                try { total = Long.parseLong(totalStr); } catch (Exception ignored) {}
                            }
                        }
                    }
                    if (total <= 0L && code == 200) {
                        long len = HttpProxyHelper.getContentLengthSafe(conn);
                        if (len > 4096L) total = len;
                    } else if (code < 200 || code >= 400) {
                        drainAndCloseStream(conn.getErrorStream());
                    }
                    if (total > 0L && playSeq == mVlcPlaySeq && mVlcActive) {
                        mVlcTotalBytes = total;
                    }
                    return;
                }
            } catch (Exception ignored) {
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
            }
        });
    }

    private void startVlcPlayback(String rawUrl, String title, long startAtSec, String aspectMode, String bufferProfile) {
        mVlcRetriedNoRef = false;
        mPtsWatchdogRetries = 0;
        mOpeningWatchdogRetries = 0;
        mLastStallRecordedMs = 0;
        mLastVlcIsSeekable = false;
        synchronized (mVlcStallTimestamps) {
            mVlcStallTimestamps.clear();
        }
        startVlcPlaybackInternal(rawUrl, title, startAtSec, aspectMode, false, bufferProfile);
    }

    private void startVlcPlaybackInternal(String rawUrl, String title, long startAtSec, String aspectMode, boolean skipReferer, String bufferProfile) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return;
        final long playSeq = ++mVlcPlaySeq;
        mSubtitleLoadSeq++;
        try {
            // Detach any prior player onto mVlcDisposeExecutor so a stalled HTTP/HLS socket in stop() never blocks UI or mVlcEngineExecutor
            if (mVlcPlayer != null) {
                detachingDisposeCurrentPlayer();
            }
            ensureVlcPlayer();
            stopPtsWatchdog();
            stopOpeningWatchdog();
            mVlcActive = true;
            mVlcIsPlaying = false;
            mVlcSpuDelayMs = 0L;
            mPendingStartSeekMs = (startAtSec > 2) ? (startAtSec * 1000L) : 0L;
            mAppliedStartSeekForSeq = false;
            mSeekVerifyRetriesForSeq = 0;
            mChaptersEmittedForSeq = -1;
            mChapterPollRetriesForSeq = 0;
            mLastPtsMs = -1;
            mLastPtsWallMs = 0;
            mPlaybackStableSinceMs = 0;
            mLastBufferingPct = -1f;
            mVlcTotalBytes = -1L;
            mPrevStatsReadBytes = 0L;
            mPrevStatsWallMs = System.currentTimeMillis();
            mSmoothedBps = 0d;
            mStatsRingIdx = 0;
            mStatsRingCount = 0;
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
            final String cleanUrl = HttpProxyHelper.stripInternalProxyParams(rawUrl);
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
            final boolean isPresignedCloudStorage = cleanUrl.contains("X-Amz-Signature=") || cleanUrl.contains("r2.cloudflarestorage.com");
            final String finalRef = isPresignedCloudStorage ? null : customRef;
            String sanitizedCustomHdrs = customHdrs;
            if ((skipReferer || isPresignedCloudStorage) && customHdrs != null && !customHdrs.isEmpty()) {
                try {
                    JSONObject hdrStrip = new JSONObject(customHdrs);
                    hdrStrip.remove("Referer");
                    hdrStrip.remove("referer");
                    sanitizedCustomHdrs = hdrStrip.toString();
                } catch (Exception ignored) {}
            }
            final String finalCustomHdrs = sanitizedCustomHdrs;
            final String safeTitle = mLastVlcTitle;

            mVlcVideoW = 0;
            mVlcVideoH = 0;
            mVlcSarNum = 1;
            mVlcSarDen = 1;
            mVodRangeProxy.closeActiveSession();
            requestAppAudioFocus();
            startOpeningWatchdog();
            startNetStatsTicker();

            final MediaPlayer targetPlayer = mVlcPlayer;
            mVlcEngineExecutor.execute(() -> {
                final LibVLC libVlc = mLibVlc;
                if (playSeq != mVlcPlaySeq || !mVlcActive || targetPlayer == null || targetPlayer != mVlcPlayer || targetPlayer.isReleased() || libVlc == null) {
                    return;
                }
                try {
                    // Blocking native stop() of any previous session already offloaded to mVlcDisposeExecutor
                    try {
                        targetPlayer.setAspectRatio(null);
                        targetPlayer.setScale(0f);
                    } catch (Exception ignored) {}
                    if (playSeq != mVlcPlaySeq || !mVlcActive || targetPlayer != mVlcPlayer || targetPlayer.isReleased()) {
                        return;
                    }
                    String playbackUri = cleanUrl;
                    String cleanLower = cleanUrl.toLowerCase(Locale.US);
                    boolean isHttpVod = isVodBufferProfile(effectiveProfile)
                        && (cleanLower.startsWith("http://") || cleanLower.startsWith("https://"))
                        && !cleanLower.contains(".m3u8")
                        && !cleanLower.contains(".mpd");
                    if (isHttpVod) {
                        VodRangeProxy.ProbeResult probe = VodRangeProxy.probeRangeSupport(cleanUrl, finalUa, finalRef, finalCustomHdrs);
                        if (playSeq != mVlcPlaySeq || !mVlcActive) return;
                        if (probe.totalBytes > 0L) {
                            mVlcTotalBytes = probe.totalBytes;
                        }
                        if (probe.supportsRanges && mVodRangeProxy.ensureStarted()) {
                            mVodRangeProxy.openSession(playSeq, cleanUrl, probe.resolvedUrl, finalUa, finalRef, finalCustomHdrs, probe.totalBytes);
                            playbackUri = mVodRangeProxy.buildLocalStreamUrl(playSeq);
                            AppLogger.log("VodProxy", "Chunked 4 MiB range proxy active (size=" + probe.totalBytes + " bytes)");
                        } else if (probe.resolvedUrl != null && !probe.resolvedUrl.isEmpty()) {
                            playbackUri = probe.resolvedUrl;
                        }
                    } else if (!"vod".equals(effectiveProfile) && !"vod-shield".equals(effectiveProfile)) {
                        probeVlcContentLengthAsync(playSeq, cleanUrl, finalUa, finalRef, finalCustomHdrs);
                    }
                    Media media;
                    synchronized (mVlcMediaLock) {
                        if (mCurrentVlcMedia != null) {
                            try { mCurrentVlcMedia.release(); } catch (Exception ignored) {}
                            mCurrentVlcMedia = null;
                        }
                        if (playSeq != mVlcPlaySeq || !mVlcActive) return;
                        media = new Media(libVlc, Uri.parse(playbackUri));
                        media.setHWDecoderEnabled(true, false);
                        if ("vod-shield".equals(effectiveProfile)) {
                            if (isHttpVod) {
                                media.addOption(":network-caching=12000");
                                media.addOption(":file-caching=3500");
                                media.addOption(":prefetch-buffer-size=65536");
                                media.addOption(":prefetch-read-size=1048576");
                                media.addOption(":prefetch-seek-threshold=2097152");
                            } else {
                                media.addOption(":network-caching=5000");
                                media.addOption(":live-caching=3500");
                                media.addOption(":file-caching=2500");
                            }
                        } else if ("vod".equals(effectiveProfile)) {
                            media.addOption(":network-caching=6000");
                            media.addOption(":file-caching=2500");
                            if (isHttpVod) {
                                media.addOption(":prefetch-buffer-size=49152");
                                media.addOption(":prefetch-read-size=524288");
                                media.addOption(":prefetch-seek-threshold=1048576");
                            } else {
                                media.addOption(":live-caching=2500");
                            }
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
                        if (startAtSec > 2) {
                            media.addOption(":start-time=" + startAtSec);
                        }
                        mCurrentVlcMedia = media;
                    }
                    if (playSeq != mVlcPlaySeq || !mVlcActive || targetPlayer != mVlcPlayer || targetPlayer.isReleased()) return;
                    targetPlayer.setMedia(media);
                    try {
                        targetPlayer.setVolume(mVlcMuted ? 0 : mVlcVolume);
                    } catch (Exception ignored) {}
                    if (playSeq != mVlcPlaySeq || !mVlcActive || targetPlayer != mVlcPlayer || targetPlayer.isReleased()) return;
                    targetPlayer.play();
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
        mPendingStartSeekMs = 0;
        mAppliedStartSeekForSeq = false;
        mSeekVerifyRetriesForSeq = 0;
        mChaptersEmittedForSeq = -1;
        mChapterPollRetriesForSeq = 0;
        mVlcResumeOnForeground = false;
        mVlcRetriedNoRef = false;
        mPtsWatchdogRetries = 0;
        mOpeningWatchdogRetries = 0;
        mLastStallRecordedMs = 0;
        synchronized (mVlcStallTimestamps) {
            mVlcStallTimestamps.clear();
        }
        mLastVlcIsSeekable = false;
        mLastPtsMs = -1;
        mLastPtsWallMs = 0;
        mLastBufferingPct = -1f;
        mVlcTotalBytes = -1L;
        mPrevStatsReadBytes = 0L;
        mPrevStatsWallMs = 0L;
        mSmoothedBps = 0d;
        mStatsRingIdx = 0;
        mStatsRingCount = 0;
        mVodRangeProxy.closeActiveSession();
        stopNetStatsTicker();
        stopOpeningWatchdog();
        stopPtsWatchdog();
        setPlayerKeepScreenOn(false);
        if (!mJsPlaybackActive && !mJsMediaSessionLoaded && !mIsInPiP) {
            abandonAppAudioFocus();
        }
        if (mVlcContainer != null) {
            mVlcContainer.setVisibility(View.GONE);
        }
        if (restoreOpaqueWebView && mWebView != null) {
            mWebView.setVisibility(View.VISIBLE);
            mWebView.setBackgroundColor(Color.parseColor("#0A0B10"));
        }
        detachingDisposeCurrentPlayer();
        mVlcEngineExecutor.execute(() -> {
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
        }

        applyVlcAspectLayout();
    }

    private void applyVlcAspectLayout() {
        if (mVlcContainer == null || mVlcTextureView == null) return;
        FrameLayout.LayoutParams tlp = (FrameLayout.LayoutParams) mVlcTextureView.getLayoutParams();
        if (tlp == null || tlp.width != ViewGroup.LayoutParams.MATCH_PARENT || tlp.height != ViewGroup.LayoutParams.MATCH_PARENT) {
            tlp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER
            );
            mVlcTextureView.setLayoutParams(tlp);
        }
        mVlcTextureView.setTransform(null);

        final int cw = mVlcTextureView.getWidth() > 0 ? mVlcTextureView.getWidth() : mVlcContainer.getWidth();
        final int ch = mVlcTextureView.getHeight() > 0 ? mVlcTextureView.getHeight() : mVlcContainer.getHeight();
        if (cw <= 0 || ch <= 0) return;

        final long seq = mVlcPlaySeq;
        final boolean inPip = mIsInPiP;
        final String aspectMode = mVlcAspectMode;
        final int defW = mVlcVideoW;
        final int defH = mVlcVideoH;
        final int defSarNum = mVlcSarNum;
        final int defSarDen = mVlcSarDen;
        mVlcEngineExecutor.execute(() -> {
            final MediaPlayer player = mVlcPlayer;
            if (seq != mVlcPlaySeq || player == null || player.isReleased()) return;
            try {
                IVLCVout vout = player.getVLCVout();
                if (!vout.areViewsAttached()) return;
                vout.setWindowSize(cw, ch);
                if (inPip || "contain".equals(aspectMode)) {
                    player.setAspectRatio(null);
                    player.setScale(0f);
                } else if ("fill".equals(aspectMode)) {
                    player.setScale(0f);
                    player.setAspectRatio(cw + ":" + ch);
                } else if ("cover".equals(aspectMode)) {
                    IMedia.VideoTrack vt = null;
                    try { vt = player.getCurrentVideoTrack(); } catch (Exception ignored) {}
                    int sw = (vt != null && vt.width > 0) ? vt.width : defW;
                    int sh = (vt != null && vt.height > 0) ? vt.height : defH;
                    if (sw > 0 && sh > 0) {
                        if (vt != null && (vt.orientation == 5 || vt.orientation == 6)) {
                            int tmp = sw;
                            sw = sh;
                            sh = tmp;
                        }
                        int sNum = (vt != null && vt.sarNum > 0) ? vt.sarNum : defSarNum;
                        int sDen = (vt != null && vt.sarDen > 0) ? vt.sarDen : defSarDen;
                        if (sDen > 0 && sNum != sDen) {
                            sw = Math.max(1, (sw * sNum) / sDen);
                        }
                        float videoAr = (float) sw / sh;
                        float dispAr = (float) cw / ch;
                        float coverScale = (dispAr >= videoAr) ? ((float) cw / sw) : ((float) ch / sh);
                        player.setScale(coverScale);
                        player.setAspectRatio(null);
                    } else {
                        player.setAspectRatio(null);
                        player.setScale(0f);
                    }
                }
            } catch (Exception ignored) {}
        });
    }

    private JSONObject buildVlcTracksPayload() {
        JSONObject payload = new JSONObject();
        JSONArray audioArr = new JSONArray();
        JSONArray spuArr = new JSONArray();
        int currentAudio = -1;
        int currentSpu = -1;

        try {
            final MediaPlayer player = mVlcPlayer;
            if (player != null && !player.isReleased()) {
                currentAudio = player.getAudioTrack();
                currentSpu = player.getSpuTrack();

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

                MediaPlayer.TrackDescription[] audioTracks = player.getAudioTracks();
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

                MediaPlayer.TrackDescription[] spuTracks = player.getSpuTracks();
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

    private void maybeRetryPendingStartSeek(long curPtsMs, long totalLenMs) {
        final MediaPlayer player = mVlcPlayer;
        if (mPendingStartSeekMs <= 2000L || !mVlcActive || player == null || player.isReleased()) return;
        // Short resumes (<20s) are handled natively via :start-time; avoid flushing 6-12s HTTP buffer after opening
        if (mPendingStartSeekMs <= 20000L || curPtsMs >= mPendingStartSeekMs - 12000L) {
            mPendingStartSeekMs = 0L;
            return;
        }
        boolean seekable = mLastVlcIsSeekable || player.isSeekable() || totalLenMs > 0L;
        if (!seekable || mSeekVerifyRetriesForSeq >= 1) return;
        if (totalLenMs > 0L && mPendingStartSeekMs >= totalLenMs - 3000L) return;
        if (curPtsMs >= 0L && curPtsMs < 5000L) {
            mSeekVerifyRetriesForSeq++;
            final long targetSeekMs = mPendingStartSeekMs;
            final long playSeqSnapshot = mVlcPlaySeq;
            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer p = mVlcPlayer;
                if (playSeqSnapshot == mVlcPlaySeq && mVlcActive && p != null && !p.isReleased()) {
                    try {
                        mLastPtsWallMs = System.currentTimeMillis();
                        p.setTime(targetSeekMs);
                        AppLogger.log("LibVLC", "Verified/re-applied start seek #" + mSeekVerifyRetriesForSeq + " to " + (targetSeekMs / 1000L) + "s");
                    } catch (Exception ignored) {}
                }
            });
        }
    }

    private static String classifyVlcChapterKind(String chapterName) {
        if (chapterName == null) return "chapter";
        String lower = chapterName.trim().toLowerCase(Locale.US);
        if (lower.matches(".*\\b(recap|previously(\\s+on)?)\\b.*")) {
            return "recap";
        }
        if (lower.matches(".*\\b(preview|next\\s*time|teaser|sneak\\s*peek)\\b.*")) {
            return "preview";
        }
        if (lower.matches(".*\\b(intro|opening(\\s+theme|\\s+credits)?|start\\s+credits|op(\\s*\\d+)?|title\\s*sequence|title\\s*card|cold\\s*open)\\b.*")) {
            return "intro";
        }
        if (lower.matches(".*\\b(credits?|outro|ending|ed(\\s*\\d+)?|end\\s*credits|closing|next\\s*episode)\\b.*")) {
            return "credits";
        }
        return "chapter";
    }

    private void emitVlcChaptersToJs(long seqSnapshot, long totalLenMs) {
        final MediaPlayer player = mVlcPlayer;
        if (mWebView == null || !mVlcActive || player == null || player.isReleased()) return;
        if (mChaptersEmittedForSeq == seqSnapshot) return;
        try {
            int titleIdx = player.getTitle();
            if (titleIdx < 0) titleIdx = 0;
            MediaPlayer.Chapter[] chapters = player.getChapters(titleIdx);
            JSONArray arr = new JSONArray();
            if (chapters != null) {
                for (int i = 0; i < chapters.length; i++) {
                    MediaPlayer.Chapter ch = chapters[i];
                    if (ch == null) continue;
                    long startMs = Math.max(0L, ch.timeOffset);
                    long endMs = ch.duration > 0L
                        ? (startMs + ch.duration)
                        : ((i + 1 < chapters.length && chapters[i + 1] != null && chapters[i + 1].timeOffset > startMs)
                            ? chapters[i + 1].timeOffset
                            : (totalLenMs > startMs ? totalLenMs : startMs));
                    JSONObject obj = new JSONObject();
                    obj.put("index", i);
                    obj.put("name", ch.name != null ? ch.name : ("Chapter " + (i + 1)));
                    obj.put("startSec", startMs / 1000.0);
                    obj.put("endSec", endMs / 1000.0);
                    obj.put("kind", classifyVlcChapterKind(ch.name));
                    arr.put(obj);
                }
            }
            if (arr.length() == 0 && mChapterPollRetriesForSeq < 8) {
                mChapterPollRetriesForSeq++;
                return;
            }
            mChaptersEmittedForSeq = seqSnapshot;
            final String json = arr.toString();
            runOnUiThread(() -> {
                if (mWebView != null && mVlcActive && seqSnapshot == mVlcPlaySeq) {
                    mWebView.evaluateJavascript("if (window.onNativeVlcChapters) window.onNativeVlcChapters(" + json + ");", null);
                }
            });
        } catch (Exception e) {
            AppLogger.log("LibVLC", "emitVlcChaptersToJs error: " + e.getMessage());
        }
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
        mVlcEngineExecutor.execute(() -> {
            final MediaPlayer player = mVlcPlayer;
            if (seq != mSubtitleLoadSeq || !mVlcActive || player == null || player.isReleased()) {
                return;
            }
            try {
                boolean added = player.addSlave(IMedia.Slave.Type.Subtitle, Uri.fromFile(subFile), select);
                AppLogger.log("LibVLC", "Attached cached subtitle (" + subFile.getName() + ", select=" + select + ", ok=" + added + "): " + sourceLabel);
                emitVlcTracksToJs(true);
                mWatchdogHandler.postDelayed(() -> mVlcEngineExecutor.execute(() -> {
                    final MediaPlayer p = mVlcPlayer;
                    if (seq != mSubtitleLoadSeq || !mVlcActive || p == null || p.isReleased()) return;
                    try {
                        if (select && p.getSpuTrack() == -1) {
                            MediaPlayer.TrackDescription[] tracks = p.getSpuTracks();
                            if (tracks != null) {
                                int targetId = -1;
                                for (MediaPlayer.TrackDescription td : tracks) {
                                    if (td != null && td.id != -1) targetId = td.id;
                                }
                                if (targetId != -1) {
                                    p.setSpuTrack(targetId);
                                    AppLogger.log("LibVLC", "Auto-selected newly attached subtitle id=" + targetId);
                                }
                            }
                        }
                        if (mVlcSpuDelayMs != 0L) {
                            try { p.setSpuDelay(mVlcSpuDelayMs * 1000L); } catch (Exception ignored) {}
                        }
                        emitVlcTracksToJs(true);
                    } catch (Exception ignored) {}
                }), 350);
                mWatchdogHandler.postDelayed(() -> mVlcEngineExecutor.execute(() -> {
                    if (seq == mSubtitleLoadSeq && mVlcActive) emitVlcTracksToJs(true);
                }), 800);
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
        if (mWebView != null) {
                    mWebView.postDelayed(() -> {
        if (mWebView != null) {
                            mWebView.evaluateJavascript("if (window.syncVlcViewportBounds) window.syncVlcViewportBounds();", null);
                        }
                        applyVlcAspectLayout();
                    }, 80L);
                    mWebView.postDelayed(() -> {
        if (mWebView != null) {
                            mWebView.evaluateJavascript("if (window.syncVlcViewportBounds) window.syncVlcViewportBounds();", null);
                        }
                        applyVlcAspectLayout();
                    }, 260L);
                }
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
        mVlcTextureView.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            int w = right - left;
            int h = bottom - top;
            if (w > 0 && h > 0 && (w != (oldRight - oldLeft) || h != (oldBottom - oldTop))) {
                applyVlcAspectLayout();
            }
        });
        mVlcContainer.addView(mVlcTextureView);
        mVlcContainer.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            int w = right - left;
            int h = bottom - top;
            if (w > 0 && h > 0 && (w != (oldRight - oldLeft) || h != (oldBottom - oldTop))) {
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

        initOtaState();
        initWebView();
        mAudioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        try {
            IntentFilter noisyFilter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            registerReceiver(mBecomingNoisyReceiver, noisyFilter);
            mNoisyReceiverRegistered = true;
        } catch (Exception e) {
            AppLogger.log("Audio", "Failed to register becoming-noisy receiver: " + e.getMessage());
        }
        mWebView.loadUrl("https://streamsutra.app/index.html");
        handleIncomingIntent(getIntent());
    }

    private final BroadcastReceiver mBecomingNoisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent != null && AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                AppLogger.log("Audio", "ACTION_AUDIO_BECOMING_NOISY received, pausing playback");
                handleAudioLossPause(false);
            }
        }
    };

    private final AudioManager.OnAudioFocusChangeListener mAudioFocusChangeListener = focusChange -> {
        switch (focusChange) {
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK:
                mDuckedByAudioFocus = true;
                applyDuckedVolume();
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
                if ((mVlcActive && mVlcIsPlaying) || mJsPlaybackActive) {
                    handleAudioLossPause(true);
                }
                break;
            case AudioManager.AUDIOFOCUS_LOSS:
                mPausedByAudioFocus = false;
                mDuckedByAudioFocus = false;
                mHasAudioFocus = false;
                handleAudioLossPause(false);
                break;
            case AudioManager.AUDIOFOCUS_GAIN:
                mHasAudioFocus = true;
                if (mDuckedByAudioFocus) {
                    mDuckedByAudioFocus = false;
                    restoreDuckedVolume();
                }
                if (mPausedByAudioFocus) {
                    mPausedByAudioFocus = false;
                    if (mVlcActive || mJsMediaSessionLoaded || mCustomView != null) {
                        if (mVlcActive) {
                            final long seq = mVlcPlaySeq;
                            mLastPtsWallMs = System.currentTimeMillis();
                            mVlcEngineExecutor.execute(() -> {
                                final MediaPlayer player = mVlcPlayer;
                                if (seq == mVlcPlaySeq && mVlcActive && player != null && !player.isReleased()) {
                                    try {
                                        if (!player.isPlaying()) player.play();
                                    } catch (Exception ignored) {}
                                }
                            });
                        }
                        dispatchNativeMediaAction("play");
                    }
                }
                break;
            default:
                break;
        }
    };

    private void applyDuckedVolume() {
        if (mVlcActive && !mVlcMuted) {
            final long seq = mVlcPlaySeq;
            final int duckedVol = Math.max(10, Math.round(mVlcVolume * 0.25f));
            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer player = mVlcPlayer;
                if (seq == mVlcPlaySeq && mVlcActive && player != null && !player.isReleased()) {
                    try {
                        player.setVolume(duckedVol);
                    } catch (Exception ignored) {}
                }
            });
        }
        runOnUiThread(() -> {
            if (mWebView != null) {
                mWebView.evaluateJavascript(
                    "try { var v = (typeof art !== 'undefined' && art && art.video) ? art.video : document.getElementById('videoPlayer'); if (v && !v.muted) { if (typeof v.__preDuckVol !== 'number') v.__preDuckVol = v.volume; v.volume = Math.max(0.05, Math.min(1, v.__preDuckVol * 0.25)); } } catch(e) {}",
                    null
                );
            }
        });
    }

    private void restoreDuckedVolume() {
        if (mVlcActive) {
            final long seq = mVlcPlaySeq;
            final int targetVol = mVlcMuted ? 0 : mVlcVolume;
            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer player = mVlcPlayer;
                if (seq == mVlcPlaySeq && mVlcActive && player != null && !player.isReleased()) {
                    try {
                        player.setVolume(targetVol);
                    } catch (Exception ignored) {}
                }
            });
        }
        runOnUiThread(() -> {
            if (mWebView != null) {
                mWebView.evaluateJavascript(
                    "try { var v = (typeof art !== 'undefined' && art && art.video) ? art.video : document.getElementById('videoPlayer'); if (v && typeof v.__preDuckVol === 'number') { v.volume = Math.max(0, Math.min(1, v.__preDuckVol)); delete v.__preDuckVol; } } catch(e) {}",
                    null
                );
            }
        });
    }

    private void handleAudioLossPause(boolean transientLoss) {
        if (!transientLoss) {
            mPausedByAudioFocus = false;
        }
        boolean vlcPlaying = mVlcActive && mVlcIsPlaying;
        boolean jsPlaying = mJsPlaybackActive;
        if (!vlcPlaying && !jsPlaying) {
            return;
        }
        if (transientLoss) {
            mPausedByAudioFocus = true;
        }
        if (vlcPlaying) {
            final long seq = mVlcPlaySeq;
            mVlcEngineExecutor.execute(() -> {
                final MediaPlayer player = mVlcPlayer;
                if (seq == mVlcPlaySeq && mVlcActive && player != null && !player.isReleased()) {
                    try {
                        if (player.isPlaying()) player.pause();
                    } catch (Exception ignored) {}
                }
            });
        }
        dispatchNativeMediaAction("pause");
    }

    private void requestAppAudioFocus() {
        if (mAudioManager == null) {
            mAudioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        }
        if (mAudioManager == null) return;
        mPausedByAudioFocus = false;
        if (mDuckedByAudioFocus) {
            mDuckedByAudioFocus = false;
            restoreDuckedVolume();
        }
        if (mHasAudioFocus) return;
        try {
            int res;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (mAudioFocusRequest == null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
                            .build();
                    mAudioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                            .setAudioAttributes(attrs)
                            .setOnAudioFocusChangeListener(mAudioFocusChangeListener, mWatchdogHandler)
                            .build();
                }
                res = mAudioManager.requestAudioFocus(mAudioFocusRequest);
            } else {
                res = mAudioManager.requestAudioFocus(mAudioFocusChangeListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
            }
            mHasAudioFocus = (res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
        } catch (Exception e) {
            AppLogger.log("Audio", "requestAudioFocus error: " + e.getMessage());
        }
    }

    private void abandonAppAudioFocus() {
        mPausedByAudioFocus = false;
        if (mDuckedByAudioFocus) {
            mDuckedByAudioFocus = false;
            restoreDuckedVolume();
        }
        if (!mHasAudioFocus || mAudioManager == null) {
            mHasAudioFocus = false;
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (mAudioFocusRequest != null) {
                    mAudioManager.abandonAudioFocusRequest(mAudioFocusRequest);
                }
            } else {
                mAudioManager.abandonAudioFocus(mAudioFocusChangeListener);
            }
        } catch (Exception ignored) {}
        mHasAudioFocus = false;
    }

    private void dispatchNativeMediaAction(final String action) {
        if (action == null || action.isEmpty()) return;
        final String quotedAction = JSONObject.quote(action);
        runOnUiThread(() -> {
            if (mWebView != null) {
                mWebView.evaluateJavascript("if (window.onNativeMediaAction) window.onNativeMediaAction(" + quotedAction + ");", null);
            }
        });
    }

    private static String mapMediaKeyAction(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                return "play_pause";
            case KeyEvent.KEYCODE_MEDIA_PLAY:
                return "play";
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
                return "pause";
            case KeyEvent.KEYCODE_MEDIA_NEXT:
            case KeyEvent.KEYCODE_CHANNEL_UP:
                return "next";
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
            case KeyEvent.KEYCODE_CHANNEL_DOWN:
                return "prev";
            case KeyEvent.KEYCODE_MEDIA_STOP:
                return "stop";
            default:
                return null;
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event != null) {
            int keyCode = event.getKeyCode();
            String action = mapMediaKeyAction(keyCode);
            if (action != null) {
                int evAction = event.getAction();
                boolean hasLoadedSession = mVlcActive || mJsPlaybackActive || mJsMediaSessionLoaded || mCustomView != null;
                if (evAction == KeyEvent.ACTION_DOWN) {
                    if (hasLoadedSession) {
                        if (event.getRepeatCount() == 0) {
                            mInterceptedMediaKeys.add(keyCode);
                            if ("play".equals(action) || "play_pause".equals(action)) {
                                mPausedByAudioFocus = false;
                            }
                            dispatchNativeMediaAction(action);
                        }
                        return true;
                    }
                } else if (evAction == KeyEvent.ACTION_UP) {
                    if (mInterceptedMediaKeys.remove(keyCode)) {
                        return true;
                    }
                }
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private long getCurrentApkVersionCode() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (pi != null) {
                return (Build.VERSION.SDK_INT >= 28) ? pi.getLongVersionCode() : pi.versionCode;
            }
        } catch (Exception ignored) {}
        return 11L;
    }

    private static String normalizeAssetPath(String rawPath) {
        if (rawPath == null) return "";
        String clean = rawPath.replace('\\', '/').trim();
        while (clean.startsWith("/")) clean = clean.substring(1);
        if (clean.isEmpty()) return "index.html";
        if (clean.contains("?") || clean.contains("#")) return "";
        String[] parts = clean.split("/", -1);
        for (String seg : parts) {
            if (seg.isEmpty() || ".".equals(seg) || "..".equals(seg)) {
                return "";
            }
            for (int i = 0; i < seg.length(); i++) {
                char c = seg.charAt(i);
                if (c < 0x20 || c == 0x7f) return "";
            }
        }
        return clean;
    }

    private static void deleteRecursive(File target) {
        if (target == null || !target.exists()) return;
        File[] children = target.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteRecursive(child);
            }
        }
        try { target.delete(); } catch (Exception ignored) {}
    }

    private static String sha256FileHex(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[16384];
        try (FileInputStream fis = new FileInputStream(file)) {
            int n;
            while ((n = fis.read(buf)) != -1) {
                md.update(buf, 0, n);
            }
        }
        byte[] digest = md.digest();
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    private static int compareSemverStrings(String a, String b) {
        String[] pa = (a != null ? a.replaceFirst("^[vV]", "") : "0").split("\\.");
        String[] pb = (b != null ? b.replaceFirst("^[vV]", "") : "0").split("\\.");
        int len = Math.max(pa.length, pb.length);
        for (int i = 0; i < len; i++) {
            int va = 0;
            int vb = 0;
            try { if (i < pa.length) va = Integer.parseInt(pa[i].replaceAll("[^0-9].*$", "")); } catch (Exception ignored) {}
            try { if (i < pb.length) vb = Integer.parseInt(pb[i].replaceAll("[^0-9].*$", "")); } catch (Exception ignored) {}
            if (va != vb) return Integer.compare(va, vb);
        }
        return 0;
    }

    private void clearOtaBundle(String reason) {
        AppLogger.log("OTA", "Clearing OTA bundle: " + reason);
        mOtaActive = false;
        mOtaServedPaths = Collections.emptySet();
        mOtaActiveDirCanonical = "";
        mActiveWebVersion = BUNDLED_WEB_VERSION;
        mActiveWebBuild = BUNDLED_WEB_BUILD;
        try {
            deleteRecursive(new File(getFilesDir(), "ota_active"));
            deleteRecursive(new File(getFilesDir(), "ota_staging"));
            getSharedPreferences(OTA_PREFS_NAME, MODE_PRIVATE).edit()
                .putBoolean("active", false)
                .putString("web_version", BUNDLED_WEB_VERSION)
                .putInt("web_build", BUNDLED_WEB_BUILD)
                .putInt("boot_fail_count", 0)
                .apply();
        } catch (Exception ignored) {}
    }

    private void initOtaState() {
        mOtaActive = false;
        mOtaServedPaths = Collections.emptySet();
        mActiveWebVersion = BUNDLED_WEB_VERSION;
        mActiveWebBuild = BUNDLED_WEB_BUILD;
        try {
            SharedPreferences prefs = getSharedPreferences(OTA_PREFS_NAME, MODE_PRIVATE);
            long curApkCode = getCurrentApkVersionCode();
            long storedApkCode = prefs.getLong("apk_version_code", -1L);
            if (prefs.getBoolean("active", false)) {
                if (storedApkCode > 0 && curApkCode > storedApkCode) {
                    clearOtaBundle("APK upgraded from build " + storedApkCode + " to " + curApkCode);
                    return;
                }
                int fails = prefs.getInt("boot_fail_count", 0);
                if (fails >= 2) {
                    clearOtaBundle("Auto-rollback after " + fails + " unhealthy startups");
                    return;
                }
                File activeDir = new File(getFilesDir(), "ota_active");
                File manifestFile = new File(activeDir, "ota_manifest.json");
                if (!activeDir.isDirectory() || !manifestFile.isFile()) {
                    clearOtaBundle("Missing active OTA manifest");
                    return;
                }
                byte[] raw = readBoundedBytes(new FileInputStream(manifestFile), 2 * 1024 * 1024);
                JSONObject manifest = new JSONObject(new String(raw, StandardCharsets.UTF_8));
                long minNative = manifest.optLong("minNativeVersionCode", 1L);
                if (minNative > curApkCode) {
                    clearOtaBundle("Active OTA requires newer native build " + minNative);
                    return;
                }
                JSONArray files = manifest.optJSONArray("files");
                Set<String> served = new HashSet<>();
                String canonicalRoot = activeDir.getCanonicalPath();
                boolean allPresent = files != null && files.length() > 0;
                if (allPresent) {
                    for (int i = 0; i < files.length(); i++) {
                        JSONObject entry = files.optJSONObject(i);
                        String p = normalizeAssetPath(entry != null ? entry.optString("path", "") : "");
                        if (p.isEmpty()) {
                            allPresent = false;
                            break;
                        }
                        File f = new File(activeDir, p);
                        long expectedBytes = entry != null ? entry.optLong("bytes", -1L) : -1L;
                        String expectedSha = entry != null ? entry.optString("sha256", "").toLowerCase(Locale.US).trim() : "";
                        if (!f.isFile() || f.length() <= 0 || !f.getCanonicalPath().startsWith(canonicalRoot + File.separator)) {
                            allPresent = false;
                            break;
                        }
                        if (expectedBytes > 0 && f.length() != expectedBytes) {
                            allPresent = false;
                            break;
                        }
                        if (expectedSha.length() == 64 && !sha256FileHex(f).equals(expectedSha)) {
                            allPresent = false;
                            break;
                        }
                        served.add(p);
                    }
                }
                if (!allPresent || !served.contains("index.html")) {
                    clearOtaBundle("Incomplete OTA file set");
                    return;
                }
                prefs.edit().putInt("boot_fail_count", fails + 1).apply();
                mOtaActiveDirCanonical = canonicalRoot;
                mOtaServedPaths = Collections.unmodifiableSet(served);
                mActiveWebVersion = manifest.optString("webVersion", BUNDLED_WEB_VERSION);
                mActiveWebBuild = manifest.optInt("webBuild", BUNDLED_WEB_BUILD);
                mOtaActive = true;
                AppLogger.log("OTA", "Serving verified OTA web bundle v" + mActiveWebVersion + " (build " + mActiveWebBuild + ", " + served.size() + " files)");
            }
        } catch (Exception e) {
            clearOtaBundle("Startup OTA check exception: " + e.getMessage());
        }
    }

    private void emitOtaProgressToJs(String state, String payloadJson) {
        if (mWebView == null) return;
        final String safeState = (state != null ? state : "error").replace("'", "");
        final String json = (payloadJson != null && !payloadJson.isEmpty()) ? payloadJson : "{}";
        runOnUiThread(() -> {
        if (mWebView != null) {
                mWebView.evaluateJavascript("if (window.onOtaUpdateProgress) window.onOtaUpdateProgress('" + safeState + "', " + json + ");", null);
            }
        });
    }

    private void emitApkProgressToJs(int pct, String status, String msg) {
        if (mWebView == null) return;
        final String safeStatus = JSONObject.quote(status != null ? status : "error");
        final String safeMsg = JSONObject.quote(msg != null ? msg : "");
        runOnUiThread(() -> {
        if (mWebView != null) {
                mWebView.evaluateJavascript("if (window.onApkUpdateProgress) window.onApkUpdateProgress(" + pct + ", " + safeStatus + ", " + safeMsg + ");", null);
            }
        });
    }

    private static boolean isAllowedHttpsUpdateUrl(String urlStr) {
        if (urlStr == null) return false;
        String trimmed = urlStr.trim();
        if (!trimmed.toLowerCase(Locale.US).startsWith("https://")) return false;
        try {
            Uri parsed = Uri.parse(trimmed);
            if (parsed == null || parsed.getUserInfo() != null) return false;
            int port = parsed.getPort();
            if (port != -1 && port != 443) return false;
            String host = parsed.getHost() != null ? parsed.getHost().toLowerCase(Locale.US).trim() : "";
            if (host.isEmpty()) return false;
            String path = parsed.getPath() != null ? parsed.getPath() : "";
            if ("github.com".equals(host) || "raw.githubusercontent.com".equals(host)) {
                return path.startsWith("/githubuser45566/streamsutra/");
            }
            if ("api.github.com".equals(host)) {
                return path.startsWith("/repos/githubuser45566/streamsutra/");
            }
            return ALLOWED_UPDATE_HOSTS.contains(host) || host.endsWith(".githubusercontent.com");
        } catch (Exception e) {
            return false;
        }
    }

    private String httpGetTextWithRedirects(String urlStr, String acceptHeader, int maxBytes) throws Exception {
        if (!isAllowedHttpsUpdateUrl(urlStr)) {
            throw new IOException("Blocked non-HTTPS update URL: " + urlStr);
        }
        HttpURLConnection conn = null;
        try {
            String cur = urlStr;
            for (int hop = 0; hop < 4; hop++) {
                conn = (HttpURLConnection) new URL(cur).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(20000);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("User-Agent", getDefaultHttpUserAgent());
                conn.setRequestProperty("Cache-Control", "no-cache");
                if (acceptHeader != null) conn.setRequestProperty("Accept", acceptHeader);
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (loc == null || loc.isEmpty()) throw new IOException("Empty redirect");
                    cur = new URL(new URL(cur), loc).toString();
                    if (!isAllowedHttpsUpdateUrl(cur)) {
                        throw new IOException("Blocked untrusted update manifest redirect: " + cur);
                    }
                    continue;
                }
                if (code < 200 || code >= 300) {
                    throw new IOException("HTTP " + code);
                }
                byte[] bytes = readBoundedBytes(conn.getInputStream(), maxBytes);
                return new String(bytes, StandardCharsets.UTF_8);
            }
            throw new IOException("Too many redirects");
        } finally {
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
        }
    }

    private void downloadHttpsToFile(String urlStr, File destFile, int maxBytes) throws Exception {
        if (!isAllowedHttpsUpdateUrl(urlStr)) {
            throw new IOException("Blocked non-HTTPS asset URL");
        }
        File parent = destFile.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        HttpURLConnection conn = null;
        try {
            String cur = urlStr;
            for (int hop = 0; hop < 4; hop++) {
                conn = (HttpURLConnection) new URL(cur).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("User-Agent", getDefaultHttpUserAgent());
                conn.setRequestProperty("Cache-Control", "no-cache");
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (loc == null || loc.isEmpty()) throw new IOException("Empty redirect");
                    cur = new URL(new URL(cur), loc).toString();
                    if (!isAllowedHttpsUpdateUrl(cur)) {
                        throw new IOException("Blocked untrusted update manifest redirect: " + cur);
                    }
                    continue;
                }
                if (code < 200 || code >= 300) {
                    throw new IOException("HTTP " + code + " for " + destFile.getName());
                }
                byte[] buf = new byte[16384];
                int total = 0;
                try (InputStream is = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(destFile, false)) {
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        total += n;
                        if (total > maxBytes) {
                            throw new IOException("File exceeds size limit: " + destFile.getName());
                        }
                        fos.write(buf, 0, n);
                    }
                    fos.getFD().sync();
                }
                return;
            }
            throw new IOException("Too many redirects");
        } finally {
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
        }
    }

    private void startOtaUpdate(String manifestUrl) {
        if (mOtaUpdateInFlight) return;
        mOtaUpdateInFlight = true;
        emitOtaProgressToJs("checking", "{}");
        mUpdaterExecutor.execute(() -> {
            File stagingDir = new File(getFilesDir(), "ota_staging");
            try {
                String rawJson;
                try {
                    rawJson = httpGetTextWithRedirects(manifestUrl, "application/vnd.github.raw, application/json", 2 * 1024 * 1024);
                } catch (Exception primaryErr) {
                    if (!manifestUrl.equals(OTA_FALLBACK_MANIFEST_URL)) {
                        rawJson = httpGetTextWithRedirects(OTA_FALLBACK_MANIFEST_URL + "?t=" + System.currentTimeMillis(), "application/json", 2 * 1024 * 1024);
                    } else {
                        throw primaryErr;
                    }
                }
                JSONObject manifest = new JSONObject(rawJson);
                String remoteVer = manifest.optString("webVersion", "");
                int remoteBuild = manifest.optInt("webBuild", 0);
                long minNative = manifest.optLong("minNativeVersionCode", 1L);
                long curNative = getCurrentApkVersionCode();
                if (remoteVer.isEmpty() || remoteBuild <= 0) {
                    throw new IOException("Invalid OTA manifest metadata");
                }
                if (minNative > curNative) {
                    emitOtaProgressToJs("requires_apk", manifest.toString());
                    return;
                }
                boolean isNewer = (remoteBuild > mActiveWebBuild)
                    || (remoteBuild == mActiveWebBuild && compareSemverStrings(remoteVer, mActiveWebVersion) > 0);
                if (!isNewer) {
                    emitOtaProgressToJs("up_to_date", manifest.toString());
                    return;
                }

                String baseRaw = manifest.optString("baseRawUrl", "https://raw.githubusercontent.com/githubuser45566/streamsutra/main/assets/");
                if (!baseRaw.endsWith("/")) baseRaw += "/";
                JSONArray files = manifest.optJSONArray("files");
                if (files == null || files.length() == 0) {
                    throw new IOException("Empty OTA manifest file list");
                }

                deleteRecursive(stagingDir);
                stagingDir.mkdirs();
                String stagingCanonical = stagingDir.getCanonicalPath();
                Set<String> downloadedPaths = new HashSet<>();

                for (int i = 0; i < files.length(); i++) {
                    JSONObject entry = files.optJSONObject(i);
                    String relPath = normalizeAssetPath(entry != null ? entry.optString("path", "") : "");
                    String expectedSha = entry != null ? entry.optString("sha256", "").toLowerCase(Locale.US).trim() : "";
                    if (relPath.isEmpty() || expectedSha.length() != 64) {
                        throw new IOException("Invalid file entry in OTA manifest");
                    }
                    File dest = new File(stagingDir, relPath);
                    if (!dest.getCanonicalPath().startsWith(stagingCanonical + File.separator)) {
                        throw new IOException("Invalid destination path: " + relPath);
                    }
                    JSONObject prog = new JSONObject();
                    prog.put("current", i + 1);
                    prog.put("total", files.length());
                    prog.put("file", relPath);
                    prog.put("webVersion", remoteVer);
                    emitOtaProgressToJs("downloading", prog.toString());

                    String fileUrl = baseRaw + relPath + "?v=" + remoteBuild;
                    if (!isAllowedHttpsUpdateUrl(fileUrl)) {
                        throw new IOException("Blocked untrusted OTA asset base URL: " + baseRaw);
                    }
                    downloadHttpsToFile(fileUrl, dest, 12 * 1024 * 1024);
                    long expectedBytes = entry != null ? entry.optLong("bytes", -1L) : -1L;
                    if (expectedBytes > 0 && dest.length() != expectedBytes) {
                        throw new IOException("Byte length mismatch for " + relPath);
                    }
                    String actualSha = sha256FileHex(dest);
                    if (!actualSha.equals(expectedSha)) {
                        throw new IOException("Checksum mismatch for " + relPath);
                    }
                    downloadedPaths.add(relPath);
                }

                try (FileOutputStream mfOut = new FileOutputStream(new File(stagingDir, "ota_manifest.json"), false)) {
                    mfOut.write(rawJson.getBytes(StandardCharsets.UTF_8));
                    mfOut.getFD().sync();
                }

                File activeDir = new File(getFilesDir(), "ota_active");
                File oldDir = new File(getFilesDir(), "ota_old");
                deleteRecursive(oldDir);
                if (activeDir.exists() && !activeDir.renameTo(oldDir)) {
                    deleteRecursive(activeDir);
                }
                if (!stagingDir.renameTo(activeDir)) {
                    throw new IOException("Failed to activate staged OTA bundle");
                }
                deleteRecursive(oldDir);

                mOtaActiveDirCanonical = activeDir.getCanonicalPath();
                mOtaServedPaths = Collections.unmodifiableSet(downloadedPaths);
                mActiveWebVersion = remoteVer;
                mActiveWebBuild = remoteBuild;
                mOtaActive = true;

                getSharedPreferences(OTA_PREFS_NAME, MODE_PRIVATE).edit()
                    .putBoolean("active", true)
                    .putString("web_version", remoteVer)
                    .putInt("web_build", remoteBuild)
                    .putLong("apk_version_code", curNative)
                    .putInt("boot_fail_count", 0)
                    .apply();

                AppLogger.log("OTA", "Installed instant OTA bundle v" + remoteVer + " (build " + remoteBuild + ")");
                emitOtaProgressToJs("ready", manifest.toString());
            } catch (Exception e) {
                deleteRecursive(stagingDir);
                AppLogger.log("OTA", "OTA update error: " + e.getMessage());
                JSONObject errObj = new JSONObject();
                try { errObj.put("message", e.getMessage() != null ? e.getMessage() : "OTA update failed"); } catch (Exception ignored) {}
                emitOtaProgressToJs("error", errObj.toString());
            } finally {
                mOtaUpdateInFlight = false;
            }
        });
    }

    private void startApkDownloadAndInstall(String apkUrl) {
        if (mApkDownloadInFlight) return;
        if (!isAllowedHttpsUpdateUrl(apkUrl)) {
            emitApkProgressToJs(0, "error", "Blocked invalid APK update URL");
            return;
        }
        mApkDownloadInFlight = true;
        emitApkProgressToJs(0, "downloading", "Starting APK download...");
        mUpdaterExecutor.execute(() -> {
            File outDir = new File(getCacheDir(), "updates");
            File outFile = new File(outDir, "StreamSutra-update.apk");
            File tmpFile = new File(outDir, "StreamSutra-update.apk.part");
            HttpURLConnection conn = null;
            try {
                if (!outDir.exists()) outDir.mkdirs();
                if (tmpFile.exists()) tmpFile.delete();
                String cur = apkUrl;
                for (int hop = 0; hop < 5; hop++) {
                    conn = (HttpURLConnection) new URL(cur).openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(60000);
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestProperty("User-Agent", getDefaultHttpUserAgent());
                    int code = conn.getResponseCode();
                    if (code >= 300 && code < 400) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (loc == null || loc.isEmpty()) throw new IOException("Empty APK redirect");
                        cur = new URL(new URL(cur), loc).toString();
                        if (!isAllowedHttpsUpdateUrl(cur)) {
                            throw new IOException("Blocked untrusted APK redirect: " + cur);
                        }
                        continue;
                    }
                    if (code < 200 || code >= 300) {
                        throw new IOException("HTTP " + code);
                    }
                    long contentLength = HttpProxyHelper.getContentLengthSafe(conn);
                    byte[] buf = new byte[32768];
                    long total = 0;
                    int lastPct = -1;
                    try (InputStream is = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(tmpFile, false)) {
                        int n;
                        while ((n = is.read(buf)) != -1) {
                            total += n;
                            if (total > 120L * 1024L * 1024L) {
                                throw new IOException("APK exceeds max allowed size");
                            }
                            fos.write(buf, 0, n);
                            if (contentLength > 0) {
                                int pct = (int) Math.min(99L, (total * 100L) / contentLength);
                                if (pct >= lastPct + 5) {
                                    lastPct = pct;
                                    emitApkProgressToJs(pct, "downloading", "Downloading APK (" + pct + "%)...");
                                }
                            }
                        }
                        fos.getFD().sync();
                    }
                    if (total < 512 * 1024) {
                        throw new IOException("Downloaded APK is unexpectedly small");
                    }
                    byte[] magic = new byte[2];
                    try (FileInputStream checkFis = new FileInputStream(tmpFile)) {
                        if (checkFis.read(magic) != 2 || magic[0] != 0x50 || magic[1] != 0x4B) {
                            throw new IOException("Downloaded file is not a valid APK");
                        }
                    }
                    if (outFile.exists()) outFile.delete();
                    if (!tmpFile.renameTo(outFile)) {
                        throw new IOException("Failed to finalize downloaded APK");
                    }
                    emitApkProgressToJs(100, "downloaded", "Opening Android installer...");
                    runOnUiThread(() -> launchApkInstaller(outFile));
                    return;
                }
                throw new IOException("Too many redirects");
            } catch (Exception e) {
                try { if (tmpFile.exists()) tmpFile.delete(); } catch (Exception ignored) {}
                AppLogger.log("Updater", "APK download failed: " + e.getMessage());
                emitApkProgressToJs(0, "error", e.getMessage() != null ? e.getMessage() : "Download failed");
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
                mApkDownloadInFlight = false;
            }
        });
    }

    private void launchApkInstaller(File apkFile) {
        if (apkFile == null || !apkFile.isFile()) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                mPendingApkInstallFile = apkFile;
                Toast.makeText(this, "Enable 'Install unknown apps' for StreamSutra, then return to install.", Toast.LENGTH_LONG).show();
                Intent permIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                startActivity(permIntent);
                return;
            }
            mPendingApkInstallFile = null;
            Uri apkUri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apkFile);
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(installIntent);
            AppLogger.log("Updater", "Launched Android package installer for " + apkFile.getName());
        } catch (Exception e) {
            AppLogger.log("Updater", "Failed to launch APK installer: " + e.getMessage());
            Toast.makeText(this, "Installer error: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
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
                mWebView.evaluateJavascript("if (window.handleStremioDeepLink) window.handleStremioDeepLink(" + JSONObject.quote(dataStr) + ");", null);
            }
        }
    }

    private boolean handleTopLevelWebNavigation(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return true;
        try {
            Uri uri = Uri.parse(rawUrl.trim());
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.US) : "";
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.US) : "";
            boolean trustedAppOrigin = "https".equals(scheme)
                && "streamsutra.app".equals(host)
                && (uri.getPort() == -1 || uri.getPort() == 443);
            if (trustedAppOrigin) return false;

            if ("magnet".equals(scheme)) {
                mWebBridge.openMagnet(rawUrl);
                return true;
            }
            if (ALLOWED_INTENT_SCHEMES.contains(scheme)) {
                mWebBridge.openUrl(rawUrl);
                return true;
            }
        } catch (Exception e) {
            AppLogger.log("Security", "Blocked malformed WebView navigation");
        }
        return true;
    }

    private boolean handleSubframeWebNavigation(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        String trimmed = rawUrl.trim();
        try {
            Uri uri = Uri.parse(trimmed);
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.US) : "";
            if (!ALLOWED_SUBFRAME_SCHEMES.contains(scheme)) {
                AppLogger.log("Security", "Blocked unsafe subframe navigation scheme: " + scheme);
                return true;
            }
            if ("about".equals(scheme) && !"about:blank".equalsIgnoreCase(trimmed)) {
                AppLogger.log("Security", "Blocked unsafe about subframe navigation");
                return true;
            }
            return false;
        } catch (Exception e) {
            AppLogger.log("Security", "Blocked malformed subframe navigation");
            return true;
        }
    }

    private void initWebView() {
        WebSettings s = mWebView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            s.setSafeBrowsingEnabled(true);
        }
        s.setUserAgentString("Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36");

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            cookieManager.setAcceptThirdPartyCookies(mWebView, true);
        }

        mWebView.addJavascriptInterface(new SecureNativeBridge(), "__ssNative");
        mWebView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request != null && request.getUrl() != null) {
                    Uri uri = request.getUrl();
                    if ("https".equalsIgnoreCase(uri.getScheme())
                            && "streamsutra.app".equalsIgnoreCase(uri.getHost())
                            && (uri.getPort() == -1 || uri.getPort() == 443)) {
                        String path = normalizeAssetPath(uri.getPath());
                        if (!path.isEmpty()) {
                            boolean isMainHtml = "index.html".equals(path);
                            boolean isTopFrame = request.isForMainFrame();
                            if (isMainHtml && !isTopFrame) {
                                Map<String, String> denyHeaders = new HashMap<>();
                                denyHeaders.put("X-Frame-Options", "DENY");
                                denyHeaders.put("Cross-Origin-Resource-Policy", "same-origin");
                                return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", denyHeaders, new ByteArrayInputStream(new byte[0]));
                            }

                            String mime = "text/html";
                            if (path.endsWith(".js")) mime = "application/javascript";
                            else if (path.endsWith(".css")) mime = "text/css";
                            else if (path.endsWith(".json")) mime = "application/json";
                            else if (path.endsWith(".png")) mime = "image/png";
                            else if (path.endsWith(".svg")) mime = "image/svg+xml";
                            else if (path.endsWith(".m3u")) mime = "audio/x-mpegurl";
                            else if (path.endsWith(".wasm")) mime = "application/wasm";
                            else if (path.endsWith(".woff2")) mime = "font/woff2";
                            else if (path.endsWith(".woff")) mime = "font/woff";
                            else if (path.endsWith(".ttf")) mime = "font/ttf";
                            else if (path.endsWith(".vtt")) mime = "text/vtt";

                            Map<String, String> headers = new HashMap<>();
                            headers.put("Access-Control-Allow-Origin", "https://streamsutra.app");
                            headers.put("Vary", "Origin");
                            headers.put("Access-Control-Allow-Methods", "GET, OPTIONS");
                            headers.put("X-Frame-Options", "DENY");
                            headers.put("Cross-Origin-Resource-Policy", "same-origin");
                            headers.put("X-Content-Type-Options", "nosniff");
                            headers.put("Cache-Control", "no-store, no-cache, must-revalidate");

                            InputStream assetStream = null;
                            if (mOtaActive && mOtaServedPaths.contains(path)) {
                                try {
                                    File otaFile = new File(new File(getFilesDir(), "ota_active"), path);
                                    if (otaFile.isFile() && otaFile.getCanonicalPath().startsWith(mOtaActiveDirCanonical + File.separator)) {
                                        assetStream = new FileInputStream(otaFile);
                                    }
                                } catch (Exception otaErr) {
                                    AppLogger.log("OTA", "OTA read fallback for " + path + ": " + otaErr.getMessage());
                                }
                            }
                            if (assetStream == null) {
                                try {
                                    assetStream = getAssets().open(path);
                                } catch (Exception e) {
                                    AppLogger.log("AssetServer", "Failed to open asset: " + path + ": " + e.getMessage());
                                }
                            }
                            if (assetStream != null) {
                                if (isMainHtml && isTopFrame) {
                                    try (InputStream rawIn = assetStream) {
                                        byte[] htmlBytes = readBoundedBytes(rawIn, 8 * 1024 * 1024);
                                        byte[] injected = injectBridgeBootstrap(htmlBytes);
                                        return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, new ByteArrayInputStream(injected));
                                    } catch (Exception e) {
                                        AppLogger.log("AssetServer", "Failed to bootstrap bridge in index.html: " + e.getMessage());
                                        return null;
                                    }
                                }
                                return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, assetStream);
                            }
                        }
                    } else if ("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme())) {
                        WebResourceResponse proxied = HttpProxyHelper.tryProxyRequest(request, uri);
                        if (proxied != null) {
                            return proxied;
                        }
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (mPendingStremioUrl != null) {
                    String quotedUrl = JSONObject.quote(mPendingStremioUrl);
                    mPendingStremioUrl = null;
                    view.evaluateJavascript("if (window.handleStremioDeepLink) window.handleStremioDeepLink(" + quotedUrl + ");", null);
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleTopLevelWebNavigation(url);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request == null || request.getUrl() == null) return false;
                if (!request.isForMainFrame()) {
                    return handleSubframeWebNavigation(request.getUrl().toString());
                }
                return handleTopLevelWebNavigation(request.getUrl().toString());
            }
        });
        attachWebChromeClient();
    }

    private void attachWebChromeClient() {
        mWebView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                if (request != null) {
                    AppLogger.log("Security", "Denied WebView permission request");
                    runOnUiThread(request::deny);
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
            if (mWebView == null) {
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                showSystemUI();
                return;
            }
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
                    if (mWebView != null) {
                        mWebView.evaluateJavascript("if (window.onExitFullscreenFromAndroid) window.onExitFullscreenFromAndroid();", null);
                    }
                });
            });
            return;
        }

        // 3. Evaluate if JavaScript has an open modal, active stream, or non-home tab to navigate back
        if (mWebView == null) {
            long now = System.currentTimeMillis();
            if (now - mLastBackTime < 2500) {
                AppLogger.log("Nav", "Exiting application on double-back");
                finish();
            } else {
                mLastBackTime = now;
                Toast.makeText(MainActivity.this, "Press BACK again to exit Live TV", Toast.LENGTH_SHORT).show();
            }
            return;
        }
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
        if (mWebView != null) {
            mWebView.evaluateJavascript("if (window.flushVodWatchProgress) window.flushVodWatchProgress();", null);
        }
        if (!inPip && !mIsInPiP) {
            stopNetStatsTicker();
            stopOpeningWatchdog();
            stopPtsWatchdog();
            setPlayerKeepScreenOn(false);
            abandonAppAudioFocus();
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
            abandonAppAudioFocus();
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
            final boolean clearHttpCache = (level != TRIM_MEMORY_UI_HIDDEN && level >= TRIM_MEMORY_RUNNING_LOW);
            AppLogger.log("Memory", "onTrimMemory(level=" + level + ", clearHttpCache=" + clearHttpCache + ") - trimming non-essential buffers");
            runOnUiThread(() -> {
                if (mWebView != null) {
                    if (clearHttpCache) {
                        mWebView.clearCache(false);
                    }
                    try {
                        mWebView.freeMemory();
                    } catch (Throwable ignored) {}
                    mWebView.evaluateJavascript("if (window.onAndroidTrimMemory) window.onAndroidTrimMemory(" + level + ");", null);
                }
            });
            if (!mVlcEngineExecutor.isShutdown()) {
                mVlcEngineExecutor.execute(() -> {
                    synchronized (mVlcMediaLock) {
                        if (!mVlcActive && mCurrentVlcMedia != null) {
                            try { mCurrentVlcMedia.release(); } catch (Exception ignored) {}
                            mCurrentVlcMedia = null;
                        }
                    }
                });
            }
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
        if (mVlcActive) {
            startNetStatsTicker();
        }
        if (mPendingApkInstallFile != null && mPendingApkInstallFile.isFile()) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls()) {
                final File pendingApk = mPendingApkInstallFile;
                mPendingApkInstallFile = null;
                runOnUiThread(() -> launchApkInstaller(pendingApk));
            }
        }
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
            requestAppAudioFocus();
            boolean isLiveStream = !mLastVlcIsSeekable && !isVodBufferProfile(mLastVlcBufferProfile);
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
        mJsMediaSessionLoaded = false;
        setPlayerKeepScreenOn(false);
        if (mNoisyReceiverRegistered) {
            mNoisyReceiverRegistered = false;
            try { unregisterReceiver(mBecomingNoisyReceiver); } catch (Exception ignored) {}
        }
        abandonAppAudioFocus();
        stopOpeningWatchdog();
        stopPtsWatchdog();
        stopNetStatsTicker();
        mSubtitleExecutor.shutdownNow();
        mNetStatsExecutor.shutdownNow();
        mNativeHttpExecutor.shutdownNow();
        mUpdaterExecutor.shutdownNow();
        mVlcDisposeExecutor.shutdownNow();
        mVodRangeProxy.shutdown();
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
        try {
            mVlcEngineExecutor.awaitTermination(600, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
        }
        if (mWebView != null) {
            try {
                mWebView.stopLoading();
                mWebView.removeJavascriptInterface("__ssNative");
                if (mWebView.getParent() instanceof ViewGroup) {
                    ((ViewGroup) mWebView.getParent()).removeView(mWebView);
                }
                mWebView.removeAllViews();
                mWebView.destroy();
            } catch (Exception ignored) {}
            mWebView = null;
        }
        super.onDestroy();
    }
}
