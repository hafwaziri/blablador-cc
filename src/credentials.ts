import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { file, writePrivate } from './paths.js';

const SERVICE = 'blablador-code';
const ACCOUNT = 'api-key';

export type Source = 'environment' | 'keychain' | 'file';

function run(cmd: string, args: string[], input = ''): string | undefined {
  const r = spawnSync(cmd, args, { input, encoding: 'utf8', timeout: 15_000, windowsHide: true });
  return r.status === 0 ? r.stdout.trim() : undefined;
}

/** OS keychain through the system's own tool. Secrets go over stdin, never argv. */
const keychain = {
  get(): string | undefined {
    if (process.env.BLABLADOR_CODE_NO_KEYCHAIN) return undefined;
    if (process.platform === 'darwin') return run('security', ['find-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w']) || undefined;
    if (process.platform === 'linux') return run('secret-tool', ['lookup', 'service', SERVICE, 'account', ACCOUNT]) || undefined;
    return undefined;
  },
  set(key: string): boolean {
    if (process.env.BLABLADOR_CODE_NO_KEYCHAIN) return false;
    if (process.platform === 'darwin') run('security', ['-i'], `add-generic-password -U -s ${SERVICE} -a ${ACCOUNT} -w ${key}\n`);
    else if (process.platform === 'linux') run('secret-tool', ['store', '--label', 'Blablador API key', 'service', SERVICE, 'account', ACCOUNT], key);
    else return false;
    return keychain.get() === key;
  },
  clear(): void {
    if (process.env.BLABLADOR_CODE_NO_KEYCHAIN) return;
    if (process.platform === 'darwin') run('security', ['delete-generic-password', '-s', SERVICE, '-a', ACCOUNT]);
    if (process.platform === 'linux') run('secret-tool', ['clear', 'service', SERVICE, 'account', ACCOUNT]);
  },
};

export const credentialsFile = (): string => file('credentials');

export function readKey(): { key: string; source: Source } | undefined {
  const env = (process.env.BLABLADOR_API_KEY || process.env.BLABLADOR_API_TOKEN || '').trim();
  if (env) return { key: env, source: 'environment' };
  // The file only exists when the keychain was unavailable, so check it first: it is cheap.
  try {
    const key = fs.readFileSync(credentialsFile(), 'utf8').trim();
    if (key) return { key, source: 'file' };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  const key = keychain.get();
  return key ? { key, source: 'keychain' } : undefined;
}

export function saveKey(raw: string): Source {
  const key = raw.trim();
  // Also keeps shell/keychain metacharacters out of the line sent to `security -i`.
  if (!/^[A-Za-z0-9._~+/=-]{8,512}$/.test(key)) throw new Error('That does not look like an API key.');
  if (keychain.set(key)) {
    fs.rmSync(credentialsFile(), { force: true });
    return 'keychain';
  }
  writePrivate(credentialsFile(), key + '\n');
  return 'file';
}

export function deleteKey(): void {
  fs.rmSync(credentialsFile(), { force: true });
  keychain.clear();
}

/** Remove the key, and anything shaped like a Blablador key, from text shown to the user. */
export function redact(text: string, key?: string): string {
  const out = key ? text.replaceAll(key, '[redacted]') : text;
  return out.replace(/blablador-[0-9a-f]{16,}/gi, '[redacted]');
}
