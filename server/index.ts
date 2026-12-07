import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handleChat } from './chat.js';
import { config } from './config.js';
import { cleanupStaleProcesses, killAllSync, llamaServerVersion, status, unload, unloadExcept } from './llama.js';
import { memoryBudget } from './memory.js';
import { scanModels } from './models.js';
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
    const loaded = new Map(status().map((s) => [s.id, s]));
    const models = await scanModels();
    res.json(models.map(({ file: _file, ...m }) => ({ ...m, loaded: loaded.has(m.id), ready: loaded.get(m.id)?.ready ?? false })));
  }),
);

app.get('/api/status', (_req, res) => {
  res.json(status());
});

app.post('/api/chat', route(handleChat));

app.post(
  '/api/unload',
  route(async (req, res) => {
    const { ids, except } = (req.body ?? {}) as { ids?: string[]; except?: string[] };
    if (Array.isArray(ids)) await unload(ids);
    else await unloadExcept(Array.isArray(except) ? except : []);
    res.json(status());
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
    res.json(await store.addResult({ suiteId, suiteName: String(suiteName ?? ''), models, picks, summary: Array.isArray(summary) ? summary : [] }));
  }),
);
app.delete(
  '/api/results',
  route(async (req, res) => {
    await store.clearResults(queryId(req));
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
  server.close();
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGHUP', () => shutdown('SIGHUP'));
process.on('exit', killAllSync);
