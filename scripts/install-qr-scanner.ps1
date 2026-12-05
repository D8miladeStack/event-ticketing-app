$ErrorActionPreference = 'Stop'

$projectRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
Set-Location $projectRoot

Write-Host 'Installing the pinned qr-scanner package (v1.4.2)...'
npm.cmd install --no-save --package-lock=false qr-scanner@1.4.2
if ($LASTEXITCODE -ne 0) {
    throw 'Could not install qr-scanner. Check your network connection and rerun this script.'
}

$packageDirectory = Join-Path $projectRoot 'node_modules\qr-scanner'
$vendorDirectory = Join-Path $projectRoot 'public\js\vendor'
New-Item -ItemType Directory -Path $vendorDirectory -Force | Out-Null

$requiredFiles = @('qr-scanner.min.js', 'qr-scanner-worker.min.js', 'LICENSE')
foreach ($file in $requiredFiles) {
    $source = Join-Path $packageDirectory $file
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        throw "The installed qr-scanner package is missing $file."
    }
}

Copy-Item -LiteralPath (Join-Path $packageDirectory 'qr-scanner.min.js') -Destination $vendorDirectory -Force
Copy-Item -LiteralPath (Join-Path $packageDirectory 'qr-scanner-worker.min.js') -Destination $vendorDirectory -Force
Copy-Item -LiteralPath (Join-Path $packageDirectory 'LICENSE') -Destination (Join-Path $vendorDirectory 'qr-scanner-LICENSE.txt') -Force

Write-Host 'QR scanner assets installed in public\js\vendor.' -ForegroundColor Green
Write-Host 'The app will use the browser native QR detector when available and the bundled worker decoder otherwise.'
