#Requires -Version 7.4
[CmdletBinding()]
param([switch]$SignUpdate)
$ErrorActionPreference = 'Stop'
$work = Join-Path (Split-Path -Parent $PSScriptRoot) '.local/windows'
$release = [regex]::Match((Get-Content "$PSScriptRoot/Program.cs" -Raw), 'AssemblyInformationalVersion\("([0-9.]+)"\)').Groups[1].Value
$out = Join-Path $work "installer-$release"
$version = '7.1.1'
$pkg = Join-Path $work "tools.innosetup.$version.nupkg"
$toolRoot = Join-Path $work "tools.innosetup.$version"
$compiler = Join-Path $toolRoot 'tools/ISCC.exe'
$expected = '116CC1548C861F2F9BB9AEF9B3017ED834E49804B6435853A8B6BA2E8F76BA67'
New-Item -ItemType Directory -Path $out -Force | Out-Null
if (!(Test-Path -LiteralPath $pkg)) {
    Invoke-WebRequest -Uri "https://api.nuget.org/v3-flatcontainer/tools.innosetup/$version/tools.innosetup.$version.nupkg" -OutFile $pkg -TimeoutSec 90
}
if ((Get-FileHash -LiteralPath $pkg).Hash -ne $expected) { throw 'Compiler package hash mismatch.' }
[IO.Compression.ZipFile]::ExtractToDirectory($pkg, $toolRoot, $true)
$signature = Get-AuthenticodeSignature -LiteralPath $compiler
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'CN=Pyrsys B.V.') {
    throw 'Inno Setup compiler signature invalid.'
}

& "$PSScriptRoot/build.ps1"
$binary = Get-Item -LiteralPath (Join-Path $work "Parallel-$release-windows-x64.exe")
if ($binary.VersionInfo.ProductVersion -cne $release) { throw 'Build version mismatch.' }
node "$PSScriptRoot/icon.cjs" "$PSScriptRoot/../public/favicon.svg" "$out/Parallel.ico" "$out/header.png"
if ($LASTEXITCODE) { throw 'Icon export failed.' }
& $compiler /Qp "/O$out" "/DProductBuild=$release" "/DAppBinary=$($binary.FullName)" "/DArtwork=$out" "$PSScriptRoot/Parallel.iss"
if ($LASTEXITCODE) { throw 'Installer compilation failed.' }
$setup = Join-Path $out 'Parallel-Setup-x64.exe'
if ($SignUpdate) { & "$PSScriptRoot/sign-update.ps1" -Setup $setup }
else { Get-FileHash -LiteralPath $setup | Format-List Path,Hash }
