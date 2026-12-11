"""
TimeTrack Uninstaller (.exe wrapper)
====================================
Packaged as TimeTrackUninstall.exe by build_uninstaller.py.

Thin wrapper around uninstall.bat so there is ONE source of truth for the
uninstall steps (kill processes, remove startup + all scheduled tasks,
restore Task Manager, delete C:\\Program Files\\TimeTrack). The .exe:
  - requests admin via the embedded UAC manifest (--uac-admin)
  - asks for confirmation
  - runs the bundled uninstall.bat in its own visible console window so the
    admin can watch progress (the .bat ends with `pause`)

Do NOT place this .exe inside C:\\Program Files\\TimeTrack — the uninstall
deletes that folder.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tkinter as tk
from tkinter import messagebox

TITLE = "TimeTrack Uninstaller"


def _resource_dir() -> str:
    # PyInstaller --onefile extracts bundled data to sys._MEIPASS.
    return getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))


def main() -> int:
    root = tk.Tk()
    root.withdraw()

    bat = os.path.join(_resource_dir(), "uninstall.bat")
    if not os.path.isfile(bat):
        messagebox.showerror(TITLE, "uninstall.bat is missing from this build.")
        return 1

    if not messagebox.askyesno(
        TITLE,
        "This will completely remove TimeTrack from this PC:\n\n"
        "  • stop the agent\n"
        "  • remove it from startup and scheduled tasks\n"
        "  • delete C:\\Program Files\\TimeTrack\n\n"
        "Continue?",
        icon="warning",
    ):
        return 0

    try:
        proc = subprocess.run(
            ["cmd.exe", "/c", bat],
            creationflags=subprocess.CREATE_NEW_CONSOLE,
        )
    except OSError as e:
        messagebox.showerror(TITLE, f"Could not start the uninstaller:\n{e}")
        return 1

    still_there = os.path.isdir(r"C:\Program Files\TimeTrack")
    if proc.returncode == 0 and not still_there:
        messagebox.showinfo(TITLE, "TimeTrack was removed from this PC.")
        return 0

    messagebox.showwarning(
        TITLE,
        "Uninstall finished, but some files could not be removed.\n"
        "Restart the PC and run this uninstaller again.",
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())
