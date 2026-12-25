#Requires -Version 7.4
# Run -Initialize once on the release machine, then commit ONLY update-public.txt.
[CmdletBinding(DefaultParameterSetName='Sign')]
param(
    [Parameter(Mandatory, ParameterSetName='Initialize')][switch]$Initialize,
    [Parameter(Mandatory, ParameterSetName='Sign')][string]$Setup
)
$ErrorActionPreference = 'Stop'
$keyName = 'ParallelOpen.Windows.Updates.v1'
$pin = Join-Path $PSScriptRoot 'update-public.txt'
$provider = [Security.Cryptography.CngProvider]::MicrosoftSoftwareKeyStorageProvider
if ($Initialize) {
    if ((Test-Path -LiteralPath $pin) -or [Security.Cryptography.CngKey]::Exists($keyName, $provider)) {
        throw 'A key or pin already exists. Never replace a deployed update key in place.'
    }
    $params = [Security.Cryptography.CngKeyCreationParameters]::new()
    $params.Provider = $provider
    $params.KeyUsage = [Security.Cryptography.CngKeyUsages]::Signing
    $params.ExportPolicy = [Security.Cryptography.CngExportPolicies]::None
    $params.Parameters.Add([Security.Cryptography.CngProperty]::new('Length', [BitConverter]::GetBytes(3072), 0))
    $key = [Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::Rsa, $keyName, $params)
} else {
    $key = [Security.Cryptography.CngKey]::Open($keyName, $provider)
}
try {
    $rsa = [Security.Cryptography.RSACng]::new($key)
    $public = $rsa.ExportParameters($false)
    if ($rsa.KeySize -ne 3072 -or [Convert]::ToBase64String($public.Exponent) -ne 'AQAB') { throw 'Unexpected public key.' }
    $modulus = [Convert]::ToBase64String($public.Modulus)
    if ($Initialize) {
        [IO.File]::WriteAllText($pin, $modulus + [char]10, [Text.Encoding]::ASCII)
        Write-Host 'Created a non-exportable per-user Windows CNG signing key and a public update pin.'
        return
    }
    if ((Get-Content -LiteralPath $pin -Raw).Trim() -cne $modulus) { throw 'Update signing key mismatch.' }
    $file = Get-Item -LiteralPath $Setup
    $version = $file.VersionInfo.ProductVersion.Trim()
    if ($file.Name -cne 'Parallel-Setup-x64.exe' -or $file.VersionInfo.ProductName.Trim() -cne 'Parallel' -or
        $version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+$' -or $file.Length -gt 64MB) {
        throw "Unexpected setup file: $($file.Name) / $version / $($file.VersionInfo.ProductName)"
    }
    $hash = (Get-FileHash -LiteralPath $file.FullName).Hash.ToLowerInvariant()
    $text = "Parallel-Setup-x64.exe`n$version`n$($file.Length)`n$hash`n"
    $bytes = [Text.Encoding]::ASCII.GetBytes($text)
    $sig = $rsa.SignData($bytes, [Security.Cryptography.HashAlgorithmName]::SHA256,
        [Security.Cryptography.RSASignaturePadding]::Pkcs1)
    if (!$rsa.VerifyData($bytes, $sig, [Security.Cryptography.HashAlgorithmName]::SHA256,
            [Security.Cryptography.RSASignaturePadding]::Pkcs1)) { throw 'Signature check failed.' }
    $manifest = Join-Path $file.DirectoryName 'Parallel.update'
    [IO.File]::WriteAllText($manifest, $text + [Convert]::ToBase64String($sig) + [char]10, [Text.Encoding]::ASCII)
    $manifestHash = (Get-FileHash -LiteralPath $manifest).Hash.ToLowerInvariant()
    $sums = "$hash  $($file.Name)`n$manifestHash  Parallel.update`n"
    [IO.File]::WriteAllText((Join-Path $file.DirectoryName 'SHA256SUMS.txt'), $sums, [Text.Encoding]::ASCII)
    Get-FileHash -LiteralPath $file.FullName,$manifest | Format-List Path,Hash
} finally {
    if ($rsa) { $rsa.Dispose() }
    $key.Dispose()
}
