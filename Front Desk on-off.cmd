@echo off
rem Switches the Front Desk off (ends every running card) or back on.
set PY=python
where py >nul 2>nul && set PY=py -3
if exist "%~dp0state\PAUSED" (%PY% "%~dp0lane.py" resume) else (%PY% "%~dp0lane.py" stop)
echo.
%PY% "%~dp0lane.py" status
pause
