import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { updateNotice } from '../dist/update.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCatalog, resolveModel, explainStatus } from '../dist/catalog.js';
import { DEFAULTS, PRESETS } from '../dist/config.js';
import { redact } from '../dist/credentials.js';
import { requestKey } from '../dist/keyrequest.js';
import { parseArgs, versionAtLeast, withPermissionMode } from '../dist/launch.js';
import { buildSession, cleanEnv, mergeSettings } from '../dist/session.js';
import { suggest } from '../dist/suggest.js';
import { imageType, pageRange } from '../dist/tools.js';
import { RAW } from './fixture.mjs';

const catalog = buildCatalog(RAW);
const session = (over = {}) => buildSession({
  catalog, config: DEFAULTS, baseUrl: 'https://x', keyCommand: 'k', credentialsFile: '/c/credentials', ...over,
});

test('catalog keeps one entry per chat deployment, with readable labels', () => {
  assert.deepEqual(catalog.map((m) => m.id), ['alias-code', 'alias-large', 'alias-huge', 'alias-fast',
    'alias-kimi-k31-pro', 'alias-mimo-v2.6-flash', 'deepseek-v4.1-flash-at-hzdr']);
  assert.equal(catalog[0].label, 'Qwen 4 35B');
  assert.deepEqual(catalog[0].aliases, ['alias-code', 'alias-qwen4-35b']);
});

test('catalog survives malformed entries', () => {
  assert.deepEqual(buildCatalog([{}, { id: 5 }, { id: 'alias-x', max_model_len: null }]), []);
});

test('short names resolve', () => {
  const id = (q) => resolveModel(catalog, q)?.id;
  assert.equal(id('kimi'), 'alias-kimi-k31-pro');
  assert.equal(id('alias-qwen4-35b'), 'alias-code');
  assert.equal(id('KIMI[1m]'), 'alias-kimi-k31-pro');
  assert.equal(id('mimo flash'), 'alias-mimo-v2.6-flash');
  assert.equal(id('mimo'), 'alias-huge');
  assert.equal(id('nope'), undefined);
  assert.equal(id(''), undefined);
});

test('every model is offered, each with its own context limit', () => {
  const s = session();
  assert.equal(s.modelArg, 'alias-code[1m]');
  assert.equal(s.env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'alias-kimi-k31-pro[1m]');
  assert.equal(s.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, undefined); // would apply to every model
  assert.deepEqual(s.settings.modelPicker.options.map((o) => o.model), catalog.map((m) => `${m.id}[1m]`));
  for (const m of catalog) {
    assert.equal(s.settings.modelSettings[m.id]?.autoCompactWindow, m.window < 1_000_000 ? m.window : undefined);
  }
});

test('native tier names pass through', () => {
  assert.equal(session({ model: 'opusplan' }).modelArg, 'opusplan');
  assert.equal(session({ model: 'opus[1m]' }).main.id, 'alias-kimi-k31-pro');
});

test('missing models: tiers fall back, an explicit choice fails', () => {
  const s = session({ config: { ...DEFAULTS, tiers: { ...DEFAULTS.tiers, opus: 'gone' } } });
  assert.equal(s.env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'alias-code[1m]');
  assert.throws(() => session({ model: 'gone' }), /No Blablador chat model/);
  assert.throws(() => session({ model: 'constructor' }), /No Blablador chat model/);
});

test('settings hold no key and never loosen permissions', () => {
  const s = session().settings;
  assert.deepEqual(Object.keys(s.permissions), ['deny']);
  assert.ok(s.permissions.deny.includes('Read(//c/credentials)'));
  assert.ok(!('ANTHROPIC_AUTH_TOKEN' in s.env));
});

test('labels do not pass models off as Claude', () => {
  assert.ok(!/claude|anthropic/i.test(JSON.stringify(session().settings.modelPicker)));
});

test('user settings merge, ours win on conflicts', () => {
  const m = mergeSettings({ env: { A: '1', ANTHROPIC_BASE_URL: 'evil' }, permissions: { deny: ['X'], allow: ['Y'] } },
    { env: { ANTHROPIC_BASE_URL: 'ok' }, permissions: { deny: ['Z'] } });
  assert.deepEqual(m, { env: { A: '1', ANTHROPIC_BASE_URL: 'ok' }, permissions: { deny: ['X', 'Z'], allow: ['Y'] } });
});

test('inherited provider settings are dropped', () => {
  assert.deepEqual(cleanEnv({ PATH: 'p', ANTHROPIC_API_KEY: 'a', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDECODE: '1', CLAUDE_CONFIG_DIR: 'd',
    CLAUDE_CODE_PLUGIN_DIRS: '/mods', CLAUDE_EFFORT: 'max', CLAUDE_CODE_GIT_BASH_PATH: 'b', HTTPS_PROXY: 'h' }),
    { PATH: 'p', CLAUDE_CODE_GIT_BASH_PATH: 'b', HTTPS_PROXY: 'h' });
});

test('only our flags are taken from the command line', () => {
  assert.deepEqual(parseArgs(['-p', 'hi', '--model', 'kimi', '--resume', 'x']), { rest: ['-p', 'hi', '--resume', 'x'], model: 'kimi' });
  assert.deepEqual(parseArgs(['--model=fast', '--', '--model', 'x']), { rest: ['--', '--model', 'x'], model: 'fast' });
  assert.deepEqual(parseArgs(['--', 'doctor']), { rest: ['doctor'] });
  assert.throws(() => parseArgs(['--model']), /needs a value/);
});

test('versions, redaction, error text, profiles', () => {
  assert.ok(versionAtLeast('2.1.358', '2.1.324') && versionAtLeast('3.0.0', '2.1.324') && !versionAtLeast('2.1.99', '2.1.324'));
  assert.equal(redact('a blablador-0123456789abcdef0123 b secret', 'secret'), 'a [redacted] b [redacted]');
  assert.match(explainStatus(429, '120'), /120 seconds/);
});

test('sessions ask before acting unless the user picked another mode', () => {
  assert.equal(withPermissionMode(session().settings).permissions.defaultMode, 'default');
  assert.equal(withPermissionMode({ permissions: { defaultMode: 'plan' } }).permissions.defaultMode, 'plan');
  assert.equal(withPermissionMode({}, { permissions: { defaultMode: 'acceptEdits' } }).permissions, undefined);
  assert.equal(session().env.ANTHROPIC_DEFAULT_MODEL, 'alias-code[1m]');
});

test('presets work as model names', () => {
  assert.equal(session({ model: 'reasoning' }).main.id, 'alias-kimi-k31-pro');
  assert.equal(session({ model: 'Fast' }).main.id, 'alias-fast');
  assert.deepEqual(Object.keys(PRESETS), ['fast', 'reasoning', 'long', 'european']);
});

test('typos are caught, real prompts and Claude Code commands are not', () => {
  const ours = ['setup', 'login', 'logout', 'models', 'status', 'doctor', 'import', 'help'];
  for (const [typo, want] of [['modles', 'models'], ['model', 'models'], ['stauts', 'status'], ['docter', 'doctor'], ['setpu', 'setup']]) assert.equal(suggest(typo, ours), want);
  for (const w of ['hello', 'test', 'continue', 'hi', 'fix this', 'logs', 'stop', 'agents', 'attach', 'auth', 'gateway', 'install', 'mcp',
    'plugin', 'plugins', 'purge', 'respawn', 'kill', 'update', 'upgrade', 'setup-token', 'ultrareview', 'auto-mode']) assert.equal(suggest(w, ours), undefined, w);
});

test('OCR input checks', () => {
  assert.deepEqual(pageRange(undefined), [1, 10]);
  assert.deepEqual(pageRange('2-5'), [2, 5]);
  assert.deepEqual(pageRange('3'), [3, 3]);
  for (const bad of ['0', '5-2', 'a', '1-11', '-1', '1; rm']) assert.throws(() => pageRange(bad), undefined, bad);
  assert.equal(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(imageType(Buffer.from('hello world!')), undefined);
});

test('update notice asks npm once a day and ignores odd answers', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bbc-up-'));
  let asked = 0, version = '1.2.0';
  const server = http.createServer((q, s) => { asked++; s.end(JSON.stringify({ version })); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const old = { ...process.env };
  Object.assign(process.env, { BLABLADOR_CC_HOME: home, BLABLADOR_CC_REGISTRY: `http://127.0.0.1:${server.address().port}` });
  const state = path.join(home, 'update.json');
  const settle = async (n) => { for (let i = 0; i < 100 && asked < n; i++) await sleep(20); await sleep(100); };
  try {
    assert.equal(updateNotice('1.1.0'), undefined); // the first start only asks
    await settle(1);
    assert.match(updateNotice('1.1.0'), /1\.2\.0 is available/);
    assert.equal(updateNotice('1.2.0'), undefined);
    assert.equal(asked, 1);
    version = '9.9.9\u001b[31m';
    fs.writeFileSync(state, '{"at":0,"latest":"1.2.0"}');
    updateNotice('1.2.0');
    await settle(2);
    assert.equal(JSON.parse(fs.readFileSync(state, 'utf8')).latest, '1.2.0');
  } finally {
    process.env = old;
    server.closeAllConnections();
    server.close();
  }
});

test('a key is collected after approval in the browser, and only from the expected site', async () => {
  let polls = [], over = {}, asked;
  const server = http.createServer(async (q, s) => {
    let body = '';
    for await (const c of q) body += c;
    const send = (status, answer) => { s.writeHead(status); s.end(JSON.stringify(answer)); };
    if (q.url.endsWith('/poll')) return send(...(JSON.parse(body).request_id === 'secret-id' ? polls.shift() : [400, {}]));
    asked = JSON.parse(body);
    send(201, { request_id: 'secret-id', user_code: 'WDJB-MJHT', approve_url: `${process.env.BLABLADOR_TOKEN_URL}/key-requests/WDJB-MJHT`, expires_in: 600, interval: 1, ...over });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.BLABLADOR_TOKEN_URL = `http://127.0.0.1:${server.address().port}`;
  const shown = [], opened = [];
  const get = () => requestKey((...a) => shown.push(a.join(' ')), (u) => opened.push(u));
  try {
    polls = [[200, { status: 'pending' }], [502, {}], [200, { status: 'approved', token: 'blablador-new' }]];
    assert.equal(await get(), 'blablador-new');
    assert.match(asked.name, /^blablador-cc \(.+\)$/);
    assert.match(shown[0], /WDJB-MJHT$/);
    assert.ok(!shown[0].includes('secret-id'));
    polls = [[200, { status: 'denied' }]];
    await assert.rejects(get(), /denied/);
    polls = [[200, { status: 'expired' }]];
    await assert.rejects(get(), /expired/);
    opened.length = 0;
    for (over of [{ approve_url: 'https://evil.example/x' }, { approve_url: 'file:///bin/sh' }, { user_code: 'A\u001b[31m' }]) await assert.rejects(get(), /unexpected/);
    assert.equal(opened.length, 0);
  } finally {
    delete process.env.BLABLADOR_TOKEN_URL;
    server.closeAllConnections();
    server.close();
  }
});
