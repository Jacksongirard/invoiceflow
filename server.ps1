# InvoiceFlow local server for Windows (no Python required)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$SyncFile = Join-Path $Root 'invoiceflow-data.json'
$LegacyFile = Join-Path $Root 'data.json'
if (Test-Path -LiteralPath $SyncFile) { $DataFile = $SyncFile } elseif (Test-Path -LiteralPath $LegacyFile) { $DataFile = $LegacyFile } else { $DataFile = $SyncFile }
$IndexFile = Join-Path $Root 'index.html'
$HostName = '127.0.0.1'
$Port = 8765

Write-Host ""
Write-Host "  InvoiceFlow server"
Write-Host "  =================="
Write-Host "  Folder: $Root"
Write-Host "  index.html present: $(Test-Path -LiteralPath $IndexFile)"
Write-Host ""

if (-not (Test-Path -LiteralPath $IndexFile)) {
  Write-Host "  ERROR: index.html is missing."
  Write-Host "  Wait for Dropbox to finish syncing the app folder, then try again."
  Write-Host ""
  Read-Host "Press Enter to close"
  exit 1
}

if (-not (Test-Path -LiteralPath $DataFile)) {
  Set-Content -Path $DataFile -Value "{}" -Encoding UTF8
}

$listener = $null
$Prefix = $null
foreach ($tryPrefix in @("http://127.0.0.1:8765/", "http://localhost:8765/")) {
  try {
    $candidate = New-Object System.Net.HttpListener
    $candidate.Prefixes.Add($tryPrefix)
    $candidate.Start()
    $listener = $candidate
    $Prefix = $tryPrefix
    break
  } catch {
    if ($null -ne $candidate) { try { $candidate.Close() } catch {} }
  }
}

if ($null -eq $listener) {
  Write-Host "  Could not start on port 8765."
  Write-Host "  Close any other InvoiceFlow window and try again."
  Write-Host ""
  Read-Host "Press Enter to close"
  exit 1
}

Write-Host "  Open: $($Prefix)index.html"
Write-Host "  Data: $DataFile"
Write-Host "  Leave this window open. Press Ctrl+C when finished."
Write-Host ""

Start-Process ($Prefix + 'index.html') | Out-Null

function Get-ContentType([string]$path) {
  switch -Regex ([IO.Path]::GetExtension($path).ToLowerInvariant()) {
    '\.html?' { return 'text/html; charset=utf-8' }
    '\.js'    { return 'application/javascript; charset=utf-8' }
    '\.css'   { return 'text/css; charset=utf-8' }
    '\.json'  { return 'application/json; charset=utf-8' }
    default   { return 'application/octet-stream' }
  }
}

function Send-Bytes($ctx, [int]$code, [string]$contentType, [byte[]]$bytes) {
  $ctx.Response.StatusCode = $code
  $ctx.Response.ContentType = $contentType
  $ctx.Response.Headers['Cache-Control'] = 'no-store'
  $ctx.Response.Headers['Access-Control-Allow-Origin'] = '*'
  $ctx.Response.ContentLength64 = $bytes.Length
  $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  $ctx.Response.OutputStream.Close()
}

function Send-Json($ctx, [int]$code, $obj, [string]$etag = $null) {
  $json = $obj | ConvertTo-Json -Depth 100 -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  $ctx.Response.StatusCode = $code
  $ctx.Response.ContentType = 'application/json; charset=utf-8'
  $ctx.Response.Headers['Cache-Control'] = 'no-store'
  $ctx.Response.Headers['Access-Control-Allow-Origin'] = '*'
  $ctx.Response.Headers['Access-Control-Expose-Headers'] = 'ETag'
  if ($etag) { $ctx.Response.Headers['ETag'] = '"' + $etag + '"' }
  $ctx.Response.ContentLength64 = $bytes.Length
  $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  $ctx.Response.OutputStream.Close()
}

function Get-Sha256Hex([byte[]]$bytes) {
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha.ComputeHash($bytes)
    return ([BitConverter]::ToString($hash) -replace '-', '').ToLowerInvariant()
  } finally { $sha.Dispose() }
}

function Get-FileEtag([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return (Get-Sha256Hex ([byte[]]@())) }
  $bytes = [IO.File]::ReadAllBytes($path)
  return Get-Sha256Hex $bytes
}

function Normalize-Etag([string]$value) {
  if ([string]::IsNullOrWhiteSpace($value)) { return '' }
  $text = $value.Trim()
  if ($text.StartsWith('W/')) { $text = $text.Substring(2).Trim() }
  if ($text.Length -ge 2 -and $text[0] -eq '"' -and $text[$text.Length - 1] -eq '"') {
    $text = $text.Substring(1, $text.Length - 2)
  }
  return $text.Trim()
}

function Test-EmptyData($data) {
  if ($null -eq $data) { return $true }
  $keys = @('clients', 'invoices', 'estimates', 'timeEntries', 'business', 'distributions', 'lineItemTypes')
  foreach ($k in $keys) {
    $v = $data.$k
    if ($null -eq $v) { continue }
    if ($v -is [string] -and $v -eq '') { continue }
    if ($v -is [System.Collections.ICollection] -and $v.Count -eq 0) { continue }
    return $false
  }
  return $true
}

function Backup-DataFile([string]$path, [int]$keep = 30) {
  if (-not (Test-Path -LiteralPath $path)) { return }
  $raw = [IO.File]::ReadAllBytes($path)
  if ($raw.Length -eq 0) { return }
  $text = [Text.Encoding]::UTF8.GetString($raw).Trim()
  if ([string]::IsNullOrWhiteSpace($text) -or $text -eq '{}') { return }
  $dir = Join-Path (Split-Path -Parent $path) 'invoiceflow-backups'
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $name = [IO.Path]::GetFileNameWithoutExtension($path) + '-' + $stamp + '.json'
  $dest = Join-Path $dir $name
  $n = 1
  while (Test-Path -LiteralPath $dest) {
    $dest = Join-Path $dir ([IO.Path]::GetFileNameWithoutExtension($path) + '-' + $stamp + '-' + $n + '.json')
    $n++
  }
  [IO.File]::WriteAllBytes($dest, $raw)
  $files = @(Get-ChildItem -LiteralPath $dir -File -Filter '*.json' | Sort-Object LastWriteTime, Name -Descending)
  if ($files.Count -gt $keep) {
    $files | Select-Object -Skip $keep | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }
  }
}

function Send-Text($ctx, [int]$code, [string]$text, [string]$contentType) {
  $bytes = [Text.Encoding]::UTF8.GetBytes($text)
  Send-Bytes $ctx $code $contentType $bytes
}

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $path = $req.Url.AbsolutePath

    try {
      if ($req.HttpMethod -eq 'OPTIONS') {
        $ctx.Response.StatusCode = 204
        $ctx.Response.Headers['Access-Control-Allow-Origin'] = '*'
        $ctx.Response.Headers['Access-Control-Allow-Methods'] = 'GET, PUT, OPTIONS'
        $ctx.Response.Headers['Access-Control-Allow-Headers'] = 'Content-Type, If-Match'
        $ctx.Response.Headers['Access-Control-Expose-Headers'] = 'ETag'
        $ctx.Response.Close()
        continue
      }

      if ($path -eq '/api/status') {
        Send-Json $ctx 200 @{
          ok = $true
          mode = 'file'
          root = $Root
          indexExists = (Test-Path -LiteralPath $IndexFile)
          dataFile = $DataFile
          exists = (Test-Path -LiteralPath $DataFile)
        }
        continue
      }

      if ($path -eq '/api/data') {
        if ($req.HttpMethod -eq 'GET') {
          $etag = Get-FileEtag $DataFile
          if (Test-Path -LiteralPath $DataFile) {
            $raw = Get-Content -LiteralPath $DataFile -Raw -Encoding UTF8
            if ([string]::IsNullOrWhiteSpace($raw)) { $raw = '{}' }
            $data = $raw | ConvertFrom-Json
            Send-Json $ctx 200 @{ ok = $true; data = $data; path = $DataFile; etag = $etag } $etag
          } else {
            Send-Json $ctx 200 @{ ok = $true; data = $null; path = $DataFile; etag = $etag } $etag
          }
          continue
        }
        if ($req.HttpMethod -eq 'PUT') {
          $reader = New-Object IO.StreamReader($req.InputStream, $req.ContentEncoding)
          $body = $reader.ReadToEnd()
          $reader.Close()
          $payload = $body | ConvertFrom-Json
          $toSave = $payload
          if ($null -ne $payload.data -and $null -eq $payload.invoices -and $null -eq $payload.clients -and $null -eq $payload.distributions) {
            $toSave = $payload.data
          }
          $ifMatch = Normalize-Etag ([string]$req.Headers['If-Match'])
          if (-not $ifMatch) { $ifMatch = Normalize-Etag ([string]$payload.expectedEtag) }
          $currentEtag = Get-FileEtag $DataFile
          $currentData = $null
          $hasData = $false
          if (Test-Path -LiteralPath $DataFile) {
            $rawNow = Get-Content -LiteralPath $DataFile -Raw -Encoding UTF8
            if (-not [string]::IsNullOrWhiteSpace($rawNow)) {
              $currentData = $rawNow | ConvertFrom-Json
              $hasData = -not (Test-EmptyData $currentData)
            }
          }
          if ($hasData -and $ifMatch -ne $currentEtag) {
            Send-Json $ctx 409 @{
              ok = $false
              conflict = $true
              error = 'Data file was updated elsewhere. Reload and try again.'
              data = $currentData
              etag = $currentEtag
              path = $DataFile
            } $currentEtag
            continue
          }
          Backup-DataFile $DataFile
          $jsonOut = $toSave | ConvertTo-Json -Depth 100
          $tmp = "$DataFile.tmp"
          Set-Content -LiteralPath $tmp -Value $jsonOut -Encoding UTF8
          Move-Item -LiteralPath $tmp -Destination $DataFile -Force
          $newEtag = Get-FileEtag $DataFile
          Send-Json $ctx 200 @{ ok = $true; path = $DataFile; etag = $newEtag } $newEtag
          continue
        }
        Send-Json $ctx 405 @{ ok = $false; error = 'Method not allowed' }
        continue
      }

      # App pages
      if ($path -eq '/' -or $path -eq '' -or $path -eq '/index.html' -or $path -eq '/index.htm') {
        if (-not (Test-Path -LiteralPath $IndexFile)) {
          Send-Text $ctx 404 "<h1>index.html missing</h1><p>Wait for Dropbox sync.</p>" 'text/html; charset=utf-8'
          continue
        }
        $bytes = [IO.File]::ReadAllBytes($IndexFile)
        Send-Bytes $ctx 200 'text/html; charset=utf-8' $bytes
        continue
      }

      $rel = $path.TrimStart('/')
      $rel = $rel -replace '/', [IO.Path]::DirectorySeparatorChar
      $filePath = [IO.Path]::GetFullPath((Join-Path $Root $rel))
      if (-not $filePath.StartsWith($Root, [StringComparison]::OrdinalIgnoreCase)) {
        Send-Text $ctx 403 'Forbidden' 'text/plain'
        continue
      }
      if (-not (Test-Path -LiteralPath $filePath) -or (Get-Item -LiteralPath $filePath).PSIsContainer) {
        Send-Text $ctx 404 'Not found' 'text/plain'
        continue
      }
      $bytes = [IO.File]::ReadAllBytes($filePath)
      Send-Bytes $ctx 200 (Get-ContentType $filePath) $bytes
    } catch {
      try { Send-Json $ctx 500 @{ ok = $false; error = $_.Exception.Message } } catch {}
    }
  }
} finally {
  try { $listener.Stop() } catch {}
  try { $listener.Close() } catch {}
}
