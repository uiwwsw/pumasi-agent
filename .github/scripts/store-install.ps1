# Only for the disposable GitHub-hosted Windows runner. Never sign the submission.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_ARCH -ne 'X64' -or
    $env:GITHUB_REPOSITORY -ne 'uiwwsw/pumasi-agent' -or $env:GITHUB_REF -ne 'refs/heads/main') {
  throw 'Expected hosted x64 QA runner'
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$files = @(Get-ChildItem "$env:RUNNER_TEMP\submission" -File -Filter '*.appx')
if ($files.Count -ne 1 -or $files[0].Name -cne "Pumasi-Agent-$version-store-x64.appx") { throw 'Wrong package' }
$file = $files[0].FullName
if ((Get-FileHash $file).Hash -ne $env:EXPECTED) { throw 'Wrong original hash' }
$identity = 'matthew87.PumasiAgent'
$publisher = 'CN=CCE285B3-1482-40CA-B640-53D132E74449'
$tools = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe' |
  Sort-Object FullName -Descending | Select-Object -First 1
if (!$tools) { throw 'Windows SDK missing' }
$copy = Join-Path $env:RUNNER_TEMP 'qa.appx'
Copy-Item -LiteralPath $file -Destination $copy
$unpacked = Join-Path $env:RUNNER_TEMP 'qa-files'
& (Join-Path $tools.DirectoryName 'makeappx.exe') unpack /p $copy /d $unpacked /o
if ($LASTEXITCODE) { throw 'Invalid APPX' }
[xml]$xml = Get-Content (Join-Path $unpacked 'AppxManifest.xml') -Raw
$id = $xml.Package.Identity
$app = $xml.Package.Applications.Application
if ($id.Name -cne $identity -or $id.Publisher -cne $publisher -or $id.Version -cne "$version.0" -or
    $id.ProcessorArchitecture -cne 'x64' -or $app.Id -cne 'AIPumasi' -or
    $app.Executable -ine 'app\Pumasi Agent.exe') { throw 'Unexpected manifest' }
if (Get-AppxPackage -Name $identity) { throw 'Expected a clean runner' }
$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $publisher -CertStoreLocation 'Cert:\CurrentUser\My' -KeyExportPolicy NonExportable -NotAfter (Get-Date).AddHours(2)
$thumb = $cert.Thumbprint
try {
  $public = Join-Path $env:RUNNER_TEMP 'qa.cer'
  Export-Certificate -Cert $cert -FilePath $public | Out-Null
  Import-Certificate -FilePath $public -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null
  & $tools.FullName sign /fd SHA256 /sha1 $thumb $copy
  if ($LASTEXITCODE) { throw 'Cannot sign test copy' }
  Add-AppxPackage -Path $copy
  $installed = Get-AppxPackage -Name $identity
  if (!$installed -or $installed.Publisher -cne $publisher -or $installed.Version.ToString() -cne "$version.0" -or
      $installed.Architecture.ToString() -ine 'x64') { throw 'Wrong installed package' }
  foreach ($part in @('app\Pumasi Agent.exe','app\resources\app.asar')) {
    if ((Get-FileHash (Join-Path $installed.InstallLocation $part)).Hash -ne (Get-FileHash (Join-Path $unpacked $part)).Hash) {
      throw 'Installed app differs from original'
    }
  }
  node scripts/package-smoke.mjs (Join-Path $installed.InstallLocation $app.Executable)
  if ($LASTEXITCODE -or (Get-FileHash $file).Hash -ne $env:EXPECTED) { throw 'Installed Store app check failed' }
} finally {
  Remove-Item "Cert:\LocalMachine\TrustedPeople\$thumb" -ErrorAction SilentlyContinue
  Remove-Item "Cert:\CurrentUser\My\$thumb" -DeleteKey
}
