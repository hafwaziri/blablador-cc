// Opt-in: a few small requests with your stored key. Run with `npm run test:live`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readKey } from '../dist/credentials.js';

if (!readKey()) { console.log('No key stored; skipping live tests.'); process.exit(0); }
const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const run = (cwd, ...args) => new Promise((resolve) => {
  const c = spawn(process.execPath, [CLI, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000 });
  let out = '';
  c.stdout.on('data', (d) => { out += d; });
  c.on('close', (code) => resolve({ code, out }));
});
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bbc-live-'));

const checks = {
  async 'reads and writes files'() {
    const d = tmp();
    fs.writeFileSync(path.join(d, 'note.txt'), 'The secret fruit is mango.\n');
    await run(d, '-p', 'Read note.txt, then write fruit.txt containing only the fruit name.', '--allowedTools', 'Read,Write');
    assert.match(fs.readFileSync(path.join(d, 'fruit.txt'), 'utf8'), /mango/i);
  },
  async 'keeps permission checks'() {
    const d = tmp();
    await run(d, '--model', 'fast', '-p', 'Use Bash to run: touch denied.txt');
    assert.ok(!fs.existsSync(path.join(d, 'denied.txt')));
  },
  async 'returns structured output'() {
    const r = await run(tmp(), '-p', 'What is 6*7?', '--output-format', 'json', '--json-schema',
      '{"type":"object","properties":{"answer":{"type":"integer"}},"required":["answer"]}');
    assert.equal(JSON.parse(r.out).structured_output.answer, 42);
  },
  async 'searches the web'() {
    const r = await run(tmp(), '-p', 'Use the web_search tool to find the Python website. Give only its URL.', '--allowedTools', 'mcp__blablador__web_search');
    assert.match(r.out, /python\.org/);
  },
};
await Promise.all(Object.entries(checks).map(async ([name, fn]) => {
  try { await fn(); console.log(`ok    ${name}`); } catch (e) { console.log(`FAIL  ${name}: ${e.message}`); process.exitCode = 1; }
}));
