import { execFile } from 'node:child_process';
import os from 'node:os';
import { status } from './llama.js';
import { memoryBudget } from './memory.js';

/**
 * Real memory of the running llama-server processes.
 *
 * Measured on Apple Silicon with an 8B Q4_K_M model (4.9 GB file, ctx 8192):
 *   ps rss            ≈ 5.97 GB  (weights pages + KV cache + buffers)
 *   footprint         ≈ 1.22 GB  phys_footprint: leaves out the mmap'd weights
 *   vmmap --summary   ≈ 1.1 GB "Physical footprint", 5.9 GB resident in TOTAL
 * llama.cpp maps the weights file and Metal uses those same pages without a copy,
 * so the footprint numbers miss the model itself. Resident size (RSS) is the one
 * that matches what the model really occupies, so it is what we report.
 */

function run(cmd: string, args: string[], timeout = 3000): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout }, (_err, stdout) => resolve(String(stdout ?? '')));
  });
}

/** Resident bytes per pid, from one `ps` call. */
async function rssOf(pids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (pids.length === 0 || process.platform === 'win32') return out;
  const text = await run('ps', ['-o', 'pid=,rss=', '-p', pids.join(',')]);
  for (const line of text.split('\n')) {
    const [pid, kb] = line.trim().split(/\s+/).map(Number);
    if (Number.isFinite(pid) && Number.isFinite(kb)) out.set(pid, kb * 1024);
  }
  return out;
}

/**
 * Memory that could be given to apps without swapping. On macOS os.freemem()
 * only counts truly free pages, so inactive, speculative and purgeable pages
 * (reclaimable caches) are added from vm_stat.
 */
async function availableBytes(): Promise<number> {
  if (process.platform !== 'darwin') return os.freemem();
  const text = await run('vm_stat', []);
  const pageSize = Number(text.match(/page size of (\d+) bytes/)?.[1]);
  const pages = (label: string) => Number(text.match(new RegExp(`${label}:\\s+(\\d+)`))?.[1] ?? 0);
  if (!pageSize) return os.freemem();
  return (pages('Pages free') + pages('Pages inactive') + pages('Pages speculative') + pages('Pages purgeable')) * pageSize;
}

let cached: { at: number; value: Promise<unknown> } | null = null;

async function measure() {
  const running = status();
  const pids = running.map((s) => s.pid).filter((p): p is number => typeof p === 'number');
  const [rss, freeBytes] = await Promise.all([rssOf(pids), availableBytes()]);
  const now = Date.now();
  const instances = running.map((s) => ({
    ...s,
    elapsedMs: now - s.startedAt,
    memBytes: s.pid !== null ? (rss.get(s.pid) ?? null) : null,
  }));
  return {
    instances,
    usedBytes: instances.reduce((n, i) => n + (i.memBytes ?? 0), 0),
    ...memoryBudget(),
    freeBytes,
    method: 'rss',
    measuredAt: now,
  };
}

/** Cached for ~2s so several open tabs don't run `ps` and `vm_stat` constantly. */
export function usage() {
  if (cached && Date.now() - cached.at < 2000) return cached.value;
  const value = measure();
  cached = { at: Date.now(), value };
  value.catch(() => (cached = null));
  return value;
}

/** Forget the cached reading (after a load or unload changed the picture). */
export function invalidateUsage() {
  cached = null;
}
