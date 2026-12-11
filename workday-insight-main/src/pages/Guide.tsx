import { AppLayout } from "@/components/layout/AppLayout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Download, Info, AlertTriangle, Menu, ChevronDown } from "lucide-react";

/**
 * Guide — the agent install / first-run / removal guides, moved out of
 * Settings (which is for things you configure, not things you read).
 * Static reference content only; no settings data or mutations.
 */

const GUIDE_SECTIONS: { id: string; label: string; icon: typeof Download }[] = [
  { id: "help-first-time-setup", label: "First-Time Setup", icon: Info },
  { id: "help-agent-setup-guide", label: "Agent Setup Guide", icon: Download },
  { id: "help-agent-removal", label: "Agent Removal", icon: AlertTriangle },
];

export default function Guide() {
  return (
    <AppLayout>
      <div className="space-y-6">
        {/* Jump-to-section menu — zero-height sticky strip (same pattern as
            Settings): the button sits in line with the title row, yet stays
            pinned below the 56px app header (top-16) while the guide scrolls.
            pointer-events-none on the strip so it never blocks clicks on the
            content scrolling behind it. */}
        <div className="sticky top-16 z-10 flex h-0 justify-end pointer-events-none">
          <div className="pointer-events-auto">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm">
                <Menu className="mr-1.5 h-4 w-4" /> Menu <ChevronDown className="ml-1.5 h-3.5 w-3.5 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            {/* onCloseAutoFocus prevented + deferred scroll — same Radix quirk
                as the Settings menu: focus returning to the trigger on close
                would scroll the page right back up. */}
            <DropdownMenuContent align="end" className="w-56" onCloseAutoFocus={(e) => e.preventDefault()}>
              {GUIDE_SECTIONS.map((s) => (
                <DropdownMenuItem
                  key={s.id}
                  onSelect={() => {
                    setTimeout(() => {
                      document.getElementById(s.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }, 50);
                  }}
                >
                  <s.icon className="mr-2 h-4 w-4 text-muted-foreground" /> {s.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          </div>
        </div>

        {/* Page header — !mt-0 cancels the space-y gap after the h-0 strip */}
        <div className="!mt-0">
          <h1 className="text-3xl font-bold tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            Guide
          </h1>
          <p className="text-muted-foreground mt-1">
            Install, first-run and removal guides for the TimeTrack agent
          </p>
        </div>

        {/* First-Time Setup Guidelines — share these with the employee before installing the agent */}
        <Card id="help-first-time-setup" className="scroll-mt-14 border-primary/30 shadow-sm dark:border-0">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Info className="h-5 w-5" /> First-Time Setup Guidelines
            </CardTitle>
            <CardDescription>Share these with the employee before installing the TimeTrack agent for the first time</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {[
              {
                t: "Set the clock to India Standard Time (IST)",
                d: "Turn on automatic date & time sync in Windows. A wrong clock can block installation (SSL “certificate not yet valid” errors) and skew your shift and attendance timings.",
              },
              {
                t: "Stay online during your shift",
                d: "Avoid shutting down or sleeping the PC mid-shift if possible. Time your machine is off shows as “Shut down” in the activity log and isn’t counted as working hours.",
              },
              {
                t: "Don’t run activity simulators or scripts",
                d: "Mouse jigglers, auto-clickers, AutoHotkey, PowerShell SendKeys, pyautogui and similar tools are detected as injected (fake) activity and flagged to your admin.",
              },
              {
                t: "Keep the agent running",
                d: "Approve the Windows UAC prompt during install. Don’t try to close, end-task, or uninstall the agent — it’s meant to run for your whole shift.",
              },
              {
                t: "Use a stable internet connection",
                d: "The agent checks in about once a minute; long disconnects make you appear offline to your admin.",
              },
              {
                t: "Punch in/out properly and mind break limits",
                d: "Keep total breaks within the allowed daily limit so your hours are recorded correctly.",
              },
            ].map((g, i) => (
              <div key={i} className="flex gap-3">
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                  {i + 1}
                </div>
                <div className="min-w-0">
                  <p className="font-medium text-foreground">{g.t}</p>
                  <p className="text-muted-foreground text-xs mt-0.5">{g.d}</p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Agent Setup Guide */}
        <Card id="help-agent-setup-guide" className="scroll-mt-14 border-primary/30 shadow-sm dark:border-0">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Download className="h-5 w-5" /> Agent Setup Guide
            </CardTitle>
            <CardDescription>Step-by-step instructions to install the TimeTrack agent on employee machines</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Step 1: Transfer the Installer */}
            <div className="bg-muted rounded-lg p-4 text-sm space-y-3">
              <p className="font-medium">Step 1: Transfer the Installer</p>
              <p className="text-muted-foreground">
                You only need to share one file with the employee:
              </p>
              <div className="ml-2">
                <code className="block bg-background px-3 py-2 rounded text-xs font-mono whitespace-pre-wrap">
{`TimeTrackSetup.exe   (~35 MB — embeds the agent, no Python needed)`}
                </code>
              </div>
              <p className="text-muted-foreground">You can deliver it via:</p>
              <ul className="list-disc list-inside text-muted-foreground space-y-0.5 ml-2">
                <li>Google Drive / Dropbox / OneDrive shared link</li>
                <li>USB drive</li>
                <li>Internal file share</li>
                <li>Email (most providers accept the 35 MB file directly)</li>
              </ul>
            </div>

            {/* Step 2: Run the Installer */}
            <div className="bg-muted rounded-lg p-4 text-sm space-y-3">
              <p className="font-medium">Step 2: Run the Installer</p>
              <ol className="list-decimal list-inside space-y-2 text-muted-foreground">
                <li>
                  On the employee's PC, <span className="font-semibold text-foreground">double-click</span>{" "}
                  <code className="bg-background px-1.5 py-0.5 rounded text-xs">TimeTrackSetup.exe</code>
                </li>
                <li>
                  Approve the Windows <span className="font-semibold text-foreground">UAC prompt</span>{" "}
                  (the installer self-elevates — no need to right-click "Run as administrator")
                </li>
                <li>
                  When the install form appears, enter:
                  <ul className="list-disc list-inside ml-5 mt-1 space-y-1">
                    <li><span className="font-medium text-foreground">Employee User ID</span>: paste the UUID from the Employees page</li>
                    <li><span className="font-medium text-foreground">Agent API Key</span>: paste the API key from Settings → Agent API Key</li>
                  </ul>
                </li>
                <li>Click <span className="font-semibold text-foreground">Install</span> — the progress screen runs through file copy, permissions, and startup registration automatically</li>
                <li>Wait for the "Installation Complete" screen — the agent starts immediately</li>
              </ol>
            </div>

            {/* What the Installer Does */}
            <div className="bg-muted rounded-lg p-4 text-sm space-y-2">
              <p className="font-medium">What the Installer Does:</p>
              <code className="block bg-background px-3 py-2 rounded text-xs font-mono whitespace-pre-wrap">
{`✓ Extracts TimeTrackAgent.exe to C:\\Program Files\\TimeTrack\\
✓ Writes credentials to agent_credentials.json
✓ Locks the install folder (employee cannot delete/modify)
✓ Marks the install folder hidden + system
✓ Adds to Windows startup registry (HKLM — employee cannot remove)
✓ Creates scheduled tasks for boot + watchdog auto-restart
✓ Launches the agent immediately`}
              </code>
            </div>

            {/* Reinstall / Upgrade */}
            <div className="bg-muted rounded-lg p-4 text-sm space-y-2">
              <p className="font-medium">Reinstalling / Upgrading</p>
              <p className="text-muted-foreground">
                Running <code className="bg-background px-1.5 py-0.5 rounded text-xs">TimeTrackSetup.exe</code> on a PC that already has the agent shows an
                <span className="font-semibold text-foreground"> "Already Installed"</span> screen with a{" "}
                <span className="font-semibold text-foreground">Reinstall</span> button. Reinstall reuses the existing credentials — no need to re-enter the
                User ID or API Key. Useful for manually pushing a new build outside the normal auto-update channel.
              </p>
            </div>

            {/* Step 3: Verify Installation */}
            <div className="bg-muted/50 rounded-lg p-4 text-sm space-y-2">
              <p className="font-medium">Step 3: Verify Installation</p>
              <ol className="list-decimal list-inside space-y-1.5 text-muted-foreground">
                <li>Check the system tray — you should see the TimeTrack icon</li>
                <li>In the admin panel, go to <span className="font-semibold text-foreground">Agent Management</span> — the employee should show as <span className="font-semibold text-foreground">Online</span> within ~1 minute</li>
                <li>Restart the PC and log into the employee's account — the agent should auto-start (check the system tray)</li>
              </ol>
            </div>
          </CardContent>
        </Card>

        {/* Agent Removal Guide */}
        <Card id="help-agent-removal" className="scroll-mt-14 border-primary/30 shadow-sm dark:border-0">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" /> Agent Removal Guide
            </CardTitle>
            <CardDescription>How to completely uninstall the TimeTrack agent from an employee's machine</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="bg-primary/5 border border-primary/20 rounded-lg p-4 text-sm space-y-3">
              <p className="font-medium text-primary dark:text-white">Prerequisites</p>
              <ul className="list-disc list-inside space-y-1 text-muted-foreground">
                <li>You must be logged in with an <span className="font-semibold text-foreground">Administrator</span> Windows account</li>
                <li>
                  The installer drops <code className="bg-background px-1.5 py-0.5 rounded text-xs">uninstall.bat</code>{" "}
                  into <code className="bg-background px-1.5 py-0.5 rounded text-xs">C:\Program Files\TimeTrack\</code>{" "}
                  during install — no separate file transfer needed.
                </li>
              </ul>
            </div>

            <div className="bg-primary/5 border border-primary/20 rounded-lg p-4 text-sm space-y-3">
              <p className="font-medium text-primary dark:text-white">Step 1: Run the Uninstaller</p>
              <ol className="list-decimal list-inside space-y-2 text-muted-foreground">
                <li>Log into the employee's PC with an <span className="font-semibold text-foreground">Administrator</span> account</li>
                <li>
                  Navigate to <code className="bg-background px-1.5 py-0.5 rounded text-xs">C:\Program Files\TimeTrack\</code>{" "}
                  (the folder is hidden + system — paste the path into Explorer's address bar, or enable
                  "Show hidden files" + "Show protected operating system files")
                </li>
                <li>
                  Right-click <code className="bg-background px-1.5 py-0.5 rounded text-xs">uninstall.bat</code>{" "}
                  → <span className="font-semibold text-foreground">Run as administrator</span>
                </li>
                <li>Wait for "Uninstall complete" message</li>
              </ol>
            </div>

            <div className="bg-primary/5 border border-primary/20 rounded-lg p-4 text-sm space-y-2">
              <p className="font-medium text-primary dark:text-white">What the Uninstaller Does:</p>
              <code className="block bg-background px-3 py-2 rounded text-xs font-mono whitespace-pre-wrap">
{`✗ Stops all running TimeTrack agent processes (loops until none remain)
✗ Removes from Windows startup registry (HKLM & HKCU)
✗ Deletes all scheduled tasks (TimeTrackAgent, Boot, Watchdog)
✗ Restores Task Manager if it was disabled
✗ Deletes C:\\Program Files\\TimeTrack\\ entirely`}
              </code>
            </div>

            <div className="bg-primary/5 border border-primary/20 rounded-lg p-4 text-sm space-y-2">
              <p className="font-medium text-primary dark:text-white">Step 2: Verify Removal</p>
              <ol className="list-decimal list-inside space-y-1.5 text-muted-foreground">
                <li>Check the system tray — the TimeTrack icon should be gone</li>
                <li>Restart the PC and confirm the agent does not start again</li>
                <li>
                  In the admin panel, the employee's agent status will flip to{" "}
                  <span className="font-semibold text-foreground">Offline</span> within ~3 minutes (no heartbeat for that long = offline)
                </li>
              </ol>
            </div>

            {/* Direct download — for when the install folder is gone or the
                admin can't get to it. Served from /public/uninstall.bat */}
            <div className="flex flex-col gap-3 rounded-lg border border-primary/20 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-primary dark:text-white">Need a fresh copy?</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Download <code className="bg-background px-1.5 py-0.5 rounded text-xs">uninstall.bat</code>{" "}
                  directly — useful if the install folder is gone or unreachable.
                </p>
              </div>
              <a
                href="/uninstall.bat"
                download="uninstall.bat"
                className="inline-flex shrink-0 items-center justify-center gap-2 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors"
              >
                <Download className="h-4 w-4" />
                Download uninstall.bat
              </a>
            </div>
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}
