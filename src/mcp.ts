import readline from 'node:readline';
import { readKey, redact } from './credentials.js';
import { TOOLS } from './tools.js';

/** MCP revisions whose handshake and tool messages this server speaks. */
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

interface Message { id?: string | number; method?: string; params?: Record<string, unknown> }

/** A tools-only MCP server on stdin/stdout: one JSON-RPC message per line. */
export async function serveMcp(version: string): Promise<void> {
  const running = new Map<string | number, AbortController>();
  const send = (m: object) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');

  async function call(id: string | number, params: Record<string, unknown>): Promise<void> {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return void send({ id, error: { code: -32602, message: `Unknown tool: ${String(params.name)}` } });
    const abort = new AbortController();
    running.set(id, abort);
    let result: object;
    try {
      result = { content: [{ type: 'text', text: await tool.run((params.arguments ?? {}) as Record<string, unknown>, abort.signal) }] };
    } catch (e) {
      const err = e as Error;
      const message = err.name === 'TimeoutError' ? 'Blablador took too long to answer.'
        : err.message === 'fetch failed' ? 'Could not reach Blablador. Check the network connection.' : err.message;
      result = { isError: true, content: [{ type: 'text', text: redact(message, readKey()?.key) }] };
    }
    running.delete(id);
    if (!abort.signal.aborted) send({ id, result });
  }

  for await (const line of readline.createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    let m: Message;
    try { m = JSON.parse(line) as Message; } catch { send({ id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
    const params = m?.params ?? {};
    if (m?.method === 'notifications/cancelled') running.get(params.requestId as string | number)?.abort();
    if (m?.id === undefined || !m.method) continue;
    const { id } = m;
    switch (m.method) {
      case 'initialize':
        send({ id, result: {
          protocolVersion: VERSIONS.includes(params.protocolVersion as string) ? params.protocolVersion : VERSIONS[0],
          capabilities: { tools: {} }, serverInfo: { name: 'blablador', version },
        } });
        break;
      case 'ping': send({ id, result: {} }); break;
      case 'tools/list': send({ id, result: { tools: TOOLS.map(({ run: _run, ...t }) => t) } }); break;
      case 'tools/call': void call(id, params); break;
      default: send({ id, error: { code: -32601, message: `Method not found: ${m.method}` } });
    }
  }
  for (const a of running.values()) a.abort(); // Claude Code has gone away
}
