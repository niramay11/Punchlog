"""
Standalone overtime-extension dialog — runs as a separate process.
Pops up 5 min before late-grace (or current overtime) expires. The user
either accepts the extension or punches out now. Auto-dismisses after
DIALOG_TTL_SECONDS — in which case stdout is empty and the state loop
takes over to punch out at shift_end + late_grace.

Always-on-top but NOT fullscreen — this is a confirmation prompt, not a
hard block.

Usage:
    python overtime_dialog_process.py <shift_end_label> <extension_minutes>

Prints one of: "extend", "punchout", "" on stdout, then exits 0.
"""

import sys
import tkinter as tk

# Auto-dismiss the dialog after 5 minutes. This matches the popup arming
# point (late_grace_end - 5min), so a timeout lands exactly at the
# scheduled punch-out boundary.
DIALOG_TTL_SECONDS = 300


def main():
    shift_end_label = sys.argv[1] if len(sys.argv) > 1 else "shortly"
    try:
        ext_minutes = int(sys.argv[2]) if len(sys.argv) > 2 else 60
    except ValueError:
        ext_minutes = 60

    result = {"value": ""}

    root = tk.Tk()
    root.title("TimeTrack — Shift ending soon")
    root.configure(bg="#0a0a14")
    root.attributes("-topmost", True)
    # Centered, fixed-size window (not fullscreen — this is a prompt)
    width, height = 460, 320
    screen_w = root.winfo_screenwidth()
    screen_h = root.winfo_screenheight()
    x = (screen_w - width) // 2
    y = (screen_h - height) // 2
    root.geometry(f"{width}x{height}+{x}+{y}")
    root.resizable(False, False)
    # Allow closing the window — dismissal counts as no-response (timeout).
    root.protocol("WM_DELETE_WINDOW", lambda: (root.destroy()))

    card = tk.Frame(
        root,
        bg="#1a1a2e",
        highlightthickness=1,
        highlightbackground="#2a2a4a",
    )
    card.place(relx=0.5, rely=0.5, anchor="center", relwidth=1.0, relheight=1.0)

    tk.Label(
        card,
        text="\U000023F0",  # alarm clock
        font=("Segoe UI Emoji", 32),
        bg="#1a1a2e",
        fg="#f59e0b",
    ).pack(pady=(20, 4))

    tk.Label(
        card,
        text="Shift ending soon",
        font=("Segoe UI", 18, "bold"),
        fg="#e0e0e0",
        bg="#1a1a2e",
    ).pack(pady=(0, 6))

    tk.Label(
        card,
        text=f"Your tracking window ends at {shift_end_label}.",
        font=("Segoe UI", 11),
        fg="#8888aa",
        bg="#1a1a2e",
        wraplength=400,
    ).pack()
    tk.Label(
        card,
        text="Working overtime?",
        font=("Segoe UI", 11),
        fg="#8888aa",
        bg="#1a1a2e",
    ).pack(pady=(2, 18))

    def on_extend():
        result["value"] = "extend"
        root.destroy()

    def on_punchout():
        result["value"] = "punchout"
        root.destroy()

    extend_btn = tk.Button(
        card,
        text=f"Extend by {ext_minutes} minutes",
        font=("Segoe UI", 12, "bold"),
        bg="#22c55e",
        fg="#ffffff",
        activebackground="#16a34a",
        activeforeground="#ffffff",
        relief="flat",
        cursor="hand2",
        padx=24,
        pady=10,
        command=on_extend,
    )
    extend_btn.pack(pady=(0, 8))

    punchout_btn = tk.Button(
        card,
        text="Punch out now",
        font=("Segoe UI", 11),
        bg="#3a3a4e",
        fg="#e0e0e0",
        activebackground="#4a4a5e",
        activeforeground="#ffffff",
        relief="flat",
        cursor="hand2",
        padx=20,
        pady=8,
        command=on_punchout,
    )
    punchout_btn.pack()

    # Live countdown so the user can see how long they have to respond.
    countdown = {"left": DIALOG_TTL_SECONDS}
    countdown_label = tk.Label(
        card,
        text="",
        font=("Segoe UI", 9),
        fg="#6a6a8a",
        bg="#1a1a2e",
    )
    countdown_label.pack(pady=(12, 0))

    def tick():
        if not root.winfo_exists():
            return
        left = countdown["left"]
        if left <= 0:
            root.destroy()
            return
        m, s = divmod(left, 60)
        countdown_label.configure(text=f"Auto-dismiss in {m:02d}:{s:02d}")
        countdown["left"] -= 1
        root.after(1000, tick)

    tick()

    def stay_on_top():
        if root.winfo_exists():
            root.attributes("-topmost", True)
            root.lift()
            root.after(2000, stay_on_top)

    root.after(200, stay_on_top)
    root.mainloop()

    if result["value"]:
        print(result["value"], end="")
    sys.exit(0)


if __name__ == "__main__":
    main()
