$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'extensions\flowkey-card-helper'
$manifestPath = Join-Path $source 'manifest.json'
$manifest = [System.IO.File]::ReadAllText($manifestPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$name = "FlowKey-card-helper-$($manifest.version)"
$outRoot = Join-Path $root 'dist\extensions'
$outDir = Join-Path $outRoot $name
$zipPath = "$outDir.zip"

if (-not (Test-Path -LiteralPath $source)) {
    throw "Extension source not found: $source"
}
if (Test-Path -LiteralPath $outDir) {
    Remove-Item -LiteralPath $outDir -Recurse -Force
}
New-Item -ItemType Directory -Path $outDir -Force | Out-Null
Copy-Item -Path (Join-Path $source '*') -Destination $outDir -Recurse -Force

if (Test-Path -LiteralPath $zipPath) {
    Remove-Item -LiteralPath $zipPath -Force
}
Compress-Archive -Path (Join-Path $outDir '*') -DestinationPath $zipPath -CompressionLevel Optimal

Write-Host "Packaged $name"
Write-Host "Folder: $outDir"
Write-Host "Zip:    $zipPath"
