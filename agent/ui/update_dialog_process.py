"""
Standalone update-required dialog — runs as a separate process.
Fullscreen, always-on-top. Two buttons:
    Update Now       — prints 'update' to stdout, exits 0
    Remind me later  — prints 'remind' to stdout, exits 0

Closing the window (Alt+F4 / Escape / WM close are blocked) is no
longer a normal user path, but if it somehow happens we exit 1 with no
output; the caller treats that the same as 'remind'.

Usage:
    python update_dialog_process.py <local_version> <latest_version> [download_url]
"""

import sys
import tkinter as tk


def main():
    local_version = sys.argv[1] if len(sys.argv) > 1 else "unknown"
    latest_version = sys.argv[2] if len(sys.argv) > 2 else "unknown"
    download_url = sys.argv[3] if len(sys.argv) > 3 else ""

    result = {"value": None}

    root = tk.Tk()
    root.title("TimeTrack — Update Required")
    root.configure(bg="#0a0a14")
    root.attributes("-fullscreen", True)
    root.attributes("-topmost", True)
    # Disable close button, Alt+F4, and the window-manager close
    root.protocol("WM_DELETE_WINDOW", lambda: None)
    root.bind("<Alt-F4>", lambda e: "break")
    root.bind("<Escape>", lambda e: "break")

    overlay = tk.Frame(root, bg="#0a0a14")
    overlay.place(x=0, y=0, relwidth=1, relheight=1)

    # Card
    card = tk.Frame(
        overlay,
        bg="#1a1a2e",
        highlightthickness=1,
        highlightbackground="#2a2a4a",
    )
    card.place(relx=0.5, rely=0.5, anchor="center", width=520, height=440)

    # Warning emoji
    tk.Label(card, text="\U000026A0", font=("Segoe UI Emoji", 40), bg="#1a1a2e", fg="#f59e0b").pack(pady=(28, 8))

    # Title
    tk.Label(
        card,
        text="Update Required",
        font=("Segoe UI", 22, "bold"),
        fg="#e0e0e0",
        bg="#1a1a2e",
    ).pack(pady=(0, 6))

    # Subtitle
    tk.Label(
        card,
        text="A new version of TimeTrack is required to continue working.",
        font=("Segoe UI", 11),
        fg="#8888aa",
        bg="#1a1a2e",
        wraplength=460,
    ).pack(pady=(0, 20))

    # Version block
    versions = tk.Frame(card, bg="#0f1a30", highlightthickness=1, highlightbackground="#2a2a4a")
    versions.pack(padx=40, fill="x", pady=(0, 4))

    row_local = tk.Frame(versions, bg="#0f1a30")
    row_local.pack(fill="x", padx=14, pady=(10, 4))
    tk.Label(row_local, text="Your version:", font=("Segoe UI", 11), fg="#8888aa", bg="#0f1a30").pack(side="left")
    tk.Label(row_local, text=local_version, font=("Segoe UI", 11, "bold"), fg="#e0e0e0", bg="#0f1a30").pack(side="right")

    row_latest = tk.Frame(versions, bg="#0f1a30")
    row_latest.pack(fill="x", padx=14, pady=(4, 10))
    tk.Label(row_latest, text="Latest version:", font=("Segoe UI", 11), fg="#8888aa", bg="#0f1a30").pack(side="left")
    tk.Label(row_latest, text=latest_version, font=("Segoe UI", 11, "bold"), fg="#22c55e", bg="#0f1a30").pack(side="right")

    # Helper line
    tk.Label(
        card,
        text="Click Update Now. The agent will download the update and restart\nautomatically. This takes about 30 seconds.",
        font=("Segoe UI", 10),
        fg="#8888aa",
        bg="#1a1a2e",
        justify="center",
    ).pack(pady=(16, 12))

    def on_update():
        result["value"] = "update"
        root.destroy()

    def on_remind():
        result["value"] = "remind"
        root.destroy()

    # Both buttons on the same row — Update Now as primary, Remind me later
    # as secondary. The remind button is always enabled so a user blocked by
    # a missing download URL can still defer instead of being stuck on the
    # modal until the admin fixes the config.
    btn_row = tk.Frame(card, bg="#1a1a2e")
    btn_row.pack(pady=(4, 8))

    btn = tk.Button(
        btn_row,
        text="Update Now",
        font=("Segoe UI", 14, "bold"),
        bg="#22c55e",
        fg="#ffffff",
        activebackground="#16a34a",
        activeforeground="#ffffff",
        relief="flat",
        cursor="hand2",
        padx=32,
        pady=12,
        command=on_update,
    )
    btn.pack(side="left", padx=6)

    btn_remind = tk.Button(
        btn_row,
        text="Remind me later",
        font=("Segoe UI", 12),
        bg="#3a3a4e",
        fg="#e0e0e0",
        activebackground="#4a4a5e",
        activeforeground="#ffffff",
        relief="flat",
        cursor="hand2",
        padx=22,
        pady=11,
        command=on_remind,
    )
    btn_remind.pack(side="left", padx=6)

    # Disable Update button if no download URL was provided (e.g. server
    # misconfig). Surface the issue so the user knows to contact IT.
    # Remind me later stays enabled — gives them an escape hatch.
    if not download_url:
        btn.configure(state="disabled", bg="#3a3a4e", text="No update URL configured")
        tk.Label(
            card,
            text="Please contact your admin — download URL is not set on the server.",
            font=("Segoe UI", 10),
            fg="#ff6b6b",
            bg="#1a1a2e",
        ).pack(pady=(4, 0))

    # Keep on top continually — defends against window managers that briefly
    # de-elevate the topmost flag.
    def stay_on_top():
        if root.winfo_exists():
            root.attributes("-topmost", True)
            root.lift()
            root.focus_force()
            root.after(500, stay_on_top)

    root.after(100, stay_on_top)
    root.mainloop()

    if result["value"]:
        print(result["value"], end="")
        sys.exit(0)
    else:
        sys.exit(1)


if __name__ == "__main__":
    main()
