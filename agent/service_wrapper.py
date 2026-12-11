"""
Windows Service Wrapper for TimeTrack Agent
Runs the agent as a Windows service under the SYSTEM account.
Standard users cannot stop/disable/delete services.

Install:  TimeTrackAgent.exe --install
Remove:   TimeTrackAgent.exe --uninstall
"""

import sys
import os
import subprocess
import logging
import time
import threading

logger = logging.getLogger("ServiceWrapper")


def install_service(exe_path: str):
    """Install TimeTrackAgent as a Windows service using sc.exe."""
    service_name = "TimeTrackAgent"
    display_name = "TimeTrack Desktop Agent"
    description = "Automated employee attendance tracking agent"

    # Delete existing service if present
    subprocess.run(
        ["sc", "delete", service_name],
        capture_output=True, text=True,
    )
    time.sleep(1)

    # Create service — auto start, runs as LocalSystem
    result = subprocess.run(
        [
            "sc", "create", service_name,
            f"binPath={exe_path} --service",
            "start=auto",
            f"DisplayName={display_name}",
        ],
        capture_output=True, text=True,
    )

    if result.returncode != 0:
        logger.error(f"Service creation failed: {result.stderr}")
        return False

    # Set description
    subprocess.run(
        ["sc", "description", service_name, description],
        capture_output=True, text=True,
    )

    # Set recovery: restart on failure (1st, 2nd, subsequent = restart after 10s)
    subprocess.run(
        [
            "sc", "failure", service_name,
            "reset=86400", "actions=restart/10000/restart/10000/restart/10000",
        ],
        capture_output=True, text=True,
    )

    # Prevent standard users from stopping the service
    # Deny SERVICE_STOP (0x0020) to Interactive Users (S-1-5-4)
    subprocess.run(
        [
            "sc", "sdset", service_name,
            "D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)"  # SYSTEM: full
            "(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)"  # Admins: full
            "(A;;CCLCSWLOCRRC;;;IU)"  # Interactive Users: query + start only (no stop)
            "(A;;CCLCSWLOCRRC;;;SU)",  # Service Users: query + start only
        ],
        capture_output=True, text=True,
    )

    # Start the service
    subprocess.run(
        ["sc", "start", service_name],
        capture_output=True, text=True,
    )

    logger.info(f"Service '{service_name}' installed and started")
    return True


def uninstall_service():
    """Remove the Windows service."""
    service_name = "TimeTrackAgent"
    subprocess.run(["sc", "stop", service_name], capture_output=True, text=True)
    time.sleep(2)
    result = subprocess.run(
        ["sc", "delete", service_name],
        capture_output=True, text=True,
    )
    if result.returncode == 0:
        logger.info("Service removed")
    else:
        logger.warning(f"Service removal: {result.stderr}")
