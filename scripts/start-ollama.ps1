[CmdletBinding()]
param(
    [string]$OllamaExe = 'ollama.exe',
    [string]$Models = $env:OLLAMA_MODELS,
    [ValidateRange(0,1024)][int]$GpuLayers = 0,
    [ValidateRange(4096,131072)][int]$ContextLength = 8192,
    [ValidateRange(1,65535)][int]$Port = 11434,
    [string]$DataRoot = (Join-Path (Split-Path $PSScriptRoot) '.local')
)
$ErrorActionPreference = 'Stop'
$exe = (Get-Command -Name $OllamaExe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
    throw "Port $Port is already in use. Reuse the existing server or select another port."
}
if (-not $Models) { $Models = Join-Path $env:USERPROFILE '.ollama\models' }
$modelRoot = (Resolve-Path -LiteralPath $Models).Path
if (-not (Test-Path (Join-Path $modelRoot 'manifests') -PathType Container)) {
    throw 'Choose a directory containing your local Ollama models. This script does not pull models.'
}
$root = (New-Item -ItemType Directory -Force -Path $DataRoot).FullName
$profileDir = (New-Item -ItemType Directory -Force -Path (Join-Path $root 'ollama-user')).FullName
$values = @{
    OLLAMA_MODELS = $modelRoot
    OLLAMA_HOST = "127.0.0.1:$Port"
    OLLAMA_ORIGINS = 'http://localhost:5173,http://localhost:4173'
    OLLAMA_NO_CLOUD = '1'
    OLLAMA_KEEP_ALIVE = '75s'
    OLLAMA_MAX_LOADED_MODELS = '1'
    OLLAMA_NUM_PARALLEL = '1'
    OLLAMA_CONTEXT_LENGTH = "$ContextLength"
    OLLAMA_NOPRUNE = '1'
    USERPROFILE = $profileDir
    HOME = $profileDir
}
# Optional tuning for sharing VRAM with a 3D viewport and a local renderer.
if ($GpuLayers -gt 0) {
    $values.LLAMA_ARG_N_GPU_LAYERS = "$GpuLayers"
    $values.LLAMA_ARG_MMPROJ_OFFLOAD = 'off'
    $values.LLAMA_ARG_FIT_TARGET = '3500'
    $values.OLLAMA_GPU_OVERHEAD = '2684354560'
    $values.OLLAMA_FLASH_ATTENTION = '1'
    $values.OLLAMA_KV_CACHE_TYPE = 'q8_0'
}
# Restore all parent environment variables even if process launch fails.
$old = @{}
try {
    foreach ($key in $values.Keys) {
        $old[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
        [Environment]::SetEnvironmentVariable($key,$values[$key],'Process')
    }
    $service = Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -WindowStyle Hidden -ArgumentList 'serve' -PassThru -RedirectStandardOutput (Join-Path $root 'ollama.log') -RedirectStandardError (Join-Path $root 'ollama.err.log')
}
finally {
    foreach ($key in $old.Keys) {
        if ($null -eq $old[$key]) {
            Remove-Item -LiteralPath ("Env:" + $key) -ErrorAction SilentlyContinue
        } else {
            [Environment]::SetEnvironmentVariable($key,$old[$key],'Process')
        }
    }
}
Write-Host "Starting Ollama on http://127.0.0.1:$Port/v1 (PID $($service.Id))."
for ($i = 0; $i -lt 30; $i++) {
    if ($service.HasExited) { throw 'Ollama exited. Check ollama.err.log.' }
    try {
        $response = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/v1/models" -TimeoutSec 2
        Write-Host "Available models: $($response.data.id -join ', ')"
        return
    } catch { Start-Sleep -Seconds 1 }
}
throw 'Startup timed out. Inspect ollama.err.log before restarting.'
