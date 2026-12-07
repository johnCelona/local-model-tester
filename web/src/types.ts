export interface ModelInfo {
  id: string;
  name: string;
  relPath: string;
  sizeBytes: number;
  quant: string | null;
  shards: number;
  loaded: boolean;
  ready: boolean;
}

export interface SystemInfo {
  totalBytes: number;
  budgetBytes: number;
  budgetFraction: number;
  platform: string;
  cpu: string | null;
  llama: { found: boolean; version: string | null; bin: string };
  modelsDir: string;
  modelsDirExists: boolean;
  ctxSize: number;
}

export interface Stats {
  cold: boolean;
  loadMs: number;
  ttftMs: number | null;
  totalMs: number;
  promptTokens: number | null;
  cachedTokens: number | null;
  completionTokens: number | null;
  promptTps: number | null;
  genTps: number | null;
  finishReason: string | null;
  maxTokens: number;
  reasoningBudget: number | null;
  nCtx: number | null;
  nCtxTrain: number | null;
  nParams: number | null;
  sizeBytes: number;
  quant: string | null;
  file: string;
}

export type Phase = 'queued' | 'loading' | 'generating' | 'done' | 'error' | 'stopped';

export interface Answer {
  phase: Phase;
  content: string;
  reasoning: string;
  stats?: Stats;
  error?: string;
  /** Loading because launch settings (context / thinking budget) changed. */
  restarting?: boolean;
}

export type ConcreteMode = 'parallel' | 'sequential';
export type RunMode = 'auto' | ConcreteMode;

export interface Round {
  prompt: string;
  answers: Record<string, Answer>;
  mode: ConcreteMode;
}

export interface ChatState {
  /** Column order. */
  order: string[];
  rounds: Round[];
}

/** 'off' = skip thinking, number = cap on thinking tokens, 'unlimited' = no cap. */
export type Thinking = 'off' | 'unlimited' | number;

export interface Settings {
  systemPrompt: string;
  temperature: number;
  topP: number;
  maxTokens: number;
  /** Context window each model is started with (holds chat + thinking + answer). */
  ctxSize: number;
  runMode: RunMode;
  thinking: Thinking;
  /** Hide the thinking text in the UI entirely. */
  hideThinking: boolean;
}

export interface Suite {
  id: string;
  name: string;
  prompts: string[];
}

export interface SuiteResult {
  id: string;
  createdAt: string;
  suiteId: string;
  suiteName: string;
  models: { id: string; name: string }[];
  /** One entry per judged prompt; winnerId null = tie. Empty if the run wasn't judged. */
  picks: { prompt: string; winnerId: string | null }[];
  summary: { modelId: string; avgGenTps: number | null; avgTtftMs: number | null; totalTokens: number }[];
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}
