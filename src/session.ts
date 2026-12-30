import { resolveModel, type Model } from './catalog.js';
import { expandPreset, type Config, type Tier } from './config.js';

const MILLION = 1_000_000;
/**
 * Claude Code has one context override for all unknown models, so instead every model is declared
 * as 1M (the suffix is stripped before sending) and gets its real limit through `modelSettings`.
 */
const claudeId = (m: Model): string => `${m.id}[1m]`;

const TIER_OF: Record<string, Tier> = {
  opus: 'opus', fable: 'opus', best: 'opus', sonnet: 'sonnet', default: 'sonnet', opusplan: 'sonnet', haiku: 'haiku',
};

export interface Session {
  main: Model;
  /** Value for ANTHROPIC_MODEL / --model: a Blablador id, or a native tier name such as `opusplan`. */
  modelArg: string;
  env: Record<string, string>;
  settings: Record<string, unknown>;
  notes: string[];
}

export function buildSession(input: {
  catalog: Model[]; config: Config; model?: string; baseUrl: string; keyCommand: string; credentialsFile: string;
}): Session {
  const { catalog, config } = input;
  const notes: string[] = [];
  const need = (q: string): Model => {
    const m = resolveModel(catalog, expandPreset(q));
    if (!m) throw new Error(`No Blablador chat model matches "${q}". Run \`blablador-code models\` to see the list.`);
    return m;
  };

  const requested = input.model ?? config.model;
  const bare = requested.replace(/\[1m\]$/i, '').toLowerCase();
  const tier = Object.hasOwn(TIER_OF, bare) ? TIER_OF[bare] : undefined;
  const main = need(tier ? config.tiers[tier] : requested);

  const tiers = {} as Record<Tier, Model>;
  for (const t of ['opus', 'sonnet', 'haiku'] as const) {
    let m = resolveModel(catalog, expandPreset(config.tiers[t]));
    if (!m) {
      notes.push(`${config.tiers[t]} (${t} tier) is not available; using ${main.id}.`);
      m = main;
    }
    tiers[t] = m;
  }

  const env: Record<string, string> = {
    ANTHROPIC_BASE_URL: input.baseUrl,
    CLAUDE_CODE_MAX_RETRIES: '3',
  };
  const names: [string, Tier][] = [['FABLE', 'opus'], ['OPUS', 'opus'], ['SONNET', 'sonnet'], ['HAIKU', 'haiku']];
  for (const [name, t] of names) {
    env[`ANTHROPIC_DEFAULT_${name}_MODEL`] = claudeId(tiers[t]);
    env[`ANTHROPIC_DEFAULT_${name}_MODEL_NAME`] = tiers[t].label;
    env[`ANTHROPIC_DEFAULT_${name}_MODEL_DESCRIPTION`] = 'Blablador';
  }
  if (config.privacy) env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';

  const modelArg = tier ? bare : claudeId(main);
  env.ANTHROPIC_DEFAULT_MODEL = modelArg; // the picker's "Default" row

  return {
    main, env, notes, modelArg,
    settings: {
      apiKeyHelper: input.keyCommand,
      modelSettings: Object.fromEntries(catalog.filter((m) => m.window < MILLION).map((m) => [m.id, { autoCompactWindow: m.window }])),
      env,
      modelPicker: {
        replaceBuiltInOptions: true,
        options: catalog.map((m) => ({
          model: claudeId(m),
          label: m.label,
          description: [`Blablador · ${formatWindow(m.window)} context`, m.description].filter(Boolean).join(' · '),
        })),
      },
      permissions: {
        deny: [
          'WebSearch', // runs on Anthropic's servers; our MCP server offers web_search instead
          `Read(/${input.credentialsFile.replaceAll('\\', '/')})`,
        ],
      },
    },
  };
}

export function formatWindow(n: number): string {
  if (n >= MILLION) return '1M';
  return n % 1024 === 0 ? `${n / 1024}k` : `${Math.round(n / 1000)}k`;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Merge a user's own --settings under ours: arrays are joined, our scalar values win. */
export function mergeSettings(user: Obj, ours: Obj): Obj {
  const out: Obj = { ...user };
  for (const [k, v] of Object.entries(ours)) {
    const u = out[k];
    out[k] = isObj(u) && isObj(v) ? mergeSettings(u, v) : Array.isArray(u) && Array.isArray(v) ? [...u, ...v] : v;
  }
  return out;
}

/** Machine-level settings that say nothing about provider, model or plugins. */
const KEEP = /^CLAUDE_CODE_(CERT_STORE|CLIENT_CERT|CLIENT_KEY|CLIENT_KEY_PASSPHRASE|GIT_BASH_PATH|SHELL|SHELL_PREFIX|TMPDIR|SUBPROCESS_ENV_SCRUB)$/;

/** The parent's environment without its Claude Code setup: other providers, plugins, models, session ids. */
export function cleanEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => KEEP.test(k) || !/^(ANTHROPIC_|CLAUDE)/.test(k)));
}
