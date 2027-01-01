# Changelog

All notable changes to **UpNext** are documented in this file.

## [Unreleased]

### Added
- **Schema v2 & v3 Auto-Migrations**: Added `PRAGMA user_version` migrations (`started_at`, `last_activity_at`, `release_date_precision`, `extra_metadata`, cover thumbnails & dimensions; dropped unused `notification_sent`), plus opt-in `Game`, `Visual Novel`, `Board Game`, and `Podcast` media types.
- **Entry Wizard Overhaul**: Adaptive dense 9-type grid layout with scrollable steps, full Step 10 metrics for all 9 media types, mobile Edit Mode jump bar, `startedAt` toggle, unrated `0` slider option, and Step 12 calendar time & monthly recurrence.
- **5 New External Metadata Providers** (12 total): **Steam** (keyless Games), **RAWG** (optional-key Games), **VNDB** (keyless Visual Novels), **BoardGameGeek** (Bearer-token Board Games), and **Apple Podcasts / iTunes** (keyless Podcasts), plus Settings API key inputs, Clear buttons, and priority selectors.
- **Production WSGI & Remote Security**: Switched embedded server from Werkzeug to **Waitress**, added opt-in `UPNEXT_API_TOKEN` Bearer authentication (`@require_local_or_token`) with remote client UI support, centralized `UPNEXT_PUBLIC_DEMO=1` lockdown, and sliding-window image proxy rate limiting.
- **Opt-In SQLite WAL Mode**: Added `UPNEXT_SQLITE_WAL=1` for concurrent headless servers while keeping single-file `.db` portability as the default.
- **Quick +1 Progress**: In-progress cards (grid and list) and the detail view have a **+1** button that advances the episode, chapter, or page counter in place and completes the entry at its last unit.
- **Save Now in the Entry Wizard**: Once the title is filled in, later steps offer **Save now** to skip the rest.
- **Repository Hygiene**: Added `.env.example`, `CHANGELOG.md`, and `SECURITY.md`.

### Fixed
- **Remote Mismatch Diagnostics & Android Version Sync**: Derived Android `versionName`/`versionCode` directly from `app/utils/constants.py` and included short `schemaSignature` hashes in remote mismatch messages and verification badges.
- **Security**: Hardened SSRF validation (blocking non-global/CGNAT IPs, IPv4-mapped loopback, URL credentials, redirects, ambient proxies), strict `Origin`/`Referer`/`Sec-Fetch-Site` CSRF validation, strict allowlist `sanitizeRichHtml()` & `sanitizeUrl()`, HTML export XSS & Zip Slip prevention, CSV formula sanitization, and masked API secrets in `JsApi.get_app_config()` and `/api/database/status`.
- **Image Decoding**: Updated to Pillow 13 and limited cover decoding to JPEG, PNG, WebP, GIF, and AVIF.
- **Log Secrets**: Redacted provider API keys from every log line; `urllib3` debug output previously wrote them to `app.log`.
- **Settings Recovery**: Invalid or unreadable values in `config.json` now fall back to defaults instead of breaking settings saves and backups.
- **Waitress Behind a Proxy**: Kept `X-Forwarded-For` under Waitress so proxied visitors are not treated as localhost, and extended the startup timeout to 60 s for large libraries.
- **Data Integrity & Core**: Fixed SQLite engine switch race (`db.engines[None]` atomic swap with pre-swap migration), corrupt-DB-safe backup restoration, pre-migration backup pruning protection, atomic temp-staged backups, `v0`→`v3` column preservation, SSE image optimizer lock release on disconnect, and alpha preservation in `image_processor.py` and `image_editor.js`.
- **Export Modal**: Fixed crash in `export_utils.js`, hidden-item export filtering parity, light-mode contrast, and safe frozen-mode `export_full()`.
- **Packaging & CI**: Standardized Linux desktop builds on **WebKitGTK** with `pystray` and geometry persistence; hardened Android APK (`allowBackup="false"`, safe downloads/file chooser, WebView error recovery, server liveness probe, release signing guard); tightened GitHub Actions workflows with SHA256 checksums and test gates.
- **Frontend & Accessibility**: Fixed Detail View keyboard scrolling & arrow clamping, Calendar pagination/`TODAY` divider/status/placeholder/Monthly recurrence, Statistics optional-type colors/Strict Mode/in-progress minutes/chevrons, `demo_overlay.js` config/releases/tags/export parity, keyboard shortcut conflicts, modal ARIA roles + focus trapping, vendored `lucide.min.js`, and dead code.
- **Missed Release Reminder**: Startup now shows one reminder with the total number of missed releases and a link to the calendar's Upcoming view, instead of up to five stacked pop-ups.
- **Calendar Layout**: The close button stays in the header row on wide screens, and the Sunday column is no longer cut off on phones.
- **Detail View Actions**: Edit and Delete are now always visible buttons on desktop instead of an overlay that only appeared when hovering the cover.
- **Phone List Cards**: Verdict and progress are stacked again in the compact list on phones, so titles are no longer squeezed to a few letters.
- **Badge Readability**: The progress badge on covers now has a dark backing that stays readable on any cover in both themes, and the smallest card and badge labels were enlarged to 10–11 px.
- **Statistics Timeline**: Charts now date unfinished entries by their last status, progress, or repeat change, so editing a title or tag no longer makes an old entry look recent.
- **Documentation & In-App Help**: Overhauled `info_modal.html`, `stats_modal.html` tooltips, `README.md`, `ARCHITECTURE.md`, `packaging/android/README.md`, and `manifest.json`.

## [2.0.2]
- Unified responsive UI + standalone Android APK wrapper, remote DB proxying with smart revision caching, auto-backup scheduler, and browser-local public demo mode.

## [2.0.0]
- Normalized 6-table SQLite schema, `PRAGMA user_version` migrations, Release Calendar, Statistics dashboard, Backup Manager, and multi-database support.
