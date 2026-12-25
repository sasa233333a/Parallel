#Requires -Version 7.4
# Runs only a throwaway calendar and a marker executable. Doesn't require a real installation.
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $PSScriptRoot
$root = Join-Path (Split-Path -Parent $src) '.local/windows'
$test = 'ParallelQA' + [guid]::NewGuid().ToString('N')
$qa = Join-Path $root $test
$app = Join-Path $qa 'Test Install'
$registry = "HKCU:\Software\$test"
$art = Join-Path $root ('installer-' + (Get-Content (Join-Path $src '../package.json') -Raw | ConvertFrom-Json).version)
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$iscc = Join-Path $root 'tools.innosetup.7.1.1/tools/ISCC.exe'
if ((Test-Path -LiteralPath $registry) -or (Test-Path -LiteralPath $qa)) { throw 'Test name in use.' }
New-Item -ItemType Directory -Path $app | Out-Null
$original = Get-Content -Raw "$src\Parallel.iss"
$source = $original.Replace('ParallelOpen.Windows', $test).Replace('Software\ParallelOpen\Desktop', "Software\$test").Replace('{localappdata}\Programs\ParallelOpen',$app)
$source = $source.Replace('[Setup]',"[Setup]`nUninstallable=no").Replace('Result := ExpandConstant(''{param:PARENT|}'') = '''';', 'Result := False;')
if ($source.Contains('Software\ParallelOpen\Desktop') -or $source.Contains('ParallelOpen.Windows') -or
    !$source.Contains("DefaultDirName=$app") -or !$source.Contains("AppId=$test") -or
    !$source.Contains("RegistryPath `"Software\$test`"")) { throw 'Unisolated installer' }
$source | Set-Content "$qa\Restart.iss" -Encoding utf8BOM
$updates = (Get-Content -Raw "$src\DesktopUpdates.cs").Replace('Software\ParallelOpen\Desktop', "Software\$test").Replace('UpdateStore.Download', 'Program.Fetch')
if (!$updates.Contains("HKEY_CURRENT_USER\Software\$test") -or !$updates.Contains('Program.Fetch')) { throw 'Unisolated client' }
$updates | Set-Content "$qa\DesktopUpdates.cs"
@'
using System;
using System.IO;
using System.Windows.Forms;
using System.Reflection;
[assembly: AssemblyVersion("1.0.0.0")]
namespace DualLog {
    internal sealed partial class CalendarWindow : Form {
        private bool done = true;
        internal CalendarWindow() { updates = null; }
    }
    internal static class Program {
        internal static byte[] Read(string name) { return File.ReadAllBytes(name); }
        internal static byte[] Fetch(string url, int limit) {
            return File.ReadAllBytes(Path.Combine("..",url.EndsWith(".update") ? "Parallel.update" : UpdateRelease.FileName));
        }
        static int Main(string[] args) {
            if (!DesktopUpdates.Installed) return 1;
            var updates = new DesktopUpdates();
            if (updates.PrepareRestart("1.0.1") == null) return 2;
            updates.CheckNow().GetAwaiter().GetResult();
            if (updates.Ready != "1.0.1" || updates.PrepareRestart("1.0.2") == null) return 3;
            if (args[0] == "corrupt") {
                File.WriteAllBytes(Path.Combine("Updates",UpdateRelease.FileName),new byte[] {1});
                return updates.PrepareRestart("1.0.1") != null && updates.Ready == null ? 0 : 4;
            }
            if (updates.PrepareRestart("1.0.1") != null || updates.PrepareRestart("1.0.1") == null) return 5;
            if (args[0] == "exit") updates.CancelRestart();
            updates.OnExit();
            return 0;
        }
    }
}
'@ | Set-Content "$qa\Probe.cs"
@'
using System.IO;
using System.Reflection;
[assembly: AssemblyFileVersion("1.0.1.0")]
class Marker { static void Main() { File.AppendAllText(Path.Combine(System.AppDomain.CurrentDomain.BaseDirectory,"opened.txt"),"x"); } }
'@ | Set-Content "$qa\Marker.cs"
& $compiler /nologo /utf8output /codepage:65001 /target:winexe /platform:x64 "/out:$qa\Marker.exe" "$qa\Marker.cs"
if ($LASTEXITCODE) {throw 'Marker compilation'}
& $compiler /nologo /utf8output /codepage:65001 /target:exe /platform:x64 "/out:$qa\Probe.exe" /reference:System.Windows.Forms.dll /reference:System.Core.dll "$qa\Probe.cs" "$qa\DesktopUpdates.cs" "$src\UpdateStore.cs"
if ($LASTEXITCODE) {throw 'Probe compilation'}
& $iscc /Q "/O$qa" '/DProductBuild=1.0.1' "/DAppBinary=$qa\Marker.exe" "/DArtwork=$art" "$qa\Restart.iss"
if ($LASTEXITCODE) {throw 'Installer compilation'}
$file = Get-Item "$qa\Parallel-Setup-x64.exe"
$hash = (Get-FileHash -LiteralPath $file.FullName).Hash.ToLowerInvariant()
$payload = "Parallel-Setup-x64.exe`n1.0.1`n$($file.Length)`n$hash`n"
$rsa = [Security.Cryptography.RSA]::Create(3072)
try {
    $signature = $rsa.SignData([Text.Encoding]::UTF8.GetBytes($payload), 'SHA256', [Security.Cryptography.RSASignaturePadding]::Pkcs1)
    [IO.File]::WriteAllText("$qa\Parallel.update",$payload+[Convert]::ToBase64String($signature)+"`n")
    [IO.File]::WriteAllText("$app\update-public.txt",[Convert]::ToBase64String($rsa.ExportParameters($false).Modulus))
} finally { $rsa.Dispose() }
New-Item -Path $registry | Out-Null
try {
    New-ItemProperty -LiteralPath $registry -Name Executable -Value "$app\Parallel.exe" | Out-Null
    foreach($mode in 'corrupt','exit','restart') {
        Copy-Item -LiteralPath "$qa\Probe.exe" -Destination "$app\Parallel.exe" -Force
        $process = Start-Process -FilePath "$app\Parallel.exe" -WorkingDirectory $app -ArgumentList $mode -WindowStyle Hidden -Wait -PassThru
        if ($process.ExitCode) {throw "Test $mode failed code $($process.ExitCode)"}
        if ($mode -eq 'corrupt') {
            if ((Get-FileHash -LiteralPath "$app\Parallel.exe").Hash -ne (Get-FileHash -LiteralPath "$qa\Probe.exe").Hash) {throw 'Corrupt update installed'}
        } elseif ((Get-FileHash -LiteralPath "$app\Parallel.exe").Hash -ne (Get-FileHash -LiteralPath "$qa\Marker.exe").Hash) {throw 'Update failed'}
        if ($mode -eq 'restart') {
            if ((Get-Content -Raw "$app\opened.txt") -cne 'x') {throw 'Expected exactly one restart'}
        } elseif (Test-Path -LiteralPath "$app\opened.txt") {throw 'Unexpected restart'}
        Write-Host "Isolated installer $mode OK"
    }
} finally {
    if ($registry -ceq "HKCU:\Software\$test" -and $test -cmatch '^ParallelQA[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $registry -Force
    }
}
