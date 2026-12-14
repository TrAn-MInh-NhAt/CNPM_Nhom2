@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo ========================================================================
echo    STEM ROBOTIC EDU (NHOM 2 - 23SPT) - CAI DAT TU DONG 1-CLICK
echo    Cong Web: 3005 ^| May cham: 5000 ^| CSDL: STEM_RoboticDB
echo ========================================================================
echo.

:: 0. Kiem tra cau truc thu muc du an (tranh loi chay truc tiep ben trong file ZIP chua giai nen het)
if not exist "%~dp0server\package.json" (
    echo [LOI] Khong tim thay thu muc server\package.json tai: %~dp0
    echo       Vui long giai nen TOAN BO file .zip ^(chuot phai -> Extract All^) truoc khi chay!
    goto :END_FAIL
)

:: 1. Kiem tra Node.js (uu tien ban portable neu co)
set "NODE_CMD=node"
set "NPM_CMD=npm"
if exist "%~dp0runtime\node\node.exe" (
    set "NODE_CMD=%~dp0runtime\node\node.exe"
    set "PATH=%~dp0runtime\node;%PATH%"
    if exist "%~dp0runtime\node\npm.cmd" set "NPM_CMD=%~dp0runtime\node\npm.cmd"
)
where node >nul 2>&1
if errorlevel 1 (
    if not exist "%~dp0runtime\node\node.exe" (
        echo [LOI] May tinh chua cai dat Node.js!
        echo       Ban co the bam dup STEM_Robotic_Edu.exe de tu dong tai Node.js di dong,
        echo       hoac cai Node.js v22+ LTS tai: https://nodejs.org/
        goto :END_FAIL
    )
)
for /f "delims=" %%v in ('"%NODE_CMD%" -v') do set NODE_VER=%%v
echo [OK] Da phat hien Node.js: %NODE_VER%

:: 2. Kiem tra Python 3 (uu tien ban di dong, ho tro ca python / py -3, khong bat buoc neu da co Built-in Judge)
set "PY_CMD="
if exist "%~dp0runtime\python\python.exe" (
    set "PY_CMD=%~dp0runtime\python\python.exe"
) else (
    where python >nul 2>&1
    if not errorlevel 1 (
        set "PY_CMD=python"
    ) else (
        where py >nul 2>&1
        if not errorlevel 1 (
            py -3 --version >nul 2>&1
            if not errorlevel 1 set "PY_CMD=py -3"
        )
    )
)
if "%PY_CMD%"=="" (
    if exist "%~dp0server\services\builtinJudge.js" (
        echo [OK] Khong thay Python he thong - He thong se su dung May cham tich hop cong 5000.
    ) else (
        echo [LOI] May tinh chua cai dat Python 3!
        goto :END_FAIL
    )
) else (
    for /f "delims=" %%v in ('"%PY_CMD%" --version') do set PY_VER=%%v
    echo [OK] Da phat hien Python: !PY_VER!
)

:: 3. Tu dong do SQL Server va tao tep .env
echo.
echo [Buoc 1/5] Tu dong do SQL Server va kiem tra tep cau hinh (.env)...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup_detect_sql.ps1"
if errorlevel 1 (
    echo [LOI] Khong the tao tep cau hinh .env!
    goto :END_FAIL
)

:: 4. Cai dat thu vien Node.js trong server\
echo.
echo [Buoc 2/5] Cai dat cac goi thu vien Node.js trong thu muc server\...
pushd "%~dp0server"
if exist "%~dp0data\stem_robotic.db" (
    call "%NPM_CMD%" install --omit=dev --omit=optional --no-audit --no-fund
) else (
    call "%NPM_CMD%" install --no-audit --no-fund
)
if errorlevel 1 (
    popd
    echo [LOI] Cai dat npm trong server\ that bai!
    goto :END_FAIL
)
popd
echo [OK] Da cai dat xong thu vien Node.js!

:: 5. Tao moi truong ao Python va cai thu vien Judge Engine
echo.
echo [Buoc 3/5] Thiet lap moi truong ao Python cho May cham ^(judge_engine\venv^)...
if exist "%~dp0runtime\python\python.exe" (
    echo [OK] Da phat hien Python di dong tich hop san trong runtime\python\ - bo qua buoc pip install!
) else if "%PY_CMD%"=="" (
    echo [OK] Khong cai Python - He thong se dung May cham tich hop cong 5000.
) else if not exist "%~dp0judge_engine\requirements.txt" (
    echo [CANH BAO] Khong thay judge_engine\requirements.txt - He thong se dung May cham tich hop cong 5000.
) else (
    if not exist "%~dp0judge_engine\venv\Scripts\python.exe" (
        %PY_CMD% -m venv "%~dp0judge_engine\venv"
        if errorlevel 1 (
            echo [CANH BAO] Khong tao duoc venv Python - He thong se dung May cham tich hop cong 5000.
            goto :SKIP_PY_SETUP
        )
    )
    "%~dp0judge_engine\venv\Scripts\python.exe" -m pip install --quiet -r "%~dp0judge_engine\requirements.txt"
    if errorlevel 1 (
        echo [CANH BAO] Cai dat thu vien Python that bai - He thong se dung May cham tich hop cong 5000.
    ) else (
        echo [OK] Da cai dat xong Judge Engine ^(FastAPI + Uvicorn, cong 5000^)!
    )
)
:SKIP_PY_SETUP

:: 6. Khoi tao CSDL SQL Server (hoac dung san CSDL SQLite nhung neu may khong co SQL Server)
echo.
echo [Buoc 4/5] Kiem tra va khoi tao CSDL ^(SQL Server / SQLite nhung^)...
"%NODE_CMD%" "%~dp0server\init_db.js"
if errorlevel 1 (
    if exist "%~dp0data\stem_robotic.db" (
        echo [OK] Khong thay SQL Server - He thong se tu dong chay tren CSDL nhung data\stem_robotic.db!
        goto :SETUP_DONE
    )
    echo [CANH BAO] Chua the tu dong khoi tao CSDL SQL Server.
    echo            Vui long kiem tra dich vu SQL Server da bat chua, hoac mo tep .env
    echo            de chinh lai DB_SERVER / DB_USER / DB_PASSWORD ^(neu dung SQL Auth^).
    echo            Ban cung co the mo database_schema.sql trong SSMS va nhan Execute ^(F5^).
    goto :END_FAIL
)

:: 7. Nap du lieu mau (lo trinh, hoc lieu, du an, TestCase, tai khoan Nhom 2)
echo.
echo [Buoc 5/5] Dang nap du lieu mau he thong ^(npm run seed va seed_team_data^)...
call "%NPM_CMD%" run seed
if errorlevel 1 (
    echo [CANH BAO] Khong the chay npm run seed. Kiem tra lai cau hinh SQL Server trong .env!
)
"%NODE_CMD%" "%~dp0server\seed_team_data.js"
if errorlevel 1 (
    echo [CANH BAO] Khong the nap seed_team_data.js. Kiem tra lai cau hinh SQL Server trong .env!
)

:SETUP_DONE

echo.
echo ========================================================================
echo        CAI DAT HOAN TAT!
echo   - Nhan dup tep "Start_STEM_Robotic.bat" de mo he thong tai:
echo     http://localhost:3005
echo   - Chay kiem thu Unit Test: npm test
echo ========================================================================
echo.
if /I not "%~1"=="--no-pause" pause
exit /b 0

:END_FAIL
echo.
echo [THAT BAI] Qua trinh cai dat gap loi. Vui long kiem tra thong bao phia tren.
if /I not "%~1"=="--no-pause" pause
exit /b 1
