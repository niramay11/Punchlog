"""Ad-hoc smoke test for AI-tool detection (like test_calendar_gate.py, this
is a runnable script, not pytest - there is no pytest setup in agent/).

Runs the real _ProcessScanner against the live process table and prints what
it would attribute, without any network calls, uploads, or shift gating. Use
it to sanity-check the catalog on a machine where you have Claude Code, Cursor,
ChatGPT, etc. actually running.

    python test_ai_usage_detect.py

Nothing is sent anywhere and no file is written.
"""

import time

import ai_usage_process as aiu


def main() -> None:
    print("AI usage detection smoke test")
    print("=" * 60)
    print(f"Catalog: {len(aiu._catalog)} tools (built-in fallback - server catalog wins in prod)")
    for entry in aiu._catalog:
        print(f"  - {entry['tool']:<16} kind={entry.get('kind')}")
    print()

    # Foreground
    fg = aiu._get_foreground()
    if fg is None:
        print("Foreground: <none>")
    else:
        app, path, title = fg
        match = aiu._foreground_tool(app, path, title)
        print(f"Foreground app : {app}")
        print(f"Foreground tool: {match if match else '<not an AI tool>'}")
        # NB: the window title is intentionally NOT printed - it can contain a
        # document name. It is matched in memory and discarded, same as prod.
    print()

    idle = aiu._get_input_idle_seconds()
    print(f"Input idle     : {idle:.1f}s (threshold {aiu._idle_threshold_seconds:.0f}s)")
    print()

    scanner = aiu._ProcessScanner()
    print("Scanning process table (two passes - CPU needs a delta window)…")
    scanner.scan()
    time.sleep(aiu.config.AI_USAGE_PROCESS_SCAN_SECONDS)
    scanner.scan()

    if not scanner.state:
        print("\nNo catalog AI tools running.")
        print("Start Claude Code / Cursor / ChatGPT and re-run to see detection.")
        return

    print("\nDetected:")
    print(f"  {'TOOL':<18} {'ALIVE':<7} {'WORKING':<9} -> TIER")
    print("  " + "-" * 52)
    for tool, st in sorted(scanner.state.items()):
        # Same attribution the tracker would make for a non-foreground tool.
        tier = "background" if st["working"] else ("present" if st["alive"] else "-")
        print(f"  {tool:<18} {str(st['alive']):<7} {str(st['working']):<9} -> {tier}")

    print()
    print("Reminder: 'present' is AI-ENABLED time, never counted as usage.")
    print("'background' = CPU-burning or trace-writing off-screen (agentic work).")
    print("'active'     = foreground focus + user not idle.")


if __name__ == "__main__":
    main()
