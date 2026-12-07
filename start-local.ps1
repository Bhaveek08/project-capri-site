$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$env:NODE_ENV = "development"
$env:PORT = "3000"
$env:ALLOW_EPHEMERAL_DEV_SECRETS = "true"
$env:SERVE_STATIC = "true"
$env:COOKIE_SECURE = "false"
$env:CORS_ORIGIN = "http://localhost:3000,http://127.0.0.1:3000"
$env:UPLOAD_DIR = Join-Path $PSScriptRoot "uploads"
$env:DATA_FILE = Join-Path $PSScriptRoot "server\data\capri-db.json"

Write-Host "Starting Project Capri & Arasaka Forums locally at http://localhost:3000 ..."
node (Join-Path $PSScriptRoot "server\src\server.js")
