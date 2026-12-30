import { readJson, file, writePrivate } from './paths.js';

const API = 'https://api.blablador.fz-juelich.de';
/** A service address that tests can point at a mock server. Plain HTTP is only accepted on loopback. */
export function secureUrl(variable: string, fallback: string): string {
  const base = (process.env[variable] || fallback).replace(/\/+$/, '');
  const u = new URL(base);
  if (u.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) throw new Error(`${variable} must use https.`);
  return base;
}
export const apiBase = (): string => secureUrl('BLABLADOR_BASE_URL', API);

export interface RawModel { id: string; max_model_len?: number | null; root?: string | null }
export interface Model { id: string; label: string; description: string; window: number; aliases: string[] }

/** Aliases with their own row in JSC's rate-limit table; everything else shares the slower default. */
const NAMED = ['alias-code', 'alias-large', 'alias-huge', 'alias-fast', 'alias-eve'];
/** Chat model without an alias, for which the API reports no window (documented as 1M). */
const HZDR = 'deepseek-v4.1-flash-at-hzdr';
const NOT_CHAT = /embed|rerank|ocr|voice|whisper|image|flux|video|clef|geometry|vggt|anonym|cellgemma|^gpt-3|^text-/i;
/** Claude Code's own prompt and tools need tens of thousands of tokens. */
const MIN_WINDOW = 100_000;

const callable = (id: string): boolean => id.startsWith('alias-') || id === HZDR;
const words = (s: string): string[] => s.toLowerCase().replaceAll('.', '').match(/[a-z0-9]+/g) ?? [];

/** Turn /v1/models into one entry per deployed chat model, named by its best alias. */
export function buildCatalog(raw: RawModel[]): Model[] {
  const groups = new Map<string, RawModel[]>();
  for (const m of raw) {
    if (typeof m?.id !== 'string') continue;
    const window = m.max_model_len ?? (m.id === HZDR ? 1_048_576 : 0);
    // Descriptive names ("... chat, code & images") are only labels, so the filter skips them.
    if (window < MIN_WINDOW || (callable(m.id) && NOT_CHAT.test(m.id))) continue;
    const k = m.root || m.id;
    groups.set(k, [...(groups.get(k) ?? []), { ...m, max_model_len: window }]);
  }
  const rank = (id: string) => (NAMED.indexOf(id) + 1 || NAMED.length + 1);
  const out: Model[] = [];
  for (const group of groups.values()) {
    const aliases = group.filter((m) => callable(m.id));
    if (!aliases.length) continue;
    const title = group.find((m) => !callable(m.id))?.id;
    const wanted = new Set(words(title ?? ''));
    const overlap = (id: string) => words(id).filter((w) => wanted.has(w)).length;
    aliases.sort((a, b) => rank(a.id) - rank(b.id) || overlap(b.id) - overlap(a.id) || a.id.localeCompare(b.id));
    const best = aliases[0]!;
    const [label, ...rest] = (title ?? best.id.replace(/^alias-/, '')).replace(/^\d+ - /, '').split(' - ');
    out.push({
      id: best.id,
      label: label!.trim(),
      description: rest.join(' - ').trim(),
      window: Math.min(...aliases.map((m) => m.max_model_len!)),
      aliases: aliases.map((m) => m.id),
    });
  }
  return out.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
}

export const hasNamedRate = (m: Model): boolean => NAMED.includes(m.id) || m.id === HZDR;

/** Exact id, then `alias-<name>`, then every word of the query found in the id, aliases or label. */
export function resolveModel(catalog: Model[], query: string): Model | undefined {
  const q = query.replace(/\[1m\]$/i, '').toLowerCase();
  const exact = catalog.find((m) => m.aliases.includes(q) || m.aliases.includes(`alias-${q}`));
  if (exact) return exact;
  const parts = q.split(/[\s_-]+/).filter(Boolean);
  if (!parts.length) return undefined;
  return catalog.find((m) => {
    const hay = [...m.aliases, m.label].join(' ').toLowerCase();
    return parts.every((p) => hay.includes(p));
  });
}

class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function explainStatus(status: number, retryAfter?: string | null): string {
  if (status === 401) return 'Blablador rejected the API key (401). It may have expired: run `blablador-code login`.';
  if (status === 403) return 'Blablador has blocked this key or account (403). Contact ai-support@fz-juelich.de.';
  if (status === 429) return `Rate limited (429). Wait ${retryAfter || '60'} seconds; retrying sooner makes the block longer.`;
  if (status === 503) return 'The model is temporarily unavailable (503). Try another one.';
  return `Blablador answered with HTTP ${status}.`;
}

export async function fetchModels(key: string, timeoutMs = 10_000): Promise<RawModel[]> {
  const r = await fetch(`${apiBase()}/v1/models`, {
    headers: { authorization: `Bearer ${key}` },
    redirect: 'error', // never carry the key to another host
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new ApiError(r.status, explainStatus(r.status, r.headers.get('retry-after')));
  const body = (await r.json()) as { data?: RawModel[] };
  if (!Array.isArray(body.data)) throw new Error('Blablador returned an unexpected model list.');
  return body.data.map(({ id, max_model_len, root }) => ({ id, max_model_len, root }));
}

interface Cache { at: number; base: string; models: RawModel[] }
const TTL = 10 * 60_000;

export async function loadCatalog(key: string, opts: { refresh?: boolean } = {}): Promise<{ models: Model[]; stale?: string }> {
  const target = file('models.json');
  let cache: Cache | undefined;
  try { cache = readJson<Cache>(target); } catch { /* a damaged cache is simply refetched */ }
  if (cache?.base !== apiBase() || !Array.isArray(cache.models)) cache = undefined;
  if (cache && !opts.refresh && Date.now() - cache.at < TTL) return { models: buildCatalog(cache.models) };
  try {
    const raw = await fetchModels(key);
    const models = buildCatalog(raw);
    if (!models.length) throw new Error('Blablador lists no chat models right now.');
    writePrivate(target, JSON.stringify({ at: Date.now(), base: apiBase(), models: raw } satisfies Cache));
    return { models };
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) throw e;
    if (!cache) throw e;
    return { models: buildCatalog(cache.models), stale: (e as Error).message };
  }
}
