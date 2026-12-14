$Host.UI.RawUI.WindowTitle = "CNPM Nhom 2 - STEM Robotic Control Panel (Port 3005 & 5000)"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# Xác định thư mục gốc dự án theo đường dẫn động của Script
$scriptDir = $PSScriptRoot
if (-not $scriptDir) { $scriptDir = (Get-Item .).FullName }

function Stop-ProcessTree {
    param($ProcessObj)
    if ($ProcessObj -and !$ProcessObj.HasExited) {
        cmd /c "taskkill /F /T /PID $($ProcessObj.Id) >nul 2>&1"
    }
}

function Stop-AllServices {
    Write-Host "`n[!] Dang tat Web Server (Port 3005), May cham (Port 5000) va ngat Link Public..." -ForegroundColor Yellow
    foreach ($p in @($script:cfProc, $script:webProc, $script:judgeProc)) {
        Stop-ProcessTree -ProcessObj $p
    }
    Get-NetTCPConnection -LocalPort 3005, 5000 -ErrorAction SilentlyContinue | ForEach-Object {
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }
    Write-Host "[✓] DA DONG SACH CONG 3005 & 5000!" -ForegroundColor Green
}

function Test-PortListening {
    param([int]$Port)
    return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

function Get-LastLogLine {
    param([string]$LogPath)
    if (-not (Test-Path $LogPath)) { return $null }
    $lines = Get-Content $LogPath -ErrorAction SilentlyContinue | Where-Object { $_.Trim() -ne "" }
    if ($lines) { return ($lines | Select-Object -Last 1).Trim() }
    return $null
}

function Start-SshTunnel {
    param(
        [string]$TargetHost,
        [string]$UrlPattern,
        [string]$ProviderLabel,
        [int]$TimeoutSec = 15
    )

    $sshCmd = Get-Command "ssh.exe" -ErrorAction SilentlyContinue
    if (-not $sshCmd) {
        return @{ Url = $null; Process = $null; Error = "$ProviderLabel`: Khong tim thay ssh.exe" }
    }

    $outLog = "$env:TEMP\stem_ssh_out.log"
    $errLog = "$env:TEMP\stem_ssh_err.log"
    Remove-Item $outLog, $errLog -Force -ErrorAction SilentlyContinue

    $sshArgs = "-T -o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes -R 80:localhost:3005 $TargetHost"
    $proc = Start-Process -FilePath $sshCmd.Source -ArgumentList $sshArgs -RedirectStandardOutput $outLog -RedirectStandardError $errLog -WindowStyle Hidden -PassThru

    for ($i = 0; $i -lt $TimeoutSec; $i++) {
        Start-Sleep -Seconds 1
        foreach ($logFile in @($outLog, $errLog)) {
            if (Test-Path $logFile) {
                $content = Get-Content $logFile -Raw -ErrorAction SilentlyContinue
                if ($content -and ($content -match $UrlPattern)) {
                    return @{ Url = $matches[1]; Process = $proc; Error = $null }
                }
            }
        }
        if ($proc.HasExited) { break }
    }

    $errDetail = Get-LastLogLine -LogPath $errLog
    if (-not $errDetail) { $errDetail = Get-LastLogLine -LogPath $outLog }
    if (-not $errDetail) { $errDetail = "Het thoi gian cho ($TimeoutSec`s)" }
    Stop-ProcessTree -ProcessObj $proc
    return @{ Url = $null; Process = $null; Error = "$ProviderLabel`: $errDetail" }
}

try {
    Clear-Host
    Write-Host "==========================================================" -ForegroundColor Cyan
    Write-Host "       STEM ROBOTIC EDU - HE THONG DIEU KHIEN TAP TRUNG   " -ForegroundColor Cyan
    Write-Host "==========================================================" -ForegroundColor Cyan
    Write-Host "Thu muc goc: $scriptDir" -ForegroundColor DarkGray

    # Tu dong tao .env (SQLite nhung) neu chua co .env nhung da co data\stem_robotic.db
    if ((-not (Test-Path "$scriptDir\.env")) -and (Test-Path "$scriptDir\data\stem_robotic.db")) {
        $portableEnv = "PORT=3005`r`nDB_ENGINE=sqlite`r`nSESSION_SECRET=stem-robotic-portable-secret-2026`r`nJUDGE_API_URL=http://127.0.0.1:5000`r`n"
        [System.IO.File]::WriteAllText("$scriptDir\.env", $portableEnv, (New-Object System.Text.UTF8Encoding($false)))
        Write-Host "[OK] Da tu dong tao tep .env (che do CSDL nhung SQLite)." -ForegroundColor Green
    }

    # Xac dinh runtime Node.js & Python (uu tien ban di dong trong runtime\)
    $nodeExe = if (Test-Path "$scriptDir\runtime\node\node.exe") { "$scriptDir\runtime\node\node.exe" } else { "node" }
    $hasPortablePython = (Test-Path "$scriptDir\runtime\python\python.exe") -or (Test-Path "$scriptDir\judge_engine\venv\Scripts\python.exe") -or (Test-Path "$scriptDir\venv\Scripts\python.exe")
    $hasBuiltinJudge = Test-Path "$scriptDir\server\services\builtinJudge.js"

    # Chi chay Cai_Dat_He_Thong.bat khi thuc su thieu .env, thieu node_modules, hoac khong co ca Python lan Built-in Judge
    if ((-not (Test-Path "$scriptDir\.env")) -or (-not (Test-Path "$scriptDir\server\node_modules\express\package.json")) -or ((-not $hasPortablePython) -and (-not $hasBuiltinJudge))) {
        Write-Host "`n[*] Phat hien lan chay dau tien hoac thieu thu vien -> Tu dong chay Cai_Dat_He_Thong.bat..." -ForegroundColor Yellow
        & cmd.exe /c "`"$scriptDir\Cai_Dat_He_Thong.bat`" --no-pause"
        if ($LASTEXITCODE -ne 0) {
            Write-Host "`n[LOI] Cai dat tu dong chua thanh cong. Vui long kiem tra lai Node.js / Python / SQL Server theo thong bao phia tren!" -ForegroundColor Red
            Write-Host "Nhan [ENTER] de dong..." -ForegroundColor Yellow
            Read-Host | Out-Null
            return
        }
    }

    # Dọn sạch cổng trước khi bật
    Get-NetTCPConnection -LocalPort 3005, 5000 -ErrorAction SilentlyContinue | ForEach-Object {
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }

    $judgeErrLog = "$env:TEMP\stem_judge_err.log"
    $webErrLog = "$env:TEMP\stem_web_err.log"
    Remove-Item $judgeErrLog, $webErrLog -Force -ErrorAction SilentlyContinue

    # 1. Bật Judge Engine (Port 5000) neu co san runtime Python hoac venv; neu khong server.js se tu bat Built-in Judge
    Write-Host "`n[1/3] Dang bat May cham Judge Engine (Port 5000)..." -ForegroundColor Gray
    $pyExe = $null
    if (Test-Path "$scriptDir\runtime\python\python.exe") {
        $pyExe = "$scriptDir\runtime\python\python.exe"
    } elseif (Test-Path "$scriptDir\venv\Scripts\python.exe") { 
        $pyExe = "$scriptDir\venv\Scripts\python.exe" 
    } elseif (Test-Path "$scriptDir\judge_engine\venv\Scripts\python.exe") { 
        $pyExe = "$scriptDir\judge_engine\venv\Scripts\python.exe" 
    }
    if ($pyExe -and (Test-Path "$scriptDir\judge_engine\main.py")) {
        $script:judgeProc = Start-Process -FilePath $pyExe -ArgumentList "-m uvicorn main:app --host 0.0.0.0 --port 5000" -WorkingDirectory "$scriptDir\judge_engine" -RedirectStandardError $judgeErrLog -WindowStyle Hidden -PassThru
    }

    # 2. Bật Web Server Node.js (Port 3005)
    Write-Host "[2/3] Dang bat Web Server Node.js (Port 3005)..." -ForegroundColor Gray
    $env:NODE_NO_WARNINGS = "1"
    $script:webProc = Start-Process -FilePath $nodeExe -ArgumentList "server.js" -WorkingDirectory "$scriptDir\server" -RedirectStandardError $webErrLog -WindowStyle Hidden -PassThru

    # Cho toi da 15 giay de 2 cong 5000 & 3005 lang nghe thuc te
    $judgeReady = $false
    $webReady = $false
    for ($w = 0; $w -lt 15; $w++) {
        $judgeReady = Test-PortListening -Port 5000
        $webReady = Test-PortListening -Port 3005
        if ($judgeReady -and $webReady) { break }
        if ($script:judgeProc.HasExited -and $script:webProc.HasExited) { break }
        Start-Sleep -Seconds 1
    }
    $judgeReady = Test-PortListening -Port 5000
    $webReady = Test-PortListening -Port 3005

    # 3. Tạo Link Public truy cập từ xa (Cloudflare Quick Tunnel -> Fallback localhost.run -> serveo.net)
    Write-Host "[3/3] Dang chuan bi Link Public truy cap tu xa..." -ForegroundColor Gray
    $cfExe = "$scriptDir\cloudflared.exe"
    if (-not (Test-Path $cfExe)) {
        Write-Host "  -> Chua tim thay cloudflared.exe tai thu muc goc." -ForegroundColor Yellow
        Write-Host "  -> Dang tu dong tai cloudflared.exe tu Cloudflare GitHub..." -ForegroundColor Yellow
        try {
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            $cfDownloadUrl = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
            Invoke-WebRequest -Uri $cfDownloadUrl -OutFile $cfExe -UseBasicParsing -TimeoutSec 60
            Write-Host "  -> Da tai cloudflared.exe thanh cong!" -ForegroundColor Green
        } catch {
            Write-Host "  -> Khong the tu dong tai cloudflared.exe ($($_.Exception.Message))." -ForegroundColor Red
        }
    }

    $publicUrl = $null
    $tunnelProvider = $null
    $tunnelErrors = @()
    $script:cfProc = $null

    if (Test-Path $cfExe) {
        $cfLog = "$env:TEMP\stem_cf_tunnel.log"
        for ($attempt = 1; $attempt -le 2; $attempt++) {
            Remove-Item $cfLog -Force -ErrorAction SilentlyContinue
            $proc = Start-Process -FilePath $cfExe -ArgumentList "tunnel --url http://localhost:3005 --no-autoupdate" -WorkingDirectory $scriptDir -RedirectStandardError $cfLog -WindowStyle Hidden -PassThru
            $cfFailure = $null

            for ($i = 0; $i -lt 12; $i++) {
                Start-Sleep -Seconds 1
                if (Test-Path $cfLog) {
                    $content = Get-Content $cfLog -Raw -ErrorAction SilentlyContinue
                    if ($content -and ($content -match "(https://[a-zA-Z0-9-]+\.trycloudflare\.com)")) {
                        $publicUrl = $matches[1]
                        $tunnelProvider = "Cloudflare Quick Tunnel"
                        $script:cfProc = $proc
                        break
                    }
                    if ($content -and ($content -match "429")) {
                        $cfFailure = "Cloudflare HTTP 429 rate-limit"
                    }
                }
                if ($proc.HasExited) { break }
            }

            if ($publicUrl) { break }

            if (-not $cfFailure) {
                $lastCf = Get-LastLogLine -LogPath $cfLog
                if ($lastCf) { $cfFailure = "Cloudflare ($lastCf)" } else { $cfFailure = "Cloudflare khong phan hoi" }
            }
            Stop-ProcessTree -ProcessObj $proc
            if ($attempt -eq 1) {
                Write-Host "  -> Lan 1 Cloudflare that bai ($cfFailure). Dang thu lai..." -ForegroundColor Yellow
                Start-Sleep -Seconds 2
            } else {
                $tunnelErrors += $cfFailure
            }
        }
    } else {
        $tunnelErrors += "Khong co cloudflared.exe"
    }

    if (-not $publicUrl) {
        Write-Host "  -> Dang thu kenh du phong 1 (localhost.run)..." -ForegroundColor Yellow
        $lhrRes = Start-SshTunnel -TargetHost "nokey@localhost.run" -UrlPattern "(https://[a-zA-Z0-9.-]+\.lhr\.life)" -ProviderLabel "localhost.run" -TimeoutSec 15
        if ($lhrRes.Url) {
            $publicUrl = $lhrRes.Url
            $tunnelProvider = "localhost.run"
            $script:cfProc = $lhrRes.Process
        } elseif ($lhrRes.Error) {
            $tunnelErrors += $lhrRes.Error
        }
    }

    if (-not $publicUrl) {
        Write-Host "  -> Dang thu kenh du phong 2 (serveo.net)..." -ForegroundColor Yellow
        $srvRes = Start-SshTunnel -TargetHost "serveo.net" -UrlPattern "(https://[a-zA-Z0-9.-]+\.(serveo\.net|serveousercontent\.com))" -ProviderLabel "serveo.net" -TimeoutSec 15
        if ($srvRes.Url) {
            $publicUrl = $srvRes.Url
            $tunnelProvider = "serveo.net"
            $script:cfProc = $srvRes.Process
        } elseif ($srvRes.Error) {
            $tunnelErrors += $srvRes.Error
        }
    }

    # 4. Kích hoạt Watchdog giám sát: cứ tắt cửa sổ App (kể cả bấm [X]) là tự động giải phóng sạch Port 3005 & 5000
    $pidList = (@($script:judgeProc.Id, $script:webProc.Id, ($script:cfProc | ForEach-Object { $_.Id })) | Where-Object { $_ }) -join ','
    $watchScript = @"
Wait-Process -Id $PID -ErrorAction SilentlyContinue
foreach (`$id in @($pidList)) {
    cmd /c "taskkill /F /T /PID `$id >nul 2>&1"
}
Get-NetTCPConnection -LocalPort 3005, 5000 -ErrorAction SilentlyContinue | ForEach-Object {
    Stop-Process -Id `$_.OwningProcess -Force -ErrorAction SilentlyContinue
}
"@
    $encodedCmd = [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($watchScript))
    Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile -WindowStyle Hidden -EncodedCommand $encodedCmd" -WindowStyle Hidden

    Write-Host "`n----------------------------------------------------------" -ForegroundColor DarkGray
    if ($judgeReady -and $webReady) {
        Write-Host " TRANG THAI: DANG HOAT DONG (PORT 3005 & PORT 5000 SAN SANG)" -ForegroundColor Green
    } else {
        Write-Host " TRANG THAI: CANH BAO - MOT SO DICH VU CHUA SAN SANG" -ForegroundColor Red
        if (-not $judgeReady) {
            $jErr = Get-LastLogLine -LogPath $judgeErrLog
            Write-Host " [!] Port 5000 (Judge Engine) KHONG CHAY$(if ($jErr) { ": $jErr" })" -ForegroundColor Red
        }
        if (-not $webReady) {
            $wErr = Get-LastLogLine -LogPath $webErrLog
            Write-Host " [!] Port 3005 (Web Server)   KHONG CHAY$(if ($wErr) { ": $wErr" })" -ForegroundColor Red
        }
    }
    Write-Host " - Link tren may ban : http://localhost:3005" -ForegroundColor White
    if ($publicUrl) {
        Set-Clipboard -Value $publicUrl -ErrorAction SilentlyContinue
        Write-Host " - Link gui moi nguoi: $publicUrl [$tunnelProvider]" -ForegroundColor Cyan
        Write-Host "   (Da tu dong COPY link vao Clipboard - Bam Ctrl+V de gui)" -ForegroundColor DarkCyan
    } else {
        $errSummary = ($tunnelErrors | Select-Object -Unique) -join " | "
        Write-Host " - Link Public       : Chua khoi tao ($errSummary)" -ForegroundColor Yellow
    }
    Write-Host "----------------------------------------------------------" -ForegroundColor DarkGray
    if ($webReady) {
        Write-Host "`n[*] Dang tu dong mo trang web http://localhost:3005 tren trinh duyet..." -ForegroundColor Cyan
        Start-Process "http://localhost:3005" -ErrorAction SilentlyContinue
    }
    Write-Host "`n>>> Bam phim [ENTER] hoac dau [X] de TAT HE THONG & KHOA 2 CONG <<<" -ForegroundColor Yellow

    Read-Host | Out-Null
}
finally {
    Stop-AllServices
}
