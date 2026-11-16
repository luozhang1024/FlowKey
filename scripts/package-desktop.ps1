$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $repo
try {
    & node (Join-Path $PSScriptRoot 'check-version.mjs') --release
    if ($LASTEXITCODE -ne 0) { throw 'Release metadata check failed' }
    $version = (Get-Content -Raw package.json | ConvertFrom-Json).version
    $binary = Get-Item -LiteralPath 'src-tauri/target/release/edge-switch-enterprise.exe'
    if ($binary.VersionInfo.ProductVersion -ne $version) {
        throw "Executable version $($binary.VersionInfo.ProductVersion) does not match $version; rebuild before packaging"
    }
    $output = Join-Path $repo ("dist/tauri/v$version")
    $portable = Join-Path $repo ('build/tauri/portable-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force $output | Out-Null
    New-Item -ItemType Directory -Force $portable | Out-Null
    Copy-Item -LiteralPath 'src-tauri/target/release/edge-switch-enterprise.exe' -Destination (Join-Path $portable 'EdgeSwitchEnterprise.exe') -Force
    Copy-Item -LiteralPath 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'README.md', 'README.en.md' -Destination $portable -Force
    Copy-Item -LiteralPath 'scripts/portable/Launch-EdgeSwitchEnterprise.cmd', 'scripts/portable/Launch-EdgeSwitchEnterprise.ps1' -Destination $portable -Force
    $bootstrapper = Join-Path $repo 'build/tauri/MicrosoftEdgeWebview2Setup.exe'
    if (-not (Test-Path -LiteralPath $bootstrapper)) {
        New-Item -ItemType Directory -Force (Split-Path -Parent $bootstrapper) | Out-Null
        Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $bootstrapper -UseBasicParsing
    }
    $signature = Get-AuthenticodeSignature -LiteralPath $bootstrapper
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { throw 'WebView2 bootstrapper signature verification failed' }
    Copy-Item -LiteralPath $bootstrapper -Destination $portable -Force
    Copy-Item -LiteralPath 'image/providers/LICENSE' -Destination (Join-Path $portable 'LobeHub-Icons-LICENSE.txt') -Force
    $licenseDocs = Join-Path $portable 'docs/licenses'
    New-Item -ItemType Directory -Force $licenseDocs | Out-Null
    Copy-Item -LiteralPath 'docs/licenses/AGPL-3.0-community.txt', 'docs/licenses/cc-switch-MIT.txt', 'docs/licenses/zstd-BSD-3-Clause.txt', 'image/tools/LICENSE-vscode-icons.txt' -Destination $licenseDocs -Force
    $portableDocs = Join-Path $portable 'docs'
    New-Item -ItemType Directory -Force $portableDocs | Out-Null
    Copy-Item -LiteralPath 'docs/tauri-migration.md', 'docs/model-services.md', 'docs/model-routing.md', 'docs/skills.md', 'docs/platform-stage-a.md' -Destination $portableDocs -Force
    $standalone = Join-Path $output 'EdgeSwitchEnterprise.exe'
    try {
        Copy-Item -LiteralPath 'src-tauri/target/release/edge-switch-enterprise.exe' -Destination $standalone -Force
    } catch [System.IO.IOException] {
        # Keep a running portable app intact; produce a reviewable new executable.
        $standalone = Join-Path $output ("EdgeSwitchEnterprise-$version-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.exe')
        Copy-Item -LiteralPath 'src-tauri/target/release/edge-switch-enterprise.exe' -Destination $standalone -Force
        Write-Output "Running portable EXE retained; new executable: $standalone"
    }
    Copy-Item -LiteralPath 'image/providers/LICENSE' -Destination (Join-Path $output 'LobeHub-Icons-LICENSE.txt') -Force
    $installer = Join-Path $repo "src-tauri/target/release/bundle/nsis/Edge Switch Enterprise_${version}_x64-setup.exe"
    if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) { throw "Current-version installer not found: $installer" }
    Copy-Item -LiteralPath $installer -Destination $output -Force
    $sourceZip = Join-Path $output "EdgeSwitchEnterprise-$version-source.zip"
    & git archive --format=zip --prefix="EdgeSwitchEnterprise-$version/" -o $sourceZip HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Source archive failed' }
    $zip = Join-Path $output "EdgeSwitchEnterprise-$version-Windows-x64.zip"
    for ($attempt = 0; $attempt -lt 8; $attempt++) {
        try {
            Compress-Archive -Path (Join-Path $portable '*') -DestinationPath $zip -Force
            break
        } catch {
            if ($attempt -eq 7) { throw }
            Start-Sleep -Milliseconds (500 * ($attempt + 1))
        }
    }
    $lines = Get-ChildItem -LiteralPath $output -File | Where-Object { $_.Extension -in '.exe', '.zip' } | ForEach-Object { '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(), $_.Name }
    [System.IO.File]::WriteAllLines((Join-Path $output 'SHA256SUMS.txt'), $lines, [System.Text.UTF8Encoding]::new($false))
    Write-Output "Build artifacts: $output"
} finally { Pop-Location }
