@echo off
:: ============================================
:: TimeTrack Agent - Uninstaller
:: Run as Administrator
:: ============================================

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo ERROR: Run as Administrator
    pause
    exit /b 1
)

echo ============================================
echo  TimeTrack Agent Uninstaller
echo ============================================
echo.

:: Kill all running agent processes (including any duplicates). This also
:: covers the separate live-view process (--mode=live-view) since taskkill
:: /IM matches by executable name, not command-line arguments — it shares
:: the TimeTrackAgent.exe binary despite being an independent process/mutex.
echo [1/5] Stopping agent...
:loop_kill_agent
taskkill /F /IM TimeTrackAgent.exe >nul 2>&1
taskkill /F /IM BreakDialog.exe >nul 2>&1
taskkill /F /IM UpdateDialog.exe >nul 2>&1
taskkill /F /IM TimeTrackUpdater.exe >nul 2>&1
tasklist /FI "IMAGENAME eq TimeTrackAgent.exe" 2>nul | find /I "TimeTrackAgent.exe" >nul
if not errorlevel 1 (
    timeout /t 1 /nobreak >nul
    goto loop_kill_agent
)
timeout /t 2 /nobreak >nul

:: Remove registry startup
echo [2/5] Removing from startup...
reg delete "HKLM\Software\Microsoft\Windows\CurrentVersion\Run" /v TimeTrackAgent /f >nul 2>&1
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v TimeTrackAgent /f >nul 2>&1

:: Remove scheduled tasks
echo [3/5] Removing scheduled tasks...
schtasks /Delete /TN "TimeTrackAgent" /F >nul 2>&1
schtasks /Delete /TN "TimeTrackAgentBoot" /F >nul 2>&1
schtasks /Delete /TN "TimeTrackAgentWatchdog" /F >nul 2>&1
schtasks /Delete /TN "TimeTrackLiveView" /F >nul 2>&1
schtasks /Delete /TN "TimeTrackAppUsage" /F >nul 2>&1
schtasks /Delete /TN "TimeTrackAiUsage" /F >nul 2>&1

:: Re-enable Task Manager if it was disabled
echo [4/5] Restoring Task Manager...
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Policies\System" /v DisableTaskMgr /f >nul 2>&1

:: Remove install directory
echo [5/5] Removing files...
set INSTALL_DIR=C:\Program Files\TimeTrack
if exist "%INSTALL_DIR%" (
    icacls "%INSTALL_DIR%" /grant:r "Administrators:(OI)(CI)F" >nul 2>&1
    rmdir /s /q "%INSTALL_DIR%"
)

echo.
echo ============================================
echo  Uninstall complete.
echo ============================================
pause
