param(
    [string]$TargetDir = $PSScriptRoot
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if (-not $TargetDir) {
    $TargetDir = (Get-Item .).FullName
}
$TargetDir = $TargetDir.TrimEnd('\', '/')

$envPath = Join-Path $TargetDir '.env'
$envExamplePath = Join-Path $TargetDir '.env.example'

if (Test-Path $envPath) {
    Write-Host "[OK] Tep .env da ton tai, giu nguyen cau hinh hien tai." -ForegroundColor Green
    exit 0
}

function Detect-SqlServerInstance {
    $services = Get-Service -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -eq 'MSSQLSERVER' -or $_.Name -match '^MSSQL\$([^$]+)$'
    }

    # Priority 1: Running SQLEXPRESS
    $runningExpress = $services | Where-Object { $_.Status -eq 'Running' -and $_.Name -eq 'MSSQL$SQLEXPRESS' } | Select-Object -First 1
    if ($runningExpress) {
        return @{ Server = 'localhost\SQLEXPRESS'; Note = 'Da phat hien dich vu SQL Server (SQLEXPRESS) dang chay.' }
    }

    # Priority 2: Running Default Instance (MSSQLSERVER)
    $runningDefault = $services | Where-Object { $_.Status -eq 'Running' -and $_.Name -eq 'MSSQLSERVER' } | Select-Object -First 1
    if ($runningDefault) {
        return @{ Server = 'localhost'; Note = 'Da phat hien dich vu SQL Server mac dinh (MSSQLSERVER) dang chay.' }
    }

    # Priority 3: First Running Named Instance (MSSQL$<Name>)
    $runningNamed = $services | Where-Object { $_.Status -eq 'Running' -and $_.Name -match '^MSSQL\$([^$]+)$' } | Select-Object -First 1
    if ($runningNamed -and ($runningNamed.Name -match '^MSSQL\$([^$]+)$')) {
        $instName = $matches[1]
        return @{ Server = "localhost\$instName"; Note = "Da phat hien dich vu SQL Server (localhost\$instName) dang chay." }
    }

    # Priority 4: LocalDB (MSSQLLocalDB)
    $localDbCmd = Get-Command 'sqllocaldb' -ErrorAction SilentlyContinue
    if ($localDbCmd) {
        try {
            $localDbList = & $localDbCmd.Source info 2>$null
            if ($localDbList -and ($localDbList -contains 'MSSQLLocalDB')) {
                return @{ Server = '(localdb)\MSSQLLocalDB'; Note = 'Da phat hien SQL Server LocalDB (MSSQLLocalDB).' }
            }
        } catch {
            # Ignore sqllocaldb errors and fall through
        }
    }

    # Priority 5: Stopped SQL Server service fallback
    $stoppedExpress = $services | Where-Object { $_.Name -eq 'MSSQL$SQLEXPRESS' } | Select-Object -First 1
    if ($stoppedExpress) {
        Write-Host "[CANH BAO] Dich vu SQL Server (MSSQL`$SQLEXPRESS) hien dang DUNG (Stopped)." -ForegroundColor Yellow
        return @{ Server = 'localhost\SQLEXPRESS'; Note = 'Chon mac dinh localhost\SQLEXPRESS (dich vu dang tat).' }
    }

    $stoppedDefault = $services | Where-Object { $_.Name -eq 'MSSQLSERVER' } | Select-Object -First 1
    if ($stoppedDefault) {
        Write-Host "[CANH BAO] Dich vu SQL Server (MSSQLSERVER) hien dang DUNG (Stopped)." -ForegroundColor Yellow
        return @{ Server = 'localhost'; Note = 'Chon mac dinh localhost (dich vu dang tat).' }
    }

    $stoppedNamed = $services | Where-Object { $_.Name -match '^MSSQL\$([^$]+)$' } | Select-Object -First 1
    if ($stoppedNamed -and ($stoppedNamed.Name -match '^MSSQL\$([^$]+)$')) {
        $instName = $matches[1]
        Write-Host "[CANH BAO] Dich vu SQL Server (MSSQL`$$instName) hien dang DUNG (Stopped)." -ForegroundColor Yellow
        return @{ Server = "localhost\$instName"; Note = "Chon localhost\$instName (dich vu dang tat)." }
    }

    Write-Host "[CANH BAO] Khong tim thay dich vu SQL Server cuc bo. Su dung mac dinh localhost\SQLEXPRESS." -ForegroundColor Yellow
    return @{ Server = 'localhost\SQLEXPRESS'; Note = 'Dung cau hinh mac dinh localhost\SQLEXPRESS.' }
}

$detected = Detect-SqlServerInstance
$detectedServer = $detected.Server
Write-Host "[SQL AUTO-DETECT] $($detected.Note) -> DB_SERVER=$detectedServer" -ForegroundColor Cyan

if (Test-Path $envExamplePath) {
    $rawContent = Get-Content $envExamplePath -Raw -Encoding UTF8
    if ($rawContent -match '(?m)^DB_SERVER=') {
        $envContent = [regex]::Replace($rawContent, '(?m)^DB_SERVER=.*$', "DB_SERVER=$detectedServer")
    } else {
        $envContent = $rawContent.TrimEnd() + "`r`nDB_SERVER=$detectedServer`r`n"
    }
} else {
    $envContent = @"
PORT=3005
DB_SERVER=$detectedServer
DB_NAME=STEM_RoboticDB
DB_TRUSTED_CONNECTION=true
DB_TRUST_CERT=true
JUDGE_URL=http://localhost:5000
SESSION_SECRET=cnpm_nhom2_stem_robotic_secret_2026
"@
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($envPath, $envContent, $utf8NoBom)
Write-Host "[OK] Da tu dong tao tep .env (DB_SERVER=$detectedServer, DB_NAME=STEM_RoboticDB)." -ForegroundColor Green
exit 0
