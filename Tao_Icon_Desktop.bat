@echo off
title Tao Ung Dung Desktop (.exe) - STEM Robotic Edu
chcp 65001 >nul
cd /d "%~dp0"

echo ==========================================================
echo    TAO UNG DUNG DESKTOP (.EXE) CHO STEM ROBOTIC EDU
echo ==========================================================
echo.

if not exist "%~dp0STEM_Robotic_Edu.exe" (
    if exist "%~dp0desktop_launcher\Build_App_Exe.bat" (
        echo [*] Dang bien dich STEM_Robotic_Edu.exe...
        call "%~dp0desktop_launcher\Build_App_Exe.bat"
    )
)

if not exist "%~dp0STEM_Robotic_Edu.exe" (
    echo [LOI] Khong tim thay STEM_Robotic_Edu.exe!
    pause
    exit /b 1
)

echo [*] Dang dua file STEM_Robotic_Edu.exe ra man hinh Desktop...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$projDir = ('%~dp0').TrimEnd('\'); $stateDir = Join-Path $env:LOCALAPPDATA 'STEM_Robotic_Edu_App'; New-Item -ItemType Directory -Force -Path $stateDir | Out-Null; Set-Content -Path (Join-Path $stateDir 'project_path.txt') -Value $projDir -Encoding UTF8; $desktop = [Environment]::GetFolderPath('Desktop'); $exeSrc = Join-Path $projDir 'STEM_Robotic_Edu.exe'; $exeDst = Join-Path $desktop 'STEM_Robotic_Edu.exe'; Copy-Item -Path $exeSrc -Destination $exeDst -Force; Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class ShellUtil { [DllImport(\"shell32.dll\")] public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2); }'; [ShellUtil]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero); Write-Host '[OK] DA TAO UNG DUNG DESKTOP (.EXE) THANH CONG:' -ForegroundColor Green; Write-Host ('    ' + $exeDst) -ForegroundColor Cyan"

echo.
echo Hoan tat! Ban co the ra man hinh Desktop va nhap dup vao "STEM_Robotic_Edu.exe" de mo app.
echo.
if /i "%~1"=="--no-pause" exit /b 0
pause
