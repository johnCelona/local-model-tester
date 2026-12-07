import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handleChat } from './chat.js';
import { config } from './config.js';
import { abortAllDownloads, cancelDownload, HfError, inspect, listDownloads, startDownload } from './hf.js';
import { cleanupStaleProcesses, killAllSync, llamaServerVersion, status, unload, unloadExcept, unloadKeys, type KeepSpec } from './llama.js';
import { memoryBudget } from './memory.js';
import { deleteModelFiles, scanModels } from './models.js';
import { invalidateUsage, usage } from './usage.js';
import * as store from './store.js';

const app = express();
app.use(express.json({ limit: '10mb' }));

/** Wrap async handlers so a thrown error becomes a JSON 500 instead of a hung request. */
const route =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

app.get(
  '/api/system',
  route(async (_req, res) => {
    res.json({
      ...memoryBudget(),
      platform: `${os.platform()} ${os.arch()}`,
      cpu: os.cpus()[0]?.model ?? null,
      llama: await llamaServerVersion(),
      modelsDir: config.modelsDir,
      modelsDirExists: fs.existsSync(config.modelsDir),
      ctxSize: config.ctxSize,
    });
  }),
);

app.get(
  '/api/models',
  route(async (_req, res) => {
    const running = status();
    const models = await scanModels();
    res.json(
      models.map(({ file: _file, files: _files, ...m }) => {
        const mine = running.filter((s) => s.id === m.id);
        return { ...m, loaded: mine.length > 0, ready: mine.some((s) => s.ready), instances: mine.length };
      }),
    );
  }),
);

app.get('/api/status', (_req, res) => {
  res.json(status());
});

app.post('/api/chat', route(handleChat));

app.post(
  '/api/unload',
  route(async (req, res) => {
    // ids: unload every instance of these models. except: keep instances matching
    // {modelId, ctxSize, reasoningBudget|null}; a bare model id string keeps all of that model's instances.
    // keys: unload these exact instances (`modelId|ctxSize|reasoningBudget`, as in /api/status).
    const { ids, except, keys } = (req.body ?? {}) as { ids?: string[]; except?: unknown[]; keys?: string[] };
    if (Array.isArray(keys)) await unloadKeys(keys.map(String));
    else if (Array.isArray(ids)) await unload(ids.map(String));
    else await unloadExcept(Array.isArray(except) ? except.flatMap(toKeepSpecs) : []);
    invalidateUsage();
    res.json(status());
  }),
);

function toKeepSpecs(e: unknown): KeepSpec[] {
  if (typeof e === 'string') {
    return status()
      .filter((s) => s.id === e)
      .map((s) => ({ modelId: e, ctxSize: s.ctxSize, reasoningBudget: s.reasoningBudget }));
  }
  const k = e as Partial<KeepSpec> | null;
  if (!k || typeof k.modelId !== 'string' || typeof k.ctxSize !== 'number') return [];
  return [{ modelId: k.modelId, ctxSize: k.ctxSize, reasoningBudget: typeof k.reasoningBudget === 'number' ? k.reasoningBudget : null }];
}

// ---------------------------------------------------------------- model files

app.delete(
  '/api/models',
  route(async (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id : '';
    const model = (await scanModels()).find((m) => m.id === id);
    if (!model) {
      res.status(404).json({ error: `Model not found: ${id}` });
      return;
    }
    await unload([model.id]);
    invalidateUsage();
    const removed = await deleteModelFiles(model);
    await scanModels();
    res.json({ ok: true, removed: removed.length });
  }),
);

app.get('/api/usage', route(async (_req, res) => res.json(await usage())));

// ---------------------------------------------------------------- Hugging Face downloads

/** HfError → its status and message; anything else goes to the generic error handler. */
const hfRoute = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  route(async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (!(err instanceof HfError)) throw err;
      res.status(err.status).json({ error: err.message });
    }
  });

app.get(
  '/api/hf/inspect',
  hfRoute(async (req, res) => {
    const repo = typeof req.query.repo === 'string' ? req.query.repo.trim() : '';
    const file = typeof req.query.file === 'string' && req.query.file.trim() ? req.query.file.trim() : null;
    const ctx = Number(req.query.ctx);
    res.json(await inspect(repo, file, Number.isFinite(ctx) && ctx > 0 ? ctx : config.ctxSize));
  }),
);

app.get('/api/downloads', (_req, res) => {
  res.json(listDownloads());
});
app.post(
  '/api/downloads',
  hfRoute(async (req, res) => {
    const { repo, file } = req.body ?? {};
    res.json(await startDownload(repo, file));
  }),
);
app.delete(
  '/api/downloads/:id',
  route(async (req, res) => {
    const ok = await cancelDownload(String(req.params.id));
    if (!ok) res.status(404).json({ error: 'Download not found' });
    else res.json({ ok: true });
  }),
);

app.get('/api/suites', route(async (_req, res) => res.json(await store.listSuites())));
app.post(
  '/api/suites',
  route(async (req, res) => {
    const { id, name, prompts } = req.body ?? {};
    if (typeof name !== 'string' || !Array.isArray(prompts)) {
      res.status(400).json({ error: 'name and prompts are required' });
      return;
    }
    res.json(await store.saveSuite({ id, name, prompts: prompts.map(String) }));
  }),
);
app.post('/api/suites/reset', route(async (_req, res) => res.json(await store.resetSuites())));
app.delete(
  '/api/suites/:id',
  route(async (req, res) => {
    await store.deleteSuite(String(req.params.id));
    res.json({ ok: true });
  }),
);

const queryId = (req: Request) => (typeof req.query.suiteId === 'string' ? req.query.suiteId : undefined);
app.get('/api/results', route(async (req, res) => res.json(await store.listResults(queryId(req)))));
app.post(
  '/api/results',
  route(async (req, res) => {
    const { suiteId, suiteName, models, picks, summary } = req.body ?? {};
    if (typeof suiteId !== 'string' || !Array.isArray(models) || !Array.isArray(picks)) {
      res.status(400).json({ error: 'suiteId, models and picks are required' });
      return;
    }
    res.json(
      await store.addResult({
        suiteId,
        suiteName: String(suiteName ?? ''),
        models,
        picks,
        summary: Array.isArray(summary) ? summary : [],
      }),
    );
  }),
);
app.delete(
  '/api/results',
  route(async (req, res) => {
    await store.clearResults(queryId(req));
    res.json({ ok: true });
  }),
);

// ---------------------------------------------------------------- profiles

app.get('/api/profiles', route(async (_req, res) => res.json(await store.listProfiles())));
app.post(
  '/api/profiles',
  route(async (req, res) => {
    const body = req.body ?? {};
    if (typeof body.name !== 'string' || typeof body.settings !== 'object' || body.settings === null) {
      res.status(400).json({ error: 'name and settings are required' });
      return;
    }
    res.json(await store.saveProfile(body));
  }),
);
app.delete(
  '/api/profiles/:id',
  route(async (req, res) => {
    const id = String(req.params.id);
    if (id === store.DEFAULT_PROFILE_ID) {
      res.status(400).json({ error: 'The Default profile cannot be deleted' });
      return;
    }
    await store.deleteProfile(id);
    res.json({ ok: true });
  }),
);

// ---------------------------------------------------------------- saved chats

app.get('/api/chats', route(async (_req, res) => res.json(await store.listChatSummaries())));
app.get(
  '/api/chats/:id',
  route(async (req, res) => {
    const chat = await store.getChat(String(req.params.id));
    if (!chat) res.status(404).json({ error: 'Saved chat not found' });
    else res.json(chat);
  }),
);
app.post(
  '/api/chats',
  route(async (req, res) => {
    const { name, forkedFrom, turns } = req.body ?? {};
    if (typeof name !== 'string' || !Array.isArray(turns) || turns.length === 0) {
      res.status(400).json({ error: 'name and at least one turn are required' });
      return;
    }
    res.json(await store.addChat({ name, forkedFrom, turns }));
  }),
);
app.patch(
  '/api/chats/:id',
  route(async (req, res) => {
    const name = req.body?.name;
    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'name is required' });
      return;
    }
    const chat = await store.renameChat(String(req.params.id), name);
    if (!chat) res.status(404).json({ error: 'Saved chat not found' });
    else res.json(chat);
  }),
);
app.delete(
  '/api/chats/:id',
  route(async (req, res) => {
    await store.deleteChat(String(req.params.id));
    res.json({ ok: true });
  }),
);

// Serve the built UI (npm run build && npm start).
if (fs.existsSync(config.webDist)) {
  app.use(express.static(config.webDist));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(config.webDist, 'index.html'));
  });
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  if (res.headersSent) return res.end();
  res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
});

const killed = await cleanupStaleProcesses();
if (killed) console.log(`Stopped ${killed} leftover llama-server process(es) from a previous run.`);

const server = app.listen(config.port, config.host, () => {
  const url = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`;
  console.log(`Local Model Arena API on ${url}`);
  console.log(`Models folder: ${config.modelsDir}${fs.existsSync(config.modelsDir) ? '' : '  (not found! set MODELS_DIR)'}`);
  if (fs.existsSync(config.webDist)) console.log(`Serving the built UI at ${url}`);
});

let shuttingDown = false;
const shutdown = (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal}: stopping models...`);
  killAllSync(); // children are signalled synchronously; no need to wait for them
  abortAllDownloads();
  server.close();
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGHUP', () => shutdown('SIGHUP'));
process.on('exit', killAllSync);
