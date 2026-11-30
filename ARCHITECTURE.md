# Architecture & Implementation Overview

## Application Overview

**UpNext** is a local-first personal media tracker for **Anime**, **Manga**, **Books**, **Movies**, and **Series**. It combines a Flask/SQLite backend, a modular Vanilla ES-module frontend with zero external CDN dependencies, and an optional `pywebview` desktop shell + system tray integration.

## Technology Stack

- **Backend**: Python 3.11+, Flask application factory (`create_app`), 9 focused API blueprints (`app/routes/`).
- **Data Layer**: SQLite with SQLAlchemy 2.x ORM (`MediaItem`, `MediaCover`, `MediaUserData`, `MediaMetadata`, `MediaRelease`, `TagMeta`) and online `sqlite3` backup snapshots.
- **Security**: Localhost CSRF `Origin`/`Referer` enforcement, response security headers, SSRF-safe remote image fetching, and path/filename sanitization (`app/utils/security.py`).
- **External Discovery**: 7 provider clients (`AniList`, `TMDB`, `TVMaze`, `MangaDex`, `OpenLibrary`, `GoogleBooks`, `ComicVine`) under `app/services/external_api/`.
- **Frontend**: Vanilla ES Modules (`app/static/js/`), locally vendored JS libraries (`app/static/vendor/`: Chart.js, chartjs-plugin-datalabels, SortableJS, Marked, plus `lucide.min.js`), and precompiled minified Tailwind CSS (`app/static/css/tailwind.min.css`).
- **Desktop & Packaging**: `pywebview` native window, single-instance lock IPC, optional `pystray` tray integration (`app/services/lifecycle/`), and PyInstaller (`scripts/UpNext.spec`).
- **Quality & CI**: `pytest`, `ruff`, `black`, `isort`, and `bandit`.

---

## System Architecture

```mermaid
flowchart TD
    User([User]) <--> Shell["Desktop GUI (pywebview + tray) or Browser"]

    subgraph Frontend ["Frontend SPA (Vanilla ES Modules + Vendored Assets)"]
        Main["main.js & state.js"]
        Filter["filter_engine.js & renderers"]
        Wizards["wizard/ & modals/"]
        Views["calendar/, stats/, settings/"]
    end

    subgraph Backend ["Flask App Factory (app/__init__.py)"]
        Security["security.py (CSRF & SSRF Guards)"]
        Blueprints["9 Blueprints (app/routes/*)"]
        DM["DataManager & BackupManager"]
        ExtAPI["ExternalAPIService (7 Providers)"]
        Lifecycle["lifecycle/ (server, gui, ipc, tray)"]
    end

    DB[("SQLite DBs & Backups (data/)")]

    Shell <--> Main
    Main <--> Filter
    Main <--> Wizards
    Main <--> Views
    Main <-->|REST / SSE| Security
    Security --> Blueprints
    Blueprints <--> DM
    Blueprints <--> ExtAPI
    DM <--> DB
    Shell <-.->|window.pywebview.api| Lifecycle
```

---

## Key Components

### 1. Backend Application & Blueprints (`app/routes/`)
- `views.py`: HTML shell (`/`, `/quick_add`) and strict cover image serving (`/images/<item_id>`).
- `items.py`: Media item CRUD, validation, duplicate checking, cover upload/fetch & Pillow normalization.
- `databases.py`: Multi-database creation, switching, schema inspection, and safe deletion.
- `backups.py`: Scheduled and manual online SQLite backups, restore with force confirmation, and retention pruning.
- `releases.py`: Release calendar events, recurring series generation (`daily`/`weekly`/`monthly`), overdue queries, and catch-up.
- `tags.py`: Persistent tag metadata (hex colors, descriptions) and library-wide tag renaming/deletion.
- `export.py`: Single-pass cover-mapped exports (`json_pure`, zipped `json_raw`, formula-safe `csv`, pretty-printed `xml`, inline HTML templates, SQLite snapshot, and secret-free workspace ZIP).
- `external.py`: Multi-provider search/details, masked API key persistence, search priority config, and SSRF-safe image proxy (`/api/proxy/image`).
- `system.py`: Masked `/api/config`, `/api/settings`, GitHub release update check, clean shutdown, and SSE batch image optimization (`/api/admin/optimize-images`).

### 2. Services & Utilities (`app/services/`, `app/utils/`)
- `DataManager` (`app/services/data_manager.py`): Normalized persistence across `MediaItem`, `MediaUserData`, `MediaCover`, and `MediaMetadata`.
- `external_api/` (`base`, `anilist`, `tmdb`, `tvmaze`, `mangadex`, `openlibrary`, `googlebooks`, `comicvine`): Shared `BaseAPIClient` retry/HTML-cleaning utilities and unified provider schemas.
- `lifecycle/` (`server`, `ipc`, `gui`, `tray`): Manages the Waitress/Flask server thread, single-instance lock file + wake IPC, desktop `pywebview` window (`JsApi`), and optional tray menu.
- `security.py`: Filename/path containment (`sanitize_db_filename`, `sanitize_external_id`, `ensure_within_directory`), DNS/IP SSRF blocking (`validate_public_http_url`, `fetch_safe_external_image`), and localhost CSRF hooks.

### 3. Modular Frontend (`app/static/js/`)
- `state.js`, `constants.js`, `dom_utils.js`, `format_utils.js`, `toast.js`: Centralized state, persistence, debounced sync, formatting, and XSS-safe DOM helpers.
- `filter_engine.js` & `api_service.js`: Shared query parser/filter engine (`universe=`, `series=`, `author=`, `tag=`, ratings, dates, compound expressions) and typed API wrappers with request abort support.
- `card_renderer.js`, `render_utils.js`, `events_carousel.js`: Delegated library grid/list rendering, stats bar, sidebar filters, and upcoming events carousel.
- `wizard_logic.js`, `wizard/children_manager.js`, `wizard/tags_links_manager.js`, `external_search.js`, `image_editor.js`, `edit_mode.js`: 12-step adaptive entry wizard, season/volume breakdown sync, canvas cropper/resizer, and inline detail editing.
- `calendar/` (`calendar_state.js`, `calendar_render.js`, `calendar.js`): Local-timezone monthly calendar, release CRUD, recurrence builder, and overdue catch-up banner.
- `stats/` (`stats_calc.js`, `stats_charts.js`, `stats.js`): Statistics computation and offline Chart.js visualizations.
- `settings/` (`tag_settings.js`, `image_optimizer.js`), `settings_logic.js`, `export_utils.js`, and `modals/` (`detail_view.js`, `info_modal.js`, `update_guide.js`, `db_manager.js`).

---

## Development & Packaging

- **CLI Entry Point**: `manage.py` (`run`, `build`, `clean`, `test`, plus interactive menu).
- **Packaging**: `scripts/UpNext.spec` builds desktop (`UpNext` / `UpNext.exe`) or server-only (`UpNext-server`) executables and optionally writes Linux desktop/installer bundles from `packaging/linux/`.
- **Testing**: `tests/` uses isolated temporary `DATA_DIR` fixtures (`tmp_path`) so live user data in `data/` is never touched.
