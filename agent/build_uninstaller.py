"""
Build TimeTrackUninstall.exe — a standalone, admin-elevating uninstaller.

Run: python build_uninstaller.py

Output:
  dist/TimeTrackUninstall.exe — give to admins to remove the agent from a PC.
  It wraps uninstall.bat (bundled inside), so keep uninstall.bat up to date.
"""

import os
import shutil
import sys

import PyInstaller.__main__

agent_dir = os.path.dirname(os.path.abspath(__file__))
dist_dir = os.path.join(agent_dir, "dist")
build_dir = os.path.join(agent_dir, "build_uninstaller")
uninstall_bat = os.path.join(agent_dir, "uninstall.bat")

if not os.path.isfile(uninstall_bat):
    sys.exit(f"ERROR: {uninstall_bat} not found")

if os.path.exists(build_dir):
    shutil.rmtree(build_dir)

PyInstaller.__main__.run([
    os.path.join(agent_dir, "uninstaller_exe.py"),
    "--onefile",
    "--noconsole",
    "--uac-admin",
    "--name=TimeTrackUninstall",
    "--icon=NONE",
    f"--add-data={uninstall_bat};.",
    f"--distpath={dist_dir}",
    f"--workpath={build_dir}",
    f"--specpath={build_dir}",
])

shutil.rmtree(build_dir, ignore_errors=True)

out = os.path.join(dist_dir, "TimeTrackUninstall.exe")
if not os.path.isfile(out):
    sys.exit("ERROR: TimeTrackUninstall.exe was not produced — see output above.")

print(f"\nBuild complete: {out} ({os.path.getsize(out) / 1024 / 1024:.1f} MB)")
