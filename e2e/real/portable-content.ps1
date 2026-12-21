# Offline fixture for scripts/verify-portable-content.ps1. No signing or application launch.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$SevenZip)
$ErrorActionPreference = 'Stop'
$tool = (Get-Command -Name $SevenZip -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$verify = Join-Path $PSScriptRoot '../../scripts/verify-portable-content.ps1'
$root = Join-Path ([System.IO.Path]::GetTempPath()) ('fetchly-test-' + [guid]::NewGuid().ToString('N'))
$payload = '$PLUGINSDIR\app-64.7z'
$members = @('Fetchly.exe', 'resources\app.asar', 'resources\NOTICES.txt')
New-Item -ItemType Directory -Path $root | Out-Null
Push-Location -LiteralPath $root
try {
  New-Item -ItemType Directory -Path 'resources', '$PLUGINSDIR' | Out-Null
  foreach ($name in $members) { Set-Content -LiteralPath $name -Value 'fixture' -Encoding ascii }
  & $tool a -t7z -mx=0 -bd $payload @members | Out-Null
  if ($LASTEXITCODE) { throw 'Could not build the nested fixture.' }
  & $tool a -t7z -mx=0 -bd 'wrapper.7z' $payload | Out-Null
  if ($LASTEXITCODE) { throw 'Could not build the wrapper fixture.' }
  $options = @{ Outer = (Join-Path $root 'wrapper.7z'); Unpacked = $root; SevenZip = $tool }
  & $verify @options
  foreach ($name in $members) {
    Set-Content -LiteralPath $name -Value 'other' -Encoding ascii
    try {
      & $verify @options
      throw "Mismatch accepted for $name."
    } catch {
      if ($_.Exception.Message -cne "Release blocked. Mismatched embedded member $name.") { throw }
    }
    Set-Content -LiteralPath $name -Value 'fixture' -Encoding ascii
  }
  $options.Outer = Join-Path $root $payload
  try {
    & $verify @options
    throw 'Unexpected archive layout accepted.'
  } catch {
    if ($_.Exception.Message -cne "Release blocked. Cannot extract $payload.") { throw }
  }
  Write-Output 'PASS portable payload comparison, three mismatches and missing nested payload'
} finally {
  Pop-Location
  foreach ($name in $members + @('wrapper.7z', $payload)) {
    $file = Join-Path $root $name
    if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file }
  }
  foreach ($name in @('resources', '$PLUGINSDIR')) {
    $dir = Join-Path $root $name
    if (Test-Path -LiteralPath $dir -PathType Container) { [System.IO.Directory]::Delete($dir, $false) }
  }
  [System.IO.Directory]::Delete($root, $false)
}
