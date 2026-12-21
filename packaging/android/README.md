# UpNext Android Standalone Package (`packaging/android`)

Self-contained Android APK wrapper for **UpNext** built with **Chaquopy (Python 3.11)**, **Waitress**, and **Android System WebView**.

## Architecture
- **Zero backend duplication**: At Gradle build time, `syncUpNextPythonSources` stages `../../../app` into `app/build/python-src/app` so the APK runs the exact same Flask + Waitress + SQLAlchemy + Pillow + `remote_db.py` stack as desktop and server builds.
- **Persistent private storage**: `android_server.py` points `UPNEXT_DATA_DIR` to Android's private `filesDir/data` so local `.db` libraries, automatic/manual backups, and settings survive APK updates. Cloud backup (`android:allowBackup="false"`) is disabled so API keys and hidden Vault databases are never uploaded to Google Drive.
- **Local + Remote Server support**: Works 100% offline with local `.db` libraries (including `.db` file import/export) **and** connects to remote `UpNext-server` instances over Tailscale, LAN, or HTTPS with optional Bearer token authentication, smart revision caching, and remote backup management.
- **Unified responsive UI**: Serves `/` (`index.html` with `UPNEXT_ANDROID=1`) with native file picker support, safe loopback Downloads saving, WebView error recovery, and hardware Back-gesture navigation via `window.upnextHandleBack()`.

## Downloading the Prebuilt APK (Recommended)
Every release (and pushes affecting `app/` or `packaging/android/`, or manual dispatch of **Build Android APK** in GitHub Actions) produces a ready-to-install `UpNext-android-arm64.apk` artifact — no local Android Studio setup required.

## Building Locally
Prerequisites: **JDK 17**, **Python 3.11** on `PATH`, **Gradle 8.10+**, and the **Android SDK** (`ANDROID_HOME` set with `platforms;android-35` and `build-tools;35.0.0`).

Release builds require a signing keystore via environment variables (`ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`). For local unsigned/debug-signed testing, explicitly pass `-PallowDebugReleaseSigning=true`:

```bash
cd packaging/android
gradle assembleRelease -PallowDebugReleaseSigning=true
```

To also include `x86_64` for Android Studio emulators:
```bash
gradle assembleRelease -PallowDebugReleaseSigning=true -PincludeEmulatorAbi=true
```

The built APK is written to:
`packaging/android/app/build/outputs/apk/release/app-release.apk`
