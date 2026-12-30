import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeDir, readJson, writePrivate } from './paths.js';

type Servers = Record<string, Record<string, unknown>>;
export interface Item { id: string; label: string; exists: boolean; copy(): string[] }

/** The user's normal Claude Code setup. Only ever read. */
function source(): { dir: string; state: string } {
  const custom = process.env.CLAUDE_CONFIG_DIR;
  // Inside a Blablador session the variable points at our own folder, which is the target.
  if (custom && path.resolve(custom) !== path.resolve(claudeDir())) return { dir: custom, state: path.join(custom, '.claude.json') };
  return { dir: path.join(os.homedir(), '.claude'), state: path.join(os.homedir(), '.claude.json') };
}

const filled = (v: unknown): boolean => typeof v === 'object' && v !== null && Object.keys(v).length > 0;

export function findItems(): Item[] {
  const from = source();
  const to = claudeDir();
  const items: Item[] = [];

  const memory = path.join(from.dir, 'CLAUDE.md');
  if (fs.existsSync(memory)) {
    const target = path.join(to, 'CLAUDE.md');
    items.push({
      id: 'claude-md', label: 'CLAUDE.md, your personal instructions', exists: fs.existsSync(target),
      copy() {
        const text = fs.readFileSync(memory, 'utf8');
        writePrivate(target, text);
        const refs = [...text.matchAll(/^@(?![~/])(\S+)/gm)].map((m) => m[1]);
        return refs.length ? [`CLAUDE.md refers to files that were not copied: ${refs.join(', ')}`] : [];
      },
    });
  }

  const skills = path.join(from.dir, 'skills');
  for (const name of fs.existsSync(skills) ? fs.readdirSync(skills).sort() : []) {
    if (name.startsWith('.') || !fs.existsSync(path.join(skills, name, 'SKILL.md'))) continue;
    const target = path.join(to, 'skills', name);
    items.push({
      id: `skill:${name}`, label: `${name}, skill`, exists: fs.existsSync(target),
      copy() {
        fs.rmSync(target, { recursive: true, force: true });
        fs.cpSync(path.join(skills, name), target, { recursive: true, dereference: true });
        return [];
      },
    });
  }

  const targetState = path.join(to, '.claude.json');
  const have = readJson<{ mcpServers?: Servers }>(targetState)?.mcpServers ?? {};
  for (const [name, server] of Object.entries(readJson<{ mcpServers?: Servers }>(from.state)?.mcpServers ?? {})) {
    items.push({
      id: `mcp:${name}`, label: `${name}, MCP server`, exists: Object.hasOwn(have, name),
      copy() {
        // Read again right before writing: Claude Code keeps other state in this file.
        const state = readJson<{ mcpServers?: Servers }>(targetState) ?? {};
        writePrivate(targetState, JSON.stringify({ ...state, mcpServers: { ...state.mcpServers, [name]: server } }, null, 2));
        const notes: string[] = [];
        if (filled(server.env) || filled(server.headers)) notes.push(`${name}: its environment variables or headers were copied too, including any passwords or keys in them.`);
        if (server.url) notes.push(`${name}: if it needs a login, sign in again with /mcp inside a session.`);
        return notes;
      },
    });
  }
  return items;
}

/** Turn "all", "1 3" or "claude-md mcp:name" into items. */
export function pick(items: Item[], words: string[]): Item[] {
  if (words.length === 1 && words[0]!.toLowerCase() === 'all') return items;
  return [...new Set(words.map((w) => {
    const item = /^\d+$/.test(w) ? items[Number(w) - 1] : items.find((i) => i.id === w);
    if (!item) throw new Error(`"${w}" is not in the list.`);
    return item;
  }))];
}
