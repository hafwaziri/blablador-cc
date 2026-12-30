import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { constants } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeDir, file, readJson, writePrivate } from './paths.js';
import { cleanEnv, mergeSettings, type Session } from './session.js';

const claudeBin = (): string => process.env.BLABLADOR_CODE_CLAUDE || 'claude';
/** First version that applies the context limit to every unrecognized model id. */
export const MIN_CLAUDE = '2.1.324';
/** Newest version all tests were run with. */
export const TESTED_CLAUDE = '2.1.358';

export function claudeVersion(): string | undefined {
  const r = spawnSync(claudeBin(), ['--version'], { encoding: 'utf8', timeout: 20_000, windowsHide: true });
  return r.status === 0 ? r.stdout.match(/\d+\.\d+\.\d+/)?.[0] : undefined;
}

export function versionAtLeast(have: string, want: string): boolean {
  const a = have.split('.').map(Number), b = want.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

const cliPath = (): string => fileURLToPath(new URL('./cli.js', import.meta.url));

/** Shell command Claude Code runs to get the key, so the key is never in its settings or environment. */
export function keyCommand(): string {
  const q = (s: string) => (process.platform === 'win32' ? `"${s}"` : `'${s.replaceAll("'", `'\\''`)}'`);
  return `${q(process.execPath)} ${q(cliPath())} token`;
}

export interface Args { model?: string; settings?: string; rest: string[] }

/** Take out the flags we must interpret; everything else goes to Claude Code untouched. */
export function parseArgs(argv: string[]): Args {
  const out: Args = { rest: [] };
  if (argv[0] === '--') return { rest: argv.slice(1) };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') { out.rest.push(...argv.slice(i)); break; }
    const m = /^--(model|settings)(?:=(.*))?$/s.exec(a);
    if (!m) { out.rest.push(a); continue; }
    const value = m[2] ?? argv[++i];
    if (!value) throw new Error(`--${m[1]} needs a value.`);
    out[m[1] as 'model' | 'settings'] = value;
  }
  return out;
}

/** Print Claude Code's own help. Needs no key and starts no session. */
export function claudeHelp(args: string[]): number {
  const r = spawnSync(claudeBin(), [...args, '--help'], { stdio: 'inherit', env: { ...cleanEnv(process.env), CLAUDE_CONFIG_DIR: claudeDir() } });
  if (r.error) throw new Error('Claude Code was not found. Install it first: https://code.claude.com/docs/en/setup');
  return r.status ?? 1;
}

/** The model saved by pressing Enter in /model during an earlier Blablador session. */
export function savedModel(): string | undefined {
  const m = readJson<{ model?: unknown }>(path.join(claudeDir(), 'settings.json'))?.model;
  return typeof m === 'string' ? m : undefined;
}

/**
 * Claude Code now starts in auto mode, whose server-side safety review does not exist on
 * Blablador. Start by asking instead, unless the user chose a mode for Blablador sessions.
 */
export function withPermissionMode(settings: Record<string, unknown>, own?: { permissions?: { defaultMode?: unknown } }): Record<string, unknown> {
  const permissions = (settings.permissions ?? {}) as Record<string, unknown>;
  if (permissions.defaultMode || own?.permissions?.defaultMode) return settings;
  return { ...settings, permissions: { ...permissions, defaultMode: 'default' } };
}

function sessionFile(content: Record<string, unknown>): string {
  const text = JSON.stringify(content, null, 2);
  const target = file(path.join('run', createHash('sha256').update(text).digest('hex').slice(0, 16) + '.json'));
  writePrivate(target, text);
  // Content-named, so parallel sessions never overwrite each other. Drop ones unused for a month.
  for (const f of fs.readdirSync(path.dirname(target))) {
    const p = path.join(path.dirname(target), f);
    // Another session starting now may rename or remove a file between these two calls.
    const stat = fs.statSync(p, { throwIfNoEntry: false });
    if (stat && Date.now() - stat.mtimeMs > 30 * 86_400_000) fs.rmSync(p, { force: true });
  }
  return target;
}

/** Our MCP server, always loaded: the tools are few and the model should see them without searching. */
const mcpConfig = () => ({
  mcpServers: { blablador: { type: 'stdio', command: process.execPath, args: [cliPath(), 'mcp-server'], alwaysLoad: true } },
});

export async function launch(session: Session, args: Args, tools: boolean): Promise<number> {
  let settings = session.settings;
  if (args.settings) {
    const text = args.settings.trimStart().startsWith('{') ? args.settings : fs.readFileSync(args.settings, 'utf8');
    settings = mergeSettings(JSON.parse(text) as Record<string, unknown>, settings);
  }
  settings = withPermissionMode(settings, readJson(path.join(claudeDir(), 'settings.json')));
  fs.mkdirSync(claudeDir(), { recursive: true, mode: 0o700 });
  // `=` matters: --mcp-config takes a list and would otherwise swallow what follows.
  const argv = [...(tools ? [`--mcp-config=${sessionFile(mcpConfig())}`] : []), '--settings', sessionFile(settings), ...(args.model ? ['--model', session.modelArg] : []), ...args.rest];
  const env = { ...cleanEnv(process.env), ...session.env, ANTHROPIC_MODEL: session.modelArg, CLAUDE_CONFIG_DIR: claudeDir() };

  return new Promise((resolve, reject) => {
    const child = spawn(claudeBin(), argv, { stdio: 'inherit', env });
    // Ctrl-C reaches Claude Code directly through the terminal; we must simply outlive it.
    const ignore = () => {};
    const forward = (s: NodeJS.Signals) => child.kill(s);
    process.on('SIGINT', ignore).on('SIGTERM', forward).on('SIGHUP', forward);
    child.on('error', (e: NodeJS.ErrnoException) => reject(e.code === 'ENOENT'
      ? new Error('Claude Code was not found. Install it first: https://code.claude.com/docs/en/setup') : e));
    child.on('exit', (code, signal) => resolve(code ?? 128 + (signal ? constants.signals[signal] : 1)));
  });
}
