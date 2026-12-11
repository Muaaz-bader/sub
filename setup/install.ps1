# Installs or updates the Sub Chrome extension for the current Windows user.
# The first run installs; later runs (the "Update Sub" desktop shortcut) update, as a backup to the Update button.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$url = 'https://github.com/__REPO__/releases/latest/download/Sub.zip'
# In Documents, because Chrome does not let Sub's Update button write to hidden folders.
$base = Join-Path $(if ($env:SUB_TEST) { $env:SUB_TEST } else { [Environment]::GetFolderPath('MyDocuments') }) 'Sub Chrome'
$target = Join-Path $base 'extension'
$first = -not (Test-Path (Join-Path $target 'manifest.json'))
$temp = Join-Path $env:TEMP ('sub-' + [guid]::NewGuid().ToString('N'))

try {
  New-Item -ItemType Directory -Force $temp, $target | Out-Null
  $zip = Join-Path $temp 'Sub.zip'
  $local = Join-Path $PSScriptRoot 'Sub.zip'
  if (Test-Path -LiteralPath $local) {
    Copy-Item -LiteralPath $local $zip
  } else {
    Write-Host 'Downloading Sub...'
    Invoke-WebRequest -UseBasicParsing $url -OutFile $zip
  }
  $new = Join-Path $temp 'files'
  Expand-Archive $zip $new
  $version = (Get-Content (Join-Path $new 'manifest.json') -Raw | ConvertFrom-Json).version
  if (-not $version) { throw 'The download is damaged.' }

  # The manifest goes last: Sub restarts itself when it sees the new version.
  Get-ChildItem $new | Where-Object { $_.Name -ne 'manifest.json' } | Copy-Item -Destination $target -Recurse -Force
  Copy-Item (Join-Path $new 'manifest.json') $target -Force

  # Keep the updater next to Sub, with a desktop shortcut.
  if ($PSScriptRoot -ne $base) {
    Copy-Item (Join-Path $PSScriptRoot 'install.ps1') $base -Force
    Copy-Item (Join-Path $PSScriptRoot 'Setup.bat') (Join-Path $base 'Update Sub.bat') -Force
  }
  $desktop = if ($env:SUB_TEST) { $env:SUB_TEST } else { [Environment]::GetFolderPath('Desktop') }
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $desktop 'Update Sub.lnk'))
  $link.TargetPath = Join-Path $base 'Update Sub.bat'
  $link.Save()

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
  } else {
    $text = "Sub is now version $version.`n`nIt restarts by itself within a minute. If a job is running, it waits for that to finish."
  }
  if ($env:SUB_TEST) { Write-Host $text; exit 0 }
  if ($first) { Set-Clipboard $target; Start-Process chrome.exe -ErrorAction SilentlyContinue }
  Add-Type -AssemblyName System.Windows.Forms
  [void][System.Windows.Forms.MessageBox]::Show($text, 'Sub')
} catch {
  Write-Host ''
  Write-Host 'Sub could not be installed. Check your internet connection and try again.'
  Write-Host $_.Exception.Message
  exit 1
} finally {
  Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue
}
