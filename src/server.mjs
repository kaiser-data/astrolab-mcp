// Minimal, dependency-free MCP server core (JSON-RPC 2.0, tools only, stateless).
// Transport-agnostic: handleMessage() takes one parsed JSON-RPC message (or a batch)
// and returns the response object(s), or null for notifications.

import { TOOLS, instructionsFor } from './tools.mjs';

export const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'astrolab', title: 'GitHub Astrolab', version: '0.1.0' };

const err = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });

export function createMcpServer({ getIndex, readGuide, fetch = globalThis.fetch, githubToken = null }) {
  const ctx = { fetch, githubToken };
  async function one(msg) {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return err(msg?.id, -32600, 'Invalid Request');
    }
    const isNotification = !('id' in msg);
    const { id, method, params = {} } = msg;
    if (isNotification) return null; // notifications/initialized, cancelled, … need no reply

    try {
      switch (method) {
        case 'initialize': {
          const requested = params.protocolVersion;
          const index = await getIndex();
          return ok(id, {
            protocolVersion: SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: SERVER_INFO,
            instructions: instructionsFor(index),
          });
        }
        case 'ping':
          return ok(id, {});
        case 'tools/list':
          return ok(id, {
            tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })),
          });
        case 'tools/call': {
          const tool = TOOLS.find((t) => t.name === params.name);
          if (!tool) return err(id, -32602, `Unknown tool: ${params.name}`);
          const index = await getIndex();
          try {
            const result = await tool.run(index, readGuide, params.arguments || {}, ctx);
            const text = typeof result.text === 'string' && Object.keys(result).length === 1 ? result.text : JSON.stringify(result);
            return ok(id, { content: [{ type: 'text', text }], isError: false });
          } catch (e) {
            // Tool-level failures go back to the model so it can correct its call.
            return ok(id, { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true });
          }
        }
        case 'resources/list':
          return ok(id, { resources: [] });
        case 'prompts/list':
          return ok(id, { prompts: [] });
        default:
          return err(id, -32601, `Method not found: ${method}`);
      }
    } catch (e) {
      return err(id, -32603, `Internal error: ${e.message}`);
    }
  }

  async function handleMessage(payload) {
    if (Array.isArray(payload)) {
      if (!payload.length) return err(null, -32600, 'Invalid Request');
      const out = (await Promise.all(payload.map(one))).filter(Boolean);
      return out.length ? out : null;
    }
    return one(payload);
  }

  return { handleMessage };
}
