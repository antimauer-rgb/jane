# Podgląd Jane w przeglądarce bez Tauri (rdzeń + Vite). Przydatne bez MSVC.
$root = Split-Path -Parent $PSScriptRoot
Start-Process -WindowStyle Minimized -WorkingDirectory "$root\core" "$root\core\.venv\Scripts\python.exe" "-u -m jane_core --port 47899 --token dev"
Set-Location $root
Start-Process "http://localhost:1420/?port=47899&token=dev"
npx vite
