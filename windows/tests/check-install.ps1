#Requires -Version 7.4
# Use an isolated, temporary app directory. No calendar window or test account.
param(
    [Parameter(Mandatory)][string]$Bundle,
    [switch]$GitHub,
    [switch]$Installation
)
$ErrorActionPreference = 'Stop'
$Bundle = (Resolve-Path -LiteralPath $Bundle).Path
$src = Split-Path -Parent $PSScriptRoot
$root = Split-Path -Parent $src
$work = Join-Path $root '.local/windows'
$qa = Join-Path $work ('install-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $qa | Out-Null
$probe = Join-Path $qa 'Probe.exe'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $compiler /nologo /codepage:65001 /utf8output /target:exe /platform:x64 /warnaserror+ "/out:$probe" "/resource:$src\update-public.txt,update-public.txt" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Core.dll "$PSScriptRoot\UpdateProbe.cs" "$src\DesktopUpdates.cs" "$src\UpdateStore.cs"
if ($LASTEXITCODE) { throw 'Test build failed.' }
& $probe local $Bundle
if ($LASTEXITCODE) { throw 'Local update checks failed.' }
if ($GitHub) {
    & $probe github $Bundle
    if ($LASTEXITCODE) { throw 'Update channel check failed.' }
}
if (!$Installation) { return }

$registry = 'HKCU:\Software\ParallelOpen\Desktop'
$uninstall = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ParallelOpen.Windows_is1'
$defaultDir = Join-Path $env:LOCALAPPDATA 'Programs\ParallelOpen'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Parallel Open.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Parallel Open.lnk'
foreach ($p in $registry,$uninstall,$defaultDir,$menu,$desktop) {
    if (Test-Path -LiteralPath $p) { throw 'Cannot run installer QA over an existing installation or shortcut.' }
}
$setup = Join-Path $Bundle 'Parallel-Setup-x64.exe'
$version = (Get-Content -LiteralPath (Join-Path $Bundle 'Parallel.update'))[1]
$art = Join-Path $work "installer-$version"
$iscc = Join-Path $work 'tools.innosetup.7.1.1/tools/ISCC.exe'
$dir = Join-Path $qa 'Separate test install'
$app = Join-Path $dir 'Parallel.exe'
$seed = Join-Path $qa 'Parallel-Setup-x64.exe'
$unins = Join-Path $dir 'unins000.exe'
& $iscc /Q "/O$qa" "/DProductBuild=0.9.0" "/DAppBinary=$probe" "/DArtwork=$art" "$src\Parallel.iss"
if ($LASTEXITCODE) { throw 'Test seed installer build failed.' }
$quiet = @('/CURRENTUSER','/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-','/NOICONS',
           '/NOCLOSEAPPLICATIONS','/NORESTARTAPPLICATIONS',('/DIR="'+$dir+'"'))
function Invoke-InstallerTestProcess([string]$File,[string[]]$Parameters) {
    $runner = Start-Process -FilePath $File -WindowStyle Hidden -ArgumentList $Parameters -PassThru
    if (!$runner.WaitForExit(60000)) { throw 'Installer test exceeded 60 seconds.' }
    return $runner.ExitCode
}
function Assert-TestInstall([string]$Expected) {
    if ((Get-ItemPropertyValue -LiteralPath $registry -Name Executable) -ne $app -or
        (Get-ItemPropertyValue -LiteralPath $uninstall -Name DisplayVersion) -ne $Expected -or
        (Get-Item -LiteralPath $app).VersionInfo.FileVersion -ne "$Expected.0") { throw "Unexpected version or directory ($Expected)." }
    if ((Test-Path -LiteralPath $menu) -or (Test-Path -LiteralPath $desktop)) { throw 'A shortcut was unexpectedly created.' }
}
function Remove-TestInstallation {
    if ((Test-Path -LiteralPath $unins) -and
        ((Get-ItemPropertyValue -LiteralPath $registry -Name Executable) -eq $app) -and
        ((Resolve-Path -LiteralPath $unins).Path -eq $unins) -and
        ($dir.StartsWith($qa + '\'))) {
        if ((Invoke-InstallerTestProcess $unins @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART')) -ne 0) {
            throw 'Uninstall failed.'
        }
        for ($i=0; $i -lt 60 -and (Test-Path -LiteralPath $unins); $i++) { Start-Sleep -Milliseconds 200 }
    }
    if ((Test-Path -LiteralPath $app) -or (Test-Path -LiteralPath $registry) -or (Test-Path -LiteralPath $uninstall)) {
        throw 'Incomplete uninstall.'
    }
}
try {
    if ((Invoke-InstallerTestProcess $seed ($quiet + ('/LOG="'+$qa+'\seed.log"'))) -ne 0) { throw 'Test seed install failed.' }
    Assert-TestInstall '0.9.0'
    Write-Host 'Installed the isolated test build without starting a calendar or creating icons.'
    New-Item -ItemType File -Path "$dir\.test-install" | Out-Null
    $mode = if ($GitHub) { 'apply-github' } else { 'apply' }
    if ((Invoke-InstallerTestProcess $app @($mode,('"'+$Bundle+'"'))) -ne 0) { throw 'Update trigger failed.' }
    for ($i=0; $i -lt 180; $i++) {
        if ((Get-ItemPropertyValue -LiteralPath $uninstall -Name DisplayVersion -ErrorAction SilentlyContinue) -eq $version) { break }
        Start-Sleep -Milliseconds 250
    }
    Start-Sleep -Seconds 2
    Assert-TestInstall $version
    $reference = Join-Path $work "Parallel-$version-windows-x64.exe"
    if ((Get-FileHash -LiteralPath $reference).Hash -ne (Get-FileHash -LiteralPath $app).Hash) { throw 'Installed file differs.' }
    if ((Invoke-InstallerTestProcess $seed ($quiet + ('/LOG="'+$qa+'\downgrade.log"'))) -eq 0) { throw 'Downgrade allowed.' }
    Assert-TestInstall $version
    Write-Host "Exit-time update to $version and refusal to downgrade OK."
    Remove-TestInstallation
    if (!(Test-Path -LiteralPath "$dir\.test-install")) { throw 'Unexpected user file deletion.' }
    if ((Invoke-InstallerTestProcess $setup ($quiet + ('/LOG="'+$qa+'\install.log"'))) -ne 0) { throw 'Clean install failed.' }
    Assert-TestInstall $version
    if ((Get-ItemPropertyValue -LiteralPath $registry -Name Automatic) -ne 0) { throw 'Automatic checks require opt-in.' }
    Set-ItemProperty -LiteralPath $registry -Name Automatic -Value 1
    if ((Invoke-InstallerTestProcess $setup ($quiet + ('/LOG="'+$qa+'\repair.log"'))) -ne 0) { throw 'Repair failed.' }
    Assert-TestInstall $version
    if ((Get-ItemPropertyValue -LiteralPath $registry -Name Automatic) -ne 1) { throw 'Repair reset opt-in.' }
    Write-Host 'Fresh installation, per-user registration, automatic checks off by default and opt-in across repair OK.'
}
finally { Remove-TestInstallation }
Write-Host 'Uninstall removed managed files and registry values. Unmanaged test file preserved.'
