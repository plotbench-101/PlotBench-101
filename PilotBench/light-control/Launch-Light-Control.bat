@echo off
cd /d "%~dp0"
where python >nul 2>&1 || (echo Install Python 3 and add it to PATH. & pause & exit /b 1)
if not exist bridge.py (echo Keep bridge.py and index.html next to this launcher. & pause & exit /b 1)
if not exist index.html (echo Missing index.html. & pause & exit /b 1)
python -c "import pyvisa" >nul 2>&1
if errorlevel 1 (
  echo PyVISA is missing. Install it with: python -m pip install pyvisa
  pause
  exit /b 1
)
python bridge.py
pause
