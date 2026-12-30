// Runs the installed Claude Code against a mock Blablador, to notice when an update breaks us. Needs no key.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RAW } from './fixture.mjs';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const KEY = 'blablador-' + 'ab12'.repeat(16);

function reply(s, model, block) {
  const send = (type, data) => s.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const tool = block.type === 'tool_use';
  s.writeHead(200, { 'content-type': 'text/event-stream' });
  send('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
  send('content_block_start', { index: 0, content_block: tool ? { ...block, input: {} } : { type: 'text', text: '' } });
  send('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block.text } });
  send('content_block_stop', { index: 0 });
  send('message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
  send('message_stop', {});
  s.end();
}

/** One `-p` session. The mock first asks to read `target(home)`, if given, and then answers "all done". */
async function session({ target, prompt = 'hello', args = [] } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bbc-claude-'));
  const config = path.join(home, 'config'), work = path.join(home, 'work');
  fs.mkdirSync(config);
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(config, 'credentials'), KEY, { mode: 0o600 });
  fs.writeFileSync(path.join(work, 'note.txt'), 'mango');
  const requests = [];
  let asked = false;
  const server = http.createServer(async (q, s) => {
    let body = '';
    for await (const c of q) body += c;
    if (q.url.startsWith('/v1/models')) return s.end(JSON.stringify({ data: RAW }));
    if (!q.url.startsWith('/v1/messages') || q.url.includes('count_tokens')) { s.writeHead(404); return s.end('{}'); }
    const m = JSON.parse(body);
    requests.push({ auth: q.headers.authorization, body, ...m });
    const read = target && !asked && m.tools?.some((t) => t.name === 'Read');
    if (read) asked = true;
    reply(s, m.model, read ? { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: target(home) } } : { type: 'text', text: 'all done' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const env = { ...process.env, BLABLADOR_CODE_HOME: config, BLABLADOR_BASE_URL: `http://127.0.0.1:${server.address().port}`, BLABLADOR_CODE_NO_KEYCHAIN: '1' };
  delete env.BLABLADOR_API_KEY;
  delete env.BLABLADOR_API_TOKEN;
  const out = await new Promise((resolve) => {
    const c = spawn(process.execPath, [CLI, '-p', prompt, ...args], { cwd: work, env, stdio: ['ignore', 'pipe', 'inherit'], timeout: 60_000 });
    let text = '';
    c.stdout.on('data', (d) => { text += d; });
    c.on('close', () => resolve(text));
  });
  server.closeAllConnections();
  server.close();
  return { out, requests };
}
const inConfig = (home) => path.join(home, 'config', 'credentials');
const inWork = (home) => path.join(home, 'work', 'note.txt');

const checks = {
  async 'sends the right model, key and tools'() {
    const { out, requests } = await session();
    assert.match(out, /all done/);
    const main = requests.find((r) => r.tools?.length);
    assert.equal(main.model, 'alias-code');
    assert.ok(requests.every((r) => r.auth === `Bearer ${KEY}`));
    assert.ok(main.body.includes('mcp__blablador__web_search'));
    assert.ok(!main.tools.some((t) => t.name === 'WebSearch'));
  },
  async 'switches model with --model'() {
    const { requests } = await session({ args: ['--model', 'kimi'] });
    assert.equal(requests.find((r) => r.tools?.length).model, 'alias-kimi-k31-pro');
  },
  async 'runs tools and returns their result'() {
    const { requests } = await session({ target: inWork });
    assert.ok(requests.some((r) => r.body.includes('tool_result') && r.body.includes('mango')));
  },
  async 'keeps the key file unreadable'() {
    const { requests } = await session({ target: inConfig, args: ['--allowedTools', 'Read'] });
    assert.ok(requests.some((r) => r.body.includes('tool_result')));
    assert.ok(!requests.some((r) => r.body.includes(KEY)));
  },
  async 'knows the context limit of each model'() {
    const limit = async (model) => (await session({ prompt: '/context', args: ['--model', model] })).out.match(/Tokens:\D+[\d.]+k? \/ ([\d.]+[km])/)?.[1];
    assert.deepEqual(await Promise.all(['fast', 'code', 'kimi'].map(limit)), ['131.1k', '262.1k', '1m']);
  },
};
await Promise.all(Object.entries(checks).map(async ([name, fn]) => {
  try { await fn(); console.log(`ok    ${name}`); } catch (e) { console.log(`FAIL  ${name}: ${e.message}`); process.exitCode = 1; }
}));
