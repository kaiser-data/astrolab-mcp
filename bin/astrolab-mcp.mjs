#!/usr/bin/env node
// Astrolab MCP server over stdio.
//   npx -y github:kaiser-data/astrolab-mcp
// Env: ASTROLAB_DIR (local star-astrolab checkout), ASTROLAB_URL, ASTROLAB_CACHE_HOURS.

import { createInterface } from 'node:readline';
import { createMcpServer } from '../src/server.mjs';
import { createSource } from '../src/data.mjs';

const log = (m) => process.stderr.write(`astrolab-mcp: ${m}\n`);

let source;
try {
  source = createSource({ log });
} catch (e) {
  log(e.message);
  process.exit(1);
}
log(`serving from ${source.describe}`);

const server = createMcpServer(source);
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');

createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', async (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  const out = await server.handleMessage(msg);
  if (out != null) send(out);
});
