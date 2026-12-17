param(
  [string]$PythonPath = 'python'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$sidecarRoot = Join-Path $PSScriptRoot '..\ocr-sidecar'
$sidecarRoot = [System.IO.Path]::GetFullPath($sidecarRoot)
$requirements = Join-Path $sidecarRoot 'requirements-lock.txt'
$manifest = Join-Path $sidecarRoot 'model_manifest.json'
$spec = Join-Path $sidecarRoot 'auralis-ocr.spec'
$buildRoot = [System.IO.Path]::GetFullPath((Join-Path $sidecarRoot '..\src-tauri\target\ocr-sidecar-build'))
$distRoot = Join-Path $buildRoot 'dist'
$workRoot = Join-Path $buildRoot 'work'

if (-not (Test-Path -LiteralPath $requirements)) {
    throw "Missing locked requirements: $requirements"
}
if (-not (Test-Path -LiteralPath $manifest)) {
    throw "Missing model manifest: $manifest"
}
if (-not (Test-Path -LiteralPath $spec)) {
    throw "Missing PyInstaller spec: $spec"
}

$manifestJson = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
$runtimeCheck = & $PythonPath -c "import importlib.metadata as m, json; rt=json.load(open(r'$manifest', encoding='utf-8'))['runtime']; actual={k: m.version(k) for k in ('rapidocr','onnxruntime','pyinstaller')}; mismatches=[f'{k}: expected {rt[k]}, got {actual[k]}' for k in actual if actual[k] != rt[k]]; print('; '.join(mismatches)); raise SystemExit(1 if mismatches else 0)"
if ($LASTEXITCODE -ne 0) {
    throw "OCR Python runtime version mismatch against model_manifest.json: $runtimeCheck"
}

if (Test-Path -LiteralPath $distRoot) {
    Remove-Item -LiteralPath $distRoot -Recurse -Force
}
if (Test-Path -LiteralPath $workRoot) {
    Remove-Item -LiteralPath $workRoot -Recurse -Force
}
New-Item -ItemType Directory -Path $distRoot, $workRoot -Force | Out-Null

& $PythonPath -m PyInstaller --clean --noconfirm --workpath $workRoot --distpath $distRoot $spec
if ($LASTEXITCODE -ne 0) {
    throw "PyInstaller failed with exit code $LASTEXITCODE"
}
$built = Get-ChildItem -LiteralPath $distRoot -Recurse -File -Filter 'auralis-ocr.exe' | Select-Object -First 1
if ($null -eq $built) { throw "PyInstaller did not produce auralis-ocr.exe under $distRoot" }

$targetTriple = $env:TAURI_TARGET_TRIPLE
if ([string]::IsNullOrWhiteSpace($targetTriple)) {
    $rustcHost = (& rustc -vV)
    if ($LASTEXITCODE -ne 0) {
        throw "rustc -vV failed with exit code $LASTEXITCODE"
    }
    $hostLine = $rustcHost | Select-String '^host:' | Select-Object -First 1
    if ($null -eq $hostLine) {
        throw "Unable to determine Rust target triple from rustc -vV"
    }
    $targetTriple = $hostLine.ToString().Split(':', 2)[1].Trim()
}
if ([string]::IsNullOrWhiteSpace($targetTriple)) {
    throw "Target triple is empty"
}
$binariesRoot = Join-Path $sidecarRoot '..\src-tauri\binaries'
New-Item -ItemType Directory -Path $binariesRoot -Force | Out-Null
Copy-Item -LiteralPath $built.FullName -Destination (Join-Path $binariesRoot "auralis-ocr-$targetTriple.exe") -Force
