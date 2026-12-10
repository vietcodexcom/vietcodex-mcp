'use strict';

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { URL } = require('node:url');
const zlib = require('node:zlib');

const DEFAULT_META_PATH = path.join(__dirname, 'release-meta.json');
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i;
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CEN_SIG = 0x02014b50;
const ZIP_LOC_SIG = 0x04034b50;

function readReleaseMeta(metaPath = DEFAULT_META_PATH) {
  const raw = fs.readFileSync(metaPath, 'utf8');
  return JSON.parse(raw);
}

function resolvePlatformSupport(platform = process.platform, arch = process.arch) {
  if (platform === 'win32' && arch === 'x64') {
    return { supported: true, platform, arch };
  }

  return {
    supported: false,
    platform,
    arch,
    message:
      `vietcodex-mcp requires Windows 10/11 (win32/x64); detected ${platform}/${arch}. ` +
      'See https://vietcodex.dev/mcp/ for supported environments and direct Windows downloads.'
  };
}

function getInstallPaths(options = {}) {
  const meta = readReleaseMeta(options.metaPath);
  const env = options.env || process.env;
  const version = String(options.version || meta.version || '1.0.0').trim();
  const repo = String(options.repo || meta.repo || 'vietcodexcom/vietcodex-mcp').trim();
  const assetName = String(options.assetName || meta.assetName || 'vcx-win-x64.zip').trim();
  const localAppData =
    options.localAppData ||
    env.LOCALAPPDATA ||
    path.join(os.homedir(), 'AppData', 'Local');

  const baseDir = path.join(localAppData, 'Vietcodex', 'bin');
  const installDir = path.join(baseDir, `vcx-${version}`);
  const binaryPath = path.join(installDir, 'vcx.exe');
  const receiptPath = path.join(installDir, 'install-receipt.json');

  const rawBaseUrl =
    options.releaseBaseUrl ||
    env.VCX_RELEASE_BASE_URL ||
    `https://github.com/${repo}/releases/download/v${version}`;
  const releaseBaseUrl = String(rawBaseUrl).replace(/\/+$/, '');
  const downloadUrl = `${releaseBaseUrl}/${assetName}`;

  return {
    version,
    repo,
    assetName,
    expectedSha256: String(options.sha256 || meta.sha256 || '').trim(),
    localAppData,
    baseDir,
    installDir,
    binaryPath,
    receiptPath,
    releaseBaseUrl,
    downloadUrl
  };
}

function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', (err) => reject(err));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

function verifyFileSha256(filePath, expectedSha256) {
  const normalizedExpected = String(expectedSha256 || '').trim().toLowerCase();
  if (!SHA256_HEX_PATTERN.test(normalizedExpected)) {
    return Promise.reject(
      new Error(
        `Invalid or unpinned expected SHA-256 checksum '${expectedSha256}'. ` +
        'Run scripts/build-direct.ps1 to pin a valid 64-character hex checksum.'
      )
    );
  }

  return computeFileSha256(filePath).then((actual) => {
    const expectedBuf = Buffer.from(normalizedExpected, 'hex');
    const actualBuf = Buffer.from(actual, 'hex');
    const valid =
      expectedBuf.length === actualBuf.length &&
      crypto.timingSafeEqual(expectedBuf, actualBuf);
    return { valid, actual, expected: normalizedExpected };
  });
}

function downloadWithRedirects(urlString, destPath, options = {}) {
  const maxRedirects = Number.isInteger(options.maxRedirects) ? options.maxRedirects : 5;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 120000;

  return downloadAttempt(urlString, destPath, maxRedirects, timeoutMs);
}

function downloadAttempt(currentUrl, destPath, remainingRedirects, timeoutMs) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(currentUrl);
    } catch (err) {
      reject(new Error(`Invalid download URL '${currentUrl}': ${err.message}`));
      return;
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      reject(new Error(`Unsupported URL protocol '${parsed.protocol}' for '${currentUrl}'.`));
      return;
    }

    let settled = false;
    let activeReq = null;
    let activeRes = null;
    let outStream = null;
    let outClosed = false;
    let writeFinished = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;

      if (activeRes) {
        activeRes.unpipe();
        activeRes.destroy();
      }
      if (activeReq && !activeReq.destroyed) {
        activeReq.destroy();
      }

      const finalizeReject = () => {
        safeUnlink(destPath);
        reject(err);
      };

      if (outStream && !outClosed) {
        outStream.once('close', finalizeReject);
        outStream.destroy();
      } else {
        finalizeReject();
      }
    };

    const client = parsed.protocol === 'https:' ? https : http;
    activeReq = client.get(
      parsed,
      {
        headers: {
          'User-Agent': 'vietcodex-mcp-installer/1.0.0',
          Accept: 'application/octet-stream, application/zip'
        }
      },
      (res) => {
        activeRes = res;
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status)) {
          if (settled) return;
          settled = true;
          res.resume();
          if (remainingRedirects <= 0) {
            reject(new Error(`Exceeded redirect limit downloading '${currentUrl}'.`));
            return;
          }
          const location = res.headers.location;
          if (!location) {
            reject(new Error(`Redirect response (${status}) missing Location header from '${currentUrl}'.`));
            return;
          }
          const nextUrl = new URL(location, parsed).toString();
          downloadAttempt(nextUrl, destPath, remainingRedirects - 1, timeoutMs).then(resolve, reject);
          return;
        }

        if (status !== 200) {
          res.resume();
          fail(new Error(`Download failed with HTTP ${status} from '${currentUrl}'.`));
          return;
        }

        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        outStream = fs.createWriteStream(destPath);

        res.on('error', fail);
        res.on('aborted', () => {
          fail(new Error(`Download aborted mid-stream from '${currentUrl}'.`));
        });
        res.on('close', () => {
          if (!settled && !res.complete) {
            fail(new Error(`Download connection closed mid-stream from '${currentUrl}'.`));
          }
        });

        outStream.on('error', fail);
        outStream.on('finish', () => {
          writeFinished = true;
        });
        outStream.on('close', () => {
          outClosed = true;
          if (settled) return;
          if (writeFinished) {
            settled = true;
            resolve(destPath);
          } else {
            fail(new Error(`Output stream closed unexpectedly while writing '${destPath}'.`));
          }
        });

        res.pipe(outStream);
      }
    );

    activeReq.setTimeout(timeoutMs, () => {
      fail(new Error(`Download timed out after ${timeoutMs}ms for '${currentUrl}'.`));
    });

    activeReq.on('error', fail);
  });
}

function computeCrc32(buffer) {
  if (typeof zlib.crc32 === 'function') {
    return zlib.crc32(buffer) >>> 0;
  }

  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c ^= buffer[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function findZipEocdOffset(buf) {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === ZIP_EOCD_SIG) {
      return i;
    }
  }
  return -1;
}

function resolveSafeZipEntryPath(destRoot, rawEntryName) {
  if (rawEntryName.includes('\0')) {
    throw new Error(`Unsafe zip entry path containing NUL byte: '${rawEntryName}'.`);
  }

  const normalizedSlashes = rawEntryName.replace(/\\/g, '/');
  if (normalizedSlashes.startsWith('/') || /^[A-Za-z]:/.test(normalizedSlashes)) {
    throw new Error(`Unsafe absolute zip entry path outside target directory: '${rawEntryName}'.`);
  }

  const parts = normalizedSlashes.split('/').filter((segment) => segment.length > 0 && segment !== '.');
  if (parts.some((segment) => segment === '..')) {
    throw new Error(`Unsafe zip entry path traversal attempt: '${rawEntryName}'.`);
  }

  const isDirectory = normalizedSlashes.endsWith('/');
  if (parts.length === 0) {
    return { isDirectory: true, targetPath: destRoot };
  }

  const resolvedRoot = path.resolve(destRoot);
  const targetPath = path.resolve(resolvedRoot, ...parts);
  if (targetPath !== resolvedRoot && !targetPath.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`Unsafe zip entry resolves outside target directory: '${rawEntryName}'.`);
  }

  return { isDirectory, targetPath };
}

function extractZipSafe(zipPath, destDir) {
  const buf = fs.readFileSync(zipPath);
  const eocdOffset = findZipEocdOffset(buf);
  if (eocdOffset < 0) {
    throw new Error(`Invalid ZIP archive '${zipPath}': End of Central Directory not found.`);
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (cdOffset + cdSize > eocdOffset) {
    throw new Error(`Corrupt ZIP central directory bounds in '${zipPath}'.`);
  }

  const plannedWrites = [];
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== ZIP_CEN_SIG) {
      throw new Error(`Corrupt ZIP central directory entry at index ${i}.`);
    }

    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const expectedCrc = buf.readUInt32LE(cursor + 16);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      throw new Error(`Zip64 entries are not supported in '${zipPath}'.`);
    }

    const nameStart = cursor + 46;
    const encoding = (flags & 0x0800) !== 0 ? 'utf8' : 'latin1';
    const rawName = buf.subarray(nameStart, nameStart + nameLen).toString(encoding);

    const safeEntry = resolveSafeZipEntryPath(destDir, rawName);

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== ZIP_LOC_SIG) {
      throw new Error(`Corrupt ZIP local file header for '${rawName}'.`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > buf.length) {
      throw new Error(`Truncated ZIP entry data for '${rawName}'.`);
    }

    if (!safeEntry.isDirectory) {
      const compressed = buf.subarray(dataStart, dataEnd);
      let content;
      if (method === 0) {
        content = Buffer.from(compressed);
      } else if (method === 8) {
        content = zlib.inflateRawSync(compressed);
      } else {
        throw new Error(`Unsupported ZIP compression method ${method} for '${rawName}'.`);
      }

      if (content.length !== uncompressedSize) {
        throw new Error(`ZIP size mismatch for '${rawName}': expected ${uncompressedSize}, got ${content.length}.`);
      }

      const actualCrc = computeCrc32(content);
      if (actualCrc !== expectedCrc) {
        throw new Error(`ZIP CRC-32 mismatch for '${rawName}'.`);
      }

      plannedWrites.push({ targetPath: safeEntry.targetPath, content });
    }

    cursor = nameStart + nameLen + extraLen + commentLen;
  }

  fs.mkdirSync(destDir, { recursive: true });
  for (const item of plannedWrites) {
    fs.mkdirSync(path.dirname(item.targetPath), { recursive: true });
    fs.writeFileSync(item.targetPath, item.content);
  }

  return plannedWrites.map((item) => item.targetPath);
}

async function isCacheValid(paths) {
  if (!fs.existsSync(paths.binaryPath) || !fs.existsSync(paths.receiptPath)) {
    return false;
  }

  try {
    const receipt = JSON.parse(fs.readFileSync(paths.receiptPath, 'utf8'));
    if (
      receipt.version !== paths.version ||
      String(receipt.assetSha256 || '').toLowerCase() !== paths.expectedSha256.toLowerCase()
    ) {
      return false;
    }

    const binCheck = await verifyFileSha256(paths.binaryPath, receipt.binarySha256);
    return binCheck.valid;
  } catch {
    return false;
  }
}

function copyDirectoryContents(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryContents(srcPath, destPath);
    } else if (entry.isFile()) {
      const tmpDest = `${destPath}.${process.pid}.tmp`;
      fs.copyFileSync(srcPath, tmpDest);
      fs.renameSync(tmpDest, destPath);
    }
  }
}

async function ensureVcxBinary(options = {}) {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const log = options.log || ((msg) => process.stderr.write(msg));

  const support = resolvePlatformSupport(platform, arch);
  if (!support.supported) {
    throw new Error(support.message);
  }

  const binPathOverride = options.binPathOverride !== undefined ? options.binPathOverride : env.VCX_BIN_PATH;
  if (binPathOverride && String(binPathOverride).trim().length > 0) {
    const resolvedOverride = path.resolve(String(binPathOverride).trim());
    if (!fs.existsSync(resolvedOverride)) {
      throw new Error(`VCX_BIN_PATH points to a missing file: '${resolvedOverride}'.`);
    }
    return { binaryPath: resolvedOverride, cached: true, source: 'env' };
  }

  const paths = getInstallPaths(options);
  if (!SHA256_HEX_PATTERN.test(paths.expectedSha256)) {
    throw new Error(
      `Invalid or unpinned expected SHA-256 checksum '${paths.expectedSha256}'. ` +
      'Run scripts/build-direct.ps1 to pin a valid 64-character hex checksum.'
    );
  }

  if (await isCacheValid(paths)) {
    return { binaryPath: paths.binaryPath, cached: true, source: 'cache' };
  }

  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vcx-dl-'));
  const tempZipPath = path.join(workRoot, paths.assetName);
  const stageExtractDir = path.join(workRoot, 'extracted');

  try {
    log(`[vietcodex-mcp] Downloading vcx v${paths.version} from ${paths.downloadUrl}...\n`);
    await downloadWithRedirects(paths.downloadUrl, tempZipPath, options);

    const verification = await verifyFileSha256(tempZipPath, paths.expectedSha256);
    if (!verification.valid) {
      throw new Error(
        `SHA-256 checksum mismatch for ${paths.assetName}: expected ${verification.expected}, got ${verification.actual}. ` +
        'Refusing to extract tampered archive.'
      );
    }

    extractZipSafe(tempZipPath, stageExtractDir);

    const stagedExe = path.join(stageExtractDir, 'vcx.exe');
    if (!fs.existsSync(stagedExe)) {
      throw new Error(`Archive ${paths.assetName} did not contain vcx.exe.`);
    }

    const binarySha256 = await computeFileSha256(stagedExe);

    copyDirectoryContents(stageExtractDir, paths.installDir);
    const receipt = {
      version: paths.version,
      assetName: paths.assetName,
      assetSha256: verification.actual,
      binarySha256,
      installedAt: new Date().toISOString()
    };
    const tmpReceipt = `${paths.receiptPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpReceipt, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
    fs.renameSync(tmpReceipt, paths.receiptPath);

    return { binaryPath: paths.binaryPath, cached: false, source: 'download' };
  } finally {
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
}

function buildVcxMcpArgs(cliArgs = []) {
  const args = Array.isArray(cliArgs) ? cliArgs.slice() : [];
  if (args.length > 0 && args[0] === 'mcp') {
    return args;
  }
  return ['mcp', ...args];
}

async function launchMcpServer(cliArgs = [], options = {}) {
  const stderr = options.stderr || process.stderr;
  const spawnImpl = options.spawnImpl || spawn;

  const { binaryPath } = await ensureVcxBinary({
    ...options,
    log: options.log || ((msg) => stderr.write(msg))
  });

  const vcxArgs = buildVcxMcpArgs(cliArgs);

  return new Promise((resolve, reject) => {
    const child = spawnImpl(binaryPath, vcxArgs, {
      stdio: 'inherit',
      windowsHide: true
    });

    const forwardSigInt = () => {
      try {
        child.kill('SIGINT');
      } catch {
        // Ignore already-exited child.
      }
    };
    const forwardSigTerm = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore already-exited child.
      }
    };

    if (!options.skipSignalForwarding) {
      process.on('SIGINT', forwardSigInt);
      process.on('SIGTERM', forwardSigTerm);
    }

    const cleanup = () => {
      if (!options.skipSignalForwarding) {
        process.removeListener('SIGINT', forwardSigInt);
        process.removeListener('SIGTERM', forwardSigTerm);
      }
    };

    child.on('error', (err) => {
      cleanup();
      reject(err);
    });

    child.on('exit', (code, signal) => {
      cleanup();
      if (typeof code === 'number') {
        resolve(code);
        return;
      }
      resolve(signal ? 1 : 0);
    });
  });
}

function safeUnlink(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore cleanup errors.
  }
}

module.exports = {
  readReleaseMeta,
  resolvePlatformSupport,
  getInstallPaths,
  verifyFileSha256,
  downloadWithRedirects,
  extractZipSafe,
  ensureVcxBinary,
  buildVcxMcpArgs,
  launchMcpServer
};
