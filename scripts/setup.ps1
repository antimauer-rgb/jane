# Jednorazowa instalacja środowiska deweloperskiego Jane.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "== Rdzeń (Python) ==" -ForegroundColor Cyan
if (-not (Test-Path "core\.venv\Scripts\python.exe")) { py -3.12 -m venv core\.venv }
& core\.venv\Scripts\python.exe -m pip install --upgrade pip
& core\.venv\Scripts\python.exe -m pip install -r core\requirements.txt

Write-Host "== Modele offline (wake word, VAD, głosy) ==" -ForegroundColor Cyan
Push-Location core
& .venv\Scripts\python.exe -m jane_core.modelstore vad kws speaker tts-pl-gosia tts-pl-justyna tts-pl-zenski tts-en-hfc
Pop-Location

Write-Host "== Interfejs (Node) ==" -ForegroundColor Cyan
npm install

Write-Host "Gotowe. Start: npm run jane  (wymaga MSVC Build Tools)  albo scripts\preview.ps1 (podgląd w przeglądarce)" -ForegroundColor Green
