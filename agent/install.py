"""
TimeTrack Agent Installer
=========================
Run this script with admin privileges to install the agent:
  python install.py --supabase-url <URL> --supabase-key <KEY> --user-id <UUID> --api-key <KEY>

What it does:
1. Writes agent_credentials.json (user_id + api_key for this employee)
2. Writes Supabase config
3. Registers agent in Windows startup (runs on boot)
4. Creates a Windows scheduled task as backup auto-start
5. Starts the agent immediately
"""

import argparse
import json
import os
import sys
import subprocess
import winreg
import logging

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger("Installer")

AGENT_DIR = os.path.dirname(os.path.abspath(__file__))
APP_NAME = "TimeTrackAgent"


def write_credentials(user_id: str, api_key: str):
    """Write agent credentials file."""
    cred_path = os.path.join(AGENT_DIR, "agent_credentials.json")
    with open(cred_path, "w") as f:
        json.dump({"user_id": user_id, "api_key": api_key}, f, indent=2)
    logger.info(f"[OK] Credentials written for user: {user_id}")


def write_config(supabase_url: str, supabase_key: str):
    """Write Supabase connection to config."""
    config_path = os.path.join(AGENT_DIR, "config.py")
    with open(config_path, "r") as f:
        content = f.read()

    # Replace URL if still default
    if "YOUR_PROJECT" in content:
        content = content.replace(
            'SUPABASE_URL = "https://YOUR_PROJECT.supabase.co"',
            f'SUPABASE_URL = "{supabase_url}"',
        )
    else:
        # Replace existing URL
        import re
        content = re.sub(
            r'SUPABASE_URL = ".*?"',
            f'SUPABASE_URL = "{supabase_url}"',
            content,
        )

    if "YOUR_ANON_KEY" in content:
        content = content.replace(
            'SUPABASE_KEY = "YOUR_ANON_KEY"',
            f'SUPABASE_KEY = "{supabase_key}"',
        )
    else:
        import re
        content = re.sub(
            r'SUPABASE_KEY = ".*?"',
            f'SUPABASE_KEY = "{supabase_key}"',
            content,
        )

    # Disable test mode for production
    content = content.replace("TEST_MODE = True", "TEST_MODE = False")
    content = content.replace(
        "IDLE_TIMEOUT_SECONDS = 30",
        "IDLE_TIMEOUT_SECONDS = 600",
    )

    with open(config_path, "w") as f:
        f.write(content)
    logger.info("[OK] Supabase config written (TEST_MODE=False, idle=600s)")


def add_registry_startup():
    """Add to Windows startup via registry."""
    if getattr(sys, "frozen", False):
        exe_path = sys.executable
    else:
        exe_path = f'"{sys.executable}" "{os.path.join(AGENT_DIR, "main.py")}"'

    try:
        key = winreg.OpenKey(
            winreg.HKEY_LOCAL_MACHINE,
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            0,
            winreg.KEY_SET_VALUE,
        )
        winreg.SetValueEx(key, APP_NAME, 0, winreg.REG_SZ, exe_path)
        winreg.CloseKey(key)
        logger.info("[OK] Added to HKLM startup registry")
    except PermissionError:
        key = winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            0,
            winreg.KEY_SET_VALUE,
        )
        winreg.SetValueEx(key, APP_NAME, 0, winreg.REG_SZ, exe_path)
        winreg.CloseKey(key)
        logger.info("[OK] Added to HKCU startup registry (no admin)")


def create_scheduled_task():
    """Create a Windows scheduled task as backup auto-start mechanism."""
    if getattr(sys, "frozen", False):
        exe_path = sys.executable
        args = ""
    else:
        exe_path = sys.executable
        args = f'"{os.path.join(AGENT_DIR, "main.py")}"'

    task_xml = f"""<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
    </LogonTrigger>
    <BootTrigger>
      <Enabled>true</Enabled>
    </BootTrigger>
  </Triggers>
  <Principals>
    <Principal>
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>false</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <Hidden>true</Hidden>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>999</Count>
    </RestartOnFailure>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
  </Settings>
  <Actions>
    <Exec>
      <Command>{exe_path}</Command>
      <Arguments>{args}</Arguments>
      <WorkingDirectory>{AGENT_DIR}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>"""

    xml_path = os.path.join(AGENT_DIR, "task.xml")
    with open(xml_path, "w", encoding="utf-16") as f:
        f.write(task_xml)

    result = subprocess.run(
        ["schtasks", "/Create", "/TN", APP_NAME, "/XML", xml_path, "/F"],
        capture_output=True,
        text=True,
    )

    os.remove(xml_path)

    if result.returncode == 0:
        logger.info("[OK] Scheduled task created")
    else:
        logger.warning(f"[WARN] Scheduled task creation failed: {result.stderr}")


def start_agent():
    """Start the agent process immediately."""
    if getattr(sys, "frozen", False):
        subprocess.Popen(
            [sys.executable],
            creationflags=subprocess.CREATE_NO_WINDOW,
            cwd=AGENT_DIR,
        )
    else:
        subprocess.Popen(
            [sys.executable, os.path.join(AGENT_DIR, "main.py")],
            creationflags=subprocess.CREATE_NO_WINDOW,
            cwd=AGENT_DIR,
        )
    logger.info("[OK] Agent started")


def main():
    parser = argparse.ArgumentParser(description="Install TimeTrack Desktop Agent")
    parser.add_argument("--supabase-url", required=True, help="Supabase project URL")
    parser.add_argument("--supabase-key", required=True, help="Supabase anon key")
    parser.add_argument("--user-id", required=True, help="Employee's auth.users UUID from Supabase")
    parser.add_argument("--api-key", required=True, help="Agent API key (from app_settings table)")
    parser.add_argument(
        "--skip-start", action="store_true", help="Don't start agent after install"
    )
    args = parser.parse_args()

    logger.info("=" * 50)
    logger.info("  TimeTrack Agent Installer")
    logger.info("=" * 50)

    # Step 1: Write credentials
    write_credentials(args.user_id, args.api_key)

    # Step 2: Write Supabase config
    write_config(args.supabase_url, args.supabase_key)

    # Step 3: Registry startup
    add_registry_startup()

    # Step 4: Scheduled task (backup)
    create_scheduled_task()

    # Step 5: Start agent
    if not args.skip_start:
        start_agent()

    logger.info("")
    logger.info("=" * 50)
    logger.info("  Installation complete!")
    logger.info("  The agent will now run on every boot.")
    logger.info("=" * 50)


if __name__ == "__main__":
    main()
