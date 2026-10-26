param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[a-zA-Z_][a-zA-Z0-9_]*$')]
    [string]$FontName,

    [Parameter(Mandatory = $true)]
    [ValidateRange(8, 96)]
    [int]$Size,

    [string]$FontPath,
    [string[]]$Ranges = @(),
    [string]$Symbols,

    [ValidateSet(1, 2, 3, 4, 8)]
    [int]$Bpp = 4
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($FontPath)) {
    $fontCache = Join-Path $env:LOCALAPPDATA 'ESP32-035\fonts'
    $FontPath = Join-Path $fontCache 'NotoSans.ttf'

    if (-not (Test-Path -LiteralPath $FontPath)) {
        New-Item -ItemType Directory -Path $fontCache -Force | Out-Null
        $fontUrl = 'https://raw.githubusercontent.com/google/fonts/main/ofl/notosans/NotoSans%5Bwdth%2Cwght%5D.ttf'
        Invoke-WebRequest -Uri $fontUrl -OutFile $FontPath
    }
}

if (-not (Test-Path -LiteralPath $FontPath)) {
    throw "Font file not found: $FontPath"
}

$fontPathResolved = (Resolve-Path -LiteralPath $FontPath).Path
$sourceDirectory = (Resolve-Path (Join-Path $PSScriptRoot '..\src')).Path
$outputPath = Join-Path $sourceDirectory "font_$FontName.c"
$fontSymbol = "lv_font_$FontName"

$converterArgs = @(
    '--yes', 'lv_font_conv',
    '--font', $fontPathResolved,
    '--size', "$Size",
    '--bpp', "$Bpp",
    '--format', 'lvgl',
    '--lv-font-name', $fontSymbol,
    '--lv-include', 'lvgl.h',
    '--no-compress',
    '--no-kerning',
    '--output', $outputPath
)

if ($Ranges.Count -eq 0 -and [string]::IsNullOrWhiteSpace($Symbols)) {
    $Ranges = @('0x20-0x7E', '0x00C0-0x024F', '0x1EA0-0x1EF9')
}

foreach ($range in $Ranges) {
    $converterArgs += @('--range', $range)
}

if (-not [string]::IsNullOrWhiteSpace($Symbols)) {
    $converterArgs += @('--symbols', $Symbols)
}

& npx @converterArgs
if ($LASTEXITCODE -ne 0) {
    throw "lv_font_conv failed with exit code $LASTEXITCODE"
}

Write-Host "Generated $outputPath"
Write-Host "Declare: extern const lv_font_t $fontSymbol;"