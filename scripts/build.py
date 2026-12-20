"""Production binary builder for UpNext using PyInstaller."""

import logging
import os
import shutil
import subprocess
import sys

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger("Builder")


def build_project(server_only: bool = False, no_tray: bool = False) -> None:
    """Orchestrate the PyInstaller build process to create a standalone executable."""
    logger.info(
        "Starting %sproduction build process...",
        "SERVER-ONLY " if server_only else ("STANDARD (NO-TRAY) " if no_tray else ""),
    )

    root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    spec_file = os.path.join(root_dir, "scripts", "UpNext.spec")
    python_exe = sys.executable

    env = os.environ.copy()
    if server_only:
        env["UPNEXT_BUILD_SERVER"] = "1"
    else:
        env.pop("UPNEXT_BUILD_SERVER", None)

    if no_tray:
        env["UPNEXT_BUILD_NO_TRAY"] = "1"
    else:
        env.pop("UPNEXT_BUILD_NO_TRAY", None)

    try:
        subprocess.run(
            [python_exe, "-m", "PyInstaller", spec_file, "--noconfirm", "--clean"],
            check=True,
            env=env,
        )
        logger.info("PyInstaller compilation successful.")
    except Exception as exc:
        logger.error("Build failed during compilation phase: %s", exc)
        sys.exit(1)

    exe_suffix = ".exe" if os.name == "nt" else ""
    exe_name = ("UpNext-server" if server_only else "UpNext") + exe_suffix
    dist_exe = os.path.join(root_dir, "dist", exe_name)
    target_exe = os.path.join(root_dir, exe_name)

    if os.path.exists(dist_exe):
        try:
            if os.path.exists(target_exe):
                os.remove(target_exe)
            shutil.move(dist_exe, target_exe)
            logger.info("Executable moved to root: %s", os.path.basename(target_exe))

            if os.name != "nt" and not server_only:
                _create_linux_desktop_entry(root_dir)
        except Exception as exc:
            logger.error("Post-build artifact move failed: %s", exc)
            sys.exit(1)
    else:
        logger.error("Build artifact not found in 'dist' directory.")
        sys.exit(1)

    _cleanup_build_artifacts(root_dir, target_exe)
    logger.info("Build operation completed successfully.")


def _create_linux_desktop_entry(root_dir: str) -> None:
    """Copy Linux packaging templates and icon to the root directory for local builds."""
    pkg_dir = os.path.join(root_dir, "packaging", "linux")

    src_icon = os.path.join(root_dir, "app", "static", "img", "icon.png")
    dst_icon = os.path.join(root_dir, "icon.png")
    if os.path.exists(src_icon):
        shutil.copy(src_icon, dst_icon)

    src_desktop = os.path.join(pkg_dir, "UpNext.desktop")
    dst_desktop = os.path.join(root_dir, "UpNext.desktop")
    if os.path.exists(src_desktop):
        shutil.copy(src_desktop, dst_desktop)
        os.chmod(dst_desktop, 0o755)
        logger.info(
            "Linux Desktop entry template copied (install.sh fills __APP_DIR__)."
        )
    else:
        logger.warning("Template not found: %s", src_desktop)

    for script_name in ("install.sh", "uninstall.sh"):
        src_script = os.path.join(pkg_dir, script_name)
        dst_script = os.path.join(root_dir, script_name)
        if os.path.exists(src_script):
            shutil.copy(src_script, dst_script)
            os.chmod(dst_script, 0o755)
            logger.info("Copied %s.", script_name)


def _cleanup_build_artifacts(root_dir: str, target_exe: str) -> None:
    """Remove temporary filesystem objects created during the build."""
    for folder in ("build", "dist"):
        path = os.path.join(root_dir, folder)
        if os.path.exists(path):
            shutil.rmtree(path)

    logger.info("-" * 30)
    logger.info("Build Complete!")
    if target_exe:
        logger.info("   - Executable: %s", os.path.basename(target_exe))


if __name__ == "__main__":
    build_project()
