"""
Deterrent warning toast — runs as a separate process (--mode=warning-toast).

Pops a small, non-blocking notification in the BOTTOM-RIGHT corner when the
agent detects injected/simulated input (mouse jiggler / activity script). It
tells the employee the activity was noticed and logged, and stays on screen
until they dismiss it.

This is purely a deterrent: it never blocks input, never stops tracking, and
returns nothing. The agent spawns it fire-and-forget.

Usage:
    python warning_toast_process.py <warning_number> <max_warnings> [ttl_seconds]

Borderless, always-on-top; persists until the employee clicks ✕. Exits 0.
"""

import sys
import tkinter as tk

DEFAULT_TTL_SECONDS = 10


def _work_area():
    """Return (right, bottom) of the usable desktop (excludes the taskbar) on
    Windows, so the toast sits just above the taskbar. Falls back to full
    screen size on any failure / non-Windows."""
    try:
        import ctypes
        from ctypes import wintypes

        SPI_GETWORKAREA = 0x0030
        rect = wintypes.RECT()
        if ctypes.windll.user32.SystemParametersInfoW(
            SPI_GETWORKAREA, 0, ctypes.byref(rect), 0
        ):
            return rect.right, rect.bottom
    except Exception:
        pass
    return None, None


def main():
    try:
        warning_number = int(sys.argv[1]) if len(sys.argv) > 1 else 1
    except ValueError:
        warning_number = 1
    try:
        max_warnings = int(sys.argv[2]) if len(sys.argv) > 2 else 3
    except ValueError:
        max_warnings = 3
    try:
        ttl = int(sys.argv[3]) if len(sys.argv) > 3 else DEFAULT_TTL_SECONDS
    except ValueError:
        ttl = DEFAULT_TTL_SECONDS

    width, height = 380, 150
    margin = 16

    root = tk.Tk()
    root.overrideredirect(True)      # borderless — looks like a toast, no taskbar entry
    root.attributes("-topmost", True)
    try:
        root.attributes("-alpha", 0.0)  # fade in (Windows)
    except Exception:
        pass

    # Position bottom-right, above the taskbar where possible.
    area_right, area_bottom = _work_area()
    if area_right and area_bottom:
        x = area_right - width - margin
        y = area_bottom - height - margin
    else:
        x = root.winfo_screenwidth() - width - margin
        y = root.winfo_screenheight() - height - margin - 48
    root.geometry(f"{width}x{height}+{x}+{y}")

    # Card — dark with a red warning accent (matches the admin "Fake activity" badge).
    BG = "#1a1a2e"
    ACCENT = "#ef4444"
    card = tk.Frame(root, bg=BG, highlightthickness=1, highlightbackground="#3a2a3e")
    card.pack(fill="both", expand=True)

    # Left accent bar.
    tk.Frame(card, bg=ACCENT, width=4).pack(side="left", fill="y")

    body = tk.Frame(card, bg=BG)
    body.pack(side="left", fill="both", expand=True, padx=14, pady=12)

    header = tk.Frame(body, bg=BG)
    header.pack(fill="x")
    tk.Label(
        header,
        text="⚠",  # warning sign
        font=("Segoe UI Emoji", 16),
        bg=BG,
        fg=ACCENT,
    ).pack(side="left")
    tk.Label(
        header,
        text="  Activity check",
        font=("Segoe UI", 13, "bold"),
        bg=BG,
        fg="#f0f0f0",
    ).pack(side="left")

    # Manual close (✕) — top-right. This is now the ONLY way to dismiss the
    # toast (no auto-dismiss), so make it prominent and clearly clickable.
    close_btn = tk.Label(
        header,
        text="✕",
        font=("Segoe UI", 12, "bold"),
        bg=BG,
        fg="#c8c8dc",
        cursor="hand2",
    )
    close_btn.pack(side="right")
    close_btn.bind("<Button-1>", lambda _e: root.destroy())
    close_btn.bind("<Enter>", lambda _e: close_btn.configure(fg="#ffffff"))
    close_btn.bind("<Leave>", lambda _e: close_btn.configure(fg="#c8c8dc"))

    tk.Label(
        body,
        text=(
            "Simulated mouse/keyboard activity was detected on this PC. "
            "Work hours are measured from genuine activity — this has been "
            "logged and reported to your administrator."
        ),
        font=("Segoe UI", 9),
        bg=BG,
        fg="#b8b8cc",
        wraplength=width - 50,
        justify="left",
    ).pack(fill="x", pady=(8, 0))

    tk.Label(
        body,
        text=f"Warning {warning_number} of {max_warnings}",
        font=("Segoe UI", 8, "bold"),
        bg=BG,
        fg="#8888aa",
    ).pack(anchor="w", pady=(8, 0))

    # Fade-in only. No auto-dismiss — the toast persists until the employee
    # clicks the ✕, so the warning can't be missed or wait-out.
    def fade_in(alpha=0.0):
        if not root.winfo_exists():
            return
        alpha = min(1.0, alpha + 0.15)
        try:
            root.attributes("-alpha", alpha)
        except Exception:
            return
        if alpha < 1.0:
            root.after(20, lambda: fade_in(alpha))

    def keep_on_top():
        if root.winfo_exists():
            root.attributes("-topmost", True)
            root.lift()
            root.after(1500, keep_on_top)

    root.after(0, fade_in)
    root.after(200, keep_on_top)

    root.mainloop()
    sys.exit(0)


if __name__ == "__main__":
    main()
