# Architecture & Implementation Overview

## Application Overview

**UpNext** is a local-first personal media tracker for **Anime**, **Manga**, **Books**, **Movies**, and **Series** (plus opt-in **Games**, **Visual Novels**, **Board Games**, and **Podcasts**, disabled by default in Settings). It combines a Flask/SQLite backend, a unified responsive Vanilla ES-module frontend with zero external CDN dependencies, an optional `pywebview` desktop shell + system tray integration, headless server mode with remote database proxying, and a standalone Android APK wrapper powered by Chaquopy.

## Technology Stack

- **Backend**: Python 3.11+, Flask application factory (`create_app`), 9 focused API blueprints (`app/routes/`), automatic asset cache-busting (`_compute_asset_version`), JSON gzip compression (>1 KB), and background auto-backup scheduling.
- **Data Layer**: SQLite with SQLAlchemy 2.x ORM (`MediaItem`, `MediaCover`, `MediaUserData`, `MediaMetadata`, `MediaRelease`, `TagMeta`), schema v3 `PRAGMA user_version` migrations (`started_at`, `last_activity_at`, `release_date_precision`, cover thumbnails/dimensions), online `sqlite3` backup snapshots, and read-only `immutable=1` URI support for public demo mode.
- **Remote Sync & Proxying**: `RemoteProxyManager` (`app/services/remote_db.py`) with revision-based smart caching, immediate write-through, LRU image caching, and remote backup management.
- **Security**: Localhost CSRF `Origin`/`Referer` enforcement, response security headers, SSRF-safe remote image fetching, and path/filename sanitization (`app/utils/security.py`).
- **External Discovery**: 7 provider clients (`AniList`, `TMDB`, `TVMaze`, `MangaDex`, `OpenLibrary`, `GoogleBooks`, `ComicVine`) under `app/services/external_api/`.
- **Frontend**: Unified responsive Vanilla ES Modules (`app/static/js/`), locally vendored JS libraries (`app/static/vendor/`: Chart.js, chartjs-plugin-datalabels, SortableJS, Marked, plus `lucide.min.js`), and precompiled minified Tailwind CSS (`app/static/css/tailwind.min.css`).
- **Desktop, Server & Android Packaging**: `pywebview` native window (optional import for headless/CI), single-instance lock IPC, optional `pystray` tray integration (`app/services/lifecycle/`), PyInstaller (`scripts/UpNext.spec`), and standalone Android APK (`packaging/android/` with Chaquopy + hardware-accelerated WebView).
- **Quality & CI**: `pytest`, `ruff`, `black`, `isort`, `bandit`, and GitHub Actions release builds (Linux/Windows desktop & server binaries + `UpNext-android-arm64.apk`).

---

## System Architecture

```mermaid
flowchart TD
    User([User]) <--> Shell["Desktop GUI (pywebview + tray), Browser, or Android APK (Chaquopy + WebView)"]

    subgraph Frontend ["Unified Responsive SPA (Vanilla ES Modules + Vendored Assets)"]
        Main["main.js, state.js & demo_overlay.js"]
        Filter["filter_engine.js & renderers"]
        Mobile["mobile_nav.html (6-button dock + full-width top search)"]
        Wizards["wizard/ & modals/ (incl. db_manager & remote_db)"]
        Views["calendar/, stats/, settings/"]
    end

    subgraph Backend ["Flask App Factory (app/__init__.py)"]
        Security["security.py (CSRF & SSRF Guards)"]
        Proxy["RemoteProxyManager (remote_db.py)"]
        Blueprints["9 Blueprints (app/routes/*)"]
        DM["DataManager & BackupManager"]
        Scheduler["Auto-Backup Scheduler (daemon thread)"]
        ExtAPI["ExternalAPIService (7 Providers)"]
        Lifecycle["lifecycle/ (server, gui, ipc, tray)"]
    end

    DB[("SQLite DBs & Backups (data/)")]
    RemoteHost[("Remote UpNext Server")]

    Shell <--> Main
    Main <--> Filter
    Main <--> Mobile
    Main <--> Wizards
    Main <--> Views
    Main <-->|REST / SSE / gzip JSON| Security
    Security --> Proxy
    Proxy -.->|Smart Cache + Write-Through| RemoteHost
    Proxy --> Blueprints
    Blueprints <--> DM
    Blueprints <--> ExtAPI
    Scheduler --> DM
    DM <--> DB
    Shell <-.->|window.pywebview.api / upnextHandleBack| Lifecycle
```

---

## Key Components

### 1. Application Factory & Middleware (`app/__init__.py`, `app/config.py`)
- Computes a live asset version token from newest JS/CSS mtimes (`_compute_asset_version`) and sets `Cache-Control: no-cache` on HTML shells and unversioned `/static/js/` & `/static/css/` assets to prevent stale ES-module caching.
- Compresses large JSON API responses (>1 KB) via gzip when accepted by the client.
- Registers `RemoteProxyManager` as a `before_request` hook to transparently proxy requests when connected to a remote UpNext host.
- Starts `_start_auto_backup_scheduler()` in a daemon thread (disabled during tests and `UPNEXT_PUBLIC_DEMO=1`), periodically running `run_auto_backup()` against the active local database using configured `backupSettings`.
- Opens SQLite in read-only `mode=ro&immutable=1&uri=true` mode when `UPNEXT_PUBLIC_DEMO=1` and exposes `DEMO_BANNER` / `IS_PUBLIC_DEMO` / `IS_ANDROID` globals to templates.

### 2. Backend Blueprints (`app/routes/`)
- `views.py`: Unified SPA HTML shells (`/`, `/quick_add`) with `Cache-Control: no-cache`, and strict cover image serving (`/images/<item_id>`, optional `?thumb=1` WebP thumbnail fallback) supporting immutable caching with `?v=` tokens.
- `items.py`: Media item CRUD, validation, duplicate checking, cover upload/fetch & Pillow normalization.
- `databases.py`: Multi-database creation, switching, schema inspection, safe deletion, and remote server handshake/test/add/remove/status endpoints.
- `backups.py`: Scheduled and manual online SQLite backups, restore with force confirmation, retention pruning, and remote backup proxying.
- `releases.py`: Release calendar events, recurring series generation (`daily`/`weekly`/`monthly`), overdue queries, and catch-up.
- `tags.py`: Persistent tag metadata (hex colors, descriptions) and library-wide tag renaming/deletion.
- `export.py`: Single-pass cover-mapped exports (`json_pure`, zipped `json_raw`, formula-safe `csv`, pretty-printed `xml`, inline HTML templates, SQLite snapshot, and secret-free workspace ZIP).
- `external.py`: Multi-provider search/details, masked API key persistence, search priority config, and SSRF-safe image proxy (`/api/proxy/image`).
- `system.py`: Masked `/api/config`, GitHub release update check, clean shutdown, and SSE batch image optimization (`/api/admin/optimize-images`).

### 3. Services & Utilities (`app/services/`, `app/utils/`)
- `DataManager` (`app/services/data_manager.py`): Normalized persistence across `MediaItem`, `MediaUserData`, `MediaCover`, and `MediaMetadata`, plus duplicate lookup and cover BLOB queries.
- `db_lifecycle.py` (`app/services/db_lifecycle.py`): Encapsulated SQLite engine switching, switch lock, create/delete/import validation, schema SQL inspection, and active-source config resolution.
- `RemoteProxyManager` (`app/services/remote_db.py`): Revision-based smart caching, write-through mutations, remote DB probe/switch helper, and an LRU image cache for linked remote servers.
- `external_api/` (`base`, `anilist`, `tmdb`, `tvmaze`, `mangadex`, `openlibrary`, `googlebooks`, `comicvine`): Shared `BaseAPIClient` retry/HTML-cleaning utilities and unified provider schemas.
- `lifecycle/` (`server`, `ipc`, `gui`, `tray`, `shutdown`): Manages the Waitress/Flask server thread, single-instance lock file + wake IPC, desktop `pywebview` window (`JsApi`, optional import for headless/CI), optional tray menu, and shared graceful shutdown cleanup.
- `security.py`: Filename/path containment (`sanitize_db_filename`, `sanitize_external_id`, `ensure_within_directory`), DNS/IP SSRF blocking (`validate_public_http_url`, `fetch_safe_external_image`), `is_local_client_request()`, `@require_local_client`, and localhost CSRF hooks.

### 4. Modular Frontend (`app/static/js/`, `app/templates/`)
- `state.js`, `constants.js`, `dom_utils.js`, `format_utils.js`, `toast.js`: Centralized state, persistence, debounced sync, formatting, and XSS-safe DOM helpers.
- `demo_overlay.js`: Browser-local `fetch` interceptor loaded only when `UPNEXT_PUBLIC_DEMO=1`, persisting demo edits locally with a **Reset Demo** control.
- `filter_engine.js` & `api_service.js`: Shared query parser/filter engine (`universe=`, `series=`, `author=`, `tag=`, ratings, dates, compound expressions) and typed API wrappers with request abort support.
- `card_renderer.js`, `render_utils.js`, `events_carousel.js`: Delegated library grid/list rendering, stats bar, sidebar filters, and upcoming events carousel.
- `mobile_nav.html` & mobile CSS (`app/static/css/style.css`): Condensed 6-button bottom dock (symmetric centered Search/Add), expandable `mobileMoreSheet`, full-width top-pinned `#mobileSearchDrawer` with safe-area top padding and `main.mobile-search-open` offset, plus mobile compositor optimizations (`backdrop-filter: none`, `content-visibility: auto`).
- `main.js` navigation: Unified `closeTopmostModal()` closing modals, `sortMenuContainer`, `mobileMoreSheet`, and `#mobileSearchDrawer` via `Escape`, Android hardware Back (`window.upnextHandleBack()`), and mouse side Back button (`e.button === 3`).
- `wizard_logic.js`, `wizard/form_ui.js`, `wizard/children_manager.js`, `wizard/tags_links_manager.js`, `external_search.js`, `image_editor.js`, `edit_mode.js`: 12-step adaptive entry wizard, shared selection-card/form UI module (breaking `wizard_logic.js` ↔ `edit_mode.js` cycle), season/volume breakdown sync, canvas cropper/resizer, and inline detail editing.
- `calendar/` (`calendar_state.js`, `calendar_render.js`, `calendar.js`): Local-timezone monthly calendar, release CRUD, recurrence builder, and overdue catch-up banner.
- `stats/` (`stats_calc.js`, `stats_charts.js`, `stats.js`): Statistics computation and offline Chart.js visualizations.
- `settings/` (`tag_settings.js`, `image_optimizer.js`), `settings_logic.js`, `export_utils.js`, and `modals/` (`detail_view.js`, `info_modal.js`, `update_guide.js`, `db_manager.js` with manual library/remote host refresh).

---

## Development, Packaging & Testing

- **CLI Entry Point**: `manage.py` (`run [--headless] [--minimized] [--mobile] [--host] [--port]`, `build [--server] [--no-tray]`, `clean`, `test`, plus interactive menu).
- **Desktop & Server Packaging**: `scripts/UpNext.spec` builds desktop (`UpNext` / `UpNext.exe`, tray optional) or server-only (`UpNext-server`, binds `0.0.0.0` by default) executables and optionally writes Linux desktop/installer bundles from `packaging/linux/`.
- **Android APK (`packaging/android/`)**: Gradle + Chaquopy embeds `app/` directly (zero backend duplication), runs Flask on `127.0.0.1` with persistent `filesDir/data`, stages `app/static/img/icon.png` with an inset adaptive foreground XML (`syncUpNextIcons` + `ic_launcher_foreground.xml`), enables WebView hardware acceleration and `offscreenPreRaster`, and routes hardware Back presses through `window.upnextHandleBack()`. Built APKs (`UpNext-android-arm64.apk`) are attached to GitHub Releases.
- **Testing**: `tests/` contains 8 isolated suites (`conftest.py`, `test_databases_and_backups.py`, `test_exports_and_images.py`, `test_external_providers.py`, `test_models_and_data_manager.py`, `test_releases_and_tags.py`, `test_remote_db.py`, `test_security.py`) using temporary `DATA_DIR` fixtures (`tmp_path`) so live user data in `data/` is never touched.
