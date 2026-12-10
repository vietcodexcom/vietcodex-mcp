'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const {
  resolvePlatformSupport,
  getInstallPaths,
  verifyFileSha256,
  downloadWithRedirects,
  ensureVcxBinary,
  buildVcxMcpArgs,
  launchMcpServer
} = require('../lib/installer');

/**
 * Builds a minimal valid PKZIP archive in memory (Store method 0 or Deflate method 8)
 * so tests run with zero external zip tools.
 */
function createTestZipBuffer(entries, options = {}) {
  const useDeflate = Boolean(options.deflate);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawData = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(String(entry.content), 'utf8');
    const crc = crc32(rawData);
    const method = useDeflate ? 8 : 0;
    const compressedData = useDeflate ? zlib.deflateRawSync(rawData) : rawData;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc >>> 0, 14);
    localHeader.writeUInt32LE(compressedData.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressedData);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc >>> 0, 16);
    centralHeader.writeUInt32LE(compressedData.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedData.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('rejectsNonWindowsPlatformWithHelpfulMessage', async () => {
  const macResult = resolvePlatformSupport('darwin', 'arm64');
  assert.equal(macResult.supported, false);
  assert.match(macResult.message, /Windows 10\/11/i);
  assert.match(macResult.message, /x64/i);
  assert.match(macResult.message, /darwin\/arm64/i);

  const linuxResult = resolvePlatformSupport('linux', 'x64');
  assert.equal(linuxResult.supported, false);
  assert.match(linuxResult.message, /Windows 10\/11/i);

  const winArmResult = resolvePlatformSupport('win32', 'arm64');
  assert.equal(winArmResult.supported, false);
  assert.match(winArmResult.message, /x64/i);

  const winX64Result = resolvePlatformSupport('win32', 'x64');
  assert.equal(winX64Result.supported, true);

  const tempLocalAppData = makeTempDir('vcx-platform-');
  try {
    await assert.rejects(
      () => ensureVcxBinary({
        platform: 'darwin',
        arch: 'arm64',
        localAppData: tempLocalAppData,
        version: '1.0.0',
        sha256: 'a'.repeat(64)
      }),
      /Windows 10\/11/i
    );
  } finally {
    fs.rmSync(tempLocalAppData, { recursive: true, force: true });
  }
});

test('usesCachedBinaryWhenSha256Matches', async () => {
  const fakeExeContent = Buffer.from('MZ-fake-vcx-binary-v1.0.0');
  const validZip = createTestZipBuffer([{ name: 'vcx.exe', content: fakeExeContent }], { deflate: true });
  const validSha256 = sha256Hex(validZip);
  let requestCount = 0;

  const server = http.createServer((req, res) => {
    requestCount += 1;
    if (req.url === '/vcx-win-x64.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(validZip);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const tempLocalAppData = makeTempDir('vcx-cache-');

  try {
    const stderrLogs = [];
    const first = await ensureVcxBinary({
      platform: 'win32',
      arch: 'x64',
      localAppData: tempLocalAppData,
      version: '1.0.0',
      assetName: 'vcx-win-x64.zip',
      sha256: validSha256,
      releaseBaseUrl: baseUrl,
      log: (msg) => stderrLogs.push(msg)
    });

    assert.equal(first.cached, false);
    assert.equal(requestCount, 1);
    assert.equal(fs.existsSync(first.binaryPath), true);
    assert.deepEqual(fs.readFileSync(first.binaryPath), fakeExeContent);
    assert.equal(
      first.binaryPath,
      path.join(tempLocalAppData, 'Vietcodex', 'bin', 'vcx-1.0.0', 'vcx.exe')
    );

    // Close the HTTP server to prove the cached run makes zero network requests.
    await new Promise((resolve) => server.close(resolve));

    const second = await ensureVcxBinary({
      platform: 'win32',
      arch: 'x64',
      localAppData: tempLocalAppData,
      version: '1.0.0',
      assetName: 'vcx-win-x64.zip',
      sha256: validSha256,
      releaseBaseUrl: baseUrl,
      log: (msg) => stderrLogs.push(msg)
    });

    assert.equal(second.cached, true);
    assert.equal(second.binaryPath, first.binaryPath);
    assert.equal(requestCount, 1);

    // Corrupting the cached vcx.exe must invalidate the cache and fail when offline.
    fs.writeFileSync(first.binaryPath, Buffer.from('corrupted-exe'));
    await assert.rejects(
      () => ensureVcxBinary({
        platform: 'win32',
        arch: 'x64',
        localAppData: tempLocalAppData,
        version: '1.0.0',
        assetName: 'vcx-win-x64.zip',
        sha256: validSha256,
        releaseBaseUrl: baseUrl
      }),
      /.+/
    );
  } finally {
    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(tempLocalAppData, { recursive: true, force: true });
  }
});

test('downloadsFromReleaseUrlAndFailsHardOnSha256Mismatch', async () => {
  const validExe = Buffer.from('MZ-valid-vcx-binary');
  const validZip = createTestZipBuffer([{ name: 'vcx.exe', content: validExe }], { deflate: true });
  const expectedSha256 = sha256Hex(validZip);

  const tamperedExe = Buffer.from('MZ-tampered-vcx-binary');
  const tamperedZip = createTestZipBuffer([{ name: 'vcx.exe', content: tamperedExe }], { deflate: true });

  const zipSlipZip = createTestZipBuffer([
    { name: '../../evil.txt', content: 'pwned' },
    { name: 'vcx.exe', content: validExe }
  ]);
  const zipSlipSha = sha256Hex(zipSlipZip);

  const server = http.createServer((req, res) => {
    if (req.url === '/redirect/vcx-win-x64.zip') {
      res.writeHead(302, { Location: '/valid/vcx-win-x64.zip' });
      res.end();
      return;
    }
    if (req.url === '/valid/vcx-win-x64.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(validZip);
      return;
    }
    if (req.url === '/tampered/vcx-win-x64.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(tamperedZip);
      return;
    }
    if (req.url === '/zipslip/vcx-win-x64.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(zipSlipZip);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const rootUrl = `http://127.0.0.1:${address.port}`;
  const tempLocalAppData = makeTempDir('vcx-sha-');

  try {
    const paths = getInstallPaths({
      localAppData: tempLocalAppData,
      version: '1.0.0',
      assetName: 'vcx-win-x64.zip',
      releaseBaseUrl: `${rootUrl}/tampered`
    });

    await assert.rejects(
      () => ensureVcxBinary({
        platform: 'win32',
        arch: 'x64',
        localAppData: tempLocalAppData,
        version: '1.0.0',
        assetName: 'vcx-win-x64.zip',
        sha256: expectedSha256,
        releaseBaseUrl: `${rootUrl}/tampered`
      }),
      /SHA-?256.*mismatch/i
    );

    assert.equal(fs.existsSync(paths.binaryPath), false, 'tampered binary must never be extracted');
    if (fs.existsSync(paths.installDir)) {
      assert.deepEqual(fs.readdirSync(paths.installDir), [], 'no leftover temp or bad files allowed');
    }

    // Also guard against Zip Slip traversal even if checksum matches.
    await assert.rejects(
      () => ensureVcxBinary({
        platform: 'win32',
        arch: 'x64',
        localAppData: tempLocalAppData,
        version: '1.0.0',
        assetName: 'vcx-win-x64.zip',
        sha256: zipSlipSha,
        releaseBaseUrl: `${rootUrl}/zipslip`
      }),
      /unsafe|traversal|outside/i
    );
    assert.equal(fs.existsSync(path.join(tempLocalAppData, 'Vietcodex', 'evil.txt')), false);

    // Confirm 302 redirect + valid checksum download & verification succeeds cleanly.
    const verified = await ensureVcxBinary({
      platform: 'win32',
      arch: 'x64',
      localAppData: tempLocalAppData,
      version: '1.0.0',
      assetName: 'vcx-win-x64.zip',
      sha256: expectedSha256,
      releaseBaseUrl: `${rootUrl}/redirect`
    });
    assert.equal(verified.cached, false);
    assert.deepEqual(fs.readFileSync(verified.binaryPath), validExe);
    const shaCheck = await verifyFileSha256(verified.binaryPath, sha256Hex(validExe));
    assert.equal(shaCheck.valid, true);

    // Direct downloadWithRedirects sanity check.
    const dlTarget = path.join(tempLocalAppData, 'direct-dl.zip');
    await downloadWithRedirects(`${rootUrl}/redirect/vcx-win-x64.zip`, dlTarget);
    assert.equal((await verifyFileSha256(dlTarget, expectedSha256)).valid, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempLocalAppData, { recursive: true, force: true });
  }
});

test('forwardsAllowedRootAndOfflineArgsToVcxMcp', async () => {
  assert.deepEqual(
    buildVcxMcpArgs(['--allowed-root', 'C:\\Users\\Demo\\Documents', '--offline']),
    ['mcp', '--allowed-root', 'C:\\Users\\Demo\\Documents', '--offline']
  );

  assert.deepEqual(
    buildVcxMcpArgs(['mcp', '--allowed-root=C:\\Work', '--offline']),
    ['mcp', '--allowed-root=C:\\Work', '--offline']
  );

  const tempDir = makeTempDir('vcx-forward-');
  const fakeExe = path.join(tempDir, 'vcx.exe');
  fs.writeFileSync(fakeExe, 'MZ-fake');

  let capturedCall = null;
  const mockSpawn = (command, args, options) => {
    capturedCall = { command, args, options };
    const listeners = new Map();
    const child = {
      on(event, handler) {
        listeners.set(event, handler);
        if (event === 'exit') {
          setImmediate(() => handler(0, null));
        }
        return child;
      },
      kill() {}
    };
    return child;
  };

  try {
    const stdoutWrites = [];
    const stderrWrites = [];
    const exitCode = await launchMcpServer(
      ['--allowed-root', 'C:\\Clients\\Acme', '--offline'],
      {
        platform: 'win32',
        arch: 'x64',
        env: { VCX_BIN_PATH: fakeExe },
        spawnImpl: mockSpawn,
        stdout: { write: (chunk) => stdoutWrites.push(chunk) },
        stderr: { write: (chunk) => stderrWrites.push(chunk) }
      }
    );

    assert.equal(exitCode, 0);
    assert.equal(stdoutWrites.length, 0, 'Node wrapper must never write anything to stdout');
    assert.ok(capturedCall, 'spawnImpl must be invoked');
    assert.equal(capturedCall.command, fakeExe);
    assert.deepEqual(capturedCall.args, ['mcp', '--allowed-root', 'C:\\Clients\\Acme', '--offline']);
    assert.equal(capturedCall.options.stdio, 'inherit');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('cleansUpPartialDownloadWithoutFileLockOnMidStreamAbort', async () => {
  const tempRoot = makeTempDir('vcx-abort-');
  const tempLocalAppData = path.join(tempRoot, 'localappdata');
  const directDest = path.join(tempRoot, 'direct-partial.zip');
  const timeoutDest = path.join(tempRoot, 'timeout-partial.zip');
  const beforeTempDirs = new Set(
    fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('vcx-dl-'))
  );

  const activeSockets = new Set();
  const server = http.createServer((req, res) => {
    activeSockets.add(req.socket);
    req.socket.on('close', () => activeSockets.delete(req.socket));

    if (req.url === '/abort/vcx-win-x64.zip') {
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': '65536'
      });
      res.write(Buffer.from('PK\x03\x04partial-stream-bytes'));
      setTimeout(() => {
        if (!req.socket.destroyed) {
          req.socket.destroy();
        }
      }, 20);
      return;
    }

    if (req.url === '/hang/vcx-win-x64.zip') {
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': '65536'
      });
      res.write(Buffer.from('PK\x03\x04slow-chunk'));
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await assert.rejects(
      () => downloadWithRedirects(`${baseUrl}/abort/vcx-win-x64.zip`, directDest),
      /aborted|closed|socket|ECONNRESET|premature/i
    );
    assert.equal(fs.existsSync(directDest), false, 'aborted download must unlink partial file');

    await assert.rejects(
      () => downloadWithRedirects(`${baseUrl}/hang/vcx-win-x64.zip`, timeoutDest, { timeoutMs: 60 }),
      /timed out/i
    );
    assert.equal(fs.existsSync(timeoutDest), false, 'timed-out download must unlink partial file');

    await assert.rejects(
      () => ensureVcxBinary({
        platform: 'win32',
        arch: 'x64',
        localAppData: tempLocalAppData,
        version: '1.0.0',
        assetName: 'vcx-win-x64.zip',
        sha256: 'a'.repeat(64),
        releaseBaseUrl: `${baseUrl}/abort`
      }),
      /aborted|closed|socket|ECONNRESET|premature/i
    );

    const afterTempDirs = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('vcx-dl-'));
    const leaked = afterTempDirs.filter((name) => !beforeTempDirs.has(name));
    assert.deepEqual(leaked, [], 'ensureVcxBinary must leave zero leaked vcx-dl-* temp folders');
  } finally {
    for (const sock of activeSockets) {
      sock.destroy();
    }
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
