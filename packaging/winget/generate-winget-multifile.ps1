param(
    [string]$Version = "1.2.0",
    [string]$ReleaseDate = "",
    [string]$DistDir = ""
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($ReleaseDate)) {
    $ReleaseDate = (Get-Date).ToString("yyyy-MM-dd")
}

$ScriptDir = $PSScriptRoot
$RepoRoot = Split-Path -Parent (Split-Path -Parent $ScriptDir)
if ([string]::IsNullOrWhiteSpace($DistDir)) {
    $DistDir = Join-Path $RepoRoot ("dist\v{0}" -f $Version)
}

$CatalogPath = Join-Path $ScriptDir "apps.catalog.json"
$ShaSumsPath = Join-Path $DistDir "SHA256SUMS.txt"
$OutRoot = Join-Path $ScriptDir "pkgs\manifests\v\Vietcodex"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$catalog = Get-Content -Path $CatalogPath -Raw -Encoding UTF8 | ConvertFrom-Json
$hashByAsset = @{}
foreach ($line in (Get-Content -Path $ShaSumsPath -Encoding UTF8)) {
    if ($line -match '^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$') {
        $hashByAsset[$Matches[2]] = $Matches[1].ToUpperInvariant()
    }
}

function Write-Lf([string]$Path, [string]$Text) {
    $dir = Split-Path -Parent $Path
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $norm = ($Text.Replace("`r`n", "`n").TrimEnd("`n")) + "`n"
    [System.IO.File]::WriteAllText($Path, $norm, $utf8NoBom)
}

function ConvertTo-YamlSingleQuoted([string]$Value) {
    if ($null -eq $Value) { return "''" }
    return "'" + $Value.Replace("'", "''") + "'"
}

$generatedDirs = @()

# 1. Vietcodex.Cli (portable zip)
$cli = $catalog.cli
$cliSha = $hashByAsset[$cli.assetName]
if (-not $cliSha) { throw "Missing SHA256 for $($cli.assetName)" }
$cliDir = Join-Path $OutRoot ("Cli\{0}" -f $Version)
$cliTags = ($cli.tags | ForEach-Object { "- $_" }) -join "`n"

Write-Lf (Join-Path $cliDir "$($cli.packageIdentifier).yaml") @"
# Created for microsoft/winget-pkgs
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.version.1.12.0.schema.json

PackageIdentifier: $($cli.packageIdentifier)
PackageVersion: $Version
DefaultLocale: en-US
ManifestType: version
ManifestVersion: 1.12.0
"@

Write-Lf (Join-Path $cliDir "$($cli.packageIdentifier).installer.yaml") @"
# Created for microsoft/winget-pkgs
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.installer.1.12.0.schema.json

PackageIdentifier: $($cli.packageIdentifier)
PackageVersion: $Version
InstallerType: zip
NestedInstallerType: portable
NestedInstallerFiles:
- RelativeFilePath: $($cli.relativeFilePath)
  PortableCommandAlias: $($cli.portableCommandAlias)
ReleaseDate: $ReleaseDate
Installers:
- Architecture: x64
  InstallerUrl: https://github.com/$($catalog.repo)/releases/download/v$Version/$($cli.assetName)
  InstallerSha256: $cliSha
ManifestType: installer
ManifestVersion: 1.12.0
"@

Write-Lf (Join-Path $cliDir "$($cli.packageIdentifier).locale.en-US.yaml") @"
# Created for microsoft/winget-pkgs
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.defaultLocale.1.12.0.schema.json

PackageIdentifier: $($cli.packageIdentifier)
PackageVersion: $Version
PackageLocale: en-US
Publisher: $($catalog.publisher)
PublisherUrl: $($catalog.publisherUrl)
PublisherSupportUrl: $($catalog.publisherUrl)/mcp/
PrivacyUrl: $($catalog.publisherUrl)/privacy
Author: $($catalog.publisher)
PackageName: $(ConvertTo-YamlSingleQuoted $cli.packageName)
PackageUrl: $($catalog.publisherUrl)/mcp/
License: Proprietary
LicenseUrl: $($catalog.publisherUrl)/terms
Copyright: Copyright (c) 2026 $($catalog.publisher)
ShortDescription: $(ConvertTo-YamlSingleQuoted $cli.shortDescription)
Moniker: $($cli.moniker)
Tags:
$cliTags
ReleaseNotesUrl: https://github.com/$($catalog.repo)/releases/tag/v$Version
ManifestType: defaultLocale
ManifestVersion: 1.12.0
"@
$generatedDirs += $cliDir

# 2. All Direct Inno Setup GUI apps
foreach ($app in $catalog.apps) {
    $setupExe = "{0}-Setup-v{1}-win-x64.exe" -f $app.appName, $Version
    $sha = $hashByAsset[$setupExe]
    if (-not $sha) {
        Write-Output "[winget-multifile] Skipping unbuilt app '$($app.appName)' ($setupExe not in SHA256SUMS.txt)"
        continue
    }
    $pkgShort = ($app.packageIdentifier -split '\.')[-1]
    $appDir = Join-Path $OutRoot ("{0}\{1}" -f $pkgShort, $Version)
    $tags = ($app.tags | ForEach-Object { "- $_" }) -join "`n"

    Write-Lf (Join-Path $appDir "$($app.packageIdentifier).yaml") @"
# Created for microsoft/winget-pkgs
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.version.1.12.0.schema.json

PackageIdentifier: $($app.packageIdentifier)
PackageVersion: $Version
DefaultLocale: en-US
ManifestType: version
ManifestVersion: 1.12.0
"@

    Write-Lf (Join-Path $appDir "$($app.packageIdentifier).installer.yaml") @"
# Created for microsoft/winget-pkgs
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.installer.1.12.0.schema.json

PackageIdentifier: $($app.packageIdentifier)
PackageVersion: $Version
InstallerType: inno
Scope: user
UpgradeBehavior: install
ProductCode: $($app.packageIdentifier)_is1
ReleaseDate: $ReleaseDate
Installers:
- Architecture: x64
  InstallerUrl: https://github.com/$($catalog.repo)/releases/download/v$Version/$setupExe
  InstallerSha256: $sha
ManifestType: installer
ManifestVersion: 1.12.0
"@

    Write-Lf (Join-Path $appDir "$($app.packageIdentifier).locale.en-US.yaml") @"
# Created for microsoft/winget-pkgs
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.defaultLocale.1.12.0.schema.json

PackageIdentifier: $($app.packageIdentifier)
PackageVersion: $Version
PackageLocale: en-US
Publisher: $($catalog.publisher)
PublisherUrl: $($catalog.publisherUrl)
PublisherSupportUrl: $($catalog.publisherUrl)/$($app.slug)/
PrivacyUrl: $($catalog.publisherUrl)/$($app.slug)/privacy
Author: $($catalog.publisher)
PackageName: $(ConvertTo-YamlSingleQuoted $app.displayName)
PackageUrl: $($catalog.publisherUrl)/$($app.slug)/
License: Proprietary
LicenseUrl: $($catalog.publisherUrl)/terms
Copyright: Copyright (c) 2026 $($catalog.publisher)
ShortDescription: $(ConvertTo-YamlSingleQuoted $app.shortDescription)
Tags:
$tags
ReleaseNotesUrl: https://github.com/$($catalog.repo)/releases/tag/v$Version
ManifestType: defaultLocale
ManifestVersion: 1.12.0
"@
    $generatedDirs += $appDir
}

Write-Output ("GENERATED_MULTIFILE_PACKAGES=" + $generatedDirs.Count)
$pass = 0; $fail = 0
foreach ($d in $generatedDirs) {
    $out = winget validate --manifest $d 2>&1
    $code = $LASTEXITCODE
    if ($code -eq 0) { $pass++ } else { $fail++ }
    $pkg = Split-Path (Split-Path $d -Parent) -Leaf
    Write-Output ("VALIDATE_MULTIFILE [Vietcodex.$pkg] exit=$code :: " + (($out | Out-String).Trim() -replace "`r?`n", " | "))
}
Write-Output "MULTIFILE_VALIDATE_SUMMARY: pass=$pass fail=$fail"
if ($fail -ne 0) { exit 1 }
