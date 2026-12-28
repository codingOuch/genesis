[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$ComfyHome,
    [ValidateRange(1, 65535)][int]$Port = 8080,
    [string]$DataRoot = (Join-Path (Split-Path $PSScriptRoot) '.local')
)
$ErrorActionPreference = "Stop"
$homeDir = (Resolve-Path -LiteralPath $ComfyHome).Path
$python = Join-Path $homeDir 'python_embeded\python.exe'
$main = Join-Path $homeDir 'ComfyUI\main.py'
if (-not (Test-Path -LiteralPath $python -PathType Leaf) -or -not (Test-Path -LiteralPath $main -PathType Leaf)) {
    throw "Choose the portable directory containing python_embeded and ComfyUI."
}
if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
    throw "Port $Port is already in use. Reuse your ComfyUI server or select another port."
}
$root = (New-Item -ItemType Directory -Force -Path $DataRoot).FullName
foreach ($name in 'input','output','temp','user') {
    New-Item -ItemType Directory -Force -Path (Join-Path $root $name) | Out-Null
}
# Only affects the child process. Keep its I/O separate from normal ComfyUI work.
$originalOffline = $env:HF_HUB_OFFLINE
try {
    $env:HF_HUB_OFFLINE = '1'
    $runArgs = @(
        '-s', ('"{0}"' -f $main), '--windows-standalone-build', '--disable-async-offload',
        '--disable-auto-launch', '--offline', '--disable-all-custom-nodes', '--disable-metadata',
        '--listen', '127.0.0.1', '--port', $Port,
        '--input-directory', ('"{0}"' -f (Join-Path $root 'input')),
        '--output-directory', ('"{0}"' -f (Join-Path $root 'output')),
        '--temp-directory', ('"{0}"' -f (Join-Path $root 'temp')),
        '--user-directory', ('"{0}"' -f (Join-Path $root 'user'))
    )
    $process = Start-Process -FilePath $python -ArgumentList $runArgs -WorkingDirectory $homeDir -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $root 'service.log') -RedirectStandardError (Join-Path $root 'service.err.log')
}
finally {
    if ($null -eq $originalOffline) {
        Remove-Item -LiteralPath Env:HF_HUB_OFFLINE -ErrorAction SilentlyContinue
    } else { $env:HF_HUB_OFFLINE = $originalOffline }
}
Write-Host "Starting ComfyUI on http://127.0.0.1:$Port (PID $($process.Id))."
Write-Host "Logs and video output under $root"
for ($i = 0; $i -lt 90; $i++) {
    if ($process.HasExited) { throw "ComfyUI exited. Check service.err.log." }
    try {
        $null = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/system_stats" -TimeoutSec 2
        Write-Host "Ready. Start Genesis with GENESIS_COMFY_PORT=$Port."
        return
    } catch { Start-Sleep -Seconds 1 }
}
throw "Startup timed out. Inspect service.err.log before restarting."
