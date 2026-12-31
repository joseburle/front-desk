@echo off
rem Opens the Front Desk window. Starts its engine first if it is not running.
set PY=python
where py >nul 2>nul && set PY=py -3
%PY% "%~dp0board\server.py" --open
if errorlevel 1 pause
