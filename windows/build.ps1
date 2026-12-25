#Requires -Version 7.4
param([switch]$Preview, [switch]$ConnectionTest)
# Build a windowed x64 binary with the Microsoft .NET Framework compiler.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$work = Join-Path $root '.local/windows'
$version = '1.0.4402.50'
$expected = 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B'
$pkg = Join-Path $work "webview2-$version.nupkg"
$build = Join-Path $work "build-$version"
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw 'The .NET Framework x64 compiler is required.' }
New-Item -ItemType Directory -Path $build -Force | Out-Null
if (!(Test-Path -LiteralPath $pkg)) {
    $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
    Invoke-WebRequest -Uri $url -OutFile "$build/sdk.nupkg" -TimeoutSec 90 -MaximumRetryCount 2
    if ((Get-FileHash -LiteralPath "$build/sdk.nupkg").Hash -ne $expected) { throw 'WebView2 package hash mismatch.' }
    Move-Item -LiteralPath "$build/sdk.nupkg" -Destination $pkg
}
if ((Get-FileHash -LiteralPath $pkg).Hash -ne $expected) { throw 'Invalid WebView2 package in the local build cache.' }
$sdk = Join-Path $build 'sdk'
$zip = [IO.Compression.ZipFile]::OpenRead($pkg)
try {
    foreach ($name in @('lib/net462/Microsoft.Web.WebView2.Core.dll',
            'lib/net462/Microsoft.Web.WebView2.WinForms.dll',
            'runtimes/win-x64/native/WebView2Loader.dll', 'LICENSE.txt', 'NOTICE.txt')) {
        $path = Join-Path $sdk $name
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $path) | Out-Null
        [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($name), $path, $true)
    }
} finally {
    $zip.Dispose()
}
$lib = Join-Path $sdk 'lib/net462'
$ico = Join-Path $build 'Parallel.ico'
node "$PSScriptRoot/icon.cjs" "$root/public/favicon.svg" $ico
if ($LASTEXITCODE -ne 0) { throw 'Run npm ci at the repository root before building.' }
$release = [regex]::Match((Get-Content "$PSScriptRoot/Program.cs" -Raw), 'AssemblyInformationalVersion\("([0-9.]+)"\)').Groups[1].Value
if (!$release -or !(Select-String -LiteralPath "$PSScriptRoot/app.manifest" -Pattern ('version="' + $release + '.0"') -SimpleMatch)) {
    throw 'The Windows application version and manifest must match.'
}
# Always build the local web client from the checked-out source.
Push-Location $root
try {
    npm run build
    if ($LASTEXITCODE) { throw 'Calendar build failed.' }
} finally { Pop-Location }
$exe = Join-Path $build "Parallel-$release-windows-x64.exe"
$options = @(
    '/nologo', '/utf8output', '/target:winexe', '/platform:x64', '/codepage:65001', '/optimize+', '/warnaserror+',
    '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', '/reference:System.Core.dll',
    '/reference:System.Web.Extensions.dll',
    "/resource:$PSScriptRoot\Frame.css,Frame.css",
    "/resource:$PSScriptRoot\update-public.txt,update-public.txt",
    "/win32manifest:$PSScriptRoot\app.manifest", "/win32icon:$ico", "/out:$exe",
    "/resource:$sdk\runtimes\win-x64\native\WebView2Loader.dll,WebView2Loader.dll",
    "/resource:$sdk\LICENSE.txt,WebView2-LICENSE.txt", "/resource:$sdk\NOTICE.txt,WebView2-NOTICE.txt"
)
foreach ($name in @('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll')) {
    $options += @("/reference:$lib\$name", "/resource:$lib\$name,$name")
}
$files = @('index.html','app.webmanifest','favicon.svg','apple-touch-icon.png','icon-512.png')
$files += @(Get-ChildItem -LiteralPath "$root/dist/assets" -File | ForEach-Object { "assets/$($_.Name)" })
foreach ($file in $files) {
    $options += "/resource:$root/dist/$file,web/$file"
}
$options += @("$PSScriptRoot\ServerConnection.cs", "$PSScriptRoot\EmbeddedSite.cs", "/resource:$root\LICENSE,LICENSE", "/resource:$root\THIRD_PARTY_NOTICES.md,THIRD_PARTY_NOTICES.md")
$diagnostics = if ($ConnectionTest) { "$PSScriptRoot\tests\ConnectionTest.cs" } else { "$PSScriptRoot\Diagnostics.cs" }
if ($Preview) { $options += @('/define:FRAME_PREVIEW', "$PSScriptRoot\tests\Preview.cs") }
$options += @("$PSScriptRoot\UpdateStore.cs", "$PSScriptRoot\DesktopUpdates.cs", "$PSScriptRoot\Tray.cs", "$PSScriptRoot\TimerDrawer.cs")
& $compiler @options "$PSScriptRoot\Program.cs" "$PSScriptRoot\CalendarWindow.cs" "$PSScriptRoot\Frame.cs" $diagnostics
if ($LASTEXITCODE -ne 0) { throw 'Compilation failed.' }
$target = if ($ConnectionTest) { Join-Path $work 'Parallel-connection-test.exe' } elseif ($Preview) { Join-Path $work 'Parallel-preview.exe' } else { Join-Path $work "Parallel-$release-windows-x64.exe" }
Copy-Item -LiteralPath $exe -Destination $target -Force
Get-FileHash -LiteralPath $target | Format-List Path,Hash
