@echo off
rem Launches host.py for the markSCW probe. Prefers the Python launcher (py), then python.
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 "%~dp0host.py" %*
) else (
  python "%~dp0host.py" %*
)
