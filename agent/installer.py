"""
TimeTrack Single-File Installer
================================
Replaces setup.bat with a single TimeTrackSetup.exe that:
  - Requires admin (UAC manifest is embedded by PyInstaller --uac-admin)
  - Asks for User ID + API Key via a tiny Tkinter form
  - Extracts the 4 bundled binaries (Agent, BreakDialog, UpdateDialog,
    Updater) to C:\\Program Files\\TimeTrack\\
  - Mirrors every step of setup.bat (perms, scheduled tasks, registry,
    hidden+system folder, start agent)
  - Refuses to overwrite an existing install (Option 1)

Build via build_installer.py (do NOT just run PyInstaller on this file —
build_installer.py is responsible for producing the 4 .exes first, then
embedding them as --add-data resources).
"""

from __future__ import annotations

import ctypes
import json
import logging
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import tkinter as tk
from datetime import datetime
from tkinter import messagebox

# ────────────────────────────────────────────────────────────────────
# Constants — kept aligned with setup.bat (lines 24-25, 43, 86, 92, 96)
# ────────────────────────────────────────────────────────────────────
INSTALL_DIR = r"C:\Program Files\TimeTrack"
SUPABASE_URL = "https://wqyivpbsqlamyulboila.supabase.co"
SUPABASE_KEY = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
    "eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndxeWl2cGJzcWxhbXl1bGJvaWxhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5Njc4OTUsImV4cCI6MjExMjU0Mzg5NX0."
    "dMYSstcm6p6WJHbZHD1bwMubxT8hVIPsDZCy2MTU264"
)

# v1.0.8+ ships ONE multi-mode binary instead of four. The agent itself
# serves as the break dialog, update dialog, and updater (selected via
# `--mode=<X>`), which removes ~30 MB of duplicated Python + tkinter and
# drops the update payload from ~51 MB to ~22 MB.
BINARIES = ("TimeTrackAgent.exe",)

# Process names we may need to kill when reinstalling — includes the
# auxiliary v1.0.7 binaries so an upgrade-in-place doesn't leave them
# running as orphans before we delete them.
LEGACY_PROCESS_NAMES = (
    "TimeTrackAgent.exe",
    "BreakDialog.exe",
    "UpdateDialog.exe",
    "TimeTrackUpdater.exe",
)

# When run as PyInstaller --onefile, sys._MEIPASS is the temp extraction dir
# containing the bundled binaries. When run from source it's the script dir.
RESOURCE_DIR = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))

# Suppress brief console flashes on subprocess calls
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

# Log file — kept in %TEMP% so failures are diagnosable even if the install
# dir doesn't exist. Path is shown to the user on error.
_log_path = os.path.join(
    tempfile.gettempdir(),
    f"TimeTrackSetup-{datetime.now().strftime('%Y%m%d-%H%M%S')}.log",
)
logging.basicConfig(
    filename=_log_path,
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("TimeTrackSetup")


# ────────────────────────────────────────────────────────────────────
# OS / privilege helpers
# ────────────────────────────────────────────────────────────────────
def is_admin() -> bool:
    """Return True if running with admin rights."""
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


def is_already_installed() -> bool:
    """Heuristic: the agent binary exists in the install dir."""
    return os.path.isfile(os.path.join(INSTALL_DIR, "TimeTrackAgent.exe"))


def load_existing_credentials() -> tuple[str, str]:
    """Read user_id + api_key from a prior install so a reinstall can
    pre-fill the form. Returns ('', '') if the file is missing or invalid.
    """
    path = os.path.join(INSTALL_DIR, "agent_credentials.json")
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return str(data.get("user_id") or ""), str(data.get("api_key") or "")
    except (FileNotFoundError, json.JSONDecodeError, OSError, ValueError):
        return "", ""


def _run(args, **kwargs) -> subprocess.CompletedProcess:
    """Run a subprocess silently (no console flash). Log the command."""
    logger.info("Run: %s", args)
    kwargs.setdefault("creationflags", _NO_WINDOW)
    kwargs.setdefault("stdout", subprocess.DEVNULL)
    kwargs.setdefault("stderr", subprocess.DEVNULL)
    return subprocess.run(args, **kwargs)


# ────────────────────────────────────────────────────────────────────
# Install steps (each idempotent / safe to retry)
# ────────────────────────────────────────────────────────────────────
def step_create_dir() -> None:
    os.makedirs(INSTALL_DIR, exist_ok=True)


def step_copy_binaries() -> None:
    for name in BINARIES:
        src = os.path.join(RESOURCE_DIR, name)
        dst = os.path.join(INSTALL_DIR, name)
        if not os.path.isfile(src):
            raise RuntimeError(f"Bundled binary missing from installer: {name}")
        shutil.copy2(src, dst)
    # One-time cleanup: a reinstall on top of v1.0.7 leaves three orphan
    # binaries that v1.0.8+ no longer needs. Removing them keeps the
    # install dir tidy and prevents confusion ("why is there an updater
    # exe if everything's in TimeTrackAgent?").
    for stale in ("BreakDialog.exe", "UpdateDialog.exe", "TimeTrackUpdater.exe"):
        p = os.path.join(INSTALL_DIR, stale)
        try:
            os.remove(p)
        except (FileNotFoundError, PermissionError, OSError):
            pass


def step_write_credentials(user_id: str, api_key: str) -> None:
    path = os.path.join(INSTALL_DIR, "agent_credentials.json")
    payload = {
        "user_id": user_id,
        "api_key": api_key,
        "supabase_url": SUPABASE_URL,
        "supabase_key": SUPABASE_KEY,
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)


def step_create_logs_dir() -> None:
    os.makedirs(os.path.join(INSTALL_DIR, "logs"), exist_ok=True)


def step_copy_uninstaller() -> None:
    """Drop uninstall.bat alongside the agent so admins can remove the
    install later without needing a separate file transfer. The .bat
    handles process kill, registry cleanup, scheduled-task deletion,
    and folder removal in one shot — see uninstall.bat for details."""
    src = os.path.join(RESOURCE_DIR, "uninstall.bat")
    if not os.path.isfile(src):
        # Don't fail the install if the resource is missing — older
        # builds may not bundle it. Admins can still uninstall manually.
        logger.warning("uninstall.bat not bundled — skipping copy")
        return
    shutil.copy2(src, os.path.join(INSTALL_DIR, "uninstall.bat"))


def step_set_permissions() -> None:
    """Match setup.bat lines 77-81."""
    _run(["icacls", INSTALL_DIR, "/inheritance:r"])
    _run(["icacls", INSTALL_DIR, "/grant:r", "SYSTEM:(OI)(CI)F"])
    _run(["icacls", INSTALL_DIR, "/grant:r", "Administrators:(OI)(CI)F"])
    _run(["icacls", INSTALL_DIR, "/grant:r", "Users:(OI)(CI)RX"])
    _run(["icacls", os.path.join(INSTALL_DIR, "logs"), "/grant:r", "Users:(OI)(CI)M"])


def step_hide_folder() -> None:
    """Option B: hide install folder so casual users don't see it in Explorer."""
    _run(["attrib", "+h", "+s", INSTALL_DIR])


def step_clean_stale() -> None:
    """Kill any leftover agent processes + stale HKCU startup entries.
    Includes legacy v1.0.7 process names so a clean reinstall over an old
    install doesn't leave orphan dialog/updater processes running."""
    for proc in LEGACY_PROCESS_NAMES:
        _run(["taskkill", "/F", "/IM", proc])
    _run([
        "reg", "delete",
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
        "/v", "TimeTrackAgent", "/f",
    ])
    # Brief settle — kills take a moment to release file handles
    time.sleep(1)


def step_register_autostart() -> None:
    """Match setup.bat lines 86-96. Registry + 2 scheduled tasks."""
    agent_path = os.path.join(INSTALL_DIR, "TimeTrackAgent.exe")

    # HKLM Run entry
    _run([
        "reg", "add",
        r"HKLM\Software\Microsoft\Windows\CurrentVersion\Run",
        "/v", "TimeTrackAgent",
        "/t", "REG_SZ",
        "/d", f'"{agent_path}"',
        "/f",
    ])

    # Delete any pre-existing tasks so /Create succeeds cleanly
    for task in ("TimeTrackAgent", "TimeTrackAgentBoot", "TimeTrackAgentWatchdog", "TimeTrackLiveView"):
        _run(["schtasks", "/Delete", "/TN", task, "/F"])

    # Logon task — start agent when user logs in
    _run([
        "schtasks", "/Create",
        "/TN", "TimeTrackAgent",
        "/TR", f'"{agent_path}"',
        "/SC", "ONLOGON",
        "/RL", "HIGHEST",
        "/F",
    ])

    # Watchdog task — re-launch every minute if agent died (mutex blocks dups)
    _run([
        "schtasks", "/Create",
        "/TN", "TimeTrackAgentWatchdog",
        "/TR", f'"{agent_path}"',
        "/SC", "MINUTE", "/MO", "1",
        "/RL", "HIGHEST",
        "/F",
    ])

    # Live screen view — a COMPLETELY SEPARATE process from TimeTrackAgent
    # (own mutex, own scheduled task, own binary invocation via --mode).
    # Registered unconditionally, same as the other tasks: the process
    # itself checks the per-company live_view feature flag at boot and
    # exits immediately if it's off, mirroring how screenshots_enabled is
    # a runtime check rather than an install-time one. This also means a
    # company turning the feature on later doesn't require a re-install —
    # it takes effect on this task's next minute-interval run.
    # See LIVE_SCREEN_VIEW_PLAN.md.
    _run([
        "schtasks", "/Create",
        "/TN", "TimeTrackLiveView",
        "/TR", f'"{agent_path}" --mode=live-view',
        "/SC", "MINUTE", "/MO", "1",
        "/RL", "HIGHEST",
        "/F",
    ])


def step_start_agent() -> None:
    """Spawn the agent detached so it survives this installer exiting."""
    agent_path = os.path.join(INSTALL_DIR, "TimeTrackAgent.exe")
    subprocess.Popen(
        [agent_path],
        cwd=INSTALL_DIR,
        close_fds=True,
        creationflags=(
            _NO_WINDOW
            | getattr(subprocess, "DETACHED_PROCESS", 0)
            | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        ),
    )


# Step order matters: clean BEFORE copy (otherwise we kill the agent we just
# launched), permissions BEFORE hide (so icacls operates on a visible folder).
INSTALL_STEPS = (
    ("Cleaning stale processes",   step_clean_stale),
    ("Creating install directory", step_create_dir),
    ("Copying agent files",        step_copy_binaries),
    ("Bundling uninstaller",       step_copy_uninstaller),
    ("Creating logs directory",    step_create_logs_dir),
    # write_credentials handled inline (needs user_id/api_key args)
    ("Setting folder permissions", step_set_permissions),
    ("Hiding install folder",      step_hide_folder),
    ("Registering auto-start",     step_register_autostart),
    ("Starting agent",             step_start_agent),
)


def do_install(user_id: str, api_key: str, progress_cb=None) -> None:
    """Run the install. Calls progress_cb(step_idx, total, msg) per step."""
    # Build a step list with credentials injected at the right point
    steps = [
        ("Cleaning stale processes",   step_clean_stale),
        ("Creating install directory", step_create_dir),
        ("Copying agent files",        step_copy_binaries),
        ("Bundling uninstaller",       step_copy_uninstaller),
        ("Writing credentials",        lambda: step_write_credentials(user_id, api_key)),
        ("Creating logs directory",    step_create_logs_dir),
        ("Setting folder permissions", step_set_permissions),
        ("Hiding install folder",      step_hide_folder),
        ("Registering auto-start",     step_register_autostart),
        ("Starting agent",             step_start_agent),
    ]
    total = len(steps)
    for idx, (msg, fn) in enumerate(steps):
        logger.info("Step %d/%d: %s", idx + 1, total, msg)
        if progress_cb:
            progress_cb(idx, total, msg)
        try:
            fn()
        except Exception as e:
            logger.exception("Step '%s' failed: %s", msg, e)
            raise RuntimeError(f"{msg} failed: {e}")
    if progress_cb:
        progress_cb(total, total, "Done")


# ────────────────────────────────────────────────────────────────────
# UI
# ────────────────────────────────────────────────────────────────────
_BG_DARK = "#0a0a14"
_CARD = "#1a1a2e"
_FG = "#e0e0e0"
_MUTED = "#8888aa"
_INPUT_BG = "#0f1a30"
_BORDER = "#2a2a4a"
_ACCENT = "#22c55e"
_ACCENT_HOVER = "#16a34a"
_DANGER = "#ef4444"


class InstallerApp:
    def __init__(self):
        self.root = tk.Tk()
        self.root.title("TimeTrack Setup")
        self.root.geometry("500x360")
        self.root.configure(bg=_BG_DARK)
        self.root.resizable(False, False)
        try:
            self.root.eval("tk::PlaceWindow . center")
        except Exception:
            pass

        self._frame: tk.Frame | None = None
        self.user_id_var = tk.StringVar()
        self.api_key_var = tk.StringVar()
        self.error_var = tk.StringVar()
        self.progress_msg = tk.StringVar(value="Preparing…")
        self.pct_var = tk.StringVar(value="0%")
        self.bar_fg: tk.Frame | None = None

        if is_already_installed():
            self._show_already_installed()
        else:
            self._show_welcome()

    # ── frame helpers ──
    def _clear(self) -> None:
        if self._frame is not None:
            self._frame.destroy()
            self._frame = None

    def _card(self) -> tk.Frame:
        self._clear()
        f = tk.Frame(self.root, bg=_CARD)
        f.place(relx=0.5, rely=0.5, anchor="center", relwidth=0.92, relheight=0.92)
        self._frame = f
        return f

    # ── screens ──
    def _show_welcome(self) -> None:
        f = self._card()

        tk.Label(f, text="TimeTrack Setup",
                 font=("Segoe UI", 18, "bold"), fg=_FG, bg=_CARD).pack(pady=(22, 6))
        tk.Label(f, text="Enter your credentials to install the agent.",
                 font=("Segoe UI", 10), fg=_MUTED, bg=_CARD).pack(pady=(0, 16))

        # User ID
        tk.Label(f, text="User ID",
                 font=("Segoe UI", 10), fg="#c0c0d0", bg=_CARD).pack(anchor="w", padx=44)
        e1 = tk.Entry(f, textvariable=self.user_id_var,
                      font=("Segoe UI", 11),
                      bg=_INPUT_BG, fg=_FG, insertbackground=_FG,
                      relief="flat", highlightthickness=1,
                      highlightbackground=_BORDER, highlightcolor="#6366f1")
        e1.pack(fill="x", padx=44, ipady=6, pady=(2, 10))

        # API Key
        tk.Label(f, text="API Key",
                 font=("Segoe UI", 10), fg="#c0c0d0", bg=_CARD).pack(anchor="w", padx=44)
        e2 = tk.Entry(f, textvariable=self.api_key_var,
                      font=("Segoe UI", 11),
                      bg=_INPUT_BG, fg=_FG, insertbackground=_FG,
                      relief="flat", highlightthickness=1,
                      highlightbackground=_BORDER, highlightcolor="#6366f1")
        e2.pack(fill="x", padx=44, ipady=6, pady=(2, 14))

        # Error label
        tk.Label(f, textvariable=self.error_var,
                 font=("Segoe UI", 9), fg=_DANGER, bg=_CARD,
                 wraplength=420).pack()

        # Buttons
        btns = tk.Frame(f, bg=_CARD)
        btns.pack(pady=(10, 0))
        tk.Button(btns, text="Cancel",
                  font=("Segoe UI", 11),
                  bg="#3a3a4e", fg=_FG, activebackground="#4a4a5e",
                  relief="flat", padx=24, pady=6, cursor="hand2",
                  command=self.root.destroy).pack(side="left", padx=4)
        tk.Button(btns, text="Install",
                  font=("Segoe UI", 11, "bold"),
                  bg=_ACCENT, fg="#ffffff",
                  activebackground=_ACCENT_HOVER, activeforeground="#ffffff",
                  relief="flat", padx=28, pady=6, cursor="hand2",
                  command=self._on_install).pack(side="left", padx=4)

        e1.focus_set()
        e2.bind("<Return>", lambda _e: self._on_install())

    def _show_already_installed(self) -> None:
        f = self._card()
        tk.Label(f, text="⚠", font=("Segoe UI Emoji", 38),
                 fg="#f59e0b", bg=_CARD).pack(pady=(22, 6))
        tk.Label(f, text="Already Installed",
                 font=("Segoe UI", 16, "bold"), fg=_FG, bg=_CARD).pack(pady=(0, 8))
        tk.Label(f, text="TimeTrack is already installed on this PC.",
                 font=("Segoe UI", 10), fg=_MUTED, bg=_CARD, wraplength=400).pack(pady=(0, 2))
        tk.Label(f, text="Reinstall to upgrade or apply config changes — your credentials will be preserved.",
                 font=("Segoe UI", 9), fg=_MUTED, bg=_CARD, wraplength=400).pack(pady=(0, 18))

        btns = tk.Frame(f, bg=_CARD)
        btns.pack(pady=(4, 0))
        tk.Button(btns, text="Close",
                  font=("Segoe UI", 11),
                  bg="#3a3a4e", fg=_FG, activebackground="#4a4a5e",
                  relief="flat", padx=24, pady=6, cursor="hand2",
                  command=self.root.destroy).pack(side="left", padx=4)
        tk.Button(btns, text="Reinstall",
                  font=("Segoe UI", 11, "bold"),
                  bg=_ACCENT, fg="#ffffff",
                  activebackground=_ACCENT_HOVER, activeforeground="#ffffff",
                  relief="flat", padx=28, pady=6, cursor="hand2",
                  command=self._on_reinstall_click).pack(side="left", padx=4)

    def _on_reinstall_click(self) -> None:
        """Route from the 'Already Installed' screen into the welcome form
        with existing credentials pre-filled. The install flow handles
        process-kill + file-replace cleanly, so no separate uninstall step
        is needed."""
        existing_uid, existing_key = load_existing_credentials()
        self.user_id_var.set(existing_uid)
        self.api_key_var.set(existing_key)
        self._show_welcome()

    def _show_progress(self) -> None:
        f = self._card()
        tk.Label(f, text="Installing TimeTrack",
                 font=("Segoe UI", 16, "bold"), fg=_FG, bg=_CARD).pack(pady=(48, 6))
        tk.Label(f, textvariable=self.progress_msg,
                 font=("Segoe UI", 10), fg=_MUTED, bg=_CARD).pack(pady=(0, 18))

        bar_bg = tk.Frame(f, bg=_INPUT_BG, height=12)
        bar_bg.pack(fill="x", padx=54, pady=(0, 10))
        self.bar_fg = tk.Frame(bar_bg, bg=_ACCENT, height=12)
        self.bar_fg.place(x=0, y=0, relwidth=0, relheight=1)

        tk.Label(f, textvariable=self.pct_var,
                 font=("Segoe UI", 9), fg=_MUTED, bg=_CARD).pack()

    def _show_success(self) -> None:
        f = self._card()
        tk.Label(f, text="✓", font=("Segoe UI", 38, "bold"),
                 fg=_ACCENT, bg=_CARD).pack(pady=(30, 4))
        tk.Label(f, text="Installation Complete",
                 font=("Segoe UI", 16, "bold"), fg=_FG, bg=_CARD).pack(pady=(0, 8))
        tk.Label(f, text="TimeTrack Agent is now running.",
                 font=("Segoe UI", 10), fg=_MUTED, bg=_CARD).pack(pady=(0, 2))
        tk.Label(f, text="Look for the green icon in your system tray.",
                 font=("Segoe UI", 10), fg=_MUTED, bg=_CARD).pack(pady=(0, 22))
        tk.Button(f, text="Finish",
                  font=("Segoe UI", 11, "bold"),
                  bg=_ACCENT, fg="#ffffff",
                  activebackground=_ACCENT_HOVER, activeforeground="#ffffff",
                  relief="flat", padx=34, pady=8, cursor="hand2",
                  command=self.root.destroy).pack()

    def _show_error(self, msg: str) -> None:
        f = self._card()
        tk.Label(f, text="✗", font=("Segoe UI", 38, "bold"),
                 fg=_DANGER, bg=_CARD).pack(pady=(20, 4))
        tk.Label(f, text="Installation Failed",
                 font=("Segoe UI", 14, "bold"), fg=_FG, bg=_CARD).pack(pady=(0, 6))
        tk.Label(f, text=msg[:200],
                 font=("Segoe UI", 9), fg=_DANGER, bg=_CARD,
                 wraplength=420, justify="center").pack(pady=(0, 8))
        tk.Label(f, text=f"Log: {_log_path}",
                 font=("Segoe UI", 8), fg=_MUTED, bg=_CARD,
                 wraplength=420).pack(pady=(0, 16))
        tk.Button(f, text="Close",
                  font=("Segoe UI", 11, "bold"),
                  bg="#3a3a4e", fg=_FG, activebackground="#4a4a5e",
                  relief="flat", padx=30, pady=8, cursor="hand2",
                  command=self.root.destroy).pack()

    # ── handlers ──
    def _on_install(self) -> None:
        user_id = self.user_id_var.get().strip()
        api_key = self.api_key_var.get().strip()

        # Loose shape validation — catches typos without being strict about
        # exact format (since the server validates anyway).
        if not user_id:
            self.error_var.set("Please enter your User ID.")
            return
        if not api_key:
            self.error_var.set("Please enter your API Key.")
            return
        if len(user_id) < 30 or "-" not in user_id:
            self.error_var.set("User ID doesn't look right — it should be a UUID.")
            return
        if len(api_key) < 30:
            self.error_var.set("API Key looks too short — please double-check.")
            return

        self.error_var.set("")
        self._show_progress()
        threading.Thread(
            target=self._run_install_thread,
            args=(user_id, api_key),
            daemon=True,
        ).start()

    def _run_install_thread(self, user_id: str, api_key: str) -> None:
        try:
            do_install(user_id, api_key, self._on_progress)
            self.root.after(0, self._show_success)
        except Exception as e:
            err = str(e)
            self.root.after(0, lambda: self._show_error(err))

    def _on_progress(self, step: int, total: int, msg: str) -> None:
        # Called from background thread — marshal to UI thread
        def update():
            frac = step / total if total else 0
            self.progress_msg.set(msg if step < total else "Done")
            if self.bar_fg is not None:
                self.bar_fg.place(relwidth=frac)
            self.pct_var.set(f"{int(frac * 100)}%")
        try:
            self.root.after(0, update)
        except Exception:
            pass

    def run(self) -> None:
        self.root.mainloop()


# ────────────────────────────────────────────────────────────────────
# Entry point
# ────────────────────────────────────────────────────────────────────
def _show_not_admin_dialog() -> None:
    """Fallback if UAC manifest somehow didn't enforce admin."""
    root = tk.Tk()
    root.withdraw()
    messagebox.showerror(
        "TimeTrack Setup",
        "This installer must be run as Administrator.\n\n"
        "Right-click TimeTrackSetup.exe and select 'Run as administrator'.",
    )
    root.destroy()


def main() -> int:
    logger.info("=" * 60)
    logger.info("TimeTrack installer starting")
    logger.info("Log: %s", _log_path)
    logger.info("Resource dir: %s", RESOURCE_DIR)
    logger.info("Admin: %s", is_admin())

    if not is_admin():
        logger.error("Not running as admin — exiting")
        _show_not_admin_dialog()
        return 1

    app = InstallerApp()
    app.run()
    logger.info("Installer exited")
    return 0


if __name__ == "__main__":
    sys.exit(main())
