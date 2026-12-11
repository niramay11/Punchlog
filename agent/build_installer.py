"""
Build the single-file TimeTrack installer.

Pipeline:
  1. Run build.py to produce TimeTrackAgent.exe (one multi-mode binary —
     v1.0.8+) at dist/TimeTrackAgent.exe.
  2. PyInstaller-pack installer.py into dist/TimeTrackSetup.exe with
     TimeTrackAgent.exe embedded as an --add-data resource and a UAC
     manifest requesting admin elevation on launch.

Output (exactly two binaries — nothing else):
  dist/TimeTrackAgent.exe   — update payload, published via superadmin panel
  dist/TimeTrackSetup.exe   — distribute to employees for new-device installs

Run: python build_installer.py
"""

import os
import shutil
import subprocess
import sys

import PyInstaller.__main__

agent_dir = os.path.dirname(os.path.abspath(__file__))
dist_dir = os.path.join(agent_dir, "dist")
build_dir = os.path.join(agent_dir, "build")
agent_binary = os.path.join(dist_dir, "TimeTrackAgent.exe")
installer_path = os.path.join(dist_dir, "TimeTrackSetup.exe")

# v1.0.8+ ships ONE multi-mode binary — the agent dispatches on `--mode=<X>`.
REQUIRED_BINARIES = ["TimeTrackAgent.exe"]

# ────────────────────────────────────────────────────────────────────
# Step 1 — produce TimeTrackAgent.exe via build.py
# ────────────────────────────────────────────────────────────────────
print("=" * 60)
print("[1/2] Running build.py to produce TimeTrackAgent.exe...")
print("=" * 60)
rc = subprocess.call([sys.executable, os.path.join(agent_dir, "build.py")])
if rc != 0:
    print(f"\nbuild.py failed with exit code {rc} — aborting.")
    sys.exit(rc)

if not os.path.isfile(agent_binary):
    print(f"\nERROR: build.py finished but {agent_binary} is missing.")
    sys.exit(1)

# ────────────────────────────────────────────────────────────────────
# Step 2 — PyInstaller-pack installer.py with TimeTrackAgent.exe embedded
# ────────────────────────────────────────────────────────────────────
print("\n" + "=" * 60)
print("[2/2] Packing installer.py into TimeTrackSetup.exe...")
print("=" * 60)

# Clean the build dir between PyInstaller runs (build.py left state behind)
if os.path.exists(build_dir):
    shutil.rmtree(build_dir, ignore_errors=True)

# Remove any prior TimeTrackSetup.exe so a failure is obvious
if os.path.exists(installer_path):
    try:
        os.remove(installer_path)
    except Exception:
        pass

# --add-data syntax on Windows is "src;dst" — semicolon, not colon.
# dst="." extracts to the root of sys._MEIPASS at runtime. We point
# directly at dist/TimeTrackAgent.exe (the build.py output) — no
# intermediate folder layout needed.
add_data_args = [
    f"--add-data={os.path.join(dist_dir, name)};."
    for name in REQUIRED_BINARIES
]

# uninstall.bat ships embedded in the installer; on install it gets
# copied into C:\Program Files\TimeTrack\ so admins can run it later
# without needing a separate file transfer.
uninstall_bat = os.path.join(agent_dir, "uninstall.bat")
if os.path.isfile(uninstall_bat):
    add_data_args.append(f"--add-data={uninstall_bat};.")
else:
    print(f"WARNING: uninstall.bat not found at {uninstall_bat} — installer "
          "will work but won't bundle the uninstaller.")

PyInstaller.__main__.run([
    os.path.join(agent_dir, "installer.py"),
    "--onefile",
    "--noconsole",
    "--name=TimeTrackSetup",
    "--icon=NONE",
    "--uac-admin",                # embed a manifest requesting admin elevation
    f"--distpath={dist_dir}",
    f"--workpath={build_dir}",
    f"--specpath={agent_dir}",
    *add_data_args,
])

# ────────────────────────────────────────────────────────────────────
# Report
# ────────────────────────────────────────────────────────────────────
print("\n" + "=" * 60)
if os.path.exists(installer_path):
    setup_mb = os.path.getsize(installer_path) / (1024 * 1024)
    agent_mb = os.path.getsize(agent_binary) / (1024 * 1024) if os.path.isfile(agent_binary) else 0
    print("Build complete!")
    print()
    print(f"  TimeTrackSetup.exe  ({setup_mb:.1f} MB)  — new-device installer")
    print(f"  TimeTrackAgent.exe  ({agent_mb:.1f} MB)  — update payload")
    print()
    print("Distribute TimeTrackSetup.exe to employees for fresh installs.")
    print("Upload TimeTrackAgent.exe to R2 and publish from the superadmin panel")
    print("to auto-update existing agents.")
else:
    print("ERROR: TimeTrackSetup.exe was not produced — see PyInstaller output above.")
    sys.exit(1)
print("=" * 60)
