import { useEffect, useState } from 'react';
import type { Answer } from './types';

export const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

const GB = 1e9;

/**
 * Rough memory needed to run a model: weights, plus the KV cache for the context
 * window, plus runtime overhead. Deliberately conservative: the real KV size
 * depends on the model architecture.
 */
export function estimateBytes(fileBytes: number, ctxSize: number): number {
  return Math.round(fileBytes * 1.05 + (ctxSize / 8192) * 0.75 * GB + 0.3 * GB);
}

export const fmtBytes = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

export const fmtMs = (ms: number | null | undefined) =>
  ms == null ? '—' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;

export const fmtTps = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(1)} tok/s`);

export const fmtInt = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString());

export const fmtParams = (n: number | null | undefined) =>
  n == null ? '—' : n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : `${Math.round(n / 1e6)}M`;

export function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const isFinished = (a: Answer | undefined) => !!a && (a.phase === 'done' || a.phase === 'error' || a.phase === 'stopped');

export interface Bests {
  genTps?: number;
  ttftMs?: number;
  totalMs?: number;
}

/** Best values among a set of answers, used to highlight winners in the stats. */
export function bestsOf(answers: Answer[]): Bests {
  const stats = answers.map((a) => a.stats).filter((s) => !!s);
  if (stats.length < 2) return {};
  const nums = (xs: (number | null)[]) => xs.filter((x): x is number => x != null);
  const gen = nums(stats.map((s) => s.genTps));
  const ttft = nums(stats.map((s) => s.ttftMs));
  const total = nums(stats.map((s) => s.totalMs));
  return {
    genTps: gen.length ? Math.max(...gen) : undefined,
    ttftMs: ttft.length ? Math.min(...ttft) : undefined,
    totalMs: total.length ? Math.min(...total) : undefined,
  };
}

export function download(filename: string, text: string, type = 'text/markdown') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const timestamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

/** useState that persists to localStorage. Objects are merged over the default so new fields get defaults. */
export function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return initial;
      const parsed = JSON.parse(raw);
      if (initial && typeof initial === 'object' && !Array.isArray(initial)) return { ...initial, ...parsed };
      return parsed;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(value));
  }, [key, value]);
  return [value, setValue] as const;
}
