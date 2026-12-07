@echo off
rem Runs one pass of the New Tab feed engine. Started by the scheduled task.
cd /d "%~dp0\.."
if not exist "%LOCALAPPDATA%\NewTabFeed" mkdir "%LOCALAPPDATA%\NewTabFeed"
node src\run.mjs %* >> "%LOCALAPPDATA%\NewTabFeed\task-output.log" 2>&1
