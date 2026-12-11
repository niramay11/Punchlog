"""
TimeTrack Updater
=================
Standalone helper that replaces TimeTrack binaries with freshly-downloaded
ones and restarts the agent. Packaged as TimeTrackUpdater.exe alongside the
main agent so it's always available locally.

Two flows, picked from the URL:

  1. URL ends in .zip → ZIP flow (preferred, can update all binaries
     including TimeTrackUpdater.exe itself via a one-shot batch helper).
     Zip must contain one or more of:
       TimeTrackAgent.exe   (required)
       BreakDialog.exe      (optional)
       UpdateDialog.exe     (optional)
       TimeTrackUpdater.exe (optional — self-replace via batch helper)

  2. URL ends in .exe → single-file flow (legacy, updates TimeTrackAgent.exe
     only). Kept for backward compatibility with older deployed agents.

Validation: every .exe (whether from zip or direct) must start with the PE
magic 'MZ' before any installed file is touched. If validation fails the
working install is left untouched.

Failure recovery: each swap creates a .bak. If any swap fails mid-update we
roll back all successfully-swapped files. If the new agent fails to launch
we roll back from .bak and launch the old one.

Args:
  --download-url URL   Where to fetch the new release (.zip or .exe)
  --target PATH        Absolute path of TimeTrackAgent.exe (what to launch)
  --install-dir PATH   Directory containing all the agent binaries
  --pid PID            PID of the old agent process (we wait for it to exit)
"""

from __future__ import annotations

import argparse
import hashlib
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
import urllib.error
import urllib.request
import zipfile

logger = logging.getLogger("TimeTrackUpdater")

WAIT_FOR_EXIT_SECONDS = 30
DOWNLOAD_TIMEOUT_SECONDS = 180

UPDATER_FILENAME = "TimeTrackUpdater.exe"

# Window we accept around the expected file size (in bytes). The
# publish-time HEAD-recorded size is exact, but storage backends
# occasionally re-encode or add tiny trailers — a few KB of slack
# avoids false rejections of legitimate releases.
SIZE_TOLERANCE_BYTES = 16 * 1024


def _load_agent_credentials(install_dir: str) -> dict:
    """Read user_id + api_key + supabase URL/key from the install dir.
    Returns {} if the file's missing or unreadable — the updater still
    runs, it just can't report failures upstream."""
    path = os.path.join(install_dir, "agent_credentials.json")
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f) or {}
    except (FileNotFoundError, OSError, json.JSONDecodeError) as e:
        logger.warning("Couldn't read agent_credentials.json: %s", e)
        return {}


def _report_update_failure(
    install_dir: str, attempted_version: str | None, reason: str,
) -> None:
    """Best-effort POST to agent-api/report_update_failure.
    Swallows all errors — this is a notification, not a critical path."""
    creds = _load_agent_credentials(install_dir)
    user_id = creds.get("user_id")
    api_key = creds.get("api_key")
    base_url = creds.get("supabase_url")
    anon_key = creds.get("supabase_key")
    if not (user_id and api_key and base_url):
        logger.warning("Skipping failure report — credentials incomplete")
        return

    url = f"{base_url.rstrip('/')}/functions/v1/agent-api"
    payload = {
        "action": "report_update_failure",
        "user_id": user_id,
        "data": {
            "attempted_version": attempted_version,
            "reason": reason[:500],
        },
    }
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }
    if anon_key:
        headers["apikey"] = anon_key
    try:
        body = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=10) as resp:
            resp.read()
        logger.info("Reported update failure to server (%s)", reason)
    except Exception as e:
        # Server might be down; failure to report shouldn't be a second
        # failure to handle. The agent's next clean heartbeat fixes
        # discrepancies (and the dashboard's red icon goes away on
        # successful update via clear_update_failure).
        logger.warning("Couldn't report update failure: %s", e)

# Coordination lockfile — the agent's _ensure_single_instance() checks this
# at startup and exits silently if found+fresh. Prevents the watchdog
# scheduled task from racing in a brand-new agent while we're mid-swap.
LOCKFILE_NAME = ".update_lock"


def _lockfile_path(install_dir: str) -> str:
    return os.path.join(install_dir, LOCKFILE_NAME)


def _create_lock(install_dir: str) -> None:
    try:
        with open(_lockfile_path(install_dir), "w", encoding="utf-8") as f:
            f.write(str(time.time()))
        logger.info("Update lockfile created: %s", _lockfile_path(install_dir))
    except Exception as e:
        logger.warning("Could not create lockfile: %s", e)


def _refresh_lock(install_dir: str) -> None:
    """Rewrite the lockfile with the current timestamp.
    Cheap — called every few seconds while the update is in flight."""
    try:
        with open(_lockfile_path(install_dir), "w", encoding="utf-8") as f:
            f.write(str(time.time()))
    except Exception:
        pass


def _remove_lock(install_dir: str) -> None:
    try:
        os.remove(_lockfile_path(install_dir))
        logger.info("Update lockfile removed")
    except FileNotFoundError:
        pass
    except Exception as e:
        logger.warning("Could not remove lockfile: %s", e)


class _LockHeartbeat:
    """Background thread that refreshes the update lockfile every 5s while
    the updater runs. The agent's _update_in_progress() rejects lockfiles
    older than its freshness window; without this heartbeat a slow 50+ MB
    download could outlive that window and a watchdog-spawned agent would
    pop a duplicate Update modal mid-download."""

    INTERVAL_SECONDS = 5

    def __init__(self, install_dir: str):
        self._install_dir = install_dir
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def start(self) -> None:
        self._thread.start()

    def _run(self) -> None:
        while not self._stop.wait(self.INTERVAL_SECONDS):
            _refresh_lock(self._install_dir)

    def stop(self) -> None:
        self._stop.set()

# Binaries we know how to swap if they appear in the zip. Any other entries
# are ignored (defensive — never write a file we didn't expect).
EXPECTED_BINS = {
    "TimeTrackAgent.exe",
    "BreakDialog.exe",
    "UpdateDialog.exe",
    UPDATER_FILENAME,
}
REQUIRED_BINS = {"TimeTrackAgent.exe"}


# ────────────────────────────────────────────────────────────────────
# Process helpers
# ────────────────────────────────────────────────────────────────────
def _pumping_sleep(seconds: float, ui=None) -> None:
    """Sleep for `seconds`, pumping the Tk event loop every 50ms so the
    updater window stays responsive. Without this, Windows detects the
    Tk window as "Not Responding" during long blocking waits and draws
    a ghost-window outline that flashes at ~5 Hz in the centre of the
    screen — the visible "blinking" bug.

    Safe to call with ui=None; degrades to a regular sleep.
    """
    end = time.time() + seconds
    while True:
        remaining = end - time.time()
        if remaining <= 0:
            return
        if ui is not None:
            try:
                ui.pump()
            except Exception:
                # Pumping after the window is destroyed throws; that's fine,
                # we just fall through to a regular sleep for the remainder.
                ui = None
        time.sleep(min(0.05, remaining))


# Suppress the brief console-window flash that tasklist/taskkill would
# otherwise show on each invocation. We poll tasklist every 500ms while
# waiting for the agent to exit, so without this flag the user sees a
# small window blink at the screen edge ~twice a second.
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _pid_alive(pid: int) -> bool:
    """Cheap Windows PID liveness check via tasklist."""
    if sys.platform != "win32":
        return False
    try:
        out = subprocess.check_output(
            ["tasklist", "/FI", f"PID eq {pid}", "/NH"],
            stderr=subprocess.DEVNULL,
            text=True,
            creationflags=_NO_WINDOW,
        )
        return str(pid) in out
    except Exception:
        return False


def _force_kill(pid: int) -> None:
    if sys.platform != "win32":
        return
    try:
        subprocess.run(
            ["taskkill", "/F", "/PID", str(pid)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
            creationflags=_NO_WINDOW,
        )
    except Exception:
        pass


def _wait_for_exit(pid: int, ui=None) -> None:
    """Block until the given PID exits or we hit the timeout (then force-kill).

    Pumps the Tk event loop every 50ms via ui.pump() so the updater window
    doesn't go "Not Responding" → ghost-window flicker.
    """
    deadline = time.time() + WAIT_FOR_EXIT_SECONDS
    while time.time() < deadline:
        if not _pid_alive(pid):
            return
        _pumping_sleep(0.5, ui)
    logger.warning(f"PID {pid} did not exit in {WAIT_FOR_EXIT_SECONDS}s; force-killing")
    _force_kill(pid)
    _pumping_sleep(2, ui)


# ────────────────────────────────────────────────────────────────────
# Download + validation
# ────────────────────────────────────────────────────────────────────
def _is_zip_url(url: str) -> bool:
    """True if URL (ignoring query string) ends in .zip (case insensitive)."""
    bare = url.split("?", 1)[0].split("#", 1)[0].rstrip("/")
    return bare.lower().endswith(".zip")


class _DownloadTruncated(Exception):
    """Raised when the response body ended before Content-Length bytes arrived.
    Distinct from generic network errors so callers can retry intelligently."""


def _download_once(url: str, dest: str, progress_cb=None) -> None:
    """Single-attempt streaming download. Raises _DownloadTruncated if the
    socket closes before Content-Length bytes arrived (urllib normally exits
    cleanly on early close, which would silently truncate the file)."""
    req = urllib.request.Request(url, headers={"User-Agent": "TimeTrackUpdater/1.0"})
    with urllib.request.urlopen(req, timeout=DOWNLOAD_TIMEOUT_SECONDS) as resp:
        total = int(resp.headers.get("Content-Length") or 0)
        chunk = 64 * 1024
        seen = 0
        with open(dest, "wb") as f:
            while True:
                buf = resp.read(chunk)
                if not buf:
                    break
                f.write(buf)
                seen += len(buf)
                if progress_cb:
                    progress_cb(seen, total)
    if total > 0 and seen != total:
        raise _DownloadTruncated(
            f"Got {seen} of {total} bytes ({(seen / total * 100):.1f}%) — "
            "connection dropped mid-stream"
        )


def _download(url: str, dest: str, progress_cb=None) -> None:
    """Stream the URL to dest with one automatic retry on truncation.

    Truncation is the failure mode we care about: a slow/flaky connection
    closes mid-stream, urllib returns cleanly, and we end up with a partial
    file that looks complete to the caller — and then explodes when something
    tries to unzip / verify the EOCD record. Retrying with a fresh connection
    is cheap and often succeeds where the first attempt failed."""
    try:
        _download_once(url, dest, progress_cb)
    except _DownloadTruncated as e:
        logger.warning(f"Download truncated: {e}. Retrying once with fresh connection")
        _download_once(url, dest, progress_cb)


def _validate_pe_exe(path: str, label: str) -> None:
    """Raise RuntimeError if the file doesn't look like a Windows .exe.
    Catches the common 'URL returned HTML' failure mode (Drive scan page etc.)."""
    size = os.path.getsize(path)
    if size < 1024:
        raise RuntimeError(f"{label} too small ({size} bytes) — URL likely returned an error page")
    with open(path, "rb") as f:
        head = f.read(2)
    if head != b"MZ":
        preview = head + open(path, "rb").read(60)[2:]
        raise RuntimeError(
            f"{label} is not a Windows executable. "
            f"First bytes: {preview!r}. The download URL likely returned HTML "
            "(e.g. a Drive scan page) instead of the .exe. Contact your admin."
        )


def _validate_expected_size(path: str, label: str, expected: int | None) -> None:
    """If the publish flow recorded an expected size, refuse to swap when
    the downloaded file is more than SIZE_TOLERANCE_BYTES off. Catches
    the 'wrong file uploaded' case (TimeTrackSetup.exe at ~35 MB in place
    of TimeTrackAgent.exe at ~25 MB) BEFORE we destroy the working binary.
    PE-magic validation alone misses this — the installer is a real PE."""
    if not expected:
        return
    actual = os.path.getsize(path)
    if abs(actual - expected) > SIZE_TOLERANCE_BYTES:
        actual_mb = actual / (1024 * 1024)
        expected_mb = expected / (1024 * 1024)
        raise RuntimeError(
            f"{label} downloaded {actual_mb:.1f} MB but server expected "
            f"{expected_mb:.1f} MB. Likely the wrong file is at the URL "
            "(e.g. TimeTrackSetup.exe was uploaded in place of "
            "TimeTrackAgent.exe). Keeping current install."
        )


# ────────────────────────────────────────────────────────────────────
# Application Control diagnostics
# ────────────────────────────────────────────────────────────────────
# Substrings (lowercased) seen in the CreateProcess failure message when
# Windows Defender Application Control, classic AppLocker/SRP, or a
# third-party EDR's application-control module refuses to launch a file.
# Matched on text rather than the WinError code because the code varies by
# policy engine and Windows version; the message text is what's consistent.
_APPLICATION_CONTROL_MARKERS = (
    "application control",
    "blocked by group policy",
    "blocked this file",
)


def _is_application_control_block(err: Exception) -> bool:
    """True if `err` looks like a WDAC/AppLocker/EDR execution block rather
    than an ordinary launch failure (missing file, transient AV quarantine,
    etc.). Distinguishing this matters because it's not something a retry
    or a code fix here can resolve — it's the customer's own security
    policy rejecting the newly-swapped binary, and the fix is on their end
    (an IT-side allow-list update), not ours."""
    return any(marker in str(err).lower() for marker in _APPLICATION_CONTROL_MARKERS)


def _sha256_of(path: str) -> str | None:
    """Best-effort SHA-256 of a file already on disk. Used to hand IT the
    exact hash they need for a hash-based allow-list rule, since the agent
    binary isn't code-signed (no stable Publisher identity yet — see
    APPLICATION_CONTROL_UPDATE_FAILURES.md)."""
    try:
        digest = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1024 * 1024), b""):
                digest.update(chunk)
        return digest.hexdigest()
    except Exception:
        return None


def _describe_start_failure(target: str, start_err: Exception) -> str:
    """Build the reason string that flows into report_update_failure and
    the admin dashboard. A bare '[WinError 4551] ...' tells the admin
    nothing they can act on; when this is an Application Control block we
    instead name the real cause and hand over the SHA-256 of the exact
    file that got blocked so their IT/security team can allow-list it."""
    if _is_application_control_block(start_err):
        digest = _sha256_of(target)
        hash_note = f" SHA-256 of the blocked file: {digest}." if digest else ""
        return (
            "Blocked by this device's Application Control policy (Windows "
            "Defender Application Control, AppLocker, or an EDR app-control "
            "module) — not a download, network, or corruption problem. Ask "
            "your IT/security team to allow-list this release for "
            f"TimeTrackAgent.exe.{hash_note} The agent has automatically "
            "rolled back to the previous working version."
        )
    return f"Failed to start updated agent: {start_err}"


def _extract_zip_to_temp(zip_path: str, dest_dir: str) -> dict:
    """Extract recognised binaries from the zip into dest_dir.
    Returns {basename: absolute_path_to_extracted_file} for matched entries.
    Refuses path-traversal and unrecognised entries."""
    accepted: dict = {}
    with zipfile.ZipFile(zip_path) as zf:
        for info in zf.infolist():
            name = info.filename
            # Defensive: reject absolute paths, parent-dir traversal, drive letters
            if (
                name.startswith("/")
                or name.startswith("\\")
                or ".." in name.replace("\\", "/").split("/")
                or (len(name) >= 2 and name[1] == ":")
            ):
                logger.warning(f"Skipping suspicious zip entry: {name!r}")
                continue
            base = os.path.basename(name)
            if base not in EXPECTED_BINS:
                continue
            # Extract flat into dest_dir, ignoring any zip directory structure
            out_path = os.path.join(dest_dir, base)
            with zf.open(info) as src, open(out_path, "wb") as dst:
                shutil.copyfileobj(src, dst)
            accepted[base] = out_path
    return accepted


# ────────────────────────────────────────────────────────────────────
# File swap helpers
# ────────────────────────────────────────────────────────────────────
def _swap_with_backup(install_dir: str, filename: str, src_path: str) -> None:
    """Move src_path to install_dir/filename, backing up the existing file."""
    target = os.path.join(install_dir, filename)
    backup = target + ".bak"
    if os.path.exists(target):
        if os.path.exists(backup):
            try:
                os.remove(backup)
            except Exception:
                # A process may still be running from the .bak image (e.g. a
                # live-view process left over from the PREVIOUS update) —
                # Windows blocks delete/overwrite of a mapped exe but allows
                # RENAME, so shunt it aside instead of failing the whole
                # update. The stray .bak.<ts> is cleaned up opportunistically
                # below once no process maps it anymore.
                try:
                    os.rename(backup, f"{backup}.{int(time.time())}")
                    logger.warning(f"Stale {os.path.basename(backup)} was in use; renamed aside")
                except Exception as e:
                    # Truly stuck — leave it; shutil.move below will surface
                    # the failure and trigger the normal rollback path.
                    logger.warning(f"Could not remove or rename stale backup {backup}: {e}")
        shutil.move(target, backup)
    shutil.move(src_path, target)
    # Best-effort sweep of shunted backups from earlier updates. Deletion
    # succeeds once the process that pinned them has exited.
    try:
        for stray in os.listdir(install_dir):
            if stray.startswith(filename + ".bak."):
                try:
                    os.remove(os.path.join(install_dir, stray))
                except Exception:
                    pass  # still mapped — a future update will retry
    except Exception:
        pass


def _rollback_one(install_dir: str, filename: str) -> None:
    """Restore install_dir/filename from its .bak (best-effort)."""
    target = os.path.join(install_dir, filename)
    backup = target + ".bak"
    if not os.path.exists(backup):
        return
    try:
        if os.path.exists(target):
            os.remove(target)
        shutil.move(backup, target)
        logger.info(f"Rolled back {filename} from .bak")
    except Exception as e:
        logger.error(f"Rollback of {filename} failed: {e}")


def _spawn_self_swap_helper(install_dir: str, staged_updater_path: str, agent_path: str) -> None:
    """Write a one-shot .bat that, after we exit, replaces TimeTrackUpdater.exe
    with the staged copy and starts the agent. The .bat self-deletes."""
    bat_path = os.path.join(tempfile.gettempdir(), f"ttupd_swap_{os.getpid()}.bat")
    target_updater = os.path.join(install_dir, UPDATER_FILENAME)
    content = (
        "@echo off\r\n"
        # Wait long enough for the updater process to fully release its own .exe
        "timeout /t 6 /nobreak >nul\r\n"
        f'move /Y "{staged_updater_path}" "{target_updater}" >nul 2>&1\r\n'
        f'start "" "{agent_path}"\r\n'
        'del "%~f0" >nul 2>&1\r\n'
    )
    with open(bat_path, "w") as f:
        f.write(content)

    subprocess.Popen(
        ["cmd.exe", "/c", bat_path],
        cwd=install_dir,
        creationflags=(
            getattr(subprocess, "DETACHED_PROCESS", 0)
            | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        ),
        close_fds=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    logger.info(f"Self-swap helper scheduled at {bat_path}")


def _start_agent(target: str, install_dir: str) -> None:
    """Start TimeTrackAgent.exe detached so it survives our exit."""
    subprocess.Popen(
        [target],
        cwd=install_dir,
        close_fds=True,
        creationflags=(
            getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
            | getattr(subprocess, "DETACHED_PROCESS", 0)
        ),
    )


# ────────────────────────────────────────────────────────────────────
# UI
# ────────────────────────────────────────────────────────────────────
class UpdaterUI:
    """Tiny tkinter window showing 'Updating TimeTrack…' with a progress bar."""

    def __init__(self):
        self._root = tk.Tk()
        self._root.title("TimeTrack — Updating")
        self._root.configure(bg="#0a0a14")
        self._root.geometry("420x180")
        self._root.attributes("-topmost", True)
        self._root.protocol("WM_DELETE_WINDOW", lambda: None)
        self._root.resizable(False, False)

        card = tk.Frame(self._root, bg="#1a1a2e")
        card.place(relx=0.5, rely=0.5, anchor="center", relwidth=0.92, relheight=0.85)

        tk.Label(card, text="Updating TimeTrack", font=("Segoe UI", 14, "bold"),
                 fg="#e0e0e0", bg="#1a1a2e").pack(pady=(18, 4))

        self._status_var = tk.StringVar(value="Preparing...")
        tk.Label(card, textvariable=self._status_var, font=("Segoe UI", 10),
                 fg="#8888aa", bg="#1a1a2e").pack()

        self._bar_bg = tk.Frame(card, bg="#0f1a30", height=10)
        self._bar_bg.pack(fill="x", padx=24, pady=(16, 8))
        self._bar_fg = tk.Frame(self._bar_bg, bg="#6366f1", height=10)
        self._bar_fg.place(x=0, y=0, relwidth=0, relheight=1)

        self._pct_var = tk.StringVar(value="")
        tk.Label(card, textvariable=self._pct_var, font=("Segoe UI", 9),
                 fg="#8888aa", bg="#1a1a2e").pack()

    def status(self, text: str) -> None:
        self._status_var.set(text)
        self._root.update_idletasks()

    def progress(self, seen: int, total: int) -> None:
        if total > 0:
            frac = min(seen / total, 1.0)
            self._bar_fg.place(relwidth=frac)
            self._pct_var.set(f"{int(frac * 100)}%   ({seen // 1024} / {total // 1024} KB)")
        else:
            self._pct_var.set(f"{seen // 1024} KB")
        self._root.update_idletasks()

    def show_error(self, text: str) -> None:
        self._status_var.set(text)
        self._pct_var.set("Update failed. Please contact your admin.")
        self._root.update_idletasks()
        # Stay visible for ~5s so the user can read the error, but keep
        # pumping events so Windows doesn't draw a ghost-window outline.
        end = time.time() + 5.0
        while time.time() < end:
            try:
                self._root.update()
            except Exception:
                return
            time.sleep(0.05)

    def close(self) -> None:
        try:
            self._root.destroy()
        except Exception:
            pass

    def pump(self) -> None:
        self._root.update()


# ────────────────────────────────────────────────────────────────────
# Per-flow logic
# ────────────────────────────────────────────────────────────────────
def _run_zip_update(args, ui, temp_dir: str) -> None:
    """ZIP flow: download zip → extract → validate each .exe → swap all
    non-self binaries → schedule self-replace + agent start via batch helper."""
    install_dir = args.install_dir
    target_agent = args.target

    zip_path = os.path.join(temp_dir, "TimeTrackUpdate.zip")
    extract_dir = os.path.join(temp_dir, "extracted")
    os.makedirs(extract_dir, exist_ok=True)

    # 1. Download
    ui.status("Downloading update...")
    ui.pump()

    def _progress(seen, total):
        ui.progress(seen, total)
        ui.pump()

    _download(args.download_url, zip_path, _progress)
    if os.path.getsize(zip_path) < 1024:
        raise RuntimeError("Downloaded zip too small — URL likely returned an error page")
    _validate_expected_size(zip_path, "Update archive", args.expected_size)

    # 2. Extract recognised entries
    ui.status("Extracting...")
    ui.pump()
    try:
        accepted = _extract_zip_to_temp(zip_path, extract_dir)
    except zipfile.BadZipFile:
        raise RuntimeError(
            "Downloaded file is not a valid zip. The URL likely returned HTML "
            "(e.g. a Drive scan page) instead of the zip. Contact your admin."
        )

    missing = REQUIRED_BINS - set(accepted.keys())
    if missing:
        raise RuntimeError(f"Zip is missing required binary: {sorted(missing)}")

    # 3. Validate every extracted .exe before touching the install
    for name, path in accepted.items():
        _validate_pe_exe(path, name)

    # 4. Swap each non-self binary (track for rollback)
    ui.status("Installing update...")
    ui.pump()

    # TimeTrackUpdater.exe is special — can't replace ourselves while running.
    # Stage it next to the live install for the batch helper to pick up.
    new_updater_staged: str | None = None
    swap_list = []  # (filename, src_path) for direct swaps
    for name, path in accepted.items():
        if name == UPDATER_FILENAME:
            new_updater_staged = os.path.join(install_dir, UPDATER_FILENAME + ".new")
            # If a stale .new exists from a previous failed run, replace it
            if os.path.exists(new_updater_staged):
                try:
                    os.remove(new_updater_staged)
                except Exception:
                    pass
            shutil.move(path, new_updater_staged)
        else:
            swap_list.append((name, path))

    swapped = []
    try:
        for name, src in swap_list:
            _swap_with_backup(install_dir, name, src)
            swapped.append(name)
            logger.info(f"Swapped {name}")
    except Exception:
        # Roll back whatever swapped
        for name in swapped:
            _rollback_one(install_dir, name)
        # Drop the staged updater too — we never used it
        if new_updater_staged and os.path.exists(new_updater_staged):
            try:
                os.remove(new_updater_staged)
            except Exception:
                pass
        raise

    # 5. Restart strategy
    ui.status("Starting updated agent...")
    ui.pump()

    if new_updater_staged:
        # Hand off to the batch helper. It will wait for us to exit, swap the
        # updater binary, then start the agent.
        try:
            _spawn_self_swap_helper(install_dir, new_updater_staged, target_agent)
        except Exception as e:
            # Helper failed to spawn — fall back to direct agent start and
            # leave the .new file in place for next-attempt cleanup.
            logger.error(f"Self-swap helper failed: {e}; starting agent directly")
            try:
                _start_agent(target_agent, install_dir)
            except Exception as start_err:
                # If even direct start fails, roll back the agent .exe
                logger.error(f"Direct agent start also failed: {start_err}")
                # Describe BEFORE rolling back — target_agent still holds the
                # new (blocked) binary at this point, which is what we need
                # to hash for the admin's Application Control report.
                description = _describe_start_failure(target_agent, start_err)
                for name in swapped:
                    _rollback_one(install_dir, name)
                try:
                    _start_agent(target_agent, install_dir)
                except Exception:
                    pass
                raise RuntimeError(description)
    else:
        # No new updater — just start the new agent directly
        try:
            _start_agent(target_agent, install_dir)
        except Exception as start_err:
            logger.error(f"New agent failed to start: {start_err}. Rolling back")
            description = _describe_start_failure(target_agent, start_err)
            for name in swapped:
                _rollback_one(install_dir, name)
            try:
                _start_agent(target_agent, install_dir)
                logger.info("Rollback complete — old agent restarted")
            except Exception:
                pass
            raise RuntimeError(description)


def _run_exe_update(args, ui, temp_dir: str) -> None:
    """Legacy single-file flow. Kept verbatim for backward compat with older
    agents (and old admin configs) that point at a bare TimeTrackAgent.exe URL."""
    install_dir = args.install_dir
    target = args.target
    backup = target + ".bak"
    download_path = os.path.join(temp_dir, os.path.basename(target) + ".new")

    ui.status("Downloading update...")
    ui.pump()

    def _progress(seen, total):
        ui.progress(seen, total)
        ui.pump()

    _download(args.download_url, download_path, _progress)
    _validate_pe_exe(download_path, os.path.basename(target))
    _validate_expected_size(
        download_path, os.path.basename(target), args.expected_size,
    )

    ui.status("Installing update...")
    ui.pump()
    if os.path.exists(target):
        try:
            if os.path.exists(backup):
                os.remove(backup)
            shutil.move(target, backup)
        except Exception as e:
            logger.warning(f"Backup failed: {e}")

    try:
        shutil.move(download_path, target)
    except Exception as move_err:
        if os.path.exists(backup) and not os.path.exists(target):
            try:
                shutil.move(backup, target)
            except Exception:
                pass
        raise move_err

    ui.status("Starting updated agent...")
    ui.pump()
    try:
        _start_agent(target, install_dir)
    except Exception as start_err:
        logger.error(f"New agent failed to start: {start_err}. Rolling back from .bak")
        description = _describe_start_failure(target, start_err)
        try:
            if os.path.exists(target):
                os.remove(target)
            if os.path.exists(backup):
                shutil.move(backup, target)
                _start_agent(target, install_dir)
                logger.info("Rollback complete — old agent restarted")
        except Exception as rb_err:
            logger.error(f"Rollback also failed: {rb_err}")
        raise RuntimeError(description)


# ────────────────────────────────────────────────────────────────────
# Top-level orchestration
# ────────────────────────────────────────────────────────────────────
def run_update(args: argparse.Namespace) -> int:
    ui = UpdaterUI()
    ui.pump()

    temp_dir = tempfile.mkdtemp(prefix="ttupd_")

    # Coordination lockfile. Held for the whole update window. The watchdog
    # scheduled task fires every minute and would otherwise spawn a fresh
    # agent process while we're between killing the old one and starting the
    # new one — that fresh agent would then run get_config, see it's below
    # min_supported_version, and pop its own Update Required modal. Result:
    # the user sees a second modal mid-update. The lockfile tells the
    # watchdog-spawned agent to exit silently while we're working.
    #
    # The agent also writes this same lockfile right before spawning us, so
    # there's no race window during our PyInstaller bootstrap. We just
    # refresh it here to confirm WE are now the owner, and start a heartbeat
    # so a slow 50+ MB download can't outlive the agent's freshness window.
    _create_lock(args.install_dir)
    heartbeat = _LockHeartbeat(args.install_dir)
    heartbeat.start()

    try:
        ui.status(f"Waiting for agent to exit (pid {args.pid})...")
        ui.pump()
        _wait_for_exit(args.pid, ui=ui)

        if _is_zip_url(args.download_url):
            logger.info("Using ZIP update flow")
            _run_zip_update(args, ui, temp_dir)
        else:
            logger.info("Using single-EXE update flow")
            _run_exe_update(args, ui, temp_dir)

        ui.status("Update complete.")
        ui.pump()
        _pumping_sleep(2, ui)
        ui.close()
        return 0

    except Exception as err:
        logger.exception("Update failed")
        ui.show_error(f"Error: {str(err)[:160]}")
        ui.close()
        # Catch-all rollback: if the live agent binary is missing or invalid,
        # try to restore it from .bak so the user comes back up on something.
        try:
            agent_path = args.target
            agent_bad = False
            if os.path.exists(agent_path):
                with open(agent_path, "rb") as f:
                    agent_bad = f.read(2) != b"MZ"
            else:
                agent_bad = True
            agent_bak = agent_path + ".bak"
            if agent_bad and os.path.exists(agent_bak):
                if os.path.exists(agent_path):
                    os.remove(agent_path)
                shutil.move(agent_bak, agent_path)
                logger.info("Restored TimeTrackAgent.exe from .bak")
        except Exception as rb_err:
            logger.error(f"Final rollback failed: {rb_err}")

        # Tell the server about the failure so the admin's dashboard
        # shows a red icon next to this device with the reason. Best-
        # effort — silent if it doesn't go through, the agent's next
        # heartbeat will still be on the old version and admin can
        # infer something's wrong from version drift even without
        # this report.
        _report_update_failure(args.install_dir, args.attempted_version, str(err))

        # Also write the failure to update_state.json so the next
        # agent boot reads it and suppresses the modal — implements
        # the "1-strike, no retry" rule. Admin republishes a different
        # version to reset (the agent's _enforce_update_required
        # detects last_attempted_version != latest_version → clears).
        try:
            state_path = os.path.join(args.install_dir, "update_state.json")
            existing = {}
            try:
                with open(state_path, "r", encoding="utf-8") as f:
                    existing = json.load(f) or {}
            except (FileNotFoundError, json.JSONDecodeError, OSError):
                pass
            existing["consecutive_failures"] = 1
            existing["last_attempted_version"] = args.attempted_version
            existing["last_error"] = str(err)[:200]
            existing["last_failed_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
            with open(state_path, "w", encoding="utf-8") as f:
                json.dump(existing, f)
            logger.info("Recorded failure in update_state.json")
        except Exception as state_err:
            logger.warning("Couldn't persist failure state: %s", state_err)

        return 1
    finally:
        # Stop heartbeat first so it can't re-write the lockfile after we
        # remove it. Release the lock BEFORE temp cleanup so the new agent
        # (spawned by batch helper with 6s delay, or directly via
        # _start_agent) sees a clean lockfile state when it boots.
        heartbeat.stop()
        _remove_lock(args.install_dir)
        try:
            shutil.rmtree(temp_dir, ignore_errors=True)
        except Exception:
            pass


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--download-url", required=True)
    parser.add_argument("--target", required=True)
    parser.add_argument("--install-dir", required=True)
    parser.add_argument("--pid", required=True, type=int)
    # Expected file size in bytes — captured at publish time via HEAD by
    # superadmin-api. Optional because older agents don't pass it; if
    # missing we fall back to PE-magic validation alone (which doesn't
    # catch the "wrong file" mistake, but the publish-time HEAD check
    # is the primary defense).
    parser.add_argument("--expected-size", type=int, default=None)
    parser.add_argument("--attempted-version", default=None)
    args = parser.parse_args()

    log_path = os.path.join(args.install_dir, "logs", "updater.log")
    try:
        os.makedirs(os.path.dirname(log_path), exist_ok=True)
        logging.basicConfig(
            filename=log_path,
            level=logging.INFO,
            format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        )
    except Exception:
        logging.basicConfig(level=logging.INFO)

    logger.info(f"Updater starting: target={args.target}, url={args.download_url}, pid={args.pid}")
    rc = run_update(args)
    logger.info(f"Updater exiting with rc={rc}")
    return rc


if __name__ == "__main__":
    sys.exit(main())
