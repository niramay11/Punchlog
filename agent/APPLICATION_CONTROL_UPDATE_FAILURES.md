# Update failures: "An Application Control policy has blocked this file"

Incident writeup + remediation for a recurring agent-update failure:

```
Failed to start updated agent: [WinError 4551] An Application Control
policy has blocked this file
```

## What's actually happening

This is **not** a bug in the update logic. The download, PE-header
validation, and file swap in `updater.py` all succeed — the failure happens
one step later, when the updater tries to *launch* the freshly-swapped
`TimeTrackAgent.exe` (`_start_agent()` in `updater.py`) and Windows refuses
to run it.

That message text is what Windows Defender Application Control (WDAC),
classic AppLocker/SRP, or a third-party EDR's application-control module
(Carbon Black, ThreatLocker, McAfee ENS, Ivanti, etc.) produces when a
`CreateProcess` call fails an integrity/allow-list check. In plain terms:
**the affected company's IT department has a policy that only lets specific,
pre-approved executables run — and the new build isn't on that list.**

### Why it only hits some companies, and why it recurs on every release

`TimeTrackAgent.exe` is **not code-signed** (confirmed: no `signtool` step
anywhere in `build.py` / `build_installer.py`). Without an Authenticode
signature there's no stable *Publisher* identity for a policy to key off —
only **file hash** or **file path**. Path-based rules survive updates (the
file swap keeps the same path); hash-based rules do not, because every new
build has different bytes and therefore a different hash.

So the sequence is:

1. A company's IT team enables WDAC/AppLocker and allow-lists the
   *currently installed* `TimeTrackAgent.exe` by hash (the only option
   available for an unsigned binary under strict enforcement).
2. We publish a new version. The updater downloads it, validates it, swaps
   it in — all of that is pure file I/O and succeeds.
3. The updater tries to start the new binary. New bytes → new hash → not on
   the allow-list → Windows blocks it.
4. `updater.py` catches the failure, rolls back to the `.bak` (previous
   working version), restarts the old agent, and reports the failure via
   `report_update_failure` — which is what shows up as the red "Update
   failed" badge on the AgentManagement page.

The existing rollback/backoff/1-strike-suppression machinery (see
`agent/CLAUDE.md` → "Update flow") already means no employee is left without
a running agent. The gap was that the *reason* surfaced to the admin was
just the raw Windows error string — informative to us, but not actionable
for an admin who doesn't recognize `[WinError 4551]`.

## What actually fixes it

**The durable fix is code-signing.** Once `TimeTrackAgent.exe` carries an
Authenticode signature (ideally EV — builds trust/reputation faster and
some WDAC configurations only accept EV-signed publishers), a company's IT
team can write a **Publisher rule** instead of a hash rule. Publisher rules
survive every future release automatically, because the signing
certificate doesn't change between versions — only the file bytes do. This
requires purchasing/holding a code-signing certificate and adding a
`signtool` step to `build.py`/`build_installer.py`; tracked as a follow-up,
not yet done.

Until then, some customers (especially ones on hash-only WDAC policies by
their own security policy, which signing doesn't change) will always need a
manual allow-list step per release. What we control in the meantime:

1. **`build.py` now prints the SHA-256** of the built `TimeTrackAgent.exe`
   alongside its size in the "Build complete" report.
2. **The superadmin Agent Release page** (`src/pages/superadmin/
   AgentRelease.tsx`) has an optional SHA-256 field on publish — paste the
   hash from step 1 in. It's stored on `agent_release` /
   `agent_release_history` (migration
   `20260720010000_agent_release_sha256.sql`) and shown (with a copy button)
   in the release history sidebar.
3. **Process recommendation:** before rolling a new version out broadly,
   pull the SHA-256 from the release history and send it to any customer
   known to run WDAC/AppLocker/EDR application control, so their IT can
   pre-approve it *before* their admin bumps `min_supported_agent_version`.
   This turns a reactive "the update silently failed" support ticket into a
   proactive one-line heads-up.
4. **`updater.py` failure messages are now specific.** When the launch
   failure looks like an Application Control block (matched on message
   text — the exact WinError code varies by policy engine and Windows
   version), the reason reported via `report_update_failure` names the real
   cause and includes the **SHA-256 of the exact blocked file**, computed
   on-device at failure time — so even without proactive step 3, the
   admin's dashboard tooltip already has what IT needs to react (see
   `_describe_start_failure` / `_is_application_control_block` in
   `updater.py`).

## What this doesn't (and can't) do

No code change here can force a third party's security policy to allow a
file it hasn't approved. "Never fails" in the literal sense isn't
achievable against an arbitrary customer-side Application Control policy —
what's achievable, and what's implemented, is: the failure never strands an
employee (already true, via rollback), and the failure is always
immediately actionable by the admin instead of a dead-end Windows error
string.
