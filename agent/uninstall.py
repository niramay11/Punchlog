"""
TimeTrack Agent Uninstaller
Run with admin privileges to remove the agent.
"""

import os
import sys
import subprocess
import winreg
import logging
import psutil

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger("Uninstaller")

APP_NAME = "TimeTrackAgent"


def remove_registry_startup():
    """Remove from Windows startup registry."""
    for hive in [winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER]:
        try:
            key = winreg.OpenKey(
                hive,
                r"Software\Microsoft\Windows\CurrentVersion\Run",
                0,
                winreg.KEY_SET_VALUE,
            )
            winreg.DeleteValue(key, APP_NAME)
            winreg.CloseKey(key)
            logger.info(f"[OK] Removed from registry ({hive})")
        except FileNotFoundError:
            pass
        except PermissionError:
            logger.warning(f"[WARN] No permission to modify registry ({hive})")


def remove_scheduled_task():
    """Remove the scheduled task."""
    result = subprocess.run(
        ["schtasks", "/Delete", "/TN", APP_NAME, "/F"],
        capture_output=True,
        text=True,
    )
    if result.returncode == 0:
        logger.info("[OK] Scheduled task removed")
    else:
        logger.info("[INFO] No scheduled task found")


def kill_agent_processes():
    """Kill any running agent processes."""
    killed = 0
    for proc in psutil.process_iter(["name", "cmdline"]):
        try:
            cmdline = " ".join(proc.info.get("cmdline") or [])
            if "TimeTrackAgent" in cmdline or "main.py" in cmdline:
                proc.kill()
                killed += 1
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            pass
    logger.info(f"[OK] Killed {killed} agent process(es)")


def main():
    logger.info("=" * 50)
    logger.info("  TimeTrack Agent Uninstaller")
    logger.info("=" * 50)

    kill_agent_processes()
    remove_registry_startup()
    remove_scheduled_task()

    logger.info("")
    logger.info("[OK] Uninstall complete. You may delete the agent folder.")


if __name__ == "__main__":
    main()
