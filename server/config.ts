import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  // No .env file: defaults below apply.
}

const num = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) ? n : fallback;
};

export const config = {
  port: num(process.env.PORT, 3001),
  host: process.env.HOST || '127.0.0.1',
  modelsDir: path.resolve(ROOT, process.env.MODELS_DIR || '../models'),
  llamaServerBin: process.env.LLAMA_SERVER_BIN || 'llama-server',
  basePort: num(process.env.LLAMA_BASE_PORT, 8081),
  ctxSize: num(process.env.CTX_SIZE, 8192),
  gpuLayers: process.env.GPU_LAYERS || '99',
  gpuBudgetFraction: num(process.env.GPU_BUDGET_FRACTION, 0.66),
  loadTimeoutMs: num(process.env.LOAD_TIMEOUT_MS, 180_000),
  /** Optional Hugging Face token, for gated repos. Only ever sent to huggingface.co. */
  hfToken: process.env.HF_TOKEN?.trim() || '',
  dataDir: path.resolve(ROOT, process.env.DATA_DIR || 'data'),
  webDist: path.join(ROOT, 'dist', 'web'),
};
