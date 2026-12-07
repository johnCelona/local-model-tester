import { spawn, execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { config } from './config.js';
import type { ModelInfo } from './models.js';

/**
 * Process manager: one llama-server child process per loaded model, each on its
 * own port. Spawning our own processes (rather than using llama-server's router
 * mode) gives explicit control over parallel vs. one-at-a-time loading.
 */

export interface ModelMeta {
  nParams: number | null;
  nCtxTrain: number | null;
  nCtx: number | null;
}

export interface LoadInfo {
  port: number;
  loadMs: number;
  meta: ModelMeta;
}

/** Settings that are fixed when llama-server starts; changing them means a restart. */
export interface LaunchConfig {
  ctxSize: number;
  /** Max thinking tokens; -1 = unlimited. */
  reasoningBudget: number;
}

/** A requested launch config. `reasoningBudget: null` means "any" (thinking is off for this request). */
export interface LaunchRequest {
  ctxSize: number;
  reasoningBudget: number | null;
}

const BUDGET_MESSAGE = "\n\nI have thought about this enough. I'll give my final answer now.\n";

interface Instance {
  model: ModelInfo;
  launch: LaunchConfig;
  port: number;
  proc: ChildProcess | null;
  ready: Promise<LoadInfo>;
  isReady: boolean;
  stopped: boolean;
  log: string[];
  startedAt: number;
}

const instances = new Map<string, Instance>();
const reservedPorts = new Set<number>();
const PID_FILE = path.join(config.dataDir, 'llama-pids.json');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- ports

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}

async function allocatePort(): Promise<number> {
  const inUse = new Set([...instances.values()].map((i) => i.port));
  for (let port = config.basePort; port < config.basePort + 200; port++) {
    if (inUse.has(port) || reservedPorts.has(port)) continue;
    reservedPorts.add(port);
    if (await isPortFree(port)) return port;
    reservedPorts.delete(port);
  }
  throw new Error(`No free port found starting at ${config.basePort}`);
}

// ---------------------------------------------------------------- pid bookkeeping

interface PidEntry {
  pid: number;
  /** pid of the app instance that started it (several instances may share the file). */
  owner: number;
  model: string;
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function readPidFile(): PidEntry[] {
  try {
    const entries = JSON.parse(fs.readFileSync(PID_FILE, 'utf8'));
    return Array.isArray(entries) ? entries : [];
  } catch {
    return [];
  }
}

/**
 * Remember child pids so a crash of this app doesn't leave models stuck in memory.
 * Entries from other live app instances are kept as they are.
 */
function savePids() {
  const mine: PidEntry[] = [...instances.values()]
    .filter((i) => i.proc?.pid && i.proc.exitCode === null)
    .map((i) => ({ pid: i.proc!.pid!, owner: process.pid, model: i.model.id }));
  const others = readPidFile().filter((e) => e.owner !== process.pid && isAlive(e.pid));
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(PID_FILE, JSON.stringify([...others, ...mine], null, 2));
  } catch {
    // best effort
  }
}

/**
 * Kill llama-server processes left over from an app instance that crashed. Only
 * true orphans are touched (their parent is gone, so they were re-parented to
 * pid 1); models belonging to another running instance are left alone.
 */
export async function cleanupStaleProcesses(): Promise<number> {
  if (process.platform === 'win32') return 0;
  let killed = 0;
  for (const { pid } of readPidFile()) {
    if (!isAlive(pid)) continue;
    const info = await new Promise<string>((resolve) =>
      execFile('ps', ['-p', String(pid), '-o', 'ppid=,comm='], (_err, out) => resolve(String(out ?? '').trim())),
    );
    const [ppid, ...comm] = info.split(/\s+/);
    if (!comm.join(' ').includes('llama-server')) continue; // pid reused by something else
    if (ppid !== '1') continue; // its app is still running
    try {
      process.kill(pid, 'SIGTERM');
      killed++;
    } catch {
      // already gone
    }
  }
  savePids();
  return killed;
}

// ---------------------------------------------------------------- llama-server info

export async function llamaServerVersion(): Promise<{ found: boolean; version: string | null; bin: string }> {
  return new Promise((resolve) => {
    execFile(config.llamaServerBin, ['--version'], { timeout: 10_000 }, (err, stdout, stderr) => {
      const out = `${stdout ?? ''}${stderr ?? ''}`;
      const match = out.match(/version:\s*([^\n]+)/i);
      if (err && !match) return resolve({ found: false, version: null, bin: config.llamaServerBin });
      resolve({ found: true, version: match ? match[1].trim() : null, bin: config.llamaServerBin });
    });
  });
}

async function waitHealthy(port: number, deadline: number): Promise<void> {
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    await sleep(250);
  }
  throw new Error(`Timed out after ${Math.round(config.loadTimeoutMs / 1000)}s waiting for the model to load`);
}

async function fetchMeta(port: number): Promise<ModelMeta> {
  const meta: ModelMeta = { nParams: null, nCtxTrain: null, nCtx: null };
  try {
    const res = await fetch(`http://127.0.0.1:${port}/v1/models`, { signal: AbortSignal.timeout(3000) });
    const json: any = await res.json();
    const m = json?.data?.[0]?.meta ?? json?.models?.[0]?.meta;
    if (m) {
      meta.nParams = typeof m.n_params === 'number' ? m.n_params : null;
      meta.nCtxTrain = typeof m.n_ctx_train === 'number' ? m.n_ctx_train : null;
    }
  } catch {
    // optional
  }
  try {
    const res = await fetch(`http://127.0.0.1:${port}/props`, { signal: AbortSignal.timeout(3000) });
    const json: any = await res.json();
    const nCtx = json?.default_generation_settings?.n_ctx ?? json?.n_ctx;
    meta.nCtx = typeof nCtx === 'number' ? nCtx : null;
  } catch {
    // optional
  }
  return meta;
}

// ---------------------------------------------------------------- lifecycle

function start(model: ModelInfo, launch: LaunchConfig): Instance {
  const inst: Instance = {
    model,
    launch,
    port: 0,
    proc: null,
    ready: null as unknown as Promise<LoadInfo>,
    isReady: false,
    stopped: false,
    log: [],
    startedAt: Date.now(),
  };

  inst.ready = (async () => {
    inst.port = await allocatePort();
    try {
      if (inst.stopped) throw new Error('Model was unloaded before it finished starting');
      const args = [
        '-m', model.file,
        '--host', '127.0.0.1',
        '--port', String(inst.port),
        '-ngl', config.gpuLayers,
        '-c', String(launch.ctxSize),
        '--parallel', '1',
        '--reasoning-format', 'deepseek',
        '--alias', model.id,
      ];
      if (launch.reasoningBudget >= 0) {
        // When the budget runs out, llama.cpp injects this message and closes the thinking block,
        // so a model that is going in circles is forced to answer.
        args.push('--reasoning-budget', String(launch.reasoningBudget), '--reasoning-budget-message', BUDGET_MESSAGE);
      }
      const proc = spawn(config.llamaServerBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      inst.proc = proc;
    } finally {
      reservedPorts.delete(inst.port);
    }
    const proc = inst.proc!;

    const onData = (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n')) {
        if (!line.trim()) continue;
        inst.log.push(line);
        if (inst.log.length > 80) inst.log.shift();
      }
    };
    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onData);

    const failed = new Promise<never>((_, reject) => {
      proc.once('error', (err: NodeJS.ErrnoException) => {
        reject(
          err.code === 'ENOENT'
            ? new Error(`Could not find "${config.llamaServerBin}". Install llama.cpp (brew install llama.cpp) or set LLAMA_SERVER_BIN.`)
            : err,
        );
      });
      proc.once('exit', (code, signal) => {
        const tail = inst.log.slice(-8).join('\n');
        reject(new Error(`llama-server exited (${signal ?? `code ${code}`}) while loading ${model.name}.\n${tail}`));
      });
    });
    failed.catch(() => {});

    proc.once('exit', () => {
      if (instances.get(model.id) === inst) instances.delete(model.id);
      savePids();
    });
    savePids();

    await Promise.race([waitHealthy(inst.port, inst.startedAt + config.loadTimeoutMs), failed]);
    const loadMs = Date.now() - inst.startedAt;
    const meta = await fetchMeta(inst.port);
    inst.isReady = true;
    return { port: inst.port, loadMs, meta };
  })();

  inst.ready.catch(() => {
    void stop(inst);
  });

  instances.set(model.id, inst);
  return inst;
}

function stop(inst: Instance): Promise<void> {
  inst.stopped = true;
  if (instances.get(inst.model.id) === inst) instances.delete(inst.model.id);
  const proc = inst.proc;
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) {
    savePids();
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const force = setTimeout(() => proc.kill('SIGKILL'), 5000);
    force.unref();
    proc.once('exit', () => {
      clearTimeout(force);
      resolve();
    });
    proc.kill('SIGTERM');
  });
}

/**
 * Make sure a model is running and return its port. With `exclusive`, every
 * other model is unloaded first (and fully exited) so memory is freed before
 * the next one loads.
 */
export async function ensureLoaded(
  model: ModelInfo,
  request: LaunchRequest,
  opts: { exclusive?: boolean } = {},
): Promise<LoadInfo & { cold: boolean; launch: LaunchConfig }> {
  if (opts.exclusive) await unloadExcept([model.id]);
  const existing = instances.get(model.id);
  if (existing && matches(existing.launch, request)) {
    const wasReady = existing.isReady;
    const info = await existing.ready;
    return { ...info, cold: !wasReady, launch: existing.launch };
  }
  if (existing) await stop(existing); // launch settings changed: restart with the new ones
  const launch: LaunchConfig = { ctxSize: request.ctxSize, reasoningBudget: request.reasoningBudget ?? -1 };
  const info = await start(model, launch).ready;
  return { ...info, cold: true, launch };
}

function matches(running: LaunchConfig, request: LaunchRequest): boolean {
  return (
    running.ctxSize === request.ctxSize &&
    (request.reasoningBudget === null || running.reasoningBudget === request.reasoningBudget)
  );
}

/** 'ready' if loaded with compatible settings, 'restart' if loaded with different ones, else 'cold'. */
export function loadState(id: string, request: LaunchRequest): 'ready' | 'restart' | 'cold' {
  const inst = instances.get(id);
  if (!inst) return 'cold';
  if (!matches(inst.launch, request)) return 'restart';
  return inst.isReady ? 'ready' : 'cold';
}

export async function unload(ids: string[]): Promise<void> {
  await Promise.all(ids.map((id) => instances.get(id)).filter(Boolean).map((inst) => stop(inst!)));
}

export async function unloadExcept(keep: string[]): Promise<void> {
  const keepSet = new Set(keep);
  await Promise.all([...instances.values()].filter((i) => !keepSet.has(i.model.id)).map((i) => stop(i)));
}

export function status() {
  return [...instances.values()].map((i) => ({
    id: i.model.id,
    name: i.model.name,
    port: i.port,
    pid: i.proc?.pid ?? null,
    ready: i.isReady,
  }));
}

/**
 * Synchronous best-effort kill, used on process exit. The pid file is left as is,
 * so if a child ignores SIGTERM the next start-up can still clean it up.
 */
export function killAllSync(): void {
  for (const inst of instances.values()) {
    try {
      inst.proc?.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
}
