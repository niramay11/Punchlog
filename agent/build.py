"""
Build script — packages the agent into a single .exe using PyInstaller.

v1.0.8+ ships ONE multi-mode binary instead of four (Agent, BreakDialog,
UpdateDialog, Updater). The break dialog, update dialog, and updater are
all reached via `TimeTrackAgent.exe --mode=<X>`. Collapsing the four
binaries removes ~30 MB of duplicated Python + tkinter runtime, so the
update payload drops from ~51 MB to ~22 MB.

Run: python build.py             # just the agent binary (update payload)
     python build_installer.py    # both binaries (setup + agent)

Output:
  dist/TimeTrackAgent.exe         — single binary; the update payload
                                    published via the superadmin panel
"""

import PyInstaller.__main__
import hashlib
import os
import shutil
import sys

# Read AGENT_VERSION without importing config (which pulls in heavy deps).
agent_dir_for_version = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, agent_dir_for_version)
import config  # noqa: E402
AGENT_VERSION = getattr(config, "AGENT_VERSION", "unknown")

agent_dir = os.path.dirname(os.path.abspath(__file__))
dist_dir = os.path.join(agent_dir, "dist")
build_dir = os.path.join(agent_dir, "build")

# Clean previous build
for d in [dist_dir, build_dir]:
    if os.path.exists(d):
        shutil.rmtree(d)

# --- Build TimeTrackAgent.exe (multi-mode: agent | break-dialog | update-dialog | updater) ---
print("=" * 50)
print(f"Building TimeTrackAgent.exe v{AGENT_VERSION} (multi-mode)...")
print("=" * 50)

PyInstaller.__main__.run(
    [
        os.path.join(agent_dir, "main.py"),
        "--onefile",
        "--noconsole",
        "--name=TimeTrackAgent",
        "--icon=NONE",
        f"--distpath={dist_dir}",
        f"--workpath={build_dir}",
        f"--specpath={agent_dir}",
        # Hidden imports for Windows
        "--hidden-import=pynput.keyboard._win32",
        "--hidden-import=pynput.mouse._win32",
        "--hidden-import=win32api",
        "--hidden-import=win32con",
        "--hidden-import=win32security",
        "--hidden-import=win32process",
        "--hidden-import=ntsecuritycon",
        "--hidden-import=win32ts",
        "--hidden-import=win32gui",
        "--hidden-import=pystray._win32",
        # The multi-mode dispatch lazy-imports these via --mode=<X>; PyInstaller
        # can't infer them from static analysis, so list explicitly.
        "--hidden-import=ui.break_dialog_process",
        "--hidden-import=ui.update_dialog_process",
        "--hidden-import=ui.overtime_dialog_process",
        "--hidden-import=ui.warning_toast_process",
        "--hidden-import=updater",
        # live_view_process runs as a completely separate process
        # (--mode=live-view, its own mutex) — see LIVE_SCREEN_VIEW_PLAN.md —
        # but it's still dispatched the same lazy-import way, so it needs the
        # same explicit listing as the dialog modes above.
        "--hidden-import=live_view_process",
        # The websocket streaming transport inside live_view_process imports
        # `realtime` lazily (function-level, inside _stream_session_ws). If
        # PyInstaller misses it the frozen exe silently degrades to the slow
        # R2-only fallback for every session — so list it (and its websocket
        # backend) explicitly rather than trusting bytecode analysis.
        "--hidden-import=realtime",
        "--hidden-import=websockets",
        # app_usage_process also runs as a completely separate process
        # (--mode=app-usage, its own mutex) — see APP_USAGE_TRACKING_PLAN.md.
        # Same lazy-import dispatch, so it needs the same explicit listing.
        "--hidden-import=app_usage_process",
        # ai_usage_process — same story again (--mode=ai-usage, its own mutex,
        # its own queue). See ai_usage_process.py's module docstring.
        "--hidden-import=ai_usage_process",
        # Include all agent modules
        "--add-data=config.py;.",
        "--add-data=core;core",
        "--add-data=services;services",
        "--add-data=ui;ui",
        "--add-data=utils;utils",
        "--add-data=service_wrapper.py;.",
        "--add-data=updater.py;.",
        "--add-data=live_view_process.py;.",
        "--add-data=app_usage_process.py;.",
        "--add-data=ai_usage_process.py;.",
    ],
)

# --- Report ---
src = os.path.join(dist_dir, "TimeTrackAgent.exe")
print("\n" + "=" * 50)
print("Build complete!")
print(f"  Binary: {src}")
sha256 = None
if os.path.exists(src):
    print(f"  Size:   {os.path.getsize(src) / (1024 * 1024):.1f} MB")
    digest = hashlib.sha256()
    with open(src, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    sha256 = digest.hexdigest()
    print(f"  SHA256: {sha256}")
print()
print("To publish this version (update payload for existing agents):")
print(f"  1. Upload {src} to R2 as TimeTrackAgent-{AGENT_VERSION}.exe")
print(f"  2. Publish v{AGENT_VERSION} from the superadmin panel using that .exe URL")
if sha256:
    print(f"     Paste the SHA256 above into the release's hash field too —")
    print("     it's what lets a customer's IT team pre-approve this build in")
    print("     their Application Control (WDAC/AppLocker) policy before")
    print("     rollout, instead of finding out via a failed update. See")
    print("     APPLICATION_CONTROL_UPDATE_FAILURES.md.")
print()
print("For new-device installs, run build_installer.py to also produce")
print("TimeTrackSetup.exe alongside this binary.")
print("=" * 50)
