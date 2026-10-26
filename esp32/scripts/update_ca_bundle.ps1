param(
    [string]$Python = "$env:USERPROFILE\.platformio\penv\Scripts\python.exe"
)

$ErrorActionPreference = 'Stop'
$cache = Join-Path $env:LOCALAPPDATA 'ESP32-035\certificates'
$project = Split-Path $PSScriptRoot -Parent
$output = Join-Path $project 'certs'
New-Item -ItemType Directory -Force -Path $cache, $output | Out-Null
$generator = Join-Path $cache 'gen_crt_bundle.py'
$roots = Join-Path $cache 'cacert.pem'
Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/espressif/esp-idf/v4.4.7/components/mbedtls/esp_crt_bundle/gen_crt_bundle.py' -OutFile $generator
Invoke-WebRequest -UseBasicParsing -Uri 'https://curl.se/ca/cacert.pem' -OutFile $roots
Push-Location $output
try {
    & $Python $generator --input $roots
    if ($LASTEXITCODE -ne 0) {
        throw 'CA generation failed. Install cryptography in the selected Python environment.'
    }
} finally {
    Pop-Location
}