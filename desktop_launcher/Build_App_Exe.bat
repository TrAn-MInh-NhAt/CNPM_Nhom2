@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "CSC=C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" (
    set "CSC=C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)

if not exist "%CSC%" (
    echo [LOI] Khong tim thay trinh bien dich .NET csc.exe!
    exit /b 1
)

if exist "..\avatar.ico" (
    copy /Y "..\avatar.ico" "app_icon.ico" >nul
)

if not exist "app_icon.ico" (
    python generate_icon.py
)

echo [*] Dang bien dich STEM_Robotic_Edu.exe...
"%CSC%" /nologo /target:winexe /optimize+ /platform:anycpu /win32icon:app_icon.ico /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.dll /r:System.IO.Compression.FileSystem.dll /out:..\STEM_Robotic_Edu.exe STEM_Robotic_Edu.cs
if errorlevel 1 (
    echo [LOI] Bien dich that bai!
    exit /b 1
)

echo [OK] Da tao thanh cong: %~dp0..\STEM_Robotic_Edu.exe
