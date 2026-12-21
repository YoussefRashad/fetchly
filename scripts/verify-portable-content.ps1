# Compare selected members of the Windows Portable package without running its contents.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Outer,
  [Parameter(Mandatory)][string]$Unpacked,
  [Parameter(Mandatory)][string]$SevenZip
)
$ErrorActionPreference = 'Stop'
$extractor = (Get-Command -Name $SevenZip -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source

function Read-FetchlyArchiveEntry([string]$Archive, [string]$Member, [System.IO.Stream]$OutputStream) {
  $info = [System.Diagnostics.ProcessStartInfo]::new()
  $info.FileName = $extractor
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardInput = $true
  $info.RedirectStandardOutput = $true
  foreach ($value in @('e', '-so', '-spd', (Get-Item -LiteralPath $Archive).FullName, $Member)) {
    $info.ArgumentList.Add($value)
  }
  $child = [System.Diagnostics.Process]::Start($info)
  try {
    $child.StandardInput.Close()
    $stream = $child.StandardOutput.BaseStream
    $buffer = [byte[]]::new(131072)
    $bytes = 0L
    while (($n = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) {
      $bytes += $n
      if ($bytes -gt 512MB) { throw "Release blocked. Oversized member $Member." }
      $OutputStream.Write($buffer, 0, $n)
    }
    $child.WaitForExit()
    if ($child.ExitCode -ne 0 -or !$bytes) { throw "Release blocked. Cannot extract $Member." }
  } finally {
    if (!$child.HasExited) { $child.Kill() }
    $child.Dispose()
  }
}

# NSIS stores the x64 payload as a nested 7z archive. Choose the temporary name ourselves.
$temp = Join-Path ([System.IO.Path]::GetTempPath()) ("fetchly-" + [guid]::NewGuid().ToString('N') + '.7z')
$file = [System.IO.File]::Open($temp, 'CreateNew', 'ReadWrite', 'None')
try {
  Read-FetchlyArchiveEntry $Outer '$PLUGINSDIR\app-64.7z' $file
  # 7-Zip needs a read-only handle to coexist with its reader. Check the bytes across the reopen.
  $file.Position = 0
  $before = (Get-FileHash -InputStream $file -Algorithm SHA256).Hash
  $file.Dispose()
  $file = [System.IO.File]::Open($temp, 'Open', 'Read', 'Read')
  if ((Get-FileHash -InputStream $file -Algorithm SHA256).Hash -ne $before) {
    throw 'Release blocked. The temporary archive changed.'
  }
  foreach ($member in @('Fetchly.exe', 'resources\app.asar', 'resources\NOTICES.txt')) {
    $expected = (Get-FileHash -LiteralPath (Join-Path $Unpacked $member) -Algorithm SHA256).Hash
    $hash = [System.Security.Cryptography.SHA256]::Create()
    $sink = [System.Security.Cryptography.CryptoStream]::new([System.IO.Stream]::Null, $hash, 'Write')
    try {
      Read-FetchlyArchiveEntry $temp $member $sink
      $sink.FlushFinalBlock()
      if ([Convert]::ToHexString($hash.Hash) -ne $expected) {
        throw "Release blocked. Mismatched embedded member $member."
      }
    } finally {
      $sink.Dispose()
      $hash.Dispose()
    }
  }
} finally {
  $file.Dispose()
  Remove-Item -LiteralPath $temp
}
