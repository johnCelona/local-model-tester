import os from 'node:os';
import { config } from './config.js';

const GB = 1e9;

/**
 * Rough memory needed to run a model: the weights, plus the KV cache for the
 * configured context, plus runtime overhead. Deliberately conservative: the real
 * KV size depends on the architecture, which we don't parse.
 */
export function estimateModelBytes(fileBytes: number, ctxSize = config.ctxSize): number {
  const kvCache = (ctxSize / 8192) * 0.75 * GB;
  const overhead = 0.3 * GB;
  return Math.round(fileBytes * 1.05 + kvCache + overhead);
}

/**
 * On Apple Silicon the GPU shares system RAM, but macOS only lets it use roughly
 * two thirds. Elsewhere this is a sensible "don't swap" ceiling.
 */
export function memoryBudget() {
  const totalBytes = os.totalmem();
  return {
    totalBytes,
    budgetFraction: config.gpuBudgetFraction,
    budgetBytes: Math.round(totalBytes * config.gpuBudgetFraction),
  };
}
