// Runs the built CLI against a mock Blablador server and a fake `claude` binary.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { fileURLToPath } from 'node:url';
import { RAW } from './fixture.mjs';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const KEY = 'blablador-' + 'ab12'.repeat(16);
const PNG = Buffer.from('89504e470d0a1a0a00', 'hex');
const posix = process.platform !== 'win32';
let server, base, home, mode, hits;

before(async () => {
  server = http.createServer((q, s) => {
    hits.push(q.url);
    if (q.url.startsWith('/search')) { s.setHeader('content-type', 'application/json'); return s.end(JSON.stringify({ auth: q.headers.authorization, results: [{ title: 'T', url: 'https://a.example', content: 'x  y', publishedDate: '2026-01-02T00:00:00' }, { title: 'bad', url: 'javascript:1' }] })); }
    if (mode === 'redirect') { s.writeHead(302, { location: 'http://127.0.0.1:1/steal' }); return s.end(); }
    if (mode === 'down') { s.writeHead(500); return s.end(); }
    if (mode === 'limited') { s.writeHead(429, { 'retry-after': '60' }); return s.end(); }
    if (q.headers.authorization !== `Bearer ${KEY}`) { s.writeHead(401); return s.end('{}'); }
    if (q.url.endsWith('/speech')) return s.end('ID3audio');
    s.setHeader('content-type', 'application/json');
    s.end(JSON.stringify(q.url.endsWith('/models') ? { data: RAW } : q.url.endsWith('/rerank') ? { results: [{ index: 0, relevance_score: 0.1 }, { index: 1, relevance_score: 0.9 }] }
      : q.url.includes('/images/') ? { data: [{ b64_json: PNG.toString('base64') }] }
      : q.url.endsWith('/transcriptions') ? { text: 'hi there', segments: [{ start: 61.5, text: ' hi there' }] }
      : q.url.endsWith('/completions') ? { choices: [{ message: { content: 'page text' }, finish_reason: 'stop' }] } : { content: [{ type: 'tool_use' }] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'bbc-')); mode = 'ok'; hits = []; });

function fakeClaude() {
  const p = path.join(home, 'claude');
  fs.writeFileSync(p, `#!${process.execPath}
const a = process.argv.slice(2);
if (a.at(-1) === '--help') { console.log('CLAUDE HELP ' + a.join(' ')); process.exit(0); }
if (a[0] === '--version') { console.log('2.1.358 (Claude Code)'); process.exit(0); }
const s = JSON.parse(require('fs').readFileSync(a[a.indexOf('--settings') + 1], 'utf8'));
const key = require('child_process').execSync(s.apiKeyHelper, { encoding: 'utf8' }).trim();
console.log(JSON.stringify({ a, s, key, env: process.env }));
process.exit(7);
`, { mode: 0o755 });
  return p;
}

function cli(args, { input = '', env = {} } = {}) {
  return new Promise((resolve) => {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(BLABLADOR|ANTHROPIC|CLAUDE)/.test(k)));
    const c = spawn(process.execPath, [CLI, ...args], { env: { ...clean, BLABLADOR_CODE_HOME: path.join(home, "it's cfg"), BLABLADOR_CODE_NO_KEYCHAIN: '1', BLABLADOR_BASE_URL: base, ...env } });
    let out = '', err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code, out, err }));
    c.stdin.end(input);
  });
}
const cfg = (f) => path.join(home, "it's cfg", f);

test('login validates, stores privately, logout removes', async () => {
  const bad = await cli(['login'], { input: 'blablador-wrongwrong' });
  assert.equal(bad.code, 1);
  assert.match(bad.err, /rejected the API key/);
  assert.ok(!fs.existsSync(cfg('credentials')));
  const ok = await cli(['login'], { input: `  ${KEY}\n` });
  assert.equal(ok.code, 0, ok.err);
  assert.ok(!(ok.out + ok.err).includes(KEY));
  if (posix) assert.equal(fs.statSync(cfg('credentials')).mode & 0o777, 0o600);
  await cli(['logout']);
  assert.ok(!fs.existsSync(cfg('credentials')));
});

test('launch isolates Claude Code and hands over the key only through the helper', { skip: !posix }, async () => {
  const claude = fakeClaude();
  await cli(['login'], { input: KEY });
  const r = await cli(['--model', 'kimi', '-p', 'hello world', '--verbose'], { env: { BLABLADOR_CODE_CLAUDE: claude, ANTHROPIC_API_KEY: 'sk-original', CLAUDE_CONFIG_DIR: '/elsewhere' } });
  assert.equal(r.code, 7, r.err); // exit code is passed through
  const got = JSON.parse(r.out);
  assert.deepEqual(got.a.slice(3), ['--model', 'alias-kimi-k31-pro[1m]', '-p', 'hello world', '--verbose']);
  assert.equal(got.key, KEY);
  assert.equal(got.env.ANTHROPIC_BASE_URL, base);
  assert.equal(got.env.CLAUDE_CONFIG_DIR, cfg('claude'));
  assert.equal(got.env.ANTHROPIC_API_KEY, undefined);
  assert.ok(!JSON.stringify([got.a, got.s, got.env]).includes(KEY));
});

test('a model saved in /model is used next time, and survives its removal', { skip: !posix }, async () => {
  const env = { BLABLADOR_CODE_CLAUDE: fakeClaude() };
  await cli(['login'], { input: KEY });
  fs.mkdirSync(cfg('claude'), { recursive: true });
  fs.writeFileSync(cfg('claude/settings.json'), '{"model":"alias-kimi-k31-pro[1m]"}');
  assert.equal(JSON.parse((await cli(['-p', 'x'], { env })).out).env.ANTHROPIC_MODEL, 'alias-kimi-k31-pro[1m]');
  fs.writeFileSync(cfg('claude/settings.json'), '{"model":"alias-retired"}');
  const r = await cli(['-p', 'x'], { env });
  assert.equal(JSON.parse(r.out).env.ANTHROPIC_MODEL, 'alias-code[1m]');
  assert.match(r.err, /no longer available/);
});

test('catalog is cached, and used when the service is down', async () => {
  await cli(['login'], { input: KEY });
  await cli(['models']);
  const n = hits.length;
  assert.match((await cli(['models'])).out, /Kimi K3.1 Pro/);
  assert.equal(hits.length, n);
  mode = 'down';
  assert.equal((await cli(['models', '--refresh'])).code, 0);
});

test('failures are explained', async () => {
  assert.match((await cli(['models'])).err, /No API key stored/);
  mode = 'limited';
  const r = await cli(['login'], { input: KEY });
  assert.match(r.err, /Wait 60 seconds/);
  assert.equal(hits.length, 1); // no retry
});

test('the key is never sent to a redirect target or over plain HTTP', async () => {
  mode = 'redirect';
  assert.equal((await cli(['login'], { input: KEY })).code, 1);
  const r = await cli(['login'], { input: KEY, env: { BLABLADOR_BASE_URL: 'http://example.com' } });
  assert.match(r.err, /must use https/);
});

test('doctor passes against a healthy service and fails without a key', { skip: !posix }, async () => {
  const env = { BLABLADOR_CODE_CLAUDE: fakeClaude() };
  assert.equal((await cli(['doctor'], { env })).code, 1);
  await cli(['login'], { input: KEY });
  const r = await cli(['doctor'], { env });
  assert.equal(r.code, 0, r.out + r.err);
});

test('help reaches both our commands and Claude Code, and never runs anything', { skip: !posix }, async () => {
  const env = { BLABLADOR_CODE_CLAUDE: fakeClaude() };
  const out = async (...a) => { const r = await cli(a, { env }); assert.equal(r.code, 0, r.err); return r.out; };
  assert.match(await out('--help'), /Choose a model/);
  assert.equal(await out('models', '--help'), await out('help', 'models'));
  assert.match(await out('login', '-h'), /Asks for an API key/);
  assert.equal(await out('help', 'claude'), 'CLAUDE HELP --help\n');
  assert.equal(await out('claude', '--help'), 'CLAUDE HELP --help\n');
  assert.equal(await out('--', '--help'), 'CLAUDE HELP --help\n');
  assert.equal(await out('help', 'mcp'), 'CLAUDE HELP mcp --help\n');
  assert.equal(await out('mcp', 'add', '--help'), 'CLAUDE HELP mcp add --help\n');
  assert.equal(hits.length, 0);
});

test('`claude` and `--` reach commands that share a name with ours', { skip: !posix }, async () => {
  const env = { BLABLADOR_CODE_CLAUDE: fakeClaude() };
  await cli(['login'], { input: KEY });
  for (const prefix of ['claude', '--']) assert.deepEqual(JSON.parse((await cli([prefix, 'doctor'], { env })).out).a.slice(3), ['doctor']);
  assert.deepEqual(JSON.parse((await cli(['fix the models page'], { env })).out).a.slice(3), ['fix the models page']);
});

test('a typo stops with a suggestion; no key in a script is a clear error', async () => {
  const r = await cli(['modles']);
  assert.equal(r.code, 1);
  assert.match(r.err, /Did you mean `blablador-code models`/);
  assert.match((await cli(['-p', 'hi'])).err, /No API key stored. Run `blablador-code setup`/);
});

async function mcp(messages, env = {}, cwd = home) {
  const input = messages.map((m, i) => JSON.stringify({ jsonrpc: '2.0', ...(m.note ? {} : { id: i }), ...m })).join('\n') + '\n';
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^BLABLADOR/.test(k)));
  const c = spawn(process.execPath, [CLI, 'mcp-server'], { cwd, env: { ...clean, BLABLADOR_CODE_HOME: cfg(''), BLABLADOR_CODE_NO_KEYCHAIN: '1', BLABLADOR_BASE_URL: base, BLABLADOR_SEARCH_URL: base, ...env } });
  const want = messages.filter((m) => !m.note).length;
  const got = {};
  let buf = '';
  c.stdin.write(input);
  await new Promise((resolve, reject) => {
    c.stdout.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) { const m = JSON.parse(l); got[m.id] = m; }
      if (Object.keys(got).length === want) resolve();
    });
    c.on('exit', () => reject(new Error('server exited early')));
  });
  const closed = new Promise((r) => { c.removeAllListeners('exit'); c.on('exit', r); });
  c.stdin.end();
  assert.equal(await closed, 0);
  return got;
}
const use = (name, args) => ({ method: 'tools/call', params: { name, arguments: args } });
const body = (r) => r.result.content[0].text;

test('MCP server: handshake, tool list, unknown methods', async () => {
  const r = await mcp([
    { method: 'initialize', params: { protocolVersion: '2025-06-18' } }, { method: 'initialize', params: { protocolVersion: '2099-01-01' } },
    { method: 'tools/list' }, { method: 'server/discover' }, use('nope', {}), { method: 'ping' }, { note: true, method: 'notifications/initialized' },
  ]);
  assert.equal(r[0].result.protocolVersion, '2025-06-18');
  assert.equal(r[1].result.protocolVersion, '2025-11-25');
  assert.deepEqual(r[2].result.tools.map((t) => t.name), ['web_search', 'ocr', 'rerank', 'generate_image', 'text_to_speech', 'transcribe']);
  assert.ok(r[2].result.tools.every((t) => !('run' in t)));
  assert.equal(r[3].error.code, -32601);
  assert.equal(r[4].error.code, -32602);
  assert.deepEqual(r[5].result, {});
});

test('MCP tools: results, bad input, and only images or PDFs are uploaded', async () => {
  await cli(['login'], { input: KEY });
  const png = path.join(home, 'a.png'), secret = path.join(home, 'secret.png');
  fs.writeFileSync(png, Buffer.from('89504e470d0a1a0a00', 'hex'));
  fs.writeFileSync(secret, 'PASSWORD=1');
  const n = hits.length;
  const r = await mcp([use('web_search', { query: 'q', time_range: 'month' }), use('rerank', { query: 'q', documents: ['low', 'high'] }), use('ocr', { path: png }),
    use('ocr', { path: secret }), use('web_search', { query: ' ' }), use('web_search', { query: 'q', time_range: 'week' }), use('rerank', { query: 'q', documents: 'x' })]);
  assert.match(body(r[0]), /1\. T\n {3}https:\/\/a\.example\n {3}Published: 2026-01-02\n {3}x y$/);
  assert.match(body(r[1]), /^1\. \[document 1, score 0\.900\] high/);
  assert.equal(body(r[2]), 'page text');
  for (const i of [3, 4, 5, 6]) assert.equal(r[i].result.isError, true);
  assert.equal(hits.length - n, 3);
});

test('MCP tools explain failures without a key and when rate limited', async () => {
  assert.match(body((await mcp([use('rerank', { query: 'q', documents: ['a'] })]))[0]), /No API key stored/);
  await cli(['login'], { input: KEY });
  mode = 'limited';
  assert.match(body((await mcp([use('rerank', { query: 'q', documents: ['a'] })]))[0]), /Wait 60 seconds/);
});

test('sessions load the MCP server unless tools are turned off', { skip: !posix }, async () => {
  const env = { BLABLADOR_CODE_CLAUDE: fakeClaude() };
  await cli(['login'], { input: KEY });
  const on = JSON.parse((await cli(['hi'], { env })).out).a;
  const conf = JSON.parse(fs.readFileSync(on[0].replace('--mcp-config=', ''), 'utf8'));
  assert.deepEqual(conf.mcpServers.blablador.args.slice(1), ['mcp-server']);
  assert.ok(!JSON.stringify(conf).includes(KEY));
  fs.writeFileSync(cfg('config.json'), '{"tools":false}');
  assert.equal(JSON.parse((await cli(['hi'], { env })).out).a[0], '--settings');
});

test('generated files stay in the session folder and never overwrite', async () => {
  await cli(['login'], { input: KEY });
  const work = path.join(home, 'work');
  fs.mkdirSync(path.join(work, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(work, 'cat.png'), 'mine');
  if (posix) fs.symlinkSync(home, path.join(work, 'link'));
  const n = hits.length;
  const r = await mcp([
    use('generate_image', { prompt: 'a cat', output_path: 'cat.jpg' }), use('text_to_speech', { text: 'hi', output_path: 'sub/a.mp3' }),
    use('generate_image', { prompt: 'x', output_path: '../out.png' }), use('text_to_speech', { text: 'x', output_path: posix ? 'link/a.mp3' : '../a.mp3' }),
    use('generate_image', { prompt: 'x', size: '9999x1' }), use('generate_image', { prompt: 'x', image: '/etc/hosts' }), use('generate_image', { prompt: 'x', model: 'constructor' }),
  ], {}, work);
  assert.match(body(r[0]), /cat-2\.png$/);
  assert.equal(fs.readFileSync(path.join(work, 'cat.png'), 'utf8'), 'mine');
  assert.ok(fs.existsSync(path.join(work, 'sub', 'a.mp3')));
  for (const i of [2, 3, 4, 5, 6]) assert.equal(r[i].result.isError, true, body(r[i]));
  assert.equal(hits.length - n, 2);
});

test('image editing and transcription upload only the right kind of file', async () => {
  await cli(['login'], { input: KEY });
  fs.writeFileSync(path.join(home, 'a.png'), PNG);
  fs.writeFileSync(path.join(home, 'a.mp3'), 'ID3xxxx');
  fs.writeFileSync(path.join(home, 'notes.mp3'), 'PASSWORD=1');
  const r = await mcp([use('generate_image', { prompt: 'blue', image: 'a.png' }), use('transcribe', { path: 'a.mp3' }), use('transcribe', { path: 'a.mp3', timestamps: true }), use('transcribe', { path: 'notes.mp3' })]);
  assert.match(body(r[0]), /image\.png$/);
  assert.equal(body(r[1]), 'hi there');
  assert.equal(body(r[2]), '[00:01:01] hi there');
  assert.equal(r[3].result.isError, true);
});

test('import copies chosen items, leaves the originals alone, and keeps existing ones', async () => {
  const env = { HOME: home, USERPROFILE: home };
  assert.match((await cli(['import'], { env })).out, /Nothing to import/);
  const w = (f, t) => { const p = path.join(home, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
  w('.claude/CLAUDE.md', 'Be kind.\n@extra.md\nmail a@b.c');
  w('.claude/skills/greet/SKILL.md', 'hi');
  w('.claude/skills/synced/x/SKILL.md', 'not a skill at this level');
  const state = JSON.stringify({ oauthAccount: 'private', mcpServers: { notes: { command: 'notes', env: { TOKEN: 't0ken' } }, web: { type: 'http', url: 'https://x' } } });
  w('.claude.json', state);
  fs.mkdirSync(cfg('claude'), { recursive: true });
  fs.writeFileSync(cfg('claude/.claude.json'), '{"theme":"dark","mcpServers":{"web":{"url":"mine"}}}');

  const list = await cli(['import'], { env });
  assert.match(list.out, /claude-md skill:greet mcp:notes mcp:web, or all/);
  assert.ok(!fs.existsSync(cfg('claude/CLAUDE.md')));
  assert.equal((await cli(['import', 'mcp:nope'], { env })).code, 1);

  const r = await cli(['import', 'all'], { env });
  assert.equal(r.code, 0, r.err);
  assert.ok(!r.out.includes('t0ken'));
  assert.match(r.out, /not copied: extra\.md/);
  assert.match(r.out, /skipped {3}web/);
  assert.equal(fs.readFileSync(cfg('claude/skills/greet/SKILL.md'), 'utf8'), 'hi');
  const now = JSON.parse(fs.readFileSync(cfg('claude/.claude.json'), 'utf8'));
  assert.deepEqual([now.theme, now.oauthAccount, now.mcpServers.web.url, now.mcpServers.notes.command], ['dark', undefined, 'mine', 'notes']);
  assert.equal(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'), state);
  await cli(['import', '--replace', 'mcp:web'], { env });
  assert.equal(JSON.parse(fs.readFileSync(cfg('claude/.claude.json'), 'utf8')).mcpServers.web.url, 'https://x');
});

test('many sessions can start at the same moment', { skip: !posix }, async () => {
  const env = { BLABLADOR_CODE_CLAUDE: fakeClaude() };
  await cli(['login'], { input: KEY });
  await cli(['models']);
  const runs = await Promise.all(Array.from({ length: 12 }, (_, i) => cli(['--settings', `{"n":${i % 3}}`, 'hi'], { env })));
  for (const r of runs) assert.equal(r.code, 7, r.err);
});

test('a reader that stops early causes no error', { skip: !posix }, async () => {
  await cli(['login'], { input: KEY });
  const c = spawn(process.execPath, [CLI, 'status'], { env: { ...process.env, BLABLADOR_CODE_HOME: path.join(home, "it's cfg"), BLABLADOR_CODE_NO_KEYCHAIN: '1', BLABLADOR_BASE_URL: base } });
  c.stdout.destroy();
  let err = '';
  c.stderr.on('data', (d) => { err += d; });
  assert.equal(await new Promise((r) => c.on('close', r)), 0, err);
  assert.equal(err, '');
});
