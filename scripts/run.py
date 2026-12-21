"""
Main Application Entry Point (Frozen/Production).

This script is used by PyInstaller to launch the application using the shared
lifecycle service so behavior remains consistent with development runs.
"""

import argparse
import logging
import os
import sys

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:
    pass

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.append(ROOT_DIR)

from app import create_app
from app.config import resolve_runtime_host, resolve_runtime_port
from app.services.lifecycle import run_application_stack
from app.utils.logging_setup import setup_logging

setup_logging("UpNext_App")
logger = logging.getLogger("run")


def main() -> None:
    """Parse runtime flags and launch the UpNext application stack."""
    if getattr(sys, "frozen", False):
        os.chdir(os.path.dirname(sys.executable))

    parser = argparse.ArgumentParser(description="UpNext Application")
    parser.add_argument("--headless", action="store_true", help="Run in headless mode")
    parser.add_argument(
        "--mobile",
        action="store_true",
        help="Bind to 0.0.0.0 in headless mode for LAN/mobile browser access",
    )
    parser.add_argument("--minimized", action="store_true", help="Start minimized")
    parser.add_argument(
        "--host",
        type=str,
        default=None,
        help="Host interface to bind (e.g. 0.0.0.0 or Tailscale IP)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=None,
        help="Port to bind (overrides UPNEXT_PORT)",
    )

    exe_name = os.path.basename(sys.executable).lower()
    default_headless = "-server" in exe_name

    args, _unknown = parser.parse_known_args()

    is_headless = (
        args.headless
        or args.mobile
        or default_headless
        or os.environ.get("UPNEXT_HEADLESS") == "1"
    )
    host_arg = args.host or ("0.0.0.0" if args.mobile else None)  # nosec B104
    host = resolve_runtime_host(host_arg, default_server=default_headless)
    port = resolve_runtime_port(host, cli_port=args.port)

    run_application_stack(
        create_app, host, port, headless=is_headless, minimized=args.minimized
    )


if __name__ == "__main__":
    main()
