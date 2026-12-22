@echo off
rem Removes BeamRT and puts back what it replaced. DLSS 5 and FrameWarp stay as they are.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0BeamRT\beamrt-setup.ps1" -Uninstall -Bin64 "%~dp0." & pause & exit /b
