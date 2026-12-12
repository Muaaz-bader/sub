# Installs, updates or repairs the Sub Chrome extension for the current Windows user.
#
# Setup runs this from the extracted ZIP and installs from the Sub.zip next to it.
# The Update now button in Sub opens sub-update:run, which runs the copy kept in %LOCALAPPDATA%\Sub.
# That copy only downloads the newest Setup and hands over to it, so every update also renews the updater.
# If anything ever breaks, downloading Setup again and opening it repairs everything.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$repo = '__REPO__'
$base = if ($env:SUB_TEST_BASE) { $env:SUB_TEST_BASE } else { Join-Path $env:LOCALAPPDATA 'Sub' }
$setupUrl = if ($env:SUB_TEST_URL) { $env:SUB_TEST_URL } else { "https://github.com/$repo/releases/latest/download/Sub-Setup.zip" }
$key = if ($env:SUB_TEST_KEY) { $env:SUB_TEST_KEY } else { 'HKCU:\Software\Classes\sub-update' }
$desktop = if ($env:SUB_TEST) { $env:SUB_TEST } else { [Environment]::GetFolderPath('Desktop') }
$target = Join-Path $base 'extension'
$updating = $PSScriptRoot -eq $base
$temp = Join-Path $env:TEMP ('sub-' + [guid]::NewGuid().ToString('N'))

function Write-Note($text) {
  Write-Host $text
  try {
    New-Item -ItemType Directory -Force $base | Out-Null
    $log = Join-Path $base 'setup-log.txt'
    if ((Test-Path $log) -and (Get-Item $log).Length -gt 200KB) { Remove-Item $log -Force }
    Add-Content $log ((Get-Date -Format 's') + '  ' + $text)
  } catch { }
}
function Show-Message($text) {
  if ($env:SUB_TEST) { Write-Host $text; return }
  Add-Type -AssemblyName System.Windows.Forms
  [void][System.Windows.Forms.MessageBox]::Show($text, 'Sub')
}

# A second click on Update now while one runs does nothing.
$lock = New-Object Threading.Mutex($false, 'Local\SubSetup')
try { $mine = $lock.WaitOne(0) } catch [Threading.AbandonedMutexException] { $mine = $true }
if (-not $mine) { Write-Host 'Sub is already being updated.'; exit 0 }

$code = 0
try {
  New-Item -ItemType Directory -Force $temp | Out-Null

  if ($updating) {
    Write-Note 'Update started.'
    Write-Host 'Downloading Sub...'
    $zip = Join-Path $temp 'Sub-Setup.zip'
    for ($try = 1; ; $try++) {
      try {
        if ($setupUrl -match '^https?:') { Invoke-WebRequest -UseBasicParsing $setupUrl -OutFile $zip } else { Copy-Item -LiteralPath $setupUrl $zip }
        break
      } catch {
        if ($try -ge 3) { throw }
        Write-Note "Download failed ($($_.Exception.Message)), trying again."
        Start-Sleep -Seconds (5 * $try)
      }
    }
    Expand-Archive $zip (Join-Path $temp 'setup')
    $next = Join-Path $temp 'setup\Sub\install.ps1'
    if (-not (Test-Path -LiteralPath $next)) { throw 'The download is damaged.' }
    $lock.ReleaseMutex(); $mine = $false
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $next
    $code = $LASTEXITCODE
    exit $code
  }

  $first = -not (Test-Path (Join-Path $target 'manifest.json'))
  $zip = Join-Path $temp 'Sub.zip'
  $local = Join-Path $PSScriptRoot 'Sub.zip'
  if (Test-Path -LiteralPath $local) { Copy-Item -LiteralPath $local $zip }
  else { Write-Host 'Downloading Sub...'; Invoke-WebRequest -UseBasicParsing "https://github.com/$repo/releases/latest/download/Sub.zip" -OutFile $zip }
  $new = Join-Path $temp 'files'
  Expand-Archive $zip $new
  $version = (Get-Content (Join-Path $new 'manifest.json') -Raw | ConvertFrom-Json).version
  if (-not $version) { throw 'The download is damaged.' }

  # The manifest goes last: Sub restarts itself when it sees the new version.
  New-Item -ItemType Directory -Force $target | Out-Null
  Get-ChildItem $new | Where-Object { $_.Name -ne 'manifest.json' } | Copy-Item -Destination $target -Recurse -Force
  Copy-Item (Join-Path $new 'manifest.json') $target -Force

  # The updater: this file and its starter, next to Sub.
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'install.ps1') (Join-Path $base 'install.ps1') -Force
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Setup.bat') (Join-Path $base 'update.bat') -Force

  # The Update now button opens sub-update:run. Windows starts the updater and passes nothing to it.
  New-Item -Force "$key\shell\open\command" | Out-Null
  Set-ItemProperty $key '(default)' 'URL:Update Sub'
  Set-ItemProperty $key 'URL Protocol' ''
  Set-ItemProperty "$key\shell\open" 'FriendlyAppName' 'Update Sub'
  Set-ItemProperty "$key\shell\open\command" '(default)' ('"' + $env:SystemRoot + '\System32\cmd.exe" /c "' + (Join-Path $base 'update.bat') + '"')

  # Versions before 1.4.0 updated with a desktop shortcut. Sub updates from its own screen now.
  Remove-Item -LiteralPath (Join-Path $desktop 'Update Sub.lnk'), (Join-Path $base 'Update Sub.bat') -Force -ErrorAction SilentlyContinue

  Write-Note "Sub $version installed."
  if ($first) {
    $text = @"
Sub is ready. Add it to Chrome now:

1.  In Chrome's address bar, type  chrome://extensions  and press Enter.

2.  Turn on Developer mode (top right).

3.  Click Load unpacked (top left).

4.  In the window that opens, click the address box at the top, press Ctrl+V, then Enter. Click Select Folder.

5.  Click the puzzle icon at the top right of Chrome, then the pin next to Sub. Click the Sub icon to open it.

Keep this message open until you finish.

(To use Sub in another Chrome profile, do the same steps there.)
"@
    if (-not $env:SUB_TEST) { Set-Clipboard $target; Start-Process chrome.exe -ErrorAction SilentlyContinue }
  } else {
    $text = "Sub is now version $version.`n`nIt restarts by itself within a minute. If a job is running, it waits for that to finish."
  }
  Show-Message $text
} catch {
  $code = 1
  Write-Note "FAILED: $($_.Exception.Message)"
  Write-Host ''
  Write-Host 'Sub could not be installed. Check your internet connection and try again.'
  Show-Message "Sub could not be installed.`n`n$($_.Exception.Message)`n`nCheck your internet connection and click Update now again. If it still does not work, open Help in Sub and download Setup."
} finally {
  if ($mine) { $lock.ReleaseMutex() }
  Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue
}
exit $code
