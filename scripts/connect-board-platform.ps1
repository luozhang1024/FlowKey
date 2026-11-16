param(
    [string]$HostName = '192.168.0.168',
    [string]$UserName = 'FineHigh',
    [int]$LocalPort = 8091
)
$ErrorActionPreference = 'Stop'
$ssh = Join-Path $env:WINDIR 'System32/OpenSSH/ssh.exe'
if ($HostName -notmatch '^[a-zA-Z0-9._-]+$' -or $UserName -notmatch '^[a-zA-Z0-9._-]+$' -or $LocalPort -lt 1024 -or $LocalPort -gt 65535) {
    throw 'Invalid SSH destination or local port'
}
$listener = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $LocalPort -State Listen -ErrorAction SilentlyContinue
if ($listener) {
    throw "Local port $LocalPort is already in use. Reuse the existing tunnel or choose another port."
}
$process = Start-Process -FilePath $ssh -WindowStyle Hidden -PassThru -ArgumentList @(
    '-N', '-T', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3',
    '-L', "127.0.0.1:${LocalPort}:127.0.0.1:8090", "${UserName}@${HostName}"
)
$uri = "http://127.0.0.1:$LocalPort"
try {
    $ready = $false
    for ($attempt = 0; $attempt -lt 15; $attempt++) {
        if ($process.HasExited) { throw 'SSH tunnel exited. Check network connectivity and SSH key authentication.' }
        try {
            $health = Invoke-RestMethod -Uri "$uri/health" -TimeoutSec 2
            if ($health.status -eq 'ok') { $ready = $true; break }
        } catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $ready) { throw 'The board backend did not respond through the SSH tunnel.' }
    Write-Output "Board backend connected: $HostName (SSH PID $($process.Id))"
    Write-Output "Set the desktop Platform API URL to: $uri"
} catch {
    if (-not $process.HasExited) { Stop-Process -Id $process.Id }
    throw
}
