$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $repo
try {
    if (-not (Test-Path -LiteralPath 'build/flowkey-runtime/manifest.json')) {
        throw 'Offline runtime missing. Run scripts/prepare-flowkey-runtime.py --source <official native vendor directory> first.'
    }
    & node scripts/check-version.mjs --release
    if ($LASTEXITCODE -ne 0) { throw 'Version/source validation failed' }
    & cmd.exe /d /c 'node_modules\.bin\tauri.cmd build --bundles nsis 2>&1'
    if ($LASTEXITCODE -ne 0) { throw 'FlowKey build failed' }
    $version = (Get-Content -Raw package.json | ConvertFrom-Json).version
    $output = Join-Path $repo "dist/flowkey/v$version"
    New-Item -ItemType Directory -Force $output | Out-Null
    $installer = "src-tauri/target/release/bundle/nsis/FlowKey_${version}_x64-setup.exe"
    if (-not (Test-Path -LiteralPath $installer)) { throw 'Current installer not found' }
    Copy-Item -LiteralPath $installer -Destination $output -Force
    & git archive --format=zip --prefix="FlowKey-$version/" -o (Join-Path $output "FlowKey-$version-source.zip") HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Source archive failed' }
    $lines = Get-ChildItem -LiteralPath $output -File | Where-Object { $_.Extension -in '.exe', '.zip' } | ForEach-Object { '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(), $_.Name }
    [System.IO.File]::WriteAllLines((Join-Path $output 'SHA256SUMS.txt'), $lines, [System.Text.UTF8Encoding]::new($false))
    & python scripts/verify-flowkey-package.py
    if ($LASTEXITCODE -ne 0) { throw 'Installer/source verification failed' }
    Write-Output "FlowKey installer: $output"
} finally { Pop-Location }
