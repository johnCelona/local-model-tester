export interface ModelInfo {
  id: string;
  name: string;
  relPath: string;
  sizeBytes: number;
  quant: string | null;
  shards: number;
  estimateBytes: number;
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
}

export type ConcreteMode = 'parallel' | 'sequential';
export type RunMode = 'auto' | ConcreteMode;

export interface Round {
  prompt: string;
  answers: Record<string, Answer>;
  mode: ConcreteMode;
  vote?: { winnerId: string | null };
}

export interface ChatState {
  /** Column order (shuffled in blind mode). */
  order: string[];
  blind: boolean;
  revealed: boolean;
  rounds: Round[];
}

export interface Settings {
  systemPrompt: string;
  temperature: number;
  topP: number;
  maxTokens: number;
  runMode: RunMode;
  /** Ask models to think before answering (when their template supports it). */
  thinking: boolean;
  /** Hide the thinking text in the UI entirely. */
  hideThinking: boolean;
}

export interface Preset {
  id: string;
  name: string;
  prompts: string[];
}

export interface LeaderboardRow {
  id: string;
  name: string;
  appearances: number;
  wins: number;
  ties: number;
  losses: number;
  winRate: number;
}

export interface Vote {
  id: string;
  createdAt: string;
  prompt: string;
  contestants: { id: string; name: string }[];
  winnerId: string | null;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}
