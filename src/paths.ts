import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function configDir(): string {
  const { env } = process;
  if (env.BLABLADOR_CODE_HOME) return path.resolve(env.BLABLADOR_CODE_HOME);
  if (process.platform === 'win32' && env.APPDATA) return path.join(env.APPDATA, 'blablador-code');
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'blablador-code');
}

export const file = (name: string): string => path.join(configDir(), name);
/** Claude Code's own config directory for Blablador sessions; ~/.claude is never changed. */
export const claudeDir = (): string => file('claude');

/** Atomic write, readable by the current user only. */
export function writePrivate(target: string, content: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, target);
}

export function readJson<T>(target: string): T | undefined {
  let text: string;
  try {
    text = fs.readFileSync(target, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${target} is not valid JSON. Fix or delete it.`);
  }
}
