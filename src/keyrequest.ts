import { spawn } from 'node:child_process';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { secureUrl } from './catalog.js';

const tokenBase = (): string => secureUrl('BLABLADOR_TOKEN_URL', 'https://token.blablador.fz-juelich.de');

async function post(route: string, body: object): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await fetch(`${tokenBase()}/api/v1/key-requests${route}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, body: ((await r.json().catch(() => null)) ?? {}) as Record<string, unknown> };
}

function openBrowser(url: string): void {
  if (process.env.SSH_CONNECTION) return; // it would open on the wrong computer
  const [cmd, ...args] = process.platform === 'darwin' ? ['open', url]
    : process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', url] : ['xdg-open', url];
  spawn(cmd!, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

/** Ask Blablador for a key that the user approves in the browser. Throws if no key comes of it. */
export async function requestKey(show: (url: string, code: string) => void, open = openBrowser): Promise<string> {
  const start = await post('', { name: `blablador-cc (${os.hostname()})`, description: 'Key for blablador-cc, which runs Claude Code on Blablador', days: 365 });
  const { request_id: id, user_code: code, approve_url: url } = start.body;
  if (start.status !== 201 || typeof id !== 'string' || typeof code !== 'string' || typeof url !== 'string') throw new Error(`The key service answered with HTTP ${start.status}.`);
  // Both are shown and one is opened, so accept nothing unexpected.
  if (!/^[A-Z0-9-]{4,20}$/.test(code) || new URL(url).origin !== new URL(tokenBase()).origin) throw new Error('The key service sent an unexpected answer.');
  const link = new URL(url).href;
  show(link, code);
  open(link);

  let wait = Math.min(Math.max(Number(start.body.interval) || 2, 1), 60);
  const end = Date.now() + (Number(start.body.expires_in) || 600) * 1000;
  while (Date.now() < end) {
    await sleep(wait * 1000);
    const answer = await post('/poll', { request_id: id }).catch(() => undefined); // offline for a moment: try again
    if (answer?.status === 429) wait = Math.min(wait * 2, 60);
    if (answer?.status !== 200) continue;
    const { status, token } = answer.body;
    if (status === 'approved' && typeof token === 'string') return token;
    if (status === 'denied') throw new Error('The request was denied in the browser.');
    if (status === 'expired') break;
  }
  throw new Error('The request expired before it was approved.');
}
