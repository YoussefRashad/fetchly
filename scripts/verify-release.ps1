# Local artifact gate. This script neither signs nor publishes.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Publisher,
  [string]$Directory = 'dist',
  [string]$SevenZip = '7z.exe'
)
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($Publisher)) { throw 'Expected publisher subject is required.' }
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../package.json') -Raw | ConvertFrom-Json
$version = $manifest.version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Unsupported version.' }
$asset = "Fetchly-$version-portable-x64.exe"
$outer = Join-Path $Directory $asset
$inner = Join-Path $Directory 'win-unpacked/Fetchly.exe'
& (Join-Path $PSScriptRoot 'verify-portable-content.ps1') -Outer $outer -Unpacked (Join-Path $Directory 'win-unpacked') -SevenZip $SevenZip
foreach ($path in @($outer, $inner)) {
  $file = Get-Item -LiteralPath $path
  if ($file.Length -le 0 -or $file.Length -gt 512MB -or $file.VersionInfo.ProductVersion -notin @($version, "$version.0")) {
    throw 'Unexpected app version or executable size.'
  }
  $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
  if ($signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate -or
      $signature.SignerCertificate.Subject -cne $Publisher) {
    throw 'Release blocked. Both executables need valid, timestamped signatures from the expected publisher.'
  }
}
$hash = (Get-FileHash -LiteralPath $outer -Algorithm SHA256).Hash.ToLowerInvariant()
Write-Output "$hash  $asset"
