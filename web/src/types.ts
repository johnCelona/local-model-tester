export interface ModelInfo {
  id: string;
  name: string;
  relPath: string;
  sizeBytes: number;
  quant: string | null;
  shards: number;
  loaded: boolean;
  ready: boolean;
  /** Number of llama-server processes running this model (one per launch config). */
  instances?: number;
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
  /** What produced this answer (set for Compare answers). */
  snapshot?: Snapshot;
}

export type ConcreteMode = 'parallel' | 'sequential';
export type RunMode = 'auto' | ConcreteMode;

/** 'off' = skip thinking, number = cap on thinking tokens, 'unlimited' = no cap. */
export type Thinking = 'off' | 'unlimited' | number;

/** Per-profile (and per-lane draft) generation settings. */
export interface ProfileSettings {
  systemPrompt: string;
  temperature: number;
  topP: number;
  maxTokens: number;
  /** Context window the model is started with (holds chat + thinking + answer). */
  ctxSize: number;
  thinking: Thinking;
}

/** App-level preferences, not part of any profile. */
export interface Prefs {
  runMode: RunMode;
  /** Hide the thinking text in the UI entirely. */
  hideThinking: boolean;
}

export const DEFAULT_PROFILE_ID = 'default';

export interface Profile {
  id: string;
  name: string;
  /** null only for the built-in Default profile: its lanes pick their own model. */
  modelId: string | null;
  settings: ProfileSettings;
  updatedAt?: string;
}

/** What produced an answer: profile, model and the exact settings used. */
export interface Snapshot {
  profileId: string;
  profileName: string;
  modelId: string;
  modelName: string;
  settings: ProfileSettings;
}

/** One answered turn of a saved chat. */
export interface SavedTurn {
  prompt: string;
  answer: { content: string; reasoning: string; stats?: Stats };
  snapshot: Snapshot;
  mode?: ConcreteMode;
}

export interface SavedChat {
  id: string;
  name: string;
  createdAt: string;
  forkedFrom?: { id: string; name: string };
  turns: SavedTurn[];
}

export interface SavedChatSummary extends Omit<SavedChat, 'turns'> {
  turnCount: number;
  firstPrompt: string;
  profileName: string;
  modelName: string;
}

/** A Compare column: its own profile, model, draft settings and (optionally) a saved chat it continues. */
export interface Lane {
  id: string;
  profileId: string;
  modelId: string;
  /** Live draft; differs from the profile's settings when "modified". */
  settings: ProfileSettings;
  seed?: { chatId: string; name: string; turns: SavedTurn[] };
}

export interface Turn {
  prompt: string;
  /** Keyed by lane id. */
  answers: Record<string, Answer>;
  mode: ConcreteMode;
}

export interface ChatState {
  lanes: Lane[];
  turns: Turn[];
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
  /** One per contestant. `id` is the contestant key used in picks/summary (a model id in old results). */
  models: { id: string; name: string; snapshot?: Snapshot }[];
  /** One entry per judged prompt; winnerId null = tie. Empty if the run wasn't judged. */
  picks: { prompt: string; winnerId: string | null }[];
  summary: { modelId: string; avgGenTps: number | null; avgTtftMs: number | null; totalTokens: number }[];
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

// ---------------------------------------------------------------- downloads + usage

export type Fit = 'fits' | 'tight' | 'no';

export interface HfFile {
  name: string;
  files: { path: string; size: number }[];
  sizeBytes: number;
  quant: string | null;
  estBytes: number;
  fit: Fit;
  local: boolean;
}

export interface HfInspect {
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
  noGguf: string | null;
}

export interface DownloadInfo {
  id: string;
  repo: string;
  name: string;
  folder: string;
  totalBytes: number;
  receivedBytes: number;
  bytesPerSec: number;
  state: 'downloading' | 'done' | 'error' | 'cancelled';
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
}

export interface UsageInstance {
  id: string;
  name: string;
  key: string;
  ctxSize: number;
  reasoningBudget: number;
  port: number;
  pid: number | null;
  ready: boolean;
  startedAt: number;
  memBytes: number | null;
}

export interface UsageInfo {
  instances: UsageInstance[];
  usedBytes: number;
  totalBytes: number;
  budgetBytes: number;
  freeBytes: number;
  method: string;
  measuredAt: number;
}
