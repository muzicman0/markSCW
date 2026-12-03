# Registers the markSCW probe's stand-in helper with Chrome, Edge, Brave, Chromium and Firefox on
# Windows (current user only, no admin needed). Run with -Uninstall to remove it again.
#   powershell -ExecutionPolicy Bypass -File install.ps1
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'

$name  = 'com.devscw.markscw_probe'
$extId = 'jhkcjndbipmlmollpnepfjeeompdbcai'
$ffId  = 'markscw-probe@devscw.com'
$dir   = $PSScriptRoot
$bat   = Join-Path $dir 'host_windows.bat'
$chromiumJson = Join-Path $dir 'manifest-chromium.json'
$firefoxJson  = Join-Path $dir 'manifest-firefox.json'

$chromiumKeys = @(
  'HKCU:\Software\Google\Chrome\NativeMessagingHosts',
  'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts',
  'HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts',
  'HKCU:\Software\Chromium\NativeMessagingHosts'
)
$firefoxKey = 'HKCU:\Software\Mozilla\NativeMessagingHosts'

if ($Uninstall) {
  foreach ($k in $chromiumKeys + $firefoxKey) {
    $p = "$k\$name"
    if (Test-Path $p) { Remove-Item $p -Force; Write-Host "removed  $p" }
  }
  Remove-Item $chromiumJson, $firefoxJson -ErrorAction SilentlyContinue
  Write-Host 'Done (uninstall).'
  exit 0
}

[ordered]@{
  name = $name; description = 'markSCW probe helper'; path = $bat; type = 'stdio'
  allowed_origins = @("chrome-extension://$extId/")
} | ConvertTo-Json | Set-Content -Encoding ASCII $chromiumJson

[ordered]@{
  name = $name; description = 'markSCW probe helper'; path = $bat; type = 'stdio'
  allowed_extensions = @($ffId)
} | ConvertTo-Json | Set-Content -Encoding ASCII $firefoxJson

foreach ($k in $chromiumKeys) {
  $p = "$k\$name"
  New-Item -Path $p -Force | Out-Null
  Set-Item -Path $p -Value $chromiumJson
  Write-Host "added    $p"
}
$p = "$firefoxKey\$name"
New-Item -Path $p -Force | Out-Null
Set-Item -Path $p -Value $firefoxJson
Write-Host "added    $p"

Write-Host 'Done (install). Python 3 must be installed (python.org installer recommended).'
