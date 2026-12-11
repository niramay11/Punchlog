@echo off
:: ============================================
:: TimeTrack Agent - One-Click Installer
:: Run as Administrator on employee's PC
:: ============================================

:: Check for admin rights
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo ============================================
    echo  ERROR: This installer must be run as Administrator
    echo  Right-click setup.bat and select "Run as administrator"
    echo ============================================
    pause
    exit /b 1
)

echo ============================================
echo  TimeTrack Agent Installer
echo ============================================
echo.

:: Configuration — SET THESE BEFORE DEPLOYING
set SUPABASE_URL=https://wqyivpbsqlamyulboila.supabase.co
set SUPABASE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndxeWl2cGJzcWxhbXl1bGJvaWxhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5Njc4OTUsImV4cCI6MjExMjU0Mzg5NX0.dMYSstcm6p6WJHbZHD1bwMubxT8hVIPsDZCy2MTU264

:: Prompt for employee-specific values
set /p USER_ID=Enter Employee User ID (from Supabase):
set /p API_KEY=Enter Agent API Key (from app_settings):

if "%USER_ID%"=="" (
    echo ERROR: User ID is required
    pause
    exit /b 1
)
if "%API_KEY%"=="" (
    echo ERROR: API Key is required
    pause
    exit /b 1
)

:: Step 1: Create install directory
set INSTALL_DIR=C:\Program Files\TimeTrack
echo [1/7] Creating install directory: %INSTALL_DIR%
if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"

:: Step 2: Copy executable
:: v1.0.8+ ships a single multi-mode binary — the agent dispatches to
:: break-dialog / update-dialog / updater modes via its own --mode arg.
echo [2/7] Copying agent executable...
copy /Y "%~dp0TimeTrackAgent.exe" "%INSTALL_DIR%\TimeTrackAgent.exe" >nul
if %errorlevel% neq 0 (
    echo ERROR: Failed to copy executable
    pause
    exit /b 1
)
:: One-time cleanup: remove v1.0.7's auxiliary binaries if they were left
:: behind by an earlier install in the same INSTALL_DIR.
del /F /Q "%INSTALL_DIR%\BreakDialog.exe" >nul 2>&1
del /F /Q "%INSTALL_DIR%\UpdateDialog.exe" >nul 2>&1
del /F /Q "%INSTALL_DIR%\TimeTrackUpdater.exe" >nul 2>&1

:: Step 3: Write credentials
echo [3/7] Writing credentials...
(
echo {
echo   "user_id": "%USER_ID%",
echo   "api_key": "%API_KEY%",
echo   "supabase_url": "%SUPABASE_URL%",
echo   "supabase_key": "%SUPABASE_KEY%"
echo }
) > "%INSTALL_DIR%\agent_credentials.json"

:: Step 4: Create logs directory (agent writes logs here)
echo [4/7] Creating logs directory...
if not exist "%INSTALL_DIR%\logs" mkdir "%INSTALL_DIR%\logs"

:: Step 5: Set folder permissions (deny delete/modify for standard users)
:: Users get RX on main dir but FULL on logs so agent can write
echo [5/7] Setting folder permissions...
icacls "%INSTALL_DIR%" /inheritance:r >nul 2>&1
icacls "%INSTALL_DIR%" /grant:r "SYSTEM:(OI)(CI)F" >nul 2>&1
icacls "%INSTALL_DIR%" /grant:r "Administrators:(OI)(CI)F" >nul 2>&1
icacls "%INSTALL_DIR%" /grant:r "Users:(OI)(CI)RX" >nul 2>&1
icacls "%INSTALL_DIR%\logs" /grant:r "Users:(OI)(CI)M" >nul 2>&1

:: Step 6: Register auto-start (single method — mutex prevents duplicates)
echo [6/7] Registering auto-start...
:: Registry startup for the logged-in user session
reg add "HKLM\Software\Microsoft\Windows\CurrentVersion\Run" /v TimeTrackAgent /t REG_SZ /d "\"%INSTALL_DIR%\TimeTrackAgent.exe\"" /f >nul 2>&1

:: Scheduled task — runs on logon
schtasks /Delete /TN "TimeTrackAgent" /F >nul 2>&1
schtasks /Delete /TN "TimeTrackAgentBoot" /F >nul 2>&1
schtasks /Delete /TN "TimeTrackAgentWatchdog" /F >nul 2>&1
schtasks /Create /TN "TimeTrackAgent" /TR "\"%INSTALL_DIR%\TimeTrackAgent.exe\"" /SC ONLOGON /RL HIGHEST /F >nul 2>&1

:: Watchdog task — runs every 1 minute with highest privileges, restarts agent if killed
:: Employee cannot delete this task without admin password
schtasks /Create /TN "TimeTrackAgentWatchdog" /TR "\"%INSTALL_DIR%\TimeTrackAgent.exe\"" /SC MINUTE /MO 1 /RL HIGHEST /F >nul 2>&1

:: Step 7: Kill any old instances (including duplicates) and start fresh
echo [7/7] Starting agent...
:setup_loop_kill
taskkill /F /IM TimeTrackAgent.exe >nul 2>&1
taskkill /F /IM BreakDialog.exe >nul 2>&1
tasklist /FI "IMAGENAME eq TimeTrackAgent.exe" 2>nul | find /I "TimeTrackAgent.exe" >nul
if not errorlevel 1 (
    timeout /t 1 /nobreak >nul
    goto setup_loop_kill
)
:: Also clean any stale HKCU startup entries from old versions
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v TimeTrackAgent /f >nul 2>&1
timeout /t 2 /nobreak >nul
start "" "%INSTALL_DIR%\TimeTrackAgent.exe"

echo.
echo ============================================
echo  Installation Complete!
echo
echo  Agent installed to: %INSTALL_DIR%
echo  Employee ID: %USER_ID%
echo  Auto-start: Enabled (Registry + Scheduled Task)
echo
echo  The agent is now running. Check the system tray.
echo ============================================
pause
