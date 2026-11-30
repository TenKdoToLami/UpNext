"""
Build-time configuration flags.

These values can be overridden at build time (e.g. ``manage.py build --no-tray``)
or at runtime via ``UPNEXT_DISABLE_TRAY=1``.
"""

import os

# START_CONFIG
ENABLE_TRAY = os.environ.get("UPNEXT_DISABLE_TRAY") != "1"
# END_CONFIG
