import { createWriteStream, rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from './config.js';
import { memoryBudget } from './memory.js';
import { parseQuant, prepareDir, resolveInModelsDir, scanModels } from './models.js';

/**
 * Hugging Face downloader: inspect a repo's GGUF files (size, quant, memory fit)
 * and stream one model into MODELS_DIR. Only huggingface.co is contacted, with a
 * generic User-Agent and, when set, the user's HF_TOKEN.
 */

const HF = 'https://huggingface.co';
const SHARD_RE = /-(\d{5})-of-(\d{5})\.gguf$/i;
const REPO_RE = /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/;
const GB = 1e9;

/** A user-facing error with an HTTP status. */
export class HfError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const GATED_MESSAGE =
  'This model is gated. Accept the license on its huggingface.co page, then set HF_TOKEN in .env (and restart the app).';

function headers(): Record<string, string> {
  const h: Record<string, string> = { 'User-Agent': 'local-model-arena' };
  if (config.hfToken) h.Authorization = `Bearer ${config.hfToken}`;
  return h;
}

export function validRepo(repo: unknown): repo is string {
  return typeof repo === 'string' && REPO_RE.test(repo) && !repo.split('/').some((s) => s === '.' || s === '..');
}

const repoUrl = (repo: string) => repo.split('/').map(encodeURIComponent).join('/');
const fileUrl = (repo: string, file: string) => `${HF}/${repoUrl(repo)}/resolve/main/${file.split('/').map(encodeURIComponent).join('/')}`;

async function hfJson(url: string, repo: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { headers: headers(), signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    throw new HfError(502, `Could not reach huggingface.co: ${err instanceof Error ? err.message : err}`);
  }
  if (res.status === 404 || (res.status === 401 && !config.hfToken)) {
    // Without a token, Hugging Face answers 401 for repos that don't exist (or are private).
    throw new HfError(404, `Repo "${repo}" was not found on Hugging Face. Check the name (it is case-sensitive).`);
  }
  if (res.status === 401 || res.status === 403) throw new HfError(403, GATED_MESSAGE);
  if (!res.ok) throw new HfError(502, `Hugging Face answered ${res.status} ${res.statusText}`);
  return res.json();
}

/** Same formula as the web UI's estimateBytes: weights + KV cache for the context + overhead. */
export function estimateBytes(fileBytes: number, ctxSize: number): number {
  return Math.round(fileBytes * 1.05 + (ctxSize / 8192) * 0.75 * GB + 0.3 * GB);
}

/** "8B", "0.5B", "E4B" (effective), "135M" from a repo name. */
export function paramsFromName(name: string): number | null {
  const m = name.match(/(?:^|[-_.\s])E?(\d+(?:\.\d+)?)([BM])(?=$|[-_.\s])/i);
  if (!m) return null;
  return Number(m[1]) * (m[2].toUpperCase() === 'B' ? 1e9 : 1e6);
}

/** Folder a repo is downloaded into: the repo name without a trailing -GGUF. */
export function folderFor(repo: string): string {
  const name = repo.split('/')[1].replace(/[-_.]gguf$/i, '');
  return name || repo.split('/')[1];
}

async function freeDiskBytes(): Promise<number | null> {
  let dir = config.modelsDir;
  for (;;) {
    try {
      const st = await fs.statfs(dir);
      return Number(st.bavail) * Number(st.bsize);
    } catch {
      const up = path.dirname(dir);
      if (up === dir) return null;
      dir = up; // MODELS_DIR doesn't exist yet: measure the disk it will be created on
    }
  }
}

export type Fit = 'fits' | 'tight' | 'no';

export interface HfFile {
  /** Group name: the file path, or for split models the path without the shard suffix. */
  name: string;
  /** The file(s) to download, in order. */
  files: { path: string; size: number }[];
  sizeBytes: number;
  quant: string | null;
  estBytes: number;
  fit: Fit;
  /** Already in the models folder. */
  local: boolean;
}

export interface InspectResult {
  repo: string;
  gated: boolean;
  license: string | null;
  params: number | null;
  paramsSource: 'metadata' | 'name' | null;
  architecture: string | null;
  contextLength: number | null;
  ctxSize: number;
  budgetBytes: number;
  freeDiskBytes: number | null;
  hasToken: boolean;
  folder: string;
  files: HfFile[];
  recommended: string | null;
  requested: { file: string; found: string | null } | null;
  /** Set when the repo has no GGUF files. */
  noGguf: string | null;
}

interface TreeEntry {
  type: string;
  path: string;
  size?: number;
  lfs?: { size?: number };
}

/** GGUF files in the repo, mmproj skipped and shards grouped. Incomplete split sets are left out. */
async function ggufGroups(repo: string): Promise<{ name: string; files: { path: string; size: number }[] }[]> {
  const tree = (await hfJson(`${HF}/api/models/${repoUrl(repo)}/tree/main?recursive=1`, repo)) as TreeEntry[];
  const groups = new Map<string, { path: string; size: number }[]>();
  for (const e of Array.isArray(tree) ? tree : []) {
    if (e.type !== 'file' || !/\.gguf$/i.test(e.path)) continue;
    if (/mmproj/i.test(path.posix.basename(e.path))) continue;
    const name = e.path.replace(SHARD_RE, '.gguf');
    const list = groups.get(name) ?? [];
    list.push({ path: e.path, size: e.lfs?.size ?? e.size ?? 0 });
    groups.set(name, list);
  }
  const out: { name: string; files: { path: string; size: number }[] }[] = [];
  for (const [name, files] of groups) {
    files.sort((a, b) => a.path.localeCompare(b.path));
    const shard = files[0].path.match(SHARD_RE);
    if (shard && files.length !== Number(shard[2])) continue;
    out.push({ name, files });
  }
  return out;
}

const fitOf = (est: number, budget: number): Fit => (est <= budget ? 'fits' : est <= budget * 1.15 ? 'tight' : 'no');

export async function inspect(repo: string, requestedFile: string | null, ctxSize: number): Promise<InspectResult> {
  if (!validRepo(repo)) throw new HfError(400, `"${repo}" is not a Hugging Face repo name (expected org/name).`);
  const info = (await hfJson(`${HF}/api/models/${repoUrl(repo)}`, repo)) as Record<string, any>;
  const groups = await ggufGroups(repo);
  const { budgetBytes } = memoryBudget();
  const folder = folderFor(repo);

  // Already downloaded: in this repo's folder, or the same file name anywhere in the library.
  const localNames = new Set((await scanModels()).flatMap((m) => m.files.map((f) => path.posix.basename(f).toLowerCase())));
  const isLocal = async (files: { path: string }[]) => {
    for (const f of files) {
      if (localNames.has(path.posix.basename(f.path).toLowerCase())) continue;
      try {
        await fs.access(resolveInModelsDir(`${folder}/${f.path}`));
      } catch {
        return false;
      }
    }
    return true;
  };

  const files: HfFile[] = [];
  for (const g of groups) {
    const sizeBytes = g.files.reduce((n, f) => n + f.size, 0);
    const estBytes = estimateBytes(sizeBytes, ctxSize);
    files.push({
      name: g.name,
      files: g.files,
      sizeBytes,
      quant: parseQuant(path.posix.basename(g.files[0].path)),
      estBytes,
      fit: fitOf(estBytes, budgetBytes),
      local: await isLocal(g.files),
    });
  }
  files.sort((a, b) => a.sizeBytes - b.sizeBytes);

  const fitting = files.filter((f) => f.fit === 'fits');
  const q45 = fitting.filter((f) => /^I?Q[45]/.test(f.quant ?? ''));
  const recommended = (q45.at(-1) ?? fitting[0])?.name ?? null;

  const gguf = info.gguf as Record<string, any> | undefined;
  const metaParams = typeof gguf?.total === 'number' && gguf.total > 0 ? gguf.total : null;
  const nameParams = paramsFromName(repo.split('/')[1]);
  const license =
    (typeof info.cardData?.license === 'string' ? info.cardData.license : null) ??
    (info.tags as string[] | undefined)?.find((t) => t.startsWith('license:'))?.slice(8) ??
    null;

  let requested: InspectResult['requested'] = null;
  if (requestedFile) {
    const want = requestedFile.replace(/^\.?\//, '');
    const hit = files.find((f) => f.name === want || f.files.some((x) => x.path === want)) ??
      files.find((f) => f.files.some((x) => path.posix.basename(x.path) === path.posix.basename(want)));
    requested = { file: want, found: hit?.name ?? null };
  }

  const shortName = repo.split('/')[1];
  return {
    repo,
    gated: !!info.gated,
    license,
    params: metaParams ?? nameParams,
    paramsSource: metaParams ? 'metadata' : nameParams ? 'name' : null,
    architecture: typeof gguf?.architecture === 'string' ? gguf.architecture : null,
    contextLength: typeof gguf?.context_length === 'number' ? gguf.context_length : null,
    ctxSize,
    budgetBytes,
    freeDiskBytes: await freeDiskBytes(),
    hasToken: !!config.hfToken,
    folder,
    files,
    recommended,
    requested,
    noGguf:
      groups.length === 0
        ? `This repo has no GGUF files, so llama.cpp can't run it. Search Hugging Face for '${shortName} GGUF'.`
        : null,
  };
}

// ---------------------------------------------------------------- downloads

export type DownloadState = 'downloading' | 'done' | 'error' | 'cancelled';

interface Download {
  id: string;
  repo: string;
  name: string;
  folder: string;
  files: { path: string; size: number; abs: string }[];
  totalBytes: number;
  receivedBytes: number;
  bytesPerSec: number;
  state: DownloadState;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
  controller: AbortController;
}

const downloads = new Map<string, Download>();
let seq = 0;

const publicView = (d: Download) => ({
  id: d.id,
  repo: d.repo,
  name: d.name,
  folder: d.folder,
  totalBytes: d.totalBytes,
  receivedBytes: d.receivedBytes,
  bytesPerSec: d.bytesPerSec,
  state: d.state,
  error: d.error,
  startedAt: d.startedAt,
  finishedAt: d.finishedAt,
});

export const listDownloads = () => [...downloads.values()].map(publicView);

export async function startDownload(repo: string, file: string) {
  if (!validRepo(repo)) throw new HfError(400, 'Invalid repo name');
  if (typeof file !== 'string' || !file) throw new HfError(400, 'file is required');
  const groups = await ggufGroups(repo);
  const group = groups.find((g) => g.name === file || g.files.some((f) => f.path === file));
  if (!group) throw new HfError(404, `"${file}" is not a GGUF file in ${repo}.`);

  const folder = folderFor(repo);
  const files = group.files.map((f) => ({ ...f, abs: resolveInModelsDir(`${folder}/${f.path}`) }));
  const totalBytes = files.reduce((n, f) => n + f.size, 0);

  for (const d of downloads.values()) {
    // A finished attempt at the same file is replaced by this one.
    if (d.state !== 'downloading' && d.repo === repo && d.name === group.name) downloads.delete(d.id);
    if (d.state === 'downloading' && d.files.some((f) => files.some((x) => x.abs === f.abs))) {
      throw new HfError(409, `${group.name} is already downloading.`);
    }
  }
  const existing = await Promise.all(files.map((f) => fs.access(f.abs).then(() => true, () => false)));
  if (existing.every(Boolean)) throw new HfError(409, `${group.name} is already in your models folder.`);

  const free = await freeDiskBytes();
  if (free !== null && free < totalBytes) {
    throw new HfError(507, `Not enough disk space: ${(totalBytes / GB).toFixed(1)} GB needed, ${(free / GB).toFixed(1)} GB free.`);
  }
  for (const f of files) await prepareDir(f.abs);

  const d: Download = {
    id: `dl${Date.now().toString(36)}${(seq++).toString(36)}`,
    repo,
    name: group.name,
    folder,
    files,
    totalBytes,
    receivedBytes: 0,
    bytesPerSec: 0,
    state: 'downloading',
    error: null,
    startedAt: Date.now(),
    finishedAt: null,
    controller: new AbortController(),
  };
  downloads.set(d.id, d);
  void run(d);
  return publicView(d);
}

async function run(d: Download) {
  // Speed over a sliding window of ~3s of samples.
  const samples: { t: number; b: number }[] = [];
  const sample = () => {
    const now = Date.now();
    samples.push({ t: now, b: d.receivedBytes });
    while (samples.length > 2 && now - samples[0].t > 3000) samples.shift();
    const first = samples[0];
    d.bytesPerSec = now > first.t ? ((d.receivedBytes - first.b) * 1000) / (now - first.t) : 0;
  };
  const timer = setInterval(sample, 500);
  try {
    for (const f of d.files) {
      try {
        await fs.access(f.abs);
        d.receivedBytes += f.size; // this shard is already complete
        continue;
      } catch {
        // not there yet
      }
      const res = await fetch(fileUrl(d.repo, f.path), { headers: headers(), signal: d.controller.signal, redirect: 'follow' });
      if (res.status === 401 || res.status === 403) throw new Error(GATED_MESSAGE);
      if (!res.ok || !res.body) throw new Error(`Download failed: ${res.status} ${res.statusText}`);
      const counter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          d.receivedBytes += chunk.length;
          cb(null, chunk);
        },
      });
      const part = `${f.abs}.part`;
      await pipeline(Readable.fromWeb(res.body as any), counter, createWriteStream(part), { signal: d.controller.signal });
      const written = (await fs.stat(part)).size;
      if (f.size && written !== f.size) throw new Error(`Incomplete download of ${f.path}: ${written} of ${f.size} bytes`);
      await fs.rename(part, f.abs);
    }
    d.state = 'done';
    await scanModels();
  } catch (err) {
    if (d.controller.signal.aborted) d.state = 'cancelled';
    else {
      d.state = 'error';
      d.error = err instanceof Error ? err.message : String(err);
    }
    await removeParts(d);
  } finally {
    clearInterval(timer);
    d.bytesPerSec = 0;
    d.finishedAt = Date.now();
  }
}

async function removeParts(d: Download) {
  for (const f of d.files) await fs.rm(`${f.abs}.part`, { force: true }).catch(() => {});
  // Leave no empty folder behind for a download that never completed.
  const dir = path.dirname(d.files[0].abs);
  try {
    if ((await fs.readdir(dir)).length === 0) await fs.rmdir(dir);
  } catch {
    // not empty or gone
  }
}

/** Cancel a running download (its .part files are removed), or forget a finished one. */
export async function cancelDownload(id: string): Promise<boolean> {
  const d = downloads.get(id);
  if (!d) return false;
  if (d.state === 'downloading') {
    d.controller.abort();
    // run() notices the abort and removes the .part files; wait for that.
    for (let i = 0; i < 100 && d.state === 'downloading'; i++) await new Promise((r) => setTimeout(r, 50));
  } else {
    downloads.delete(id);
  }
  return true;
}

/** On shutdown: stop running downloads and remove their .part files (synchronously). */
export function abortAllDownloads() {
  for (const d of downloads.values()) {
    if (d.state !== 'downloading') continue;
    d.controller.abort();
    for (const f of d.files) {
      try {
        rmSync(`${f.abs}.part`, { force: true });
      } catch {
        // best effort
      }
    }
  }
}
