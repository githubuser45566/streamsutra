#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

# Locate Android SDK build-tools if not already on PATH (Termux vs Linux/macOS SDK)
find_build_tools_dir() {
  if [ -n "${ANDROID_BUILD_TOOLS_DIR:-}" ] && [ -d "${ANDROID_BUILD_TOOLS_DIR}" ]; then
    echo "$ANDROID_BUILD_TOOLS_DIR"
    return 0
  fi
  local sdk_root="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  if [ -n "$sdk_root" ] && [ -d "$sdk_root/build-tools" ]; then
    if [ -d "$sdk_root/build-tools/34.0.0" ]; then
      echo "$sdk_root/build-tools/34.0.0"
      return 0
    fi
    local picked
    picked=$(find "$sdk_root/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1 || true)
    if [ -n "$picked" ]; then
      echo "$picked"
      return 0
    fi
  fi
  return 1
}

if bt_dir="$(find_build_tools_dir)"; then
  if [ -n "${ANDROID_BUILD_TOOLS_DIR:-}" ]; then
    export PATH="$bt_dir:$PATH"
  else
    export PATH="$PATH:$bt_dir"
  fi
fi

SIGN_MODE="debug"
if [ -n "${STREAMSUTRA_KEYSTORE:-}" ]; then
  SIGN_MODE="release"
fi

echo "=========================================================="
echo "StreamSutra Standalone Android APK Builder (v1.5.1)"
echo "Build Mode: ${SIGN_MODE}-signed APK"
echo "Work Dir  : $APP_DIR"
echo "=========================================================="

echo "=== STEP 1: Generating R.java with aapt ==="
aapt package -f -m \
  -J src/ \
  -M AndroidManifest.xml \
  -S res/ \
  -I android.jar

echo "=== STEP 2: Compiling Java with javac ==="
rm -rf build
mkdir -p build/classes
JAVAC_CP="android.jar:libs/libvlc.jar:libs/androidx-annotation.jar:libs/androidx-core.jar"
javac -cp "$JAVAC_CP" -d build/classes src/org/streamsutra/app/*.java

echo "=== STEP 3: Converting bytecode to classes.dex with d8 ==="
DEX_INPUTS=()
while IFS= read -r cls; do
  DEX_INPUTS+=("$cls")
done < <(find build/classes -name '*.class' | sort)
for j in libs/libvlc.jar libs/androidx-annotation.jar libs/androidx-collection.jar libs/androidx-livedata-core.jar libs/androidx-core.jar; do
  if [ -f "$j" ]; then
    DEX_INPUTS+=("$j")
  fi
done
d8 --min-api 21 --lib android.jar --output build/ "${DEX_INPUTS[@]}"

echo "=== STEP 4: Packaging resource APK with In-App Assets & Engines ==="
aapt package -f \
  -M AndroidManifest.xml \
  -S res/ \
  -A assets/ \
  -I android.jar \
  -F build/unaligned.apk

echo "=== STEP 5: Adding classes.dex and native LibVLC JNI libs to APK ==="
rm -rf build/pkg
mkdir -p build/pkg
cp build/classes.dex build/pkg/classes.dex
JNI_ARGS=()
if [ -d "libs/jni" ]; then
  mkdir -p build/pkg/lib
  cp -rf libs/jni/* build/pkg/lib/
  while IFS= read -r jni_file; do
    JNI_ARGS+=("$jni_file")
  done < <(cd build/pkg && find lib -type f | sort)
fi
(cd build/pkg && aapt add ../unaligned.apk classes.dex "${JNI_ARGS[@]}")

echo "=== STEP 6: Zip-aligning APK (4-byte alignment) ==="
zipalign -p -f 4 build/unaligned.apk build/aligned.apk

OUT_APK="${STREAMSUTRA_OUT_APK:-$APP_DIR/StreamSutra.apk}"

if [ "$SIGN_MODE" = "release" ]; then
  echo "=== STEP 7/8: Signing release APK with STREAMSUTRA_KEYSTORE ==="
  if [ ! -f "$STREAMSUTRA_KEYSTORE" ]; then
    echo "Error: STREAMSUTRA_KEYSTORE '$STREAMSUTRA_KEYSTORE' does not exist." >&2
    exit 1
  fi
  : "${STREAMSUTRA_KEY_ALIAS:?Set STREAMSUTRA_KEY_ALIAS for release signing}"
  : "${STREAMSUTRA_KS_PASS:?Set STREAMSUTRA_KS_PASS for release signing}"
  : "${STREAMSUTRA_KEY_PASS:?Set STREAMSUTRA_KEY_PASS for release signing}"
  apksigner sign \
    --ks "$STREAMSUTRA_KEYSTORE" \
    --ks-pass "pass:${STREAMSUTRA_KS_PASS}" \
    --ks-key-alias "$STREAMSUTRA_KEY_ALIAS" \
    --key-pass "pass:${STREAMSUTRA_KEY_PASS}" \
    --v1-signing-enabled true \
    --v2-signing-enabled true \
    --v3-signing-enabled true \
    --out "$OUT_APK" \
    build/aligned.apk
else
  echo "=== STEP 7: Ensuring debug.keystore exists (local testing only) ==="
  if [ ! -f "debug.keystore" ]; then
    keytool -genkey -v \
      -keystore debug.keystore \
      -storepass android \
      -alias androiddebugkey \
      -keypass android \
      -keyalg RSA \
      -keysize 2048 \
      -validity 10000 \
      -dname "CN=StreamSutra,O=StreamSutra,C=IN"
  fi

  echo "=== STEP 8: Signing debug-signed APK with debug.keystore ==="
  apksigner sign \
    --ks debug.keystore \
    --ks-pass pass:android \
    --ks-key-alias androiddebugkey \
    --key-pass pass:android \
    --v1-signing-enabled true \
    --v2-signing-enabled true \
    --v3-signing-enabled true \
    --out "$OUT_APK" \
    build/aligned.apk
fi

echo "=== STEP 9: Verifying APK signature & alignment ==="
apksigner verify --verbose "$OUT_APK"
zipalign -c -v 4 "$OUT_APK"

echo "=== STEP 10: Deploying to Android Download directory (if present) ==="
if [ -d "/sdcard/Download" ] && [ -w "/sdcard/Download" ]; then
  mkdir -p /sdcard/Download/StreamSutra
  cp -f "$OUT_APK" /sdcard/Download/StreamSutra/StreamSutra.apk
  chmod 644 /sdcard/Download/StreamSutra/StreamSutra.apk
  rm -f /sdcard/Download/StreamSutra.apk
  echo "Copied APK to /sdcard/Download/StreamSutra/StreamSutra.apk"
fi

echo "=========================================================="
echo "SUCCESS: StreamSutra v1.5.1 (${SIGN_MODE}-signed APK) verified!"
echo "APK Output: $OUT_APK"
ls -lh "$OUT_APK" /sdcard/Download/StreamSutra/StreamSutra.apk 2>/dev/null || ls -lh "$OUT_APK"
echo "=========================================================="
