import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';
import { estimateModelBytes } from './memory.js';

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
  estimateBytes: number;
}

const SHARD_RE = /-(\d{5})-of-(\d{5})\.gguf$/i;
const QUANT_RE = /(?:^|[._-])(I?Q\d(?:_[A-Z0-9]+)*|BF16|F16|F32)(?=[._-]|$)/i;

let cache: ModelInfo[] | null = null;

export function parseQuant(fileName: string): string | null {
  const base = fileName.replace(SHARD_RE, '').replace(/\.gguf$/i, '');
  const match = base.match(QUANT_RE);
  return match ? match[1].toUpperCase() : null;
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
      estimateBytes: estimateModelBytes(sizeBytes),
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
