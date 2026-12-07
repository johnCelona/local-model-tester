import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config, ROOT } from './config.js';

/** Tiny JSON-file persistence in data/ (git-ignored). */

async function readJson<T>(file: string, fallback: () => Promise<T> | T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(path.join(config.dataDir, file), 'utf8')) as T;
  } catch {
    return await fallback();
  }
}

async function writeJson(file: string, data: unknown): Promise<void> {
  await fs.mkdir(config.dataDir, { recursive: true });
  const target = path.join(config.dataDir, file);
  const tmp = `${target}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2));
  await fs.rename(tmp, target);
}

// ---------------------------------------------------------------- votes

export interface Vote {
  id: string;
  createdAt: string;
  prompt: string;
  contestants: { id: string; name: string }[];
  /** null means "tie". */
  winnerId: string | null;
}

export interface LeaderboardRow {
  id: string;
  name: string;
  appearances: number;
  wins: number;
  ties: number;
  losses: number;
  winRate: number;
}

export const listVotes = () => readJson<Vote[]>('votes.json', () => []);

export async function addVote(input: Omit<Vote, 'id' | 'createdAt'>): Promise<Vote> {
  const votes = await listVotes();
  const vote: Vote = { id: randomUUID(), createdAt: new Date().toISOString(), ...input };
  votes.push(vote);
  await writeJson('votes.json', votes);
  return vote;
}

export const clearVotes = () => writeJson('votes.json', []);

export async function leaderboard(): Promise<LeaderboardRow[]> {
  const rows = new Map<string, LeaderboardRow>();
  for (const vote of await listVotes()) {
    for (const c of vote.contestants) {
      const row = rows.get(c.id) ?? { id: c.id, name: c.name, appearances: 0, wins: 0, ties: 0, losses: 0, winRate: 0 };
      row.name = c.name;
      row.appearances++;
      if (vote.winnerId === null) row.ties++;
      else if (vote.winnerId === c.id) row.wins++;
      else row.losses++;
      rows.set(c.id, row);
    }
  }
  return [...rows.values()]
    .map((r) => ({ ...r, winRate: r.appearances ? r.wins / r.appearances : 0 }))
    .sort((a, b) => b.winRate - a.winRate || b.wins - a.wins || b.appearances - a.appearances);
}

// ---------------------------------------------------------------- presets

export interface Preset {
  id: string;
  name: string;
  prompts: string[];
}

async function defaultPresets(): Promise<Preset[]> {
  return JSON.parse(await fs.readFile(path.join(ROOT, 'server', 'presets.default.json'), 'utf8'));
}

export const listPresets = () => readJson<Preset[]>('presets.json', defaultPresets);

export async function savePreset(input: Partial<Preset> & { name: string; prompts: string[] }): Promise<Preset> {
  const presets = await listPresets();
  const preset: Preset = {
    id: input.id || randomUUID(),
    name: input.name.trim() || 'Untitled',
    prompts: input.prompts.map((p) => p.trim()).filter(Boolean),
  };
  const idx = presets.findIndex((p) => p.id === preset.id);
  if (idx >= 0) presets[idx] = preset;
  else presets.push(preset);
  await writeJson('presets.json', presets);
  return preset;
}

export async function deletePreset(id: string): Promise<void> {
  await writeJson('presets.json', (await listPresets()).filter((p) => p.id !== id));
}

export async function resetPresets(): Promise<Preset[]> {
  const presets = await defaultPresets();
  await writeJson('presets.json', presets);
  return presets;
}
