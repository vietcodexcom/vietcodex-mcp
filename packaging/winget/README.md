# Vietcodex `winget` Manifests

Singleton manifest v1.6.0 definitions targeting public GitHub Releases on [`vietcodexcom/vietcodex-mcp`](https://github.com/vietcodexcom/vietcodex-mcp/releases).

## Included Manifests & Templates

- `Vietcodex.Cli.yaml` — `Vietcodex.Cli` (`vcx.exe` portable zip, command alias `vcx`)
- `app-manifest.yaml.template` — v1.6.0 singleton template for all 24 Direct GUI apps (`Scope: user` Inno Setup `.exe`, or portable `.zip` fallback when `ISCC.exe` is not installed)
- `apps.catalog.json` — canonical package metadata catalog for `Vietcodex.Cli` and all 24 Direct GUI apps (23 Windows apps + `Vietcodex.Dock`)
- `generate-winget-manifests.ps1` & `generate-winget-multifile.ps1` — populate singleton v1.6.0 and `microsoft/winget-pkgs` multi-file v1.12.0 manifests with exact uppercase SHA-256 checksums from `dist/v<Version>/SHA256SUMS.txt`

## Local Validation & Submission

Validate any generated manifest on Windows 10/11:

```powershell
winget validate --manifest packaging\winget\Vietcodex.Cli.yaml
winget validate --manifest packaging\winget\manifests\Vietcodex.BatesBinder.yaml
```

To regenerate manifests after a full release build:

```powershell
powershell -File packaging\winget\generate-winget-multifile.ps1 -Version "1.2.0"
```

After publishing the GitHub Release via `scripts\publish-public-release.ps1 -Publish`, copy the validated manifests into a `microsoft/winget-pkgs` PR under `manifests/v/Vietcodex/<AppName>/<Version>/`.
