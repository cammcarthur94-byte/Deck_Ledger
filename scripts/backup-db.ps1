<#
.SYNOPSIS
  Creates an AES-256 encrypted PostgreSQL backup of DeckLedger's Supabase database.
.DESCRIPTION
  Reads SUPABASE_DB_URL and BACKUP_ENCRYPTION_KEY from environment variables,
  runs pg_dump, encrypts with OpenSSL (aes-256-cbc + PBKDF2), writes to ./backups/,
  and removes the unencrypted dump immediately.
#>

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($env:SUPABASE_DB_URL)) {
  Write-Error 'Missing required environment variable: SUPABASE_DB_URL'
  exit 1
}

if ([string]::IsNullOrWhiteSpace($env:BACKUP_ENCRYPTION_KEY)) {
  Write-Error 'Missing required environment variable: BACKUP_ENCRYPTION_KEY'
  exit 1
}

$pgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
if (-not $pgDump) {
  Write-Error 'pg_dump not found on PATH. Install PostgreSQL client tools (e.g. winget install PostgreSQL.PostgreSQL).'
  exit 1
}

$opensslCmd = Get-Command openssl -ErrorAction SilentlyContinue
$opensslExe = if ($opensslCmd) {
  $opensslCmd.Source
} elseif (Test-Path 'C:\Program Files\Git\usr\bin\openssl.exe') {
  'C:\Program Files\Git\usr\bin\openssl.exe'
} else {
  Write-Error 'openssl not found. Install Git for Windows or OpenSSL and retry.'
  exit 1
}

$backupDir = Join-Path (Get-Location) 'backups'
if (-not (Test-Path $backupDir)) {
  New-Item -ItemType Directory -Path $backupDir | Out-Null
}

$timestamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$dumpFile = Join-Path $backupDir "deckledger-$timestamp.dump"
$encFile = "$dumpFile.enc"

try {
  Write-Host "Dumping database to temporary file..."
  & $pgDump.Source --format=custom --no-owner --no-acl $env:SUPABASE_DB_URL -f $dumpFile
  if ($LASTEXITCODE -ne 0) {
    throw "pg_dump exited with code $LASTEXITCODE"
  }

  Write-Host "Encrypting backup with AES-256-CBC (PBKDF2)..."
  & $opensslExe enc -aes-256-cbc -pbkdf2 -iter 100000 -salt -in $dumpFile -out $encFile -pass env:BACKUP_ENCRYPTION_KEY
  if ($LASTEXITCODE -ne 0) {
    throw "openssl exited with code $LASTEXITCODE"
  }

  Write-Host "Encrypted backup saved: $encFile"
}
finally {
  if (Test-Path $dumpFile) {
    Remove-Item -Path $dumpFile -Force -ErrorAction SilentlyContinue
  }
}
