@echo off
rem Removes BeamRT and puts back what it replaced. DLSS 5 and FrameWarp stay as they are.
rem (goto) ends the batch file before the line runs, because uninstalling deletes this file.
(goto) 2>nul & powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0BeamRT\beamrt-setup.ps1" -Uninstall -Bin64 "%~dp0." & pause
