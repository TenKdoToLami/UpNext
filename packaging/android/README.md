# UpNext Android Standalone Package (`packaging/android`)

Self-contained Android APK wrapper for **UpNext** built with **Chaquopy (Python 3.11)** and **Android System WebView**.

## Architecture
- **Zero backend duplication**: At Gradle build time, `syncUpNextPythonSources` stages `../../../app` into `app/build/python-src/app` so the APK runs the exact same Flask + SQLAlchemy + Pillow + `remote_db.py` stack as desktop and server builds.
- **Persistent on-device storage**: `android_server.py` points `UPNEXT_DATA_DIR` to Android's private `filesDir/data` so local `.db` libraries, automatic/manual backups, and settings survive APK updates.
- **Local + Remote Server support**: Works 100% offline with local `.db` libraries (including `.db` file import/export) **and** connects to remote `UpNext-server` instances over Tailscale, LAN, or HTTPS with smart revision caching and remote backup management.
- **Dedicated touch UI**: Serves `/mobile` (`app/templates/mobile.html` + `app/static/js/mobile/`) with native file picker support, Downloads export saving, and hardware Back-gesture navigation.

## Downloading the Prebuilt APK (Recommended)
Every push affecting `app/` or `packaging/android/` (or manual dispatch of **Build Android APK** in GitHub Actions) produces a ready-to-install `UpNext-android-arm64.apk` artifact — no local Android Studio setup required.

## Building Locally
Prerequisites: **JDK 17**, **Python 3.11** on `PATH`, **Gradle 8.10+**, and the **Android SDK** (`ANDROID_HOME` set with `platforms;android-35` and `build-tools;35.0.0`).

```bash
cd packaging/android
gradle assembleRelease
```

To also include `x86_64` for Android Studio emulators:
```bash
gradle assembleRelease -PincludeEmulatorAbi=true
```

The signed APK is written to:
`packaging/android/app/build/outputs/apk/release/app-release.apk`
