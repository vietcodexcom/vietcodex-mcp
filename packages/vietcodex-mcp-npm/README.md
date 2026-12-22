# `@vietcodex/mcp` (`vietcodex-mcp`)

[![vietcodex-mcp MCP server](https://glama.ai/mcp/servers/vietcodexcom/vietcodex-mcp/badges/score.svg)](https://glama.ai/mcp/servers/vietcodexcom/vietcodex-mcp)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-dev.vietcodex%2Fmcp-2DD4BF)](https://registry.modelcontextprotocol.io/v0/servers?search=vietcodex)
[![npm version](https://img.shields.io/npm/v/%40vietcodex%2Fmcp)](https://www.npmjs.com/package/@vietcodex/mcp)

Zero-dependency stdio **Model Context Protocol (MCP)** wrapper for [`vcx`](https://vietcodex.dev/mcp/) — Vietcodex Platform's 100% offline Windows 10/11 document, print preflight, brand kit, product photo, and screenshot privacy engine.

- **Zero runtime npm dependencies** (`node >= 18`, pure Node built-ins only)
- **Verified binary bootstrap:** downloads `vcx-win-x64.zip` from pinned [GitHub Releases](https://github.com/vietcodexcom/vietcodex-mcp/releases), checks the embedded **SHA-256** checksum before extraction, caches in `%LOCALAPPDATA%\Vietcodex\bin\vcx-<version>\`, and spawns `vcx.exe mcp` with pure JSON-RPC 2.0 `stdout`
- **100% Local & Non-Destructive:** 0 bytes uploaded, atomic `.tmp` writes, and optional `--allowed-root` NTFS path confinement

> **Platform requirement:** Windows 10/11 `x64` (`win32/x64`).

---

## Quick Start (Claude Desktop, Cursor & Antigravity)

Add the snippet below to your MCP client config (`claude_desktop_config.json`, `.cursor/mcp.json`, or Antigravity MCP config):

```json
{
  "mcpServers": {
    "vietcodex": {
      "command": "npx",
      "args": [
        "-y",
        "@vietcodex/mcp",
        "--allowed-root",
        "C:\\Users\\You\\Documents"
      ]
    }
  }
}
```

### Offline / Air-Gapped Overrides

| Variable / Flag | Purpose |
|---|---|
| `--allowed-root <dir>` | Restrict all file reads and writes strictly inside one or more canonical directory roots (blocks `..` traversal and NTFS junction escapes). |
| `--offline` | Disable periodic 30-day license revocation checks (fully offline operation). |
| `VCX_BIN_PATH` | Path to a pre-installed `vcx.exe` binary (skips GitHub Release download). |
| `VCX_RELEASE_BASE_URL` | Override download base URL for internal enterprise mirrors (default: `https://github.com/vietcodexcom/vietcodex-mcp/releases/download/v<version>`). |

---

## 20 MCP Tools Exposed by `vcx mcp`

| Tool | Description | Free Cap (0% Watermark) |
|---|---|---|
| `vcx_status` | Inspect installed `vcx` version, active `VCX1` license tier/entitlements, allowed roots, and offline mode | Always free |
| `vcx_mail_harvest` | Extract clean non-signature attachments from `.msg`, `.eml`, and `.mbox` emails | `<= 20` emails/run |
| `vcx_merge_mint` | Offline `.docx` template merge from `.xlsx`/`.xlsm`/`.csv`/`.tsv` into `.docx` or `.pdf` | `<= 15` rows/run |
| `vcx_deck_xray` | Read-only OpenXML anatomy scan of `.pptx`, `.docx`, or `.xlsx` media bloat & ghost fonts | Unlimited |
| `vcx_deck_shrink` | Optimize `.pptx`, `.docx`, or `.xlsx` media and orphaned assets (Pro: sever Excel leaks, remap fonts) | `<= 30 MB` single file |
| `vcx_bates_bind` | Compile Safe-Shrink Bates-stamped PDF binders with cover page, clickable TOC, and divider slip-sheets | `<= 5` exhibits & `<= 35` pages |
| `vcx_press_audit` | Preflight print PDFs for trim/bleed geometry, effective DPI, CMYK/TAC %, and font embedding | `1–4` pages |
| `vcx_logokit_build` | Compile SVG brand lockup into Digital Starter Kit + `favicon.ico` (Pro: 72+ file Agency Kit & Brand Guidelines PDF) | `starter` (12 files) |
| `vcx_catalog_pad` | Standardize product photos onto Amazon, Shopee, or Shopify canvases (Pro: baseline alignment, contact shadows, SKU names) | `<= 10` images/run |
| `vcx_slim_compress` | Compress images and PDFs while stripping EXIF/XMP/IPTC metadata | `<= 10` files/run |
| `vcx_snap_redact` | Offline Windows OCR PII & API-key detection with irreversible pixel redaction | `1` screenshot/run |
| `vcx_pipeline_run` | Validate (`dryRun`) or execute multi-step `.vcxflow.json` workflows with variable overrides | Runs free when steps fit Free caps |
| `vcx_ledger_extract` | Extract bank statement/invoice PDFs & images to mathematically reconciled Excel (`.xlsx`) or CSV ledgers (Pro: unlimited pages, multi-file consolidation, invoice tax summary) | `1` file & `<= 3` pages |
| `vcx_zerotrace_scan` | Read-only Deep Forensics X-Ray scan of Office (`.docx`/`.xlsx`/`.pptx`), PDF, and image metadata leaks | Unlimited |
| `vcx_zerotrace_scrub` | Strip sensitive metadata & EXIF/GPS traces with mandatory post-scrub verification (Pro: unlimited batch, corporate decoy profile, PDF compliance certificate) | `<= 5` files/run |
| `vcx_cleanpdf_process` | Offline PDF workbench supporting `merge`, `split`, `compress`, `lock`, and `unlock` with atomic writes (Pro: unlimited pages/files + `lock`/`unlock`) | `merge <= 3` files / `<= 25` pages; `split`/`compress <= 25` pages |
| `vcx_scalerule_takeoff` | Architectural PDF blueprint vector inspect, calibrated 2-page sample kit, and takeoff BOQ evaluation (Pro: multi-page takeoff, `.xlsx` BOQ & marked-up `.pdf` export) | Unlimited `inspect` + `sample` + 1-page BOQ summary |
| `vcx_scribe_transcribe` | Inspect local Whisper GGML models or transcribe audio/video offline to `.SRT`, `.VTT`, `.TXT`, chaptered `.MD`, or `.JSON` (Pro: Small/Medium models, >15 min, smart 42-char split, MD/JSON) | Tiny/Base models `<= 15` min to `.SRT`/`.VTT`/`.TXT` |
| `vcx_tidy_organize` | Preview, atomically execute (zero-overwrite + Undo Journal), undo, or inspect history for offline folder sorting (Pro: multi-folder batches & monthly `YYYY-MM` grouping) | `1` folder with Starter Rule Packs + 1-Click Undo |
| `vcx_qr_generate` | Offline vector `.SVG` and raster `.PNG` QR code foundry (Pro: custom brand hex colors, ECC Q/H, high-DPI print scaling `> 20` px/module) | Standard B&W SVG/PNG, ECC L/M, `<= 20` px/module |

---

## 8 Built-In `.vcxflow.json` Pipeline Templates

Scaffold any starter workflow via `vcx pipeline init <template>`:

1. **`accounting-invoices`** — `mail.harvest` (`manifest: false` default) → `bates.bind`
2. **`ecom-catalog`** — `catalog.pad` (optical center default) → `slim.compress`
3. **`agency-handoff`** — `logokit.build` (`starter` default) → `press.audit`
4. **`dev-safe-docs`** — `snap.redact` (1 screenshot default) → `slim.compress`
5. **`bank-statement-audit`** — `ledger.extract` (1 statement `<= 3` pages default) → `zerotrace.scrub`
6. **`clean-client-handoff`** — `cleanpdf.process` (`merge` `<= 3` PDFs / `<= 25` pages default) → `zerotrace.scrub`
7. **`downloads-smart-tidy`** — `tidy.organize` (`preview` → `execute` with 1-Click Undo Journal)
8. **`meeting-transcript-bundle`** — `scribe.transcribe` (Whisper Base `<= 15` min `.SRT`) → `qr.generate` (vector `.SVG`)

---

## Security & Safety Guarantees

- **Non-destructive (`OVERWRITE_FORBIDDEN`):** rejects outputs resolving equal to or inside source input paths; all outputs write atomically via `.tmp -> File.Move`.
- **Canonical path jail (`--allowed-root`):** resolves full paths and NTFS reparse-point / junction targets before reading or writing.
- **Zero cloud uploads:** all 16 engines and WinRT OCR execute 100% locally on your machine.
- **Supply-chain checksum verification:** refuses extraction and deletes temporary files immediately if `vcx-win-x64.zip` fails SHA-256 verification.

---

## Glama MCP Directory & Online Inspector

Inspect [`vietcodexcom/vietcodex-mcp` on the Glama MCP Server Directory](https://glama.ai/mcp/servers/vietcodexcom/vietcodex-mcp) before installing locally:

- Browse all 20 tools, metadata, and review the server's quality & security score
- Test the server interactively using [Glama MCP Inspector](https://glama.ai/mcp/inspector)

<a href="https://glama.ai/mcp/servers/vietcodexcom/vietcodex-mcp">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/vietcodexcom/vietcodex-mcp/badge" alt="vietcodex-mcp MCP server" />
</a>

---

## Links & Licensing

- **Official MCP Registry:** [`dev.vietcodex/mcp`](https://registry.modelcontextprotocol.io/v0/servers?search=vietcodex)
- **Glama MCP Listing:** [https://glama.ai/mcp/servers/vietcodexcom/vietcodex-mcp](https://glama.ai/mcp/servers/vietcodexcom/vietcodex-mcp)
- **MCP Documentation & Installers:** [https://vietcodex.dev/mcp/](https://vietcodex.dev/mcp/)
- **Free Zero-Upload Browser Tools:** [https://vietcodex.dev/tools/](https://vietcodex.dev/tools/)
- **Vietcodex Dock & FlowCanvas (Desktop Hub):** [https://vietcodex.dev/dock/](https://vietcodex.dev/dock/)
- **Direct Windows Installers & GitHub Releases (24 Direct Apps + `vcx`):** [https://github.com/vietcodexcom/vietcodex-mcp/releases](https://github.com/vietcodexcom/vietcodex-mcp/releases)
- **Pro Suites & Offline `VCX1` Keys (One-Time, 0 Subscriptions):** [https://vietcodex.dev/pricing](https://vietcodex.dev/pricing)
- **Terms & EULA (Proprietary `vcx.exe` & Desktop Apps):** [https://vietcodex.dev/terms](https://vietcodex.dev/terms)
- **Privacy Policy & 30-Day Refund Guarantee:** [https://vietcodex.dev/privacy](https://vietcodex.dev/privacy) · [https://vietcodex.dev/refund](https://vietcodex.dev/refund)
- **Third-Party Open-Source Notices (MIT, Apache-2.0, MPL-2.0/1.1, LGPL-2.1/3.0):** [https://vietcodex.dev/notices](https://vietcodex.dev/notices)

> **Licensing & Non-Affiliation:** The `@vietcodex/mcp` Node.js launcher wrapper is MIT-licensed (`LICENSE`). The downloaded `vcx.exe` binary and desktop engines are proprietary Vietcodex software distributed with `EULA.txt` and `THIRD_PARTY_NOTICES.txt`. Third-party platform and file-format names are trademarks of their respective owners; Vietcodex is independent and not affiliated with them.
  - Activate Pro once via `vcx auth activate <YOUR_VCX1_KEY>`, Vietcodex Dock, or inside any of the 23 Direct Windows GUI apps.
