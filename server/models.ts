import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

export interface ModelInfo {
  /** Stable id: path relative to MODELS_DIR, without the shard suffix. */
  id: string;
  /** Friendly display name. */
  name: string;
  /** Absolute path of the file passed to llama-server (first shard for split models). */
  file: string;
  relPath: string;
  sizeBytes: number;
  quant: string | null;
  shards: number;
  /** Every file of the model (all shards), relative to MODELS_DIR. */
  files: string[];
}

const SHARD_RE = /-(\d{5})-of-(\d{5})\.gguf$/i;
const QUANT_RE = /(?:^|[._-])(I?Q\d(?:_[A-Z0-9]+)*|BF16|FP?16|FP?32)(?=[._-]|$)/i;

let cache: ModelInfo[] | null = null;

export function parseQuant(fileName: string): string | null {
  const base = fileName.replace(SHARD_RE, '').replace(/\.gguf$/i, '');
  const match = base.match(QUANT_RE);
  return match ? match[1].toUpperCase().replace(/^FP/, 'F') : null;
}

export async function scanModels(): Promise<ModelInfo[]> {
  let entries: string[];
  try {
    entries = (await fs.readdir(config.modelsDir, { recursive: true })) as string[];
  } catch {
    cache = [];
    return cache;
  }

  type Group = { key: string; firstShard: string | null; files: string[] };
  const groups = new Map<string, Group>();

  for (const raw of entries) {
    const rel = raw.split(path.sep).join('/');
    const base = path.posix.basename(rel);
    if (!/\.gguf$/i.test(base)) continue;
    if (/mmproj/i.test(base)) continue; // vision projectors are not standalone models
    if (rel.split('/').some((seg) => seg.startsWith('.'))) continue; // e.g. .cache/

    const shard = base.match(SHARD_RE);
    const key = shard ? rel.replace(SHARD_RE, '') : rel.replace(/\.gguf$/i, '');
    const group = groups.get(key) ?? { key, firstShard: null, files: [] };
    group.files.push(rel);
    if (!shard || Number(shard[1]) === 1) group.firstShard = rel;
    groups.set(key, group);
  }

  const perFolder = new Map<string, number>();
  for (const g of groups.values()) {
    const dir = path.posix.dirname(g.key);
    perFolder.set(dir, (perFolder.get(dir) ?? 0) + 1);
  }

  const models: ModelInfo[] = [];
  for (const g of groups.values()) {
    if (!g.firstShard) continue; // incomplete split download
    let sizeBytes = 0;
    for (const f of g.files) {
      try {
        sizeBytes += (await fs.stat(path.join(config.modelsDir, f))).size;
      } catch {
        // file vanished mid-scan
      }
    }
    const dir = path.posix.dirname(g.key);
    const fileBase = path.posix.basename(g.key);
    const name = dir !== '.' && perFolder.get(dir) === 1 ? path.posix.basename(dir) : fileBase;
    models.push({
      id: g.key,
      name,
      file: path.join(config.modelsDir, g.firstShard),
      relPath: g.firstShard,
      sizeBytes,
      quant: parseQuant(path.posix.basename(g.firstShard)),
      shards: g.files.length,
      files: [...g.files].sort(),
    });
  }

  models.sort((a, b) => a.name.localeCompare(b.name));
  cache = models;
  return models;
}

export async function getModel(id: string): Promise<ModelInfo | undefined> {
  const list = cache ?? (await scanModels());
  return list.find((m) => m.id === id) ?? (await scanModels()).find((m) => m.id === id);
}

// ---------------------------------------------------------------- path safety

/** True if `p` (already absolute) is strictly inside `dir`, not `dir` itself. */
export function isInside(dir: string, p: string): boolean {
  const rel = path.relative(dir, p);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Resolve a path relative to MODELS_DIR, refusing absolute paths, `..` segments
 * and anything that would land outside the folder.
 */
export function resolveInModelsDir(rel: string): string {
  const segments = rel.split(/[\\/]/);
  if (!rel || path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel) || segments.some((s) => s === '' || s === '.' || s === '..')) {
    throw new Error(`Unsafe path: ${rel}`);
  }
  const abs = path.resolve(config.modelsDir, rel);
  if (!isInside(config.modelsDir, abs)) throw new Error(`Path is outside the models folder: ${rel}`);
  return abs;
}

/**
 * The real location of a folder must also be inside the real models folder, so a
 * symlinked folder can't redirect a delete or a download somewhere else.
 */
async function assertRealDirInside(dir: string): Promise<void> {
  const [realRoot, realDir] = await Promise.all([fs.realpath(config.modelsDir), fs.realpath(dir)]);
  if (realDir !== realRoot && !isInside(realRoot, realDir)) throw new Error(`Folder resolves outside the models folder: ${dir}`);
}

/** Create the folder for a downloaded file inside MODELS_DIR and check where it really lives. */
export async function prepareDir(absFile: string): Promise<void> {
  await fs.mkdir(config.modelsDir, { recursive: true });
  await fs.mkdir(path.dirname(absFile), { recursive: true });
  await assertRealDirInside(path.dirname(absFile));
}

/**
 * Delete a model's .gguf file(s), then its folder if that is now empty. A file
 * that is a symlink is removed as a link; its target is never touched.
 */
export async function deleteModelFiles(model: ModelInfo): Promise<string[]> {
  const removed: string[] = [];
  const dirs = new Set<string>();
  const targets = model.files.map((rel) => {
    if (!/\.gguf$/i.test(rel)) throw new Error(`Not a .gguf file: ${rel}`);
    return resolveInModelsDir(rel);
  });
  for (const abs of targets) {
    await assertRealDirInside(path.dirname(abs));
    const st = await fs.lstat(abs).catch(() => null);
    if (!st) continue;
    if (!st.isFile() && !st.isSymbolicLink()) throw new Error(`Not a file: ${abs}`);
    await fs.unlink(abs);
    removed.push(abs);
    dirs.add(path.dirname(abs));
  }
  for (const dir of dirs) {
    if (!isInside(config.modelsDir, dir)) continue; // never MODELS_DIR itself
    try {
      const st = await fs.lstat(dir);
      if (!st.isDirectory()) continue;
      const left = await fs.readdir(dir);
      // Finder's .DS_Store alone doesn't make a folder "in use".
      if (left.some((f) => f !== '.DS_Store')) continue;
      if (left.length) await fs.unlink(path.join(dir, '.DS_Store'));
      await fs.rmdir(dir);
    } catch {
      // not empty or already gone
    }
  }
  cache = null;
  return removed;
}
