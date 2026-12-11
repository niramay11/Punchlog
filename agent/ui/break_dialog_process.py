"""
Standalone break reason dialog — runs as a separate process.
Prints the selected reason to stdout and exits.
Usage: python break_dialog_process.py "reason1" "reason2" "reason3" ...
"""
import sys
import tkinter as tk


def main():
    reasons = sys.argv[1:] if len(sys.argv) > 1 else [
        "Tea/Coffee Break", "Lunch Break", "Washroom Break",
        "Meeting", "Phone Call", "Personal Break", "Other",
    ]

    result = {"value": None}
    state = {"other_visible": False}

    root = tk.Tk()
    root.title("TimeTrack")
    root.configure(bg="#0a0a14")
    root.attributes("-fullscreen", True)
    root.attributes("-topmost", True)
    root.protocol("WM_DELETE_WINDOW", lambda: None)  # Prevent closing
    root.overrideredirect(False)  # Keep taskbar control but fullscreen covers it

    # Remove Alt+F4
    root.bind("<Alt-F4>", lambda e: "break")

    # Center card
    screen_w = root.winfo_screenwidth()
    screen_h = root.winfo_screenheight()

    # Dark overlay frame (fullscreen)
    overlay = tk.Frame(root, bg="#0a0a14")
    overlay.place(x=0, y=0, relwidth=1, relheight=1)

    # Card
    card_w, card_h = 480, 580
    card = tk.Frame(overlay, bg="#1a1a2e", highlightthickness=1, highlightbackground="#2a2a4a")
    card.place(relx=0.5, rely=0.5, anchor="center", width=card_w, height=card_h)

    # Emoji
    tk.Label(card, text="\U0001F512", font=("Segoe UI Emoji", 36), bg="#1a1a2e").pack(pady=(25, 5))

    # Title
    tk.Label(
        card, text="Welcome Back!", font=("Segoe UI", 22, "bold"),
        fg="#e0e0e0", bg="#1a1a2e",
    ).pack(pady=(0, 5))

    # Subtitle
    tk.Label(
        card, text="Select the reason for your break to continue working.",
        font=("Segoe UI", 11), fg="#8888aa", bg="#1a1a2e",
    ).pack(pady=(0, 15))

    # Listbox frame
    list_frame = tk.Frame(card, bg="#0f1a30", highlightthickness=1, highlightbackground="#2a2a4a")
    list_frame.pack(padx=40, fill="x")

    listbox = tk.Listbox(
        list_frame,
        font=("Segoe UI", 13),
        bg="#0f1a30", fg="#e0e0e0",
        selectbackground="#6366f1", selectforeground="#ffffff",
        activestyle="none",
        highlightthickness=0, bd=0, relief="flat",
        height=min(len(reasons), 7),
    )
    listbox.pack(fill="x", padx=2, pady=2)
    for r in reasons:
        listbox.insert(tk.END, r)

    # "Other" custom text entry — placed between listbox and button, hidden by default
    other_frame = tk.Frame(card, bg="#1a1a2e")

    other_label = tk.Label(
        other_frame, text="Please specify your reason:", font=("Segoe UI", 11),
        fg="#c0c0d0", bg="#1a1a2e", anchor="w",
    )
    other_label.pack(anchor="w", pady=(0, 4))

    other_entry = tk.Entry(
        other_frame,
        font=("Segoe UI", 13),
        bg="#0f1a30", fg="#e0e0e0",
        insertbackground="#e0e0e0",
        highlightthickness=2, highlightbackground="#2a2a4a",
        highlightcolor="#6366f1",
        relief="flat",
    )
    other_entry.pack(fill="x", ipady=8)

    # Error label
    error_var = tk.StringVar()
    error_label = tk.Label(
        card, textvariable=error_var, font=("Segoe UI", 10),
        fg="#ff6b6b", bg="#1a1a2e",
    )
    error_label.pack(pady=(8, 0))

    # Submit button
    btn = tk.Button(
        card, text="Continue Working", font=("Segoe UI", 13, "bold"),
        bg="#6366f1", fg="#ffffff", activebackground="#4f46e5", activeforeground="#ffffff",
        relief="flat", cursor="hand2",
        padx=30, pady=10,
    )
    btn.pack(pady=(15, 25))

    def submit():
        sel = listbox.curselection()
        if not sel:
            error_var.set("Please select a break reason to continue.")
            return
        selected = listbox.get(sel[0])
        if selected == "Other":
            custom_text = other_entry.get().strip()
            if not custom_text:
                error_var.set("Please type a reason to continue.")
                other_entry.focus_set()
                return
            result["value"] = custom_text
        else:
            result["value"] = selected
        root.destroy()

    btn.configure(command=submit)

    # Allow Enter key to submit from the entry field
    other_entry.bind("<Return>", lambda e: submit())

    def show_other_field():
        if not state["other_visible"]:
            state["other_visible"] = True
            # Pack other_frame BEFORE the error label and button
            # Need to reorder: unpack error + button, pack other, repack error + button
            error_label.pack_forget()
            btn.pack_forget()
            other_frame.pack(padx=40, fill="x", pady=(10, 0))
            error_label.pack(pady=(8, 0))
            btn.pack(pady=(15, 25))
            root.after(50, lambda: other_entry.focus_set())

    def hide_other_field():
        if state["other_visible"]:
            state["other_visible"] = False
            other_frame.pack_forget()
            other_entry.delete(0, tk.END)

    def on_select(event):
        error_var.set("")
        sel = listbox.curselection()
        if sel and listbox.get(sel[0]) == "Other":
            show_other_field()
        else:
            hide_other_field()

    def on_dblclick(event):
        sel = listbox.curselection()
        if sel and listbox.get(sel[0]) == "Other":
            return  # Don't submit on double-click for "Other"
        submit()

    listbox.bind("<<ListboxSelect>>", on_select)
    listbox.bind("<Double-Button-1>", on_dblclick)

    # Keep on top — but DON'T steal focus from the entry widget
    def stay_on_top():
        if root.winfo_exists():
            root.attributes("-topmost", True)
            root.lift()
            # Only force focus to the root window if the entry is NOT focused
            # This prevents stealing the cursor from the text field
            focused = root.focus_get()
            if focused is not other_entry:
                root.focus_force()
            root.after(500, stay_on_top)

    root.after(100, stay_on_top)
    root.after(200, lambda: listbox.focus_set())

    root.mainloop()

    if result["value"]:
        print(result["value"], end="")
        sys.exit(0)
    else:
        sys.exit(1)


if __name__ == "__main__":
    main()
