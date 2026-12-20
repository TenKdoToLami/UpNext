# UpNext - Personal Media Tracker

**UpNext** is a sophisticated, local-first web application designed for tracking your personal media consumption. Whether it's Anime, Manga, Novels, Movies, or Series, UpNext provides a beautifully crafted glassmorphism interface to organize your collections, track your progress, and visualize your habits.

> 🌐 **[Try the Live Demo](https://upnextdemo.duckdns.org)** — hosted with `showcase.db` (reset periodically).

---

## ✨ Features

-   **Multi-Type Tracking**: Deep support for **Anime**, **Manga**, **Books**, **Movies**, and **Series** with metadata tailored to each medium.
-   **Universal Discovery**:
    -   **AniList**: Instant metadata, franchise relations, and cover art for Anime and Manga.
    -   **TMDB**: Movies and TV Series (seasons, episodes, runtimes) via user API key.
    -   **TVMaze**: Built-in Series lookup without requiring an API key.
    -   **MangaDex**: Detailed Manga search and chapter metadata.
    -   **OpenLibrary & Google Books**: Catalog lookups for Books and Novels.
    -   **Comic Vine**: Graphic novels, comics, and volume metadata via user API key.
-   **100% Offline Frontend**: Bundled, locally vendored UI dependencies (`Chart.js`, `SortableJS`, `Marked`, `Lucide`) and precompiled `tailwind.min.css` — zero external CDN runtime requests.
-   **Modern Wizard Entry**: A dynamic 12-step wizard that adapts its questions based on the media type and status you select.
-   **Integrated Image Editor**: A native tool for cropping, resizing, and optimizing cover images. Includes a **Resolution Warning** system to ensure your library always looks premium.
-   **Advanced Search & Filtering**: 
    -   Omnisearch by Title or Alternate Titles.
    -   Prefix-based filtering: `universe="MCU"`, `series="One Piece"`, `author="Oda"`, `tag="Action"`.
    -   Compound filtering mode for complex queries.
-   **Status Workflow**: Manage content through a lifecycle: Planning → Reading/Watching → Completed, or use statuses like "Anticipating" (waiting for release) and "On Hold".
-   **Automated Technical Stats**: Automatically calculate total chapters, episode counts, and durations from child items (seasons/volumes) with manual override support.
-   **Tag Customization**: Create custom tags with persistent colors and descriptions to categorize your library beyond media types.
-   **Release Calendar**: A dedicated calendar view to track upcoming releases with support for recurring events (weekly/daily) and overdue notifications with a "Catch-up" workflow.
-   **Library Statistics**: Visualize your consumption habits with interactive Chart.js graphs (Rating distribution, Type breakdown, and Growth over time).
-   **Privacy & Privacy Mode**: Mark sensitive entries as "Hidden" and use the global "Privacy Mode" toggle (Shield icon) to instantly conceal them.
-   **Multi-Database & Remote Server Linking**: Easily switch between local libraries (e.g., "Main", "Vault") or link a remote UpNext server. Remote databases appear as uniform library cards with `Remote • <server>` badges, revision-based smart caching, immediate write-through, remote backup management, and a manual refresh button to re-probe local libraries and remote hosts.
-   **Automatic Backups**: Runs a background auto-backup scheduler respecting your configured retention and interval settings, alongside manual online SQLite backups and restore.
-   **Mobile-First Responsive UI & Android APK**: Unified responsive interface with a condensed 6-button bottom dock, full-width top search bar with safe-area padding, touch-friendly menu/filter sheets, sticky parallax detail covers, and hardware Back navigation in the standalone Android APK.
-   **Browser-Local Demo Mode**: Public demo deployments run read-only against a showcase SQLite database (`immutable=1`), with browser-local mutations and a **Reset Demo** control leaving server data untouched.
-   **Headless Server Mode**: Run `UpNext` as a standalone headless server (`--server`) for NAS/VPS hosting alongside the native desktop window.
-   **Dynamic Export & Clipboard**: 
    -   **Visual Export**: Generate beautiful HTML card grids or lists.
    -   **Raw Data**: Export to JSON, CSV, or XML.
    -   **Clipboard Building Blocks**: A powerful system to visually reorder fields using drag-and-drop for clean sharing.

---

## 🎨 UI & Aesthetics

-   **Glassmorphism**: Elegant translucent panels with backdrop blurring and subtle borders.
-   **Adaptive Themes**: Native Dark and Light mode support with curated color palettes.
-   **Responsive Design**: A fluid layout that adapts from large desktop screens down to narrow windows.
-   **Interactive Elements**: Smooth transitions, hover effects, and micro-animations for a "live" feel.

---

## ⌨️ Keyboard Shortcuts

Speed up your workflow with global shortcuts:

-   **[N]**: New Entry Wizard
-   **[F]**: Focus Search Bar
-   **[T]**: Open Library Statistics
-   **[C]**: Open Release Calendar
-   **[O]**: System Menu / Controls
-   **[W/S]**: Scroll library up/down
-   **[ESC]**: Close Modals / Menus / Clear Search
-   **[Mouse Back Button]**: Close the topmost open modal, menu, or search bar (falls back to normal browser back when none are open)

---

## 🖼️ Visual Showcase

Experience the elegance and depth of **UpNext**. Our interface combines sophisticated glassmorphism with high-density information display and powerful management tools.

### 📚 Core Library & Views

The main interface provides multiple ways to view and interact with your collection, from high-fidelity grids to dense lists.

![Main Grid View](docs/assets/showcase/grid_view_wide.png)
*The default wide grid layout, showcasing a diverse library and glassmorphic icons.*

![Rich Media Details](docs/assets/showcase/grid_view_info.png)
*Detail Mode: Instantly see titles, authors, and studios directly on the covers.*

![Advanced Filtering](docs/assets/showcase/grid_view_filters.png)
*Enabled show hidden, fifth item is hidden.*

![Manga Collection](docs/assets/showcase/grid_view_manga.png)
*A specialized flashbang view of a Manga + Movie collection with custom status indicators.*

![Compact List View](docs/assets/showcase/list_view.png)
*For power users: A high-density list view for managing large collections with ease.*

### 🔍 Discovery & Fast Entry

Adding new items is effortless thanks to deep API integrations and a streamlined entry flow.

![Search Online](docs/assets/showcase/search_online_anilist.png)
*Universal Discovery: Searching AniList (and other APIs) for Frieren metadata and covers.*

![Entry Wizard](docs/assets/showcase/new_entry_wizard.png)
*Adaptive Wizard: A frictionless 12-step process that tailors its questions specifically to the media type you are adding.*

### 📋 Deep Tracking & Privacy

UpNext goes beyond simple "watched" counts, offering granular tracking for seasons, volumes, and private entries.

![Anime Seasons](docs/assets/showcase/detail_view_anime_seasons.png)
*Granular Anime Tracking: Manage seasons, episodes, and individual progress with automatic technical stats.*

![Manga & Privacy](docs/assets/showcase/detail_view_manga.png)
*Deep Manga information, including local "Hidden" status for private entries in your vault.*

### 📤 Data Management & Export

Export your data exactly how you want it, whether for backup or sharing with a community.

![Export Building Blocks](docs/assets/showcase/export_modal_clipboard.png)
*Clipboard Builder: Use a visual drag-and-drop system to choose and reorder fields for the perfect social media snippet.*

![Supported Formats](docs/assets/showcase/export_modal_formats.png)
*Universal Export: Native support for SQL, JSON, CSV, and XML formats to ensure your data stays yours.*

![Visual Styling](docs/assets/showcase/export_modal_styles.png)
*Visual Export Options: Customize the layout and style of your exported card grids or lists.*

### ⚙️ System & Support

Accessibility and configuration are key components of the UpNext experience.

![Help & Guides](docs/assets/showcase/help_modal_guides.png)
*Integrated Documentation: Quick access to shortcuts, usage guides, and project details.*

![Adaptive Scaling](docs/assets/showcase/controls_modal.png)
*Adaptive Scaling: The interface automatically adjusts to your screen size and resolution.*

![System Tray](docs/assets/showcase/system_tray_menu.png)
*Tray Integration: Quick actions (Open, Add, Switch Library) available directly from your taskbar.*

---

## 🚀 Getting Started

### Prerequisites

-   **Python 3.11+**
-   **System Dependencies (Linux)**:
    ```bash
    sudo apt install libgirepository1.0-dev libcairo2-dev pkg-config gir1.2-webkit2-4.1
    ```

### Installation

1.  **Clone the Repository**:
    ```bash
    git clone https://github.com/TenKdoToLami/UpNext.git
    cd UpNext
    ```

2.  **Initialize Environment**:
    ```bash
    # Windows
    py -3.11 -m venv .venv
    .\.venv\Scripts\activate
    pip install -r requirements.txt

    # Linux
    python3.11 -m venv .venv
    source .venv/bin/activate
    pip install -r requirements.txt

    # Development / Testing (pytest, ruff, black, isort, bandit, pyinstaller)
    pip install -r requirements-dev.txt
    ```

3.  **Environment Configuration**:
    The application supports optional `.env` file configuration via `python-dotenv`. You can create a `.env` file in the root directory to customize runtime and build behavior:

    | Environment Variable | Type | Default | Description |
    | :--- | :--- | :--- | :--- |
    | `UPNEXT_HEADLESS` | `int` (`0` or `1`) | `0` | If set to `1`, starts in headless mode (server only, no GUI window). |
    | `UPNEXT_HOST` | `str` | `127.0.0.1` (`0.0.0.0` in `UpNext-server`) | Network interface to bind (e.g. `0.0.0.0` or your Tailscale `100.x.y.z` IP). |
    | `UPNEXT_PORT` | `int` (`1`–`65535`) | `5000` (auto-fallback) | Overrides the preferred HTTP port checked before falling back to open ports. |
    | `UPNEXT_DISABLE_TRAY` | `int` (`0` or `1`) | `0` | If set to `1`, disables system tray icon integration at runtime. |
    | `UPNEXT_DATA_DIR` | `str` | `./data` | Overrides the directory used for SQLite `.db` files, backups, and `config.json`. |
    | `UPNEXT_ANDROID` | `int` (`0` or `1`) | `0` | Enables Android-specific WebView flags (`IS_ANDROID`) on the unified `/` interface. |
    | `UPNEXT_PUBLIC_DEMO` | `int` (`0` or `1`) | `0` | Opens SQLite read-only (`mode=ro&immutable=1`), skips auto-backups, and enables browser-local demo state (`demo_overlay.js`). |
    | `UPNEXT_DEMO_BANNER` | `str` | `""` | Displays a top demo notice banner with a **Reset Demo** button when set. |
    | `UPNEXT_BUILD_SERVER` | `int` (`0` or `1`) | `0` | Instructs `scripts/UpNext.spec` to compile the headless `UpNext-server` executable (`--server` sets this automatically). |

4.  **Run Application**:
    ```bash
    python manage.py run
    ```

5.  **Remote & Mobile Access (Tailscale & Standalone Android APK)**:
    - **Standalone Android APK (`packaging/android/`)**: Download `UpNext-android-arm64.apk` from **GitHub Releases** (or the **Build Android APK** GitHub Actions workflow), or build locally via [packaging/android/README.md](packaging/android/README.md). Runs the full UpNext engine locally on-device **and** supports linking remote `UpNext-server` databases using the unified responsive interface with hardware Back navigation.
    - **Mobile Browser / Tailscale**: Run headless bound to all interfaces (or your Tailscale `100.x.y.z` IP):
      ```bash
      python manage.py run --headless --host 0.0.0.0
      ```
      *(Note: compiled `UpNext-server` / `UpNext-server.exe` binds `0.0.0.0` automatically.)*
    - Open `http://100.x.y.z:5000/` in your mobile browser and use **Add to Home Screen** — the interface automatically adapts with the condensed mobile dock and full-width top search bar.

---

## 🛠️ Project Management

The [manage.py](manage.py) script is the central CLI for running, testing, building, and cleaning the project.

### Interactive Mode
When executed without arguments, `manage.py` starts an interactive text menu:
*   **Usage**:
    ```bash
    python manage.py
    ```
*   **Options Available Interactively**:
    - **run**: Prompt for headless mode, optional `0.0.0.0` LAN/Tailscale binding, or starting minimized.
    - **build**: Prompt for server-only or no-tray desktop executable compilation.
    - **clean**: Remove temporary build artifacts and Python caches.
    - **test**: Execute the automated `pytest` test suite.
    - **exit**: Cancel and exit safely.

### Commands

#### 1. Start the Application (`run`)
Launches the Flask backend and native `pywebview` GUI window (unless `--headless` is passed).

*   **Usage**:
    ```bash
    python manage.py run [--headless] [--minimized] [--mobile] [--host HOST] [--port PORT]
    ```
*   **Parameters**:
    | Parameter | Type | Default | Description |
    | :--- | :--- | :--- | :--- |
    | `--headless` | Flag | `False` | Run in headless mode (server only, no GUI window). |
    | `--minimized` | Flag | `False` | Start with the application window minimized to the system tray. |
    | `--mobile` | Flag | `False` | Sets `UPNEXT_ANDROID=1` when serving the unified responsive UI at `/` (for Android/touch testing). |
    | `--host` | `str` | `127.0.0.1` (or `UPNEXT_HOST`) | Host interface to bind (e.g. `0.0.0.0` or Tailscale `100.x.y.z` IP). |
    | `--port` | `int` | `5000` (or `UPNEXT_PORT`) | Explicit TCP port to bind. |

#### 2. Compile the Application (`build`)
Compiles UpNext into a standalone executable via PyInstaller (`scripts/UpNext.spec`).

*   **Usage**:
    ```bash
    python manage.py build [--server] [--no-tray]
    ```
*   **Parameters**:
    | Parameter | Type | Default | Description |
    | :--- | :--- | :--- | :--- |
    | `--server` | Flag | `False` | Build a server-only version (`UpNext-server`, no GUI, smaller bundle size). |
    | `--no-tray` | Flag | `False` | Disable system tray integration in the desktop executable. |

#### 3. Clean Build Artifacts (`clean`)
Removes temporary PyInstaller build directories, compiled caches (`__pycache__`, `.pyc`), and temporary packaging artifacts.

*   **Usage**:
    ```bash
    python manage.py clean
    ```
*   **Parameters**: None.

#### 4. Run Automated Tests (`test`)
Runs the isolated `pytest` test suite verifying data models, security guards, API endpoints, exports, and mocked external metadata providers.

*   **Usage**:
    ```bash
    python manage.py test
    ```
*   **Parameters**: None.

---

## 📄 License
This project is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE).
**Free for non-commercial use.**
