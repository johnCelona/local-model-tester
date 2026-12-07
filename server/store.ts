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

/** Serialize read-modify-write cycles so concurrent requests can't drop each other's changes. */
let queue: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

// ---------------------------------------------------------------- test suites

export interface Suite {
  id: string;
  name: string;
  prompts: string[];
}

async function defaultSuites(): Promise<Suite[]> {
  return JSON.parse(await fs.readFile(path.join(ROOT, 'server', 'suites.default.json'), 'utf8'));
}

export const listSuites = () => readJson<Suite[]>('suites.json', defaultSuites);

export const saveSuite = (input: Partial<Suite> & { name: string; prompts: string[] }) =>
  locked(async () => {
    const suites = await listSuites();
    const suite: Suite = {
      id: input.id || randomUUID(),
      name: input.name.trim() || 'Untitled',
      prompts: input.prompts.map((p) => p.trim()).filter(Boolean),
    };
    const idx = suites.findIndex((s) => s.id === suite.id);
    if (idx >= 0) suites[idx] = suite;
    else suites.push(suite);
    await writeJson('suites.json', suites);
    return suite;
  });

export const deleteSuite = (id: string) =>
  locked(async () => writeJson('suites.json', (await listSuites()).filter((s) => s.id !== id)));

export const resetSuites = () =>
  locked(async () => {
    const suites = await defaultSuites();
    await writeJson('suites.json', suites);
    return suites;
  });

// ---------------------------------------------------------------- suite results (scorecards)

export interface SuiteResult {
  id: string;
  createdAt: string;
  suiteId: string;
  suiteName: string;
  /** One entry per contestant. `snapshot` (profile, model, settings) is missing on results saved before profiles existed. */
  models: { id: string; name: string; snapshot?: Snapshot }[];
  /** One entry per judged prompt. winnerId null = tie. Empty when the run wasn't judged. */
  picks: { prompt: string; winnerId: string | null }[];
  /** Per-model speed summary for the run. */
  summary: { modelId: string; avgGenTps: number | null; avgTtftMs: number | null; totalTokens: number }[];
}

export const listResults = async (suiteId?: string) => {
  const all = await readJson<SuiteResult[]>('results.json', () => []);
  return suiteId ? all.filter((r) => r.suiteId === suiteId) : all;
};

export const addResult = (input: Omit<SuiteResult, 'id' | 'createdAt'>) =>
  locked(async () => {
    const all = await listResults();
    const result: SuiteResult = { id: randomUUID(), createdAt: new Date().toISOString(), ...input };
    all.push(result);
    await writeJson('results.json', all);
    return result;
  });

export const clearResults = (suiteId?: string) =>
  locked(async () => writeJson('results.json', suiteId ? (await listResults()).filter((r) => r.suiteId !== suiteId) : []));

// ---------------------------------------------------------------- profiles

export type Thinking = 'off' | 'unlimited' | number;

export interface ProfileSettings {
  systemPrompt: string;
  temperature: number;
  topP: number;
  maxTokens: number;
  ctxSize: number;
  thinking: Thinking;
}

export interface Profile {
  id: string;
  name: string;
  /** null only for the built-in Default profile, whose columns pick their own model. */
  modelId: string | null;
  settings: ProfileSettings;
  /** Missing on the built-in Default until it is first saved (the UI uses that to migrate old settings). */
  updatedAt?: string;
}

export const DEFAULT_PROFILE_ID = 'default';

const DEFAULT_SETTINGS: ProfileSettings = {
  systemPrompt: '',
  temperature: 0.7,
  topP: 0.95,
  maxTokens: 2048,
  ctxSize: config.ctxSize,
  thinking: 1024,
};

const builtInDefault = (): Profile => ({ id: DEFAULT_PROFILE_ID, name: 'Default', modelId: null, settings: { ...DEFAULT_SETTINGS } });

const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

function cleanSettings(raw: unknown): ProfileSettings {
  const s = (raw ?? {}) as Partial<ProfileSettings>;
  const thinking: Thinking =
    s.thinking === 'off' || s.thinking === 'unlimited' ? s.thinking : Math.max(0, Math.round(finite(s.thinking, 1024)));
  return {
    systemPrompt: typeof s.systemPrompt === 'string' ? s.systemPrompt : '',
    temperature: finite(s.temperature, DEFAULT_SETTINGS.temperature),
    topP: finite(s.topP, DEFAULT_SETTINGS.topP),
    maxTokens: Math.max(16, Math.round(finite(s.maxTokens, DEFAULT_SETTINGS.maxTokens))),
    ctxSize: Math.max(2048, Math.round(finite(s.ctxSize, DEFAULT_SETTINGS.ctxSize))),
    thinking,
  };
}

/** Every profile, with the built-in Default always first. */
export const listProfiles = async (): Promise<Profile[]> => {
  const all = await readJson<Profile[]>('profiles.json', () => []);
  const def = all.find((p) => p.id === DEFAULT_PROFILE_ID) ?? builtInDefault();
  return [def, ...all.filter((p) => p.id !== DEFAULT_PROFILE_ID)];
};

export const saveProfile = (input: Partial<Profile> & { name: string; settings: unknown }) =>
  locked(async () => {
    const all = await listProfiles();
    const isDefault = input.id === DEFAULT_PROFILE_ID;
    const profile: Profile = {
      id: input.id || randomUUID(),
      name: isDefault ? 'Default' : input.name.trim() || 'Untitled profile',
      modelId: isDefault ? null : typeof input.modelId === 'string' && input.modelId ? input.modelId : null,
      settings: cleanSettings(input.settings),
      updatedAt: new Date().toISOString(),
    };
    const idx = all.findIndex((p) => p.id === profile.id);
    if (idx >= 0) all[idx] = profile;
    else all.push(profile);
    await writeJson('profiles.json', all);
    return profile;
  });

export const deleteProfile = (id: string) =>
  locked(async () => {
    if (id === DEFAULT_PROFILE_ID) return;
    await writeJson('profiles.json', (await listProfiles()).filter((p) => p.id !== id));
  });

// ---------------------------------------------------------------- saved chats

export interface Snapshot {
  profileId: string;
  profileName: string;
  modelId: string;
  modelName: string;
  settings: ProfileSettings;
}

export interface SavedTurn {
  prompt: string;
  answer: { content: string; reasoning: string; stats?: unknown };
  snapshot: Snapshot;
  mode?: 'parallel' | 'sequential';
}

export interface SavedChat {
  id: string;
  name: string;
  createdAt: string;
  forkedFrom?: { id: string; name: string };
  turns: SavedTurn[];
}

export interface SavedChatSummary extends Omit<SavedChat, 'turns'> {
  turnCount: number;
  firstPrompt: string;
  /** From the last turn: what the chat was running on when it was saved. */
  profileName: string;
  modelName: string;
}

const readChats = () => readJson<SavedChat[]>('chats.json', () => []);

export const listChatSummaries = async (): Promise<SavedChatSummary[]> =>
  (await readChats())
    .map(({ turns, ...meta }) => ({
      ...meta,
      turnCount: turns.length,
      firstPrompt: turns[0]?.prompt ?? '',
      profileName: turns.at(-1)?.snapshot?.profileName ?? '',
      modelName: turns.at(-1)?.snapshot?.modelName ?? '',
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

export const getChat = async (id: string) => (await readChats()).find((c) => c.id === id);

/** Always creates a new entry: saved chats are never modified except for their name. */
export const addChat = (input: { name: string; forkedFrom?: unknown; turns: unknown[] }) =>
  locked(async () => {
    const all = await readChats();
    const fork = input.forkedFrom as { id?: unknown; name?: unknown } | undefined;
    const chat: SavedChat = {
      id: randomUUID(),
      name: input.name.trim() || 'Untitled chat',
      createdAt: new Date().toISOString(),
      ...(fork && typeof fork.id === 'string' ? { forkedFrom: { id: fork.id, name: String(fork.name ?? '') } } : {}),
      turns: input.turns as SavedTurn[],
    };
    all.push(chat);
    await writeJson('chats.json', all);
    return chat;
  });

export const renameChat = (id: string, name: string) =>
  locked(async () => {
    const all = await readChats();
    const chat = all.find((c) => c.id === id);
    if (!chat) return undefined;
    chat.name = name.trim();
    await writeJson('chats.json', all);
    return chat;
  });

export const deleteChat = (id: string) => locked(async () => writeJson('chats.json', (await readChats()).filter((c) => c.id !== id)));
