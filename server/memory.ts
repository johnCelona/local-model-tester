import os from 'node:os';
import { config } from './config.js';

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
