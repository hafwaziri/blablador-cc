#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { apiBase, explainStatus, fetchModels, hasNamedRate, loadCatalog, resolveModel, type Model } from './catalog.js';
import { configFile, expandPreset, loadConfig, PRESETS } from './config.js';
import { credentialsFile, deleteKey, readKey, redact, saveKey } from './credentials.js';
import { claudeHelp, claudeVersion, keyCommand, launch, MIN_CLAUDE, parseArgs, savedModel, TESTED_CLAUDE, versionAtLeast, type Args } from './launch.js';
import { findItems, pick } from './import.js';
import { requestKey } from './keyrequest.js';
import { serveMcp } from './mcp.js';
import { claudeDir, configDir, writePrivate } from './paths.js';
import { ask, askHidden } from './prompt.js';
import { suggest } from './suggest.js';
import { updateNotice } from './update.js';
import { buildSession, formatWindow, type Session } from './session.js';

const TOKEN_URL = 'https://token.blablador.fz-juelich.de/tokens/new?name=blablador-cc&days=365';
const say = (s = '') => process.stdout.write(s + '\n');
const note = (s: string) => process.stderr.write(s + '\n');

const HELP = `Claude Code on Helmholtz Blablador models

Start
  blablador-cc                            open a session in this folder
  blablador-cc "fix the failing test"     open a session with a first message
  blablador-cc --resume                   pick up an earlier chat
  blablador-cc -p "explain this repo"     print one answer and exit

Choose a model
  /model                                  inside a session
  blablador-cc --model kimi               any name from \`blablador-cc models\`, or:
${Object.entries(PRESETS).map(([k, v]) => `    ${k.padEnd(12)}${v.about}`).join('\n')}

Set up and fix
  blablador-cc setup                      store your key and choose a default model
  blablador-cc models                     list the available models
  blablador-cc status                     show the current configuration
  blablador-cc doctor                     find problems
  blablador-cc login, logout              replace or remove the key
  blablador-cc import                     copy things from your normal Claude Code setup

More help
  blablador-cc help <command>             for example: help models, help mcp
  blablador-cc help claude                all Claude Code options; they work here too`;

const COMMAND_HELP: Record<string, string> = {
  setup: 'blablador-cc setup\n\nStores your Blablador API key, lets you choose a default model, and sends one test request.\nRuns by itself the first time you start blablador-cc.',
  login: 'blablador-cc login\n\nGets an API key through your browser, or lets you paste one, and stores it.\nReplaces the stored key.\nIn scripts, pipe the key in: blablador-cc login < keyfile',
  logout: 'blablador-cc logout\n\nRemoves the stored key from this computer. It does not revoke the key itself.',
  models: 'blablador-cc models [--refresh]\n\nLists the chat models Blablador offers right now, with their context size.\n\n  --refresh   ask Blablador again instead of using the list saved in the last 10 minutes',
  status: 'blablador-cc status\n\nShows the default model, where the key is stored, and where settings are kept.',
  doctor: 'blablador-cc doctor\n\nChecks Claude Code, your key and the connection, and sends one small test request.\nFor Claude Code\'s own check: blablador-cc claude doctor',
  import: 'blablador-cc import [--replace] [all | names]\n\nCopies your personal CLAUDE.md, skills and MCP servers from your normal Claude Code setup\ninto Blablador sessions. Without names it shows a list to choose from. The originals are\nonly read, and later changes to them are not picked up.\n\n  --replace   overwrite things you imported before\n\nFor Claude Code\'s own command of this name: blablador-cc claude import',
  help: 'blablador-cc help [command]\n\nShows help for blablador-cc, one of its commands, or a Claude Code command.',
};

const ownVersion = (): string =>
  (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

function requireKey(): { key: string; source: string } {
  const k = readKey();
  if (!k) throw new Error('No API key stored. Run `blablador-cc setup` first.');
  return k;
}

async function browserKey(): Promise<string> {
  try {
    return await requestKey((url, code) => note(`\nCheck that your browser shows the code ${code}, then press Approve.\nIf no browser opens, go to ${url}\n\nWaiting (Ctrl-C to cancel)...`));
  } catch (e) {
    throw new Error(`${(e as Error).message}\nTry again, or create a key at ${TOKEN_URL} and paste it with \`blablador-cc login\`.`);
  }
}

async function login(): Promise<string> {
  const pasted = (await askHidden('Press Enter to get an API key in your browser, or paste one here (hidden): ')).trim();
  if (!pasted && !process.stdin.isTTY) throw new Error('No key entered.');
  const key = pasted || await browserKey();
  if (pasted) await fetchModels(key); // throws a readable error if the key is refused
  const where = saveKey(key); // a key from the browser can be collected only once, so it is saved before anything else
  say(where === 'keychain' ? 'Key accepted and saved in your system keychain.'
    : `Key accepted and saved in ${credentialsFile()} (plain text, readable only by you).`);
  if (process.env.BLABLADOR_API_KEY || process.env.BLABLADOR_API_TOKEN) {
    note('Note: BLABLADOR_API_KEY or BLABLADOR_API_TOKEN is set in your environment and takes priority over this key.');
  }
  return key;
}

function printModels(models: Model[]): void {
  const w = Math.max(...models.map((m) => m.id.length));
  for (const m of models) say(`${m.id.padEnd(w)}  ${formatWindow(m.window).padStart(4)}  ${hasNamedRate(m) ? ' ' : '*'} ${m.label}`);
  say('\n* shares Blablador\'s lower default rate limit');
}

async function prepare(args: Args): Promise<Session> {
  const { key } = requireKey();
  const { models, stale } = await loadCatalog(key);
  if (stale) note(`Using the saved model list: ${stale}`);
  const config = loadConfig();
  const base = { catalog: models, config, baseUrl: apiBase(), keyCommand: keyCommand(), credentialsFile: credentialsFile() };
  if (args.model) return buildSession({ ...base, model: args.model });
  const saved = savedModel();
  if (saved) {
    try { return buildSession({ ...base, model: saved }); } catch { note(`${saved} is no longer available; using ${config.model}.`); }
  }
  return buildSession(base);
}

async function setup(thenStart = false): Promise<number> {
  const version = claudeVersion();
  if (!version) throw new Error('Claude Code was not found. Install it first: https://code.claude.com/docs/en/setup');
  say(`Claude Code ${version} found.`);
  const have = readKey();
  const key = have && !/^y/i.test(await ask('A key is already stored. Replace it? [y/N] ')) ? have.key : await login();
  const { models } = await loadCatalog(key, { refresh: true });
  say();
  printModels(models);
  const config = loadConfig();
  const answer = await ask(`\nDefault model [${config.model}]: `);
  if (answer) {
    const m = resolveModel(models, expandPreset(answer));
    if (!m) throw new Error(`No chat model matches "${answer}".`);
    config.model = m.id;
    writePrivate(configFile(), JSON.stringify(config, null, 2) + '\n');
  }
  say(`\nDefault model: ${config.model}\n`);
  const ok = await doctor(false);
  if (ok === 0) say(thenStart ? '\nReady. Starting Claude Code...\n' : '\nReady. Start with: blablador-cc');
  return ok;
}

async function doctor(pointer = true): Promise<number> {
  let failed = 0;
  const line = (ok: boolean, text: string) => { if (!ok) failed++; say(`${ok ? 'ok  ' : 'FAIL'}  ${text}`); };
  const version = claudeVersion();
  line(!!version && versionAtLeast(version, MIN_CLAUDE), version ? `Claude Code ${version} (needs ${MIN_CLAUDE} or later, tested up to ${TESTED_CLAUDE})` : 'Claude Code not found');
  const k = readKey();
  line(!!k, k ? `API key from ${k.source}` : 'No API key: run `blablador-cc login`');
  if (!k) return 1;
  try {
    const { models } = await loadCatalog(k.key, { refresh: true }).then((r) => { if (r.stale) throw new Error(r.stale); return r; });
    line(true, `${apiBase()} reachable, ${models.length} chat models`);
    const s = await prepare({ rest: [] });
    const t = Date.now();
    const r = await fetch(`${apiBase()}/v1/messages`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { authorization: `Bearer ${k.key}`, 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: s.main.id, max_tokens: 2000, messages: [{ role: 'user', content: 'Call the ping tool.' }],
        tools: [{ name: 'ping', description: 'Connection test', input_schema: { type: 'object', properties: {} } }],
      }),
    });
    if (!r.ok) line(false, `${s.main.id}: ${explainStatus(r.status, r.headers.get('retry-after'))}`);
    else {
      const body = (await r.json()) as { content?: { type: string }[] };
      line(!!body.content?.some((c) => c.type === 'tool_use'), `${s.main.id} answered a tool-call request in ${Date.now() - t} ms`);
    }
  } catch (e) {
    line(false, redact((e as Error).message, k.key));
  }
  if (pointer) say('\nFor Claude Code\'s own check: blablador-cc claude doctor');
  return failed ? 1 : 0;
}

async function status(): Promise<number> {
  const k = readKey();
  say(`API          ${apiBase()}`);
  say(`Key          ${k ? `stored (${k.source})` : 'none'}`);
  say(`Settings     ${configDir()}`);
  say(`Claude data  ${claudeDir()}`);
  if (!k) return 0;
  const s = await prepare({ rest: [] });
  say(`Model        ${s.main.label} (${s.main.id})`);
  say(`Context      ${s.main.window.toLocaleString('en')} tokens`);
  say(`Privacy      ${s.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC ? 'nonessential Claude Code traffic off' : 'Claude Code defaults'}`);
  for (const n of s.notes) say(`Note         ${n}`);
  return 0;
}

async function start(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const end = args.rest.indexOf('--');
  const options = end < 0 ? args.rest : args.rest.slice(0, end);
  const help = options.findIndex((a) => a === '--help' || a === '-h');
  if (help >= 0) return claudeHelp(options.slice(0, help));

  const interactive = process.stdout.isTTY && process.stdin.isTTY && !options.some((a) => a === '-p' || a === '--print');
  if (interactive && !readKey()) {
    say('Welcome. Blablador needs a one-time setup.\n');
    const code = await setup(true);
    if (code !== 0) return code;
  }
  const session = await prepare(args);
  if (interactive) {
    note(`Blablador · ${session.main.label} (${session.main.id}) · ${formatWindow(session.main.window)} context`);
    for (const n of session.notes) note(n);
  }
  const config = loadConfig();
  const update = interactive && config.updateCheck ? updateNotice(ownVersion()) : undefined;
  if (update) note(update);
  return launch(session, args, config.tools);
}

async function importSetup(argv: string[]): Promise<number> {
  const replace = argv.includes('--replace');
  let words = argv.filter((a) => a !== '--replace');
  const items = findItems();
  if (!items.length) { say('Nothing to import: no personal CLAUDE.md, skills or MCP servers found.'); return 0; }
  if (!words.length) {
    say('Found in your normal Claude Code setup:\n');
    items.forEach((i, n) => say(`  ${n + 1}. ${i.label}${i.exists ? ' (already imported)' : ''}`));
    say('\nWhat these load into a session is sent to Blablador, including anything an MCP server reads.');
    if (!process.stdin.isTTY) { say(`\nTo import, name them: ${items.map((i) => i.id).join(' ')}, or all`); return 0; }
    words = (await ask('\nImport which? Numbers, "all", or Enter for none: ')).split(/[\s,]+/).filter(Boolean);
    if (!words.length) { say('Nothing imported.'); return 0; }
  }
  const notes: string[] = [];
  for (const item of pick(items, words)) {
    if (item.exists && !replace) { say(`skipped   ${item.label} (already imported; use --replace to overwrite)`); continue; }
    notes.push(...item.copy());
    say(`imported  ${item.label}`);
  }
  for (const n of notes) say(`\nNote: ${n}`);
  say('\nThis applies to sessions you start from now on.');
  return 0;
}

function help(topic?: string, ...more: string[]): number {
  if (!topic) say(HELP);
  else if (topic === 'claude') return claudeHelp(more);
  else if (Object.hasOwn(COMMAND_HELP, topic)) say(COMMAND_HELP[topic]);
  else return claudeHelp([topic, ...more]);
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd && Object.hasOwn(COMMAND_HELP, cmd) && rest.some((a) => a === '--help' || a === '-h')) return help(cmd);
  switch (cmd) {
    case 'setup': return setup();
    case 'login': await login(); return 0;
    case 'logout':
      deleteKey();
      say('Stored key removed. To disable it everywhere, revoke it at https://token.blablador.fz-juelich.de');
      return 0;
    case 'models': {
      printModels((await loadCatalog(requireKey().key, { refresh: rest.includes('--refresh') })).models);
      return 0;
    }
    case 'status': return status();
    case 'doctor': return doctor();
    case 'import': return importSetup(rest);
    case 'token': say(requireKey().key); return 0; // used by Claude Code's apiKeyHelper
    case 'mcp-server': await serveMcp(ownVersion()); return 0; // started by Claude Code
    case 'help': return help(...rest);
    case '--help': case '-h': return help();
    case 'claude': return start(rest);
    case '--version': case '-v':
      say(`blablador-cc ${ownVersion()} (Claude Code ${claudeVersion() ?? 'not found'})`);
      return 0;
    default: {
      const meant = argv.length === 1 ? suggest(cmd!, Object.keys(COMMAND_HELP)) : undefined;
      if (meant) throw new Error(`"${cmd}" is not a command. Did you mean \`blablador-cc ${meant}\`?\nTo send it as a message instead: blablador-cc -- "${cmd}"`);
      return start(argv);
    }
  }
}

// The reader may stop early, as in `blablador-cc models | head`.
process.stdout.on('error', (e: NodeJS.ErrnoException) => { if (e.code === 'EPIPE') process.exit(0); throw e; });

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (e: unknown) => { note(`blablador-cc: ${redact(e instanceof Error ? e.message : String(e))}`); process.exitCode = 1; },
);
