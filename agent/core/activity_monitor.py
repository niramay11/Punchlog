"""
Activity Monitor
Tracks keyboard and mouse activity to detect idle time.
Uses pynput for input monitoring and Windows GetLastInputInfo
as the OS idle source (works across sleep/lock/unlock).

To defeat mouse-jiggler / activity-simulator scripts, the pynput hooks
also tag each event as injected (synthetic) vs genuine hardware input via
the low-level hook's injected flag, and track a separate "genuine input"
idle clock. See config.INJECTED_INPUT_DETECTION_MODE (off/shadow/enforce).
"""

import logging
import threading
import time
import sys
from typing import Callable, Optional

from pynput import keyboard, mouse

import config

logger = logging.getLogger(__name__)

# Minimum pixels mouse must move to count as real activity
MOUSE_MOVE_THRESHOLD = 5

# ── Injected-input flags (low-level hook structs) ───────────────────────
# Windows sets these when an event was synthesized via SendInput/
# mouse_event/keybd_event rather than real hardware. Mouse-jiggler apps
# (Caffeine, Move Mouse), AutoHotkey, PowerShell SendKeys, and pyautogui
# all trip them. The masks DIFFER between the mouse and keyboard structs
# (bit 0x01 means INJECTED for mouse but EXTENDED for keyboard), so they
# must never be mixed.
LLMHF_INJECTED = 0x00000001             # MSLLHOOKSTRUCT.flags
LLMHF_LOWER_IL_INJECTED = 0x00000002    # MSLLHOOKSTRUCT.flags
LLKHF_INJECTED = 0x00000010             # KBDLLHOOKSTRUCT.flags
LLKHF_LOWER_IL_INJECTED = 0x00000002    # KBDLLHOOKSTRUCT.flags
_MOUSE_INJECTED_MASK = LLMHF_INJECTED | LLMHF_LOWER_IL_INJECTED
_KBD_INJECTED_MASK = LLKHF_INJECTED | LLKHF_LOWER_IL_INJECTED


def _get_system_idle_seconds() -> float:
    """Use Windows GetLastInputInfo to get true OS-level idle time.
    Returns seconds since last real input (keyboard/mouse) as seen by the OS.
    This works even across sleep/wake cycles.
    """
    if sys.platform != "win32":
        return 0.0
    try:
        import ctypes
        import ctypes.wintypes

        class LASTINPUTINFO(ctypes.Structure):
            _fields_ = [
                ("cbSize", ctypes.c_uint),
                ("dwTime", ctypes.c_uint),
            ]

        lii = LASTINPUTINFO()
        lii.cbSize = ctypes.sizeof(LASTINPUTINFO)
        if ctypes.windll.user32.GetLastInputInfo(ctypes.byref(lii)):
            tick_count = ctypes.windll.kernel32.GetTickCount()
            idle_ms = tick_count - lii.dwTime
            return max(idle_ms / 1000.0, 0.0)
    except Exception:
        pass
    return 0.0


def _is_remote_session() -> bool:
    """Return True if the current session is a Remote Desktop session.

    RDP (and tools layered on it) legitimately *injects* input into the
    session, which would otherwise look identical to a mouse-jiggler. We
    exempt remote sessions from injected-input enforcement so real remote
    workers are never falsely marked idle.
    """
    if sys.platform != "win32":
        return False
    try:
        import ctypes

        SM_REMOTESESSION = 0x1000
        return bool(ctypes.windll.user32.GetSystemMetrics(SM_REMOTESESSION))
    except Exception:
        return False


class ActivityMonitor:
    def __init__(
        self,
        on_idle: Optional[Callable] = None,
        on_active: Optional[Callable] = None,
        on_evasion: Optional[Callable] = None,
    ):
        self._last_activity_time = time.time()
        self._keyboard_count = 0
        self._mouse_count = 0
        self._is_idle = False
        self._running = False
        self._lock = threading.Lock()
        self._idle_fired = False  # prevent duplicate idle callbacks

        # Mouse position tracking for threshold
        self._last_mouse_x = 0
        self._last_mouse_y = 0

        # ── Injected-input tracking (mouse-jiggler / activity-script defense)
        # `_last_real_input_time` advances ONLY on genuine (non-injected)
        # hardware input, following the same activity rules as
        # `_last_activity_time` (5px threshold, clicks, scrolls, keys).
        # In "enforce" mode it — not the OS idle clock — drives idle
        # detection, so injecting synthetic input no longer holds a session
        # "active". The per-listener `_*_injected` flags are set by the
        # win32 event filter immediately before each event's normal handler
        # runs on that same listener thread (so no cross-thread sharing).
        self._last_real_input_time = time.time()
        # Wall-clock of the last INJECTED (synthetic) event. 0.0 = "none seen
        # this session", which makes injected_idle huge so the evasion branch
        # stays silent until real injection actually occurs. Never seed this
        # with time.time() — that would read as "just injected".
        self._last_injected_input_time = 0.0
        self._real_input_count = 0
        self._injected_input_count = 0
        self._mouse_injected = False
        self._kbd_injected = False
        self._shadow_flagged = False  # de-dupe shadow-mode suspicion logs

        self._on_idle = on_idle
        self._on_active = on_active
        # Fired once per evasion episode (shadow + enforce) so the agent can
        # report suspected jiggler use to the backend. Takes real_idle seconds.
        self._on_evasion = on_evasion

        self._keyboard_listener: Optional[keyboard.Listener] = None
        self._mouse_listener: Optional[mouse.Listener] = None
        self._idle_checker_thread: Optional[threading.Thread] = None

        self._showing_dialog = False  # True while break dialog is displayed

    def _record_activity(self, source: str = "unknown", injected: bool = False):
        """Record activity and trigger on_active if returning from idle.

        `injected` marks input synthesized by software (mouse jigglers,
        SendKeys/AutoHotkey loops, pyautogui). It still updates the legacy
        `_last_activity_time` so reported activity counts and existing
        behavior are unchanged, but it does NOT advance
        `_last_real_input_time` — that clock tracks genuine hardware input
        only and is what "enforce" mode uses to detect idle.
        """
        now = time.time()
        self._last_activity_time = now

        if injected:
            self._injected_input_count += 1
            self._last_injected_input_time = now
        else:
            self._real_input_count += 1
            self._last_real_input_time = now

        if self._is_idle:
            self._is_idle = False
            self._idle_fired = False
            logger.info(f"User returned from idle ({source})")
            if self._on_active and not self._showing_dialog:
                self._showing_dialog = True
                threading.Thread(target=self._fire_on_active, daemon=True).start()

    def _fire_on_active(self):
        """Wrapper to call on_active and reset the dialog flag."""
        try:
            if self._on_active:
                self._on_active()
        finally:
            self._showing_dialog = False

    def _mouse_win32_filter(self, msg, data):
        """pynput mouse hook filter — runs on the hook thread immediately
        before the normal on_* handler for the same event. We only READ the
        injected flag and stash it; we never suppress, so normal processing
        is completely unchanged. Must be fast and must not raise.
        """
        try:
            self._mouse_injected = bool(getattr(data, "flags", 0) & _MOUSE_INJECTED_MASK)
        except Exception:
            self._mouse_injected = False
        # Return None → let pynput continue normal event delivery.

    def _kbd_win32_filter(self, msg, data):
        """pynput keyboard hook filter — see `_mouse_win32_filter`."""
        try:
            self._kbd_injected = bool(getattr(data, "flags", 0) & _KBD_INJECTED_MASK)
        except Exception:
            self._kbd_injected = False
        # Return None → let pynput continue normal event delivery.

    def _on_keyboard_event(self, key):
        """Called on any keyboard press."""
        with self._lock:
            self._keyboard_count += 1
            self._record_activity("keyboard", injected=self._kbd_injected)

    def _on_mouse_move(self, x, y):
        """Called on mouse movement. Ignores tiny jitter."""
        with self._lock:
            dx = abs(x - self._last_mouse_x)
            dy = abs(y - self._last_mouse_y)
            if dx >= MOUSE_MOVE_THRESHOLD or dy >= MOUSE_MOVE_THRESHOLD:
                self._last_mouse_x = x
                self._last_mouse_y = y
                self._mouse_count += 1
                self._record_activity("mouse", injected=self._mouse_injected)

    def _on_mouse_click(self, x, y, button, pressed):
        """Called on mouse click."""
        if pressed:
            with self._lock:
                self._mouse_count += 1
                self._record_activity("click", injected=self._mouse_injected)

    def _on_mouse_scroll(self, x, y, dx, dy):
        """Called on mouse scroll."""
        with self._lock:
            self._mouse_count += 1
            self._record_activity("scroll", injected=self._mouse_injected)

    def _idle_check_loop(self):
        """Check every second if user has gone idle.

        Two idle clocks are tracked:
          - os_idle (GetLastInputInfo): counts ANY input, including injected.
            Reliable across sleep/wake/lock/unlock. Drives off/shadow modes.
          - real_idle: genuine hardware input only. Drives "enforce" mode so
            a mouse jiggler/script can no longer hold a session "active".
        See config.INJECTED_INPUT_DETECTION_MODE. RDP sessions are exempt.
        """
        while self._running:
            time.sleep(1)
            with self._lock:
                # OS-level idle time. Counts ANY input including injected —
                # so a mouse jiggler keeps this low even when nobody's there.
                # Survives sleep/wake/lock/unlock.
                os_idle = _get_system_idle_seconds()
                # Genuine-hardware idle time. A jiggler/script can't advance
                # the underlying clock, so this keeps climbing while AFK.
                real_idle = time.time() - self._last_real_input_time
                # Time since the last INJECTED event. Small only while something
                # is actively injecting synthetic input; huge for genuine users
                # — including when os_idle is low because real input went to a
                # window our hook can't see (e.g. an elevated/admin window).
                injected_idle = time.time() - self._last_injected_input_time

                mode = getattr(config, "INJECTED_INPUT_DETECTION_MODE", "shadow")
                # RDP legitimately injects input — never enforce against it.
                remote = _is_remote_session()

                # Which clock drives the idle decision?
                #   off / shadow / remote → os_idle  (legacy behavior, unchanged)
                #   enforce (local only)  → real_idle (injected input ignored)
                if mode == "enforce" and not remote:
                    effective_idle = real_idle
                else:
                    effective_idle = os_idle

                # Injected-input evasion: genuine input has been idle past the
                # threshold, the OS clock has NOT, AND that recent OS-visible
                # input is actually INJECTED (injected_idle < threshold).
                # The injected gate is essential — without it, genuine input
                # our hook can't see (e.g. typing into an elevated/admin window,
                # which UIPI hides from a standard-user low-level hook) looks
                # identical and produced false "fake activity" flags + toasts.
                # Fires once per episode (gated by _shadow_flagged).
                if mode in ("shadow", "enforce") and not remote and not self._is_idle:
                    if (
                        real_idle >= config.IDLE_TIMEOUT_SECONDS
                        and os_idle < config.IDLE_TIMEOUT_SECONDS
                        and injected_idle < config.IDLE_TIMEOUT_SECONDS
                        and not self._shadow_flagged
                    ):
                        self._shadow_flagged = True
                        logger.warning(
                            "INJECTED-INPUT IDLE EVASION SUSPECTED (mode=%s): "
                            "real_idle=%.0fs os_idle=%.0fs injected_idle=%.0fs "
                            "injected_events=%d real_events=%d — screen likely "
                            "AFK while a jiggler/script holds the session active",
                            mode, real_idle, os_idle, injected_idle,
                            self._injected_input_count, self._real_input_count,
                        )
                        # Report to the backend off-thread (network) so the
                        # admin sees it on the Activity Logs row. Fires once
                        # per episode (gated by _shadow_flagged).
                        if self._on_evasion:
                            threading.Thread(
                                target=self._on_evasion, args=(real_idle,), daemon=True
                            ).start()
                if real_idle < config.IDLE_TIMEOUT_SECONDS:
                    self._shadow_flagged = False  # reset for the next episode

                if not self._is_idle and not self._idle_fired and effective_idle >= config.IDLE_TIMEOUT_SECONDS:
                    self._is_idle = True
                    self._idle_fired = True
                    logger.info(
                        "User is idle (effective_idle=%.1fs os_idle=%.1fs "
                        "real_idle=%.1fs mode=%s remote=%s)",
                        effective_idle, os_idle, real_idle, mode, remote,
                    )
                    if self._on_idle:
                        # Pass effective_idle so the handler can back-date the
                        # real idle-started-at time (important when detection
                        # fires late — e.g. after a laptop wake from sleep).
                        threading.Thread(
                            target=self._on_idle, args=(effective_idle,), daemon=True
                        ).start()

    # Session change listener removed — OS idle time (GetLastInputInfo)
    # naturally accumulates during lock/sleep and is the single source of truth.

    def start(self):
        """Start monitoring keyboard and mouse activity."""
        if self._running:
            return

        self._running = True
        self._last_activity_time = time.time()
        self._last_real_input_time = time.time()
        self._last_injected_input_time = 0.0  # no injection seen yet (see __init__)
        self._real_input_count = 0
        self._injected_input_count = 0
        self._mouse_injected = False
        self._kbd_injected = False
        self._shadow_flagged = False
        self._is_idle = False
        self._idle_fired = False
        self._showing_dialog = False
        logger.info("Starting activity monitor...")

        # The win32 event filters expose the per-event "injected" flag. They
        # are a Windows-only pynput kwarg; on other backends we omit them so
        # the listeners construct normally.
        kb_kwargs = {"on_press": self._on_keyboard_event}
        ms_kwargs = {
            "on_move": self._on_mouse_move,
            "on_click": self._on_mouse_click,
            "on_scroll": self._on_mouse_scroll,
        }
        if sys.platform == "win32":
            kb_kwargs["win32_event_filter"] = self._kbd_win32_filter
            ms_kwargs["win32_event_filter"] = self._mouse_win32_filter

        # Keyboard listener
        self._keyboard_listener = keyboard.Listener(**kb_kwargs)
        self._keyboard_listener.daemon = True
        self._keyboard_listener.start()

        # Mouse listener
        self._mouse_listener = mouse.Listener(**ms_kwargs)
        self._mouse_listener.daemon = True
        self._mouse_listener.start()

        # Initialize mouse position
        try:
            import ctypes
            pt = ctypes.wintypes.POINT()
            ctypes.windll.user32.GetCursorPos(ctypes.byref(pt))
            self._last_mouse_x = pt.x
            self._last_mouse_y = pt.y
        except Exception:
            pass

        # Idle checker thread
        self._idle_checker_thread = threading.Thread(
            target=self._idle_check_loop, daemon=True
        )
        self._idle_checker_thread.start()

        logger.info("Activity monitor started")

    def stop(self):
        """Stop all monitoring."""
        self._running = False
        if self._keyboard_listener:
            self._keyboard_listener.stop()
        if self._mouse_listener:
            self._mouse_listener.stop()
        logger.info("Activity monitor stopped")

    def get_and_reset_counts(self) -> tuple:
        """Get current activity counts and reset them."""
        with self._lock:
            kb = self._keyboard_count
            ms = self._mouse_count
            self._keyboard_count = 0
            self._mouse_count = 0
            return kb, ms

    def get_and_reset_injection_stats(self) -> dict:
        """Real vs injected input counts since the last read, plus current
        genuine-idle seconds. Lets a future heartbeat/report surface
        suspected jiggler use to the admin panel. Reading resets the
        counters; reporting nothing yet keeps this side-effect-free.
        """
        with self._lock:
            stats = {
                "real_input_count": self._real_input_count,
                "injected_input_count": self._injected_input_count,
                "real_idle_seconds": round(time.time() - self._last_real_input_time, 1),
                "mode": getattr(config, "INJECTED_INPUT_DETECTION_MODE", "shadow"),
            }
            self._real_input_count = 0
            self._injected_input_count = 0
            return stats

    @property
    def is_idle(self) -> bool:
        with self._lock:
            return self._is_idle

    @property
    def seconds_since_last_activity(self) -> float:
        with self._lock:
            return time.time() - self._last_activity_time
