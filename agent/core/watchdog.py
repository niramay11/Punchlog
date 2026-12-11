"""
Watchdog / Tamper Protection
Ensures the agent process stays alive and cannot be easily killed.
- Runs as a separate process that monitors the main agent
- Restarts agent if killed
- Hides from casual task manager inspection
- Protects against common bypass attempts
"""

import logging
import os
import sys
import time
import subprocess
import psutil
import ctypes
import threading

import config

logger = logging.getLogger(__name__)


class Watchdog:
    """Monitors the main agent process and restarts it if killed."""

    def __init__(self, target_script: str):
        self._target_script = target_script
        self._running = False
        self._target_pid: int = None
        self._thread = None

    def start(self, target_pid: int = None):
        """Start watching the target process."""
        self._target_pid = target_pid
        self._running = True
        self._thread = threading.Thread(target=self._watch_loop, daemon=True)
        self._thread.start()
        logger.info(f"Watchdog started, monitoring PID: {target_pid}")

    def _watch_loop(self):
        """Continuously check if the main agent is still running."""
        while self._running:
            time.sleep(config.WATCHDOG_INTERVAL_SECONDS)
            if self._target_pid and not self._is_process_alive(self._target_pid):
                logger.warning("Main agent process died! Restarting...")
                self._restart_agent()

    def _is_process_alive(self, pid: int) -> bool:
        """Check if a process with given PID is still running."""
        try:
            proc = psutil.Process(pid)
            return proc.is_running() and proc.status() != psutil.STATUS_ZOMBIE
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            return False

    def _restart_agent(self):
        """Restart the main agent process."""
        try:
            if getattr(sys, "frozen", False):
                # Running as compiled exe
                exe_path = sys.executable
                proc = subprocess.Popen(
                    [exe_path],
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
            else:
                # Running as Python script
                proc = subprocess.Popen(
                    [sys.executable, self._target_script],
                    creationflags=subprocess.CREATE_NO_WINDOW
                    if sys.platform == "win32"
                    else 0,
                )
            self._target_pid = proc.pid
            logger.info(f"Agent restarted with PID: {proc.pid}")
        except Exception as e:
            logger.error(f"Failed to restart agent: {e}")

    def stop(self):
        self._running = False


def protect_process():
    """Apply tamper-protection measures to the current process."""
    if sys.platform != "win32":
        return

    try:
        # Set process as critical — killing it will trigger a BSOD warning
        # This makes it very hard for employees to kill via Task Manager
        # Note: Requires admin privileges to set
        ntdll = ctypes.WinDLL("ntdll")
        RtlSetProcessIsCritical = ntdll.RtlSetProcessIsCritical
        RtlSetProcessIsCritical.argtypes = [
            ctypes.c_int,
            ctypes.POINTER(ctypes.c_int),
            ctypes.c_int,
        ]
        # We do NOT actually enable critical process (it's too aggressive).
        # Instead, we use a gentler approach below.
        logger.info("Process protection initialized")
    except Exception as e:
        logger.warning(f"Could not set process protection: {e}")

    try:
        # Deny PROCESS_TERMINATE to non-admin users via DACL
        _set_process_deny_terminate()
    except Exception as e:
        logger.warning(f"Could not set DACL protection: {e}")


def _set_process_deny_terminate():
    """Modify process DACL to deny termination by non-admin users."""
    import win32security
    import win32process

    PROCESS_TERMINATE = 0x0001

    try:
        proc_handle = win32process.GetCurrentProcess()
        # Get current DACL
        security_desc = win32security.GetKernelObjectSecurity(
            proc_handle, win32security.DACL_SECURITY_INFORMATION
        )
        dacl = security_desc.GetSecurityDescriptorDacl()

        # Get "Everyone" SID
        everyone_sid = win32security.ConvertStringSidToSid("S-1-1-0")

        # Deny PROCESS_TERMINATE for Everyone (admins can still override)
        dacl.AddAccessDeniedAce(
            win32security.ACL_REVISION,
            PROCESS_TERMINATE,
            everyone_sid,
        )

        # Apply modified DACL
        win32security.SetKernelObjectSecurity(
            proc_handle, win32security.DACL_SECURITY_INFORMATION, security_desc
        )
        logger.info("Process DACL protection applied - terminate denied for non-admins")
    except Exception as e:
        logger.warning(f"DACL protection failed (may need admin rights): {e}")


def hide_console_window():
    """Hide the console window so the agent runs silently."""
    if sys.platform == "win32":
        try:
            ctypes.windll.user32.ShowWindow(
                ctypes.windll.kernel32.GetConsoleWindow(), 0  # SW_HIDE
            )
        except Exception:
            pass


def add_to_startup():
    """Add the agent to Windows startup via registry."""
    if sys.platform != "win32":
        return

    import winreg

    try:
        if getattr(sys, "frozen", False):
            exe_path = sys.executable
        else:
            exe_path = f'"{sys.executable}" "{os.path.abspath("main.py")}"'

        key = winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            0,
            winreg.KEY_SET_VALUE,
        )
        winreg.SetValueEx(key, config.APP_NAME, 0, winreg.REG_SZ, exe_path)
        winreg.CloseKey(key)
        logger.info(f"Added to startup registry: {exe_path}")
    except Exception as e:
        logger.error(f"Failed to add to startup: {e}")


def remove_from_startup():
    """Remove the agent from Windows startup."""
    if sys.platform != "win32":
        return

    import winreg

    try:
        key = winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            0,
            winreg.KEY_SET_VALUE,
        )
        winreg.DeleteValue(key, config.APP_NAME)
        winreg.CloseKey(key)
        logger.info("Removed from startup registry")
    except FileNotFoundError:
        pass
    except Exception as e:
        logger.error(f"Failed to remove from startup: {e}")
