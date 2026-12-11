param(
    [Parameter(Mandatory = $true)]
    [string]$PackageId,
    [string]$Version = "1.0.0",
    [string]$ForkOwner = "vietcodexcom"
)

$ErrorActionPreference = "Stop"

$ScriptDir = $PSScriptRoot
if ($PackageId -notmatch '^Vietcodex\.([A-Za-z0-9]+)$') {
    throw "Expected PackageId like Vietcodex.Cli, got '$PackageId'."
}
$appShort = $Matches[1]
$manifestDir = Join-Path $ScriptDir ("pkgs\manifests\v\Vietcodex\{0}\{1}" -f $appShort, $Version)
if (-not (Test-Path $manifestDir)) {
    throw "Multi-file manifest directory not found: $manifestDir. Run generate-winget-multifile.ps1 first."
}

# 1. Validate locally first
$valOut = winget validate --manifest $manifestDir 2>&1
if ($LASTEXITCODE -ne 0) {
    throw "winget validate failed for $manifestDir : $valOut"
}
Write-Output "[winget-pr] Local validation PASS for $PackageId $Version"

# 2. Ensure fork exists
$prevEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
cmd /c "gh repo view $ForkOwner/winget-pkgs --json name >nul 2>nul"
$forkExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $prevEap

if (-not $forkExists) {
    Write-Output "[winget-pr] Forking microsoft/winget-pkgs -> $ForkOwner/winget-pkgs ..."
    gh repo fork microsoft/winget-pkgs --clone=false --default-branch-only
    if ($LASTEXITCODE -ne 0) { throw "Failed to fork microsoft/winget-pkgs" }
    # Wait briefly for fork readiness via API check
    $ready = $false
    for ($i = 0; $i -lt 15; $i++) {
        $ErrorActionPreference = "Continue"
        $refCheck = gh api "repos/$ForkOwner/winget-pkgs/git/ref/heads/master" --jq ".object.sha" 2>$null
        $ok = ($LASTEXITCODE -eq 0 -and $refCheck)
        $ErrorActionPreference = "Stop"
        if ($ok) { $ready = $true; break }
        Start-Sleep -Seconds 2
    }
    if (-not $ready) { throw "Fork $ForkOwner/winget-pkgs master ref not ready yet." }
}

# 3. Sync fork with upstream master so base commit is fresh
$ErrorActionPreference = "Continue"
gh repo sync "$ForkOwner/winget-pkgs" -b master 2>&1 | Out-Null
$ErrorActionPreference = "Stop"

$baseSha = (gh api "repos/$ForkOwner/winget-pkgs/git/ref/heads/master" --jq ".object.sha").Trim()
$baseTreeSha = (gh api "repos/$ForkOwner/winget-pkgs/git/commits/$baseSha" --jq ".tree.sha").Trim()
Write-Output "[winget-pr] Base master SHA=$baseSha tree=$baseTreeSha"

# 4. Upload 3 manifest blobs and build Git tree via Node helper (clean JSON escaping)
$files = Get-ChildItem -Path $manifestDir -Filter "*.yaml" -File | Sort-Object Name
if ($files.Count -ne 3) {
    throw "Expected 3 YAML files in $manifestDir, found $($files.Count)."
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
function Invoke-GhApiPostJson([string]$Endpoint, [object]$Body, [string]$Method = "POST", [string]$Jq = "") {
    $tmp = [System.IO.Path]::GetTempFileName()
    try {
        $json = $Body | ConvertTo-Json -Depth 10 -Compress
        [System.IO.File]::WriteAllText($tmp, $json, $utf8NoBom)
        $argsList = @("api", $Endpoint, "-X", $Method, "--input", $tmp)
        if ($Jq) { $argsList += @("--jq", $Jq) }
        $res = & gh @argsList
        if ($LASTEXITCODE -ne 0) { throw "gh api $Method $Endpoint failed (exit $LASTEXITCODE)" }
        return ($res | Out-String).Trim()
    } finally {
        if (Test-Path $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    }
}

$branchName = ("vietcodex-{0}-{1}" -f $appShort.ToLowerInvariant(), $Version)
$treeEntries = @()
foreach ($f in $files) {
    $content = [System.IO.File]::ReadAllText($f.FullName, $utf8NoBom)
    $b64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($content))
    $blobSha = Invoke-GhApiPostJson "repos/$ForkOwner/winget-pkgs/git/blobs" @{ content = $b64; encoding = "base64" } "POST" ".sha"
    $repoRelPath = "manifests/v/Vietcodex/$appShort/$Version/$($f.Name)"
    $treeEntries += @{ path = $repoRelPath; mode = "100644"; type = "blob"; sha = $blobSha }
    Write-Output "[winget-pr] Uploaded blob $repoRelPath -> $blobSha"
}

$newTreeSha = Invoke-GhApiPostJson "repos/$ForkOwner/winget-pkgs/git/trees" @{ base_tree = $baseTreeSha; tree = $treeEntries } "POST" ".sha"
$commitMsg = "New package: $PackageId version $Version"
$newCommitSha = Invoke-GhApiPostJson "repos/$ForkOwner/winget-pkgs/git/commits" @{ message = $commitMsg; tree = $newTreeSha; parents = @($baseSha) } "POST" ".sha"

# Create or force-update branch ref
$ErrorActionPreference = "Continue"
$existingRef = gh api "repos/$ForkOwner/winget-pkgs/git/ref/heads/$branchName" --jq ".object.sha" 2>$null
$refExists = ($LASTEXITCODE -eq 0 -and $existingRef)
$ErrorActionPreference = "Stop"

if ($refExists) {
    Invoke-GhApiPostJson "repos/$ForkOwner/winget-pkgs/git/refs/heads/$branchName" @{ sha = $newCommitSha; force = $true } "PATCH" | Out-Null
} else {
    Invoke-GhApiPostJson "repos/$ForkOwner/winget-pkgs/git/refs" @{ ref = "refs/heads/$branchName"; sha = $newCommitSha } "POST" | Out-Null
}
Write-Output "[winget-pr] Pushed branch $ForkOwner/winget-pkgs:$branchName ($newCommitSha)"

# 5. Open PR on microsoft/winget-pkgs
$prBody = @"
## 📖 Description
New package manifest for **$PackageId** version **$Version** (official release from [vietcodexcom/vietcodex-mcp v$Version](https://github.com/vietcodexcom/vietcodex-mcp/releases/tag/v$Version)).

## ✅ Checklist
- [x] Signed the [Contributor License Agreement](https://cla.opensource.microsoft.com)

## 📦 Manifest Checklist
- [x] Checked that there aren't other open [pull requests](https://github.com/microsoft/winget-pkgs/pulls) for the same manifest update/change
- [x] This PR only modifies one (1) manifest
- [x] Validated manifest locally with ``winget validate --manifest <path>``
- [ ] Tested manifest locally with ``winget install --manifest <path>`` (SHA-256 and archive extraction verified directly against the published GitHub Release asset)
- [x] Manifest conforms to the 1.12.0 multi-file schema
"@

$prUrl = gh pr create `
    --repo "microsoft/winget-pkgs" `
    --base "master" `
    --head ("{0}:{1}" -f $ForkOwner, $branchName) `
    --title $commitMsg `
    --body $prBody
if ($LASTEXITCODE -ne 0) { throw "Failed to create PR on microsoft/winget-pkgs" }
Write-Output "WINGET_PR_URL=$prUrl"
