# Architecture & Implementation Overview

## Application Overview

**UpNext** is a local-first personal media tracker for **Anime**, **Manga**, **Books**, **Movies**, and **Series** (plus opt-in **Games**, **Visual Novels**, **Board Games**, **Podcasts**, and **Audiobooks**, disabled by default in Settings). It combines a Flask/SQLite backend, a unified responsive Vanilla ES-module frontend with zero external CDN dependencies, an optional `pywebview` desktop shell + system tray integration, headless server mode with remote database proxying, and a standalone Android APK wrapper powered by Chaquopy.

## Technology Stack

- **Backend**: Python 3.11+, Flask application factory (`create_app`), **Waitress** production WSGI server (`threads=8`), 9 focused API blueprints (`app/routes/`), automatic asset cache-busting (`_compute_asset_version`), JSON gzip compression (>1 KB with weak ETag), and stoppable background auto-backup scheduling.
- **Data Layer**: SQLite with SQLAlchemy 2.x ORM (`MediaItem`, `MediaCover`, `MediaUserData`, `MediaMetadata`, `MediaRelease`, `TagMeta`), schema v3 `PRAGMA user_version` migrations (`started_at`, `last_activity_at`, `release_date_precision`, cover thumbnails/dimensions), atomic online `sqlite3` backup snapshots, opt-in WAL mode (`UPNEXT_SQLITE_WAL=1`), and read-only `immutable=1` URI support for public demo mode.
- **Remote Sync & Proxying**: `RemoteProxyManager` (`app/services/remote_db.py`) with revision-based smart caching, immediate write-through, Bearer token forwarding (`Authorization: Bearer`), LRU image caching, and remote backup/optimizer management.
- **Security**: Strict `Origin`/`Referer`/`Sec-Fetch-Site` CSRF enforcement, optional `UPNEXT_API_TOKEN` Bearer auth (`@require_local_or_token`), centralized `UPNEXT_PUBLIC_DEMO=1` lockdown, response security headers, SSRF-safe remote image fetching (blocking all non-global IPs incl. CGNAT, embedded credentials, and redirects + sliding-window rate limiting), and path/filename sanitization (`app/utils/security.py`).
- **External Discovery**: 12 provider clients (`AniList`, `TMDB`, `TVMaze`, `MangaDex`, `OpenLibrary`, `GoogleBooks`, `ComicVine`, `Steam`, `RAWG`, `VNDB`, `BGG`, `iTunes`) under `app/services/external_api/`.
- **Frontend**: Unified responsive Vanilla ES Modules (`app/static/js/`), locally vendored JS libraries (`app/static/vendor/`: `lucide.min.js`, `chart.umd.min.js`, `chartjs-plugin-datalabels.min.js`, `Sortable.min.js`, `marked.min.js`), and precompiled minified Tailwind CSS (`app/static/css/tailwind.min.css`) plus `app/static/css/style.css`.
- **Desktop, Server & Android Packaging**: `pywebview` native window (WebKitGTK on Linux, EdgeWebView2 on Windows; optional import for headless/CI), per-user single-instance lock IPC, optional `pystray` tray integration (`app/services/lifecycle/`), PyInstaller (`scripts/UpNext.spec`), and standalone Android APK (`packaging/android/` with Chaquopy + hardware-accelerated WebView).
- **Quality & CI**: `pytest`, `ruff`, `black`, `isort`, `bandit`, dev-only Node.js tooling (Tailwind CSS v3 via `tailwind.config.js`, ESLint via `eslint.config.js`, Vitest unit tests in `tests/js/`), and GitHub Actions release builds (Linux/Windows desktop & server binaries with SHA256 checksums + `UpNext-android-arm64.apk`).

---

## System Architecture

```mermaid
flowchart TD
    User([User]) <--> Shell["Desktop GUI (pywebview + pystray), Browser, or Android APK (Chaquopy + WebView)"]

    subgraph Frontend ["Unified Responsive SPA (Vanilla ES Modules + Vendored Assets)"]
        Main["main.js, state.js & demo_overlay.js (incl. upnextHandleBack)"]
        Filter["filter_engine.js & renderers"]
        Mobile["mobile_nav.html (6-button dock + full-width top search)"]
        Wizards["wizard/ & modals/ (incl. db_manager & remote_db)"]
        Views["calendar/, stats/, settings/"]
    end

    subgraph Backend ["Flask App Factory + Waitress WSGI (app/__init__.py)"]
        Security["security.py (CSRF, Bearer Auth, Demo Lock, SSRF Guards)"]
        Proxy["RemoteProxyManager (remote_db.py)"]
        Blueprints["9 Blueprints (app/routes/*)"]
        DM["DataManager & db_lifecycle"]
        BM["BackupManager (backup_manager.py)"]
        Scheduler["Auto-Backup Scheduler (daemon thread)"]
        ExtAPI["ExternalAPIService (12 Providers)"]
        Lifecycle["lifecycle/ (Waitress server, gui, ipc, tray, shutdown)"]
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
    Proxy -.->|Smart Cache + Write-Through + Bearer| RemoteHost
    Proxy --> Blueprints
    Blueprints <--> DM
    Blueprints <--> BM
    Blueprints <--> ExtAPI
    Scheduler --> BM
    DM <--> DB
    BM <--> DB
    Shell <-.->|window.pywebview.api / Android WebView| Lifecycle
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
- `external_api/` (`base`, `anilist`, `tmdb`, `tvmaze`, `mangadex`, `openlibrary`, `googlebooks`, `comicvine`, `steam`, `rawg`, `vndb`, `bgg`, `itunes`): Shared `BaseAPIClient` thread-local session, retry/date-precision/HTML-cleaning utilities, and unified provider schemas.
- `lifecycle/` (`server`, `ipc`, `gui`, `tray`, `shutdown`): Manages the Waitress WSGI server thread, per-user single-instance lock file + wake IPC, desktop `pywebview` window (`JsApi` with WebKitGTK on Linux, optional import for headless/CI), cross-platform `pystray` tray menu, and graceful shutdown cleanup (engine disposal + WAL checkpoint).
- `security.py`: Filename/path containment (`sanitize_db_filename`, `sanitize_external_id`, `ensure_within_directory`), DNS/IP SSRF blocking (`validate_public_http_url`, `fetch_safe_external_image`), sliding-window rate limiting (`check_rate_limit`), `is_local_client_request()`, `UPNEXT_API_TOKEN` Bearer auth (`@require_local_or_token`), `@require_local_client`, centralized demo lockdown, and strict CSRF origin hooks.

### 4. Modular Frontend (`app/static/js/`, `app/templates/`)
- `state.js`, `constants.js`, `dom_utils.js`, `format_utils.js`, `toast.js`: Centralized state, persistence, debounced sync, formatting, strict allowlist `sanitizeRichHtml()`, delegated modal focus trap, and XSS-safe DOM helpers.
- `demo_overlay.js`: Browser-local `fetch` interceptor loaded only when `UPNEXT_PUBLIC_DEMO=1`, persisting demo items, tags, releases, config, and exports locally with compressed cover storage and a **Reset Demo** control.
- `filter_engine.js` & `api_service.js`: Shared query parser/filter/grouping engine (`universe=`, `series=`, `collection=`, `author=`, `tag=`, `type=`, `status=`, ratings, free-text search) and typed API wrappers with `AbortController` support.
- `card_renderer.js`, `render_utils.js`, `quick_progress.js`, `events_carousel.js`: Delegated library grid/list rendering, in-place **+1** progress updates, stats bar, sidebar filters, and upcoming events carousel.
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
- **Testing**: `tests/` contains 9 isolated Python suites (`conftest.py`, `test_databases_and_backups.py`, `test_exports_and_images.py`, `test_external_providers.py`, `test_migrations_and_v2.py`, `test_mobile_and_android.py`, `test_models_and_data_manager.py`, `test_releases_and_tags.py`, `test_remote_db.py`, `test_security.py`) using temporary `DATA_DIR` fixtures (`tmp_path`) so live user data in `data/` is never touched, plus `tests/js/` Vitest unit tests (`dom_utils.test.js`, `format_utils.test.js`, `filter_engine.test.js`, `stats_calc.test.js`).
- **Frontend Tooling (dev/CI only)**: `package.json`, `tailwind.config.js` (Tailwind CSS v3 compiling `app/static/css/tailwind.input.css` into committed `app/static/css/tailwind.min.css`), `eslint.config.js`, and `vitest.config.js`. Runtime and packaged builds remain 100% Node-free.
