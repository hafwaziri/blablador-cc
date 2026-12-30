import { secureUrl } from './catalog.js';
import { versionAtLeast } from './launch.js';
import { file, readJson, writePrivate } from './paths.js';

const DAY = 86_400_000;
interface Seen { at: number; latest: string }

async function refresh(target: string, latest: string): Promise<void> {
  // Written first, so being offline does not mean another try at every start.
  writePrivate(target, JSON.stringify({ at: Date.now(), latest } satisfies Seen));
  const r = await fetch(`${secureUrl('BLABLADOR_CODE_REGISTRY', 'https://registry.npmjs.org')}/blablador-code/latest`, { signal: AbortSignal.timeout(3000) });
  const { version } = (await r.json()) as { version?: unknown };
  if (typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)) writePrivate(target, JSON.stringify({ at: Date.now(), latest: version } satisfies Seen));
}

/** Says if a newer version was seen earlier. Asks npm at most once a day, without delaying the start. */
export function updateNotice(own: string): string | undefined {
  const target = file('update.json');
  let seen: Seen | undefined;
  try { seen = readJson<Seen>(target); } catch { /* a damaged file is simply replaced */ }
  const latest = typeof seen?.latest === 'string' ? seen.latest : own;
  if (!seen || !(Date.now() - seen.at < DAY)) refresh(target, latest).catch(() => {});
  return versionAtLeast(own, latest) ? undefined : `blablador-code ${latest} is available: npm install -g blablador-code@latest`;
}
