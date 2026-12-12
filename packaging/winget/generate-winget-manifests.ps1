param(
    [string]$Version = "1.0.0",
    [string]$DistDir = "",
    [string]$OutputDir = ""
)

$ErrorActionPreference = "Stop"

$ScriptDir = $PSScriptRoot
$RepoRoot = Split-Path -Parent (Split-Path -Parent $ScriptDir)

if ([string]::IsNullOrWhiteSpace($DistDir)) {
    $DistDir = Join-Path $RepoRoot ("dist\v{0}" -f $Version)
}

if ([string]::IsNullOrWhiteSpace($OutputDir)) {
    $OutputDir = $ScriptDir
}

$CatalogPath = Join-Path $ScriptDir "apps.catalog.json"
$TemplatePath = Join-Path $ScriptDir "app-manifest.yaml.template"

if (-not (Test-Path $CatalogPath)) {
    throw "Missing catalog file: $CatalogPath"
}
if (-not (Test-Path $TemplatePath)) {
    throw "Missing winget manifest template: $TemplatePath"
}

$catalog = Get-Content -Path $CatalogPath -Raw -Encoding UTF8 | ConvertFrom-Json
$templateText = [System.IO.File]::ReadAllText($TemplatePath, (New-Object System.Text.UTF8Encoding($false)))
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$hashByAsset = @{}
$shaSumsPath = Join-Path $DistDir "SHA256SUMS.txt"
if (Test-Path $shaSumsPath) {
    foreach ($line in (Get-Content -Path $shaSumsPath -Encoding UTF8)) {
        if ($line -match '^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$') {
            $hashByAsset[$Matches[2]] = $Matches[1].ToUpperInvariant()
        }
    }
}

function Get-AssetSha256Upper {
    param(
        [string]$AssetFileName,
        [string]$Directory,
        [hashtable]$Cache
    )

    if ($Cache.ContainsKey($AssetFileName)) {
        return $Cache[$AssetFileName]
    }

    $candidate = Join-Path $Directory $AssetFileName
    if (Test-Path $candidate) {
        $digest = (Get-FileHash -Path $candidate -Algorithm SHA256).Hash.ToUpperInvariant()
        $Cache[$AssetFileName] = $digest
        return $digest
    }

    return $null
}

function Write-Utf8LfFile {
    param(
        [string]$Path,
        [string]$Content
    )

    $dir = Split-Path -Parent $Path
    if (-not (Test-Path $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    $normalized = $Content.Replace("`r`n", "`n")
    [System.IO.File]::WriteAllText($Path, $normalized, $utf8NoBom)
}

function ConvertTo-YamlSingleQuoted([string]$Value) {
    if ($null -eq $Value) { return "''" }
    return "'" + $Value.Replace("'", "''") + "'"
}

# 1. Update Vietcodex.Cli.yaml
$cli = $catalog.cli
$cliHash = Get-AssetSha256Upper -AssetFileName $cli.assetName -Directory $DistDir -Cache $hashByAsset
if ([string]::IsNullOrWhiteSpace($cliHash)) {
    $cliHash = "0000000000000000000000000000000000000000000000000000000000000000"
}
$cliTagsLines = ($cli.tags | ForEach-Object { "  - $_" }) -join "`n"
$cliYaml = @"
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.singleton.1.6.0.schema.json

PackageIdentifier: $($cli.packageIdentifier)
PackageVersion: $Version
PackageLocale: en-US
Publisher: $($catalog.publisher)
PublisherUrl: $($catalog.publisherUrl)
PublisherSupportUrl: $($catalog.publisherUrl)/mcp/
Author: $($catalog.publisher)
PackageName: $(ConvertTo-YamlSingleQuoted $cli.packageName)
PackageUrl: $($catalog.publisherUrl)/mcp/
License: Proprietary
LicenseUrl: $($catalog.publisherUrl)/pricing
ShortDescription: $(ConvertTo-YamlSingleQuoted $cli.shortDescription)
Moniker: $($cli.moniker)
Tags:
$cliTagsLines
Installers:
  - Architecture: x64
    InstallerType: zip
    NestedInstallerType: portable
    NestedInstallerFiles:
      - RelativeFilePath: $($cli.relativeFilePath)
        PortableCommandAlias: $($cli.portableCommandAlias)
    InstallerUrl: https://github.com/$($catalog.repo)/releases/download/v$Version/$($cli.assetName)
    InstallerSha256: $cliHash
ManifestType: singleton
ManifestVersion: 1.6.0
"@
$cliOutPath = Join-Path $OutputDir "Vietcodex.Cli.yaml"
Write-Utf8LfFile -Path $cliOutPath -Content $cliYaml
Write-Output "[winget] Wrote $cliOutPath (SHA256: $cliHash)"

# 2. Generate Direct GUI app manifests when built artifacts exist
$manifestsOutDir = Join-Path $OutputDir "manifests"
if (Test-Path $manifestsOutDir) {
    Get-ChildItem -Path $manifestsOutDir -Filter "*.yaml" -File | Remove-Item -Force
}
$generatedApps = 0
$skippedApps = @()

foreach ($app in $catalog.apps) {
    $setupExe = "{0}-Setup-v{1}-win-x64.exe" -f $app.appName, $Version
    $portableZip = "{0}-Direct-v{1}-win-x64.zip" -f $app.appName, $Version

    $exeHash = Get-AssetSha256Upper -AssetFileName $setupExe -Directory $DistDir -Cache $hashByAsset
    $zipHash = Get-AssetSha256Upper -AssetFileName $portableZip -Directory $DistDir -Cache $hashByAsset

    $installerBlock = $null
    $artifactUsed = $null

    if (-not [string]::IsNullOrWhiteSpace($exeHash)) {
        $artifactUsed = $setupExe
        $installerBlock = @"
  - Architecture: x64
    InstallerType: inno
    Scope: user
    InstallerUrl: https://github.com/$($catalog.repo)/releases/download/v$Version/$setupExe
    InstallerSha256: $exeHash
"@.TrimEnd("`r", "`n")
    }
    elseif (-not [string]::IsNullOrWhiteSpace($zipHash)) {
        $artifactUsed = $portableZip
        $installerBlock = @"
  - Architecture: x64
    InstallerType: zip
    NestedInstallerType: portable
    NestedInstallerFiles:
      - RelativeFilePath: $($app.executable)
    InstallerUrl: https://github.com/$($catalog.repo)/releases/download/v$Version/$portableZip
    InstallerSha256: $zipHash
"@.TrimEnd("`r", "`n")
    }
    else {
        $skippedApps += $app.appName
        continue
    }

    $tagsYaml = ($app.tags | ForEach-Object { "  - $_" }) -join "`n"
    $rendered = $templateText
    $rendered = $rendered.Replace("{{PackageIdentifier}}", $app.packageIdentifier)
    $rendered = $rendered.Replace("{{Version}}", $Version)
    $rendered = $rendered.Replace("{{Slug}}", $app.slug)
    $rendered = $rendered.Replace("{{DisplayName}}", (ConvertTo-YamlSingleQuoted $app.displayName))
    $rendered = $rendered.Replace("{{ShortDescription}}", (ConvertTo-YamlSingleQuoted $app.shortDescription))
    $rendered = $rendered.Replace("{{TagsYaml}}", $tagsYaml)
    $rendered = $rendered.Replace("{{InstallerBlock}}", $installerBlock)

    $appOutPath = Join-Path $manifestsOutDir ("{0}.yaml" -f $app.packageIdentifier)
    Write-Utf8LfFile -Path $appOutPath -Content $rendered
    Write-Output "[winget] Wrote $appOutPath (asset: $artifactUsed)"
    $generatedApps += 1
}

if ($generatedApps -eq 0 -and (Test-Path $manifestsOutDir)) {
    $remaining = Get-ChildItem -Path $manifestsOutDir -Force
    if ($remaining.Count -eq 0) {
        Remove-Item -Path $manifestsOutDir -Force
    }
}

if ($skippedApps.Count -gt 0) {
    Write-Output ("[winget] Generated {0} app manifest(s); skipped {1} unbuilt app(s): {2}" -f $generatedApps, $skippedApps.Count, ($skippedApps -join ", "))
}
else {
    Write-Output ("[winget] Generated all {0} Direct app manifests in {1}" -f $generatedApps, $manifestsOutDir)
}
