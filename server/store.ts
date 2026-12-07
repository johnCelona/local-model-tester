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
  models: { id: string; name: string }[];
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
