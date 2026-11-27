#!/data/data/com.termux/files/usr/bin/bash
set -e

APP_DIR="/data/data/com.termux/files/home/streamsutra"
cd "$APP_DIR"

echo "=========================================================="
echo "🚀 Building StreamSutra Standalone Android APK (v1.2.0)"
echo "   Open Bring-Your-Own-Content Media Player"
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
JAVAC_CP="android.jar:libs/libvlc.jar:libs/androidx-annotation.jar"
javac -cp "$JAVAC_CP" -d build/classes src/org/streamsutra/app/*.java

echo "=== STEP 3: Converting bytecode to classes.dex with d8 ==="
DEX_INPUTS=$(find build/classes -name '*.class')
for j in libs/libvlc.jar libs/androidx-annotation.jar libs/androidx-collection.jar libs/androidx-livedata-core.jar libs/androidx-core.jar; do
  if [ -f "$j" ]; then
    DEX_INPUTS="$DEX_INPUTS $j"
  fi
done
d8 --min-api 21 --lib android.jar --output build/ $DEX_INPUTS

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
JNI_ARGS=""
if [ -d "libs/jni" ]; then
  mkdir -p build/pkg/lib
  cp -rf libs/jni/* build/pkg/lib/
  JNI_ARGS=$(cd build/pkg && find lib -type f | sort)
fi
(cd build/pkg && aapt add ../unaligned.apk classes.dex $JNI_ARGS)

echo "=== STEP 6: Zip-aligning APK (4-byte alignment) ==="
zipalign -p -f 4 build/unaligned.apk build/aligned.apk

echo "=== STEP 7: Ensuring keystore exists ==="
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

echo "=== STEP 8: Signing APK with apksigner ==="
OUT_APK="$APP_DIR/StreamSutra.apk"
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

echo "=== STEP 9: Verifying APK signature ==="
apksigner verify --verbose "$OUT_APK"
zipalign -c -v 4 "$OUT_APK"

echo "=== STEP 10: Copying APK to /sdcard/Download/StreamSutra/ ==="
if [ -d "/sdcard/Download" ]; then
  mkdir -p /sdcard/Download/StreamSutra
  cp -f "$OUT_APK" /sdcard/Download/StreamSutra/StreamSutra.apk
  chmod 644 /sdcard/Download/StreamSutra/StreamSutra.apk
  rm -f /sdcard/Download/StreamSutra.apk
  echo "✔ Successfully copied to /sdcard/Download/StreamSutra/StreamSutra.apk"
fi

echo "=========================================================="
echo "🎉 SUCCESS: StreamSutra v1.2.0 Built & Signed Successfully!"
echo "📍 App APK: $OUT_APK"
echo "📍 Download Path: /sdcard/Download/StreamSutra/StreamSutra.apk"
ls -lh "$OUT_APK" /sdcard/Download/StreamSutra/StreamSutra.apk 2>/dev/null || ls -lh "$OUT_APK"
echo "=========================================================="
