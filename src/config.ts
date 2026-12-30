import { file, readJson } from './paths.js';

export type Tier = 'opus' | 'sonnet' | 'haiku';
export interface Config {
  model: string;
  tiers: Record<Tier, string>;
  /** Turn off Claude Code telemetry, error reports, surveys and update checks. */
  privacy: boolean;
  /** Add Blablador's web search, OCR, reranking, image and audio tools to sessions. */
  tools: boolean;
  /** Ask npm once a day whether a newer blablador-code exists. */
  updateCheck: boolean;
}

export const DEFAULTS: Config = {
  model: 'alias-code',
  tiers: { opus: 'alias-kimi-k31-pro', sonnet: 'alias-code', haiku: 'alias-code' },
  privacy: true,
  tools: true,
  updateCheck: true,
};

/** Words `--model` accepts besides model names. Values are queries, so they survive alias changes. */
export const PRESETS: Record<string, { model: string; about: string }> = {
  fast: { model: 'alias-fast', about: 'quick questions, highest rate limit' },
  reasoning: { model: 'kimi', about: 'hard debugging and planning' },
  long: { model: 'deepseek', about: 'large repositories, 1M context' },
  european: { model: 'mistral5-flash', about: 'model developed in Europe' },
};

export const expandPreset = (name: string): string =>
  (Object.hasOwn(PRESETS, name.toLowerCase()) ? PRESETS[name.toLowerCase()]!.model : name);

export const configFile = (): string => file('config.json');

export function loadConfig(): Config {
  const c = readJson<Partial<Config>>(configFile()) ?? {};
  return { ...DEFAULTS, ...c, tiers: { ...DEFAULTS.tiers, ...c.tiers } };
}
