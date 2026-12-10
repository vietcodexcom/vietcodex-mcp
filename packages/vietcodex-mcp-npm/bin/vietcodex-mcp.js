#!/usr/bin/env node
'use strict';

const { launchMcpServer } = require('../lib/installer');

launchMcpServer(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    const message = err && err.message ? err.message : String(err);
    process.stderr.write(`[vietcodex-mcp] Error: ${message}\n`);
    process.exitCode = 1;
  });
