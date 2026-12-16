"""UpNext management CLI for running, building, testing, and cleaning the project."""

import argparse
import os
import subprocess
import sys

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:
    pass

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
if ROOT_DIR not in sys.path:
    sys.path.append(ROOT_DIR)


def _ensure_venv() -> None:
    """Re-exec inside the local virtual environment when invoked from global Python."""
    venv_dir = None
    for candidate_name in (".venv", "venv"):
        candidate = os.path.join(ROOT_DIR, candidate_name)
        if os.path.isdir(candidate):
            venv_dir = candidate
            break

    if venv_dir and os.path.normcase(os.path.abspath(sys.prefix)) != os.path.normcase(
        os.path.abspath(venv_dir)
    ):
        python_exe = (
            os.path.join(venv_dir, "Scripts", "python.exe")
            if sys.platform == "win32"
            else os.path.join(venv_dir, "bin", "python")
        )
        if os.path.exists(python_exe):
            result = subprocess.run([python_exe] + sys.argv, check=False)
            sys.exit(result.returncode)


def _run_tests() -> int:
    """Execute the automated pytest suite."""
    result = subprocess.run([sys.executable, "-m", "pytest"], cwd=ROOT_DIR, check=False)
    return result.returncode


def main() -> None:
    """Main entry point for project management."""
    _ensure_venv()

    from app import create_app
    from app.config import (
        ALL_INTERFACES_HOST,
        resolve_runtime_host,
        resolve_runtime_port,
    )
    from app.services.lifecycle import run_application_stack
    from app.utils.logging_setup import setup_logging
    from scripts import build, clean

    setup_logging()

    def run_interactive() -> None:
        print("==================================================")
        print("              UpNext CLI Manager                  ")
        print("==================================================")
        print("\nPlease select a command:")
        print("  1) run   - Start the development server and launch UI")
        print("  2) build - Compile the application into a standalone executable")
        print("  3) clean - Remove temporary build artifacts and cache files")
        print("  4) test  - Run the automated pytest test suite")
        print("  5) exit  - Cancel and exit\n")

        try:
            choice = input("Select an option (1-5): ").strip()
        except (KeyboardInterrupt, EOFError):
            print("\nExiting.")
            sys.exit(0)

        if choice == "1":
            try:
                hl = input("Run in headless mode (no GUI)? (y/N): ").strip().lower()
                headless = hl in ("y", "yes") or (
                    os.environ.get("UPNEXT_HEADLESS") == "1"
                )
                cli_host = None
                minimized = False
                if headless:
                    remote_ans = (
                        input(
                            "Bind to all interfaces (0.0.0.0) for LAN/Tailscale access? (y/N): "
                        )
                        .strip()
                        .lower()
                    )
                    if remote_ans in ("y", "yes"):
                        cli_host = ALL_INTERFACES_HOST
                else:
                    min_arg = (
                        input("Start minimized to the system tray? (y/N): ")
                        .strip()
                        .lower()
                    )
                    minimized = min_arg in ("y", "yes")
            except (KeyboardInterrupt, EOFError):
                print("\nExiting.")
                sys.exit(0)
            host = resolve_runtime_host(cli_host)
            port = resolve_runtime_port(host)
            run_application_stack(
                create_app, host, port, headless=headless, minimized=minimized
            )
        elif choice == "2":
            try:
                so = (
                    input("Build server-only version (no GUI)? (y/N): ").strip().lower()
                )
                server_only = so in ("y", "yes")
                no_tray = False
                if not server_only:
                    nt = (
                        input("Disable system tray in desktop build? (y/N): ")
                        .strip()
                        .lower()
                    )
                    no_tray = nt in ("y", "yes")
            except (KeyboardInterrupt, EOFError):
                print("\nExiting.")
                sys.exit(0)
            build.build_project(server_only=server_only, no_tray=no_tray)
        elif choice == "3":
            clean.clean_project()
        elif choice == "4":
            sys.exit(_run_tests())
        elif choice == "5":
            print("Exiting.")
            sys.exit(0)
        else:
            print("Invalid option. Exiting.")
            sys.exit(1)

    if len(sys.argv) == 1:
        run_interactive()
        sys.exit(0)

    parser = argparse.ArgumentParser(
        description="UpNext Management CLI",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "Examples:\n"
            "  python manage.py run\n"
            "  python manage.py build --server\n"
            "  python manage.py clean\n"
            "  python manage.py test"
        ),
    )
    subparsers = parser.add_subparsers(dest="command", help="Operational commands")

    run_parser = subparsers.add_parser(
        "run", help="Start the development server and launch UI"
    )
    run_parser.add_argument(
        "--headless", action="store_true", help="Run in headless mode (no GUI)"
    )
    run_parser.add_argument(
        "--minimized", action="store_true", help="Start with window minimized to tray"
    )
    run_parser.add_argument(
        "--mobile",
        action="store_true",
        help="Serve the touch-native /mobile UI by default (great for touchscreen testing)",
    )
    run_parser.add_argument(
        "--host",
        type=str,
        default=None,
        help="Host interface to bind (e.g. 0.0.0.0 or Tailscale IP; overrides UPNEXT_HOST)",
    )
    run_parser.add_argument(
        "--port",
        type=int,
        default=None,
        help="Port to bind (overrides UPNEXT_PORT)",
    )

    build_parser = subparsers.add_parser(
        "build", help="Compile the application into a standalone executable"
    )
    build_parser.add_argument(
        "--server",
        action="store_true",
        help="Build server-only version (no GUI, smaller size)",
    )
    build_parser.add_argument(
        "--no-tray",
        action="store_true",
        help="Disable system tray integration in desktop build",
    )

    subparsers.add_parser(
        "clean", help="Remove temporary build artifacts and cache files"
    )
    subparsers.add_parser("test", help="Run the automated pytest suite")

    args = parser.parse_args()

    if args.command == "run":
        if args.mobile:
            os.environ["UPNEXT_ANDROID"] = "1"
        is_headless = args.headless or os.environ.get("UPNEXT_HEADLESS") == "1"
        host = resolve_runtime_host(args.host)
        port = resolve_runtime_port(host, cli_port=args.port)
        run_application_stack(
            create_app, host, port, headless=is_headless, minimized=args.minimized
        )
    elif args.command == "build":
        build.build_project(server_only=args.server, no_tray=args.no_tray)
    elif args.command == "clean":
        clean.clean_project()
    elif args.command == "test":
        sys.exit(_run_tests())
    else:
        parser.print_help()
        sys.exit(1)


if __name__ == "__main__":
    main()
