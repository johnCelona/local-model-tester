import { api, streamChat, type KeepSpec } from './api';
import type { Answer, ChatMessage, ConcreteMode, Lane, ModelInfo, ProfileSettings, RunMode, Thinking, Turn } from './types';
import { estimateBytes } from './util';

export type AnswerPatch = Partial<Answer> | ((prev: Answer) => Partial<Answer>);
/** `key` is the lane (or suite contestant) id the answer belongs to. */
export type UpdateAnswer = (key: string, patch: AnswerPatch) => void;

export interface Target {
  /** Lane / contestant id; answers are reported under this key. */
  key: string;
  modelId: string;
  messages: ChatMessage[];
  settings: ProfileSettings;
}

export const emptyAnswer = (): Answer => ({ phase: 'queued', content: '', reasoning: '' });

export function applyPatch(prev: Answer, patch: AnswerPatch): Answer {
  return { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) };
}

/** llama-server's --reasoning-budget for a thinking setting. null = thinking off (any running budget will do). */
export const budgetOf = (thinking: Thinking): number | null =>
  thinking === 'off' ? null : thinking === 'unlimited' ? -1 : thinking;

/**
 * Distinct llama-server processes needed for a set of (model, settings) pairs.
 * Same model + context + budget share one process; "thinking off" can reuse any
 * budget of the same model and context. Mirrors the server's matching rules.
 */
export function launchCombos(items: { modelId: string; settings: ProfileSettings }[]): KeepSpec[] {
  const specs: KeepSpec[] = items.map((i) => ({ modelId: i.modelId, ctxSize: i.settings.ctxSize, reasoningBudget: budgetOf(i.settings.thinking) }));
  const out: KeepSpec[] = [];
  for (const s of specs.filter((x) => x.reasoningBudget !== null)) {
    if (!out.some((o) => o.modelId === s.modelId && o.ctxSize === s.ctxSize && o.reasoningBudget === s.reasoningBudget)) out.push(s);
  }
  for (const s of specs.filter((x) => x.reasoningBudget === null)) {
    if (!out.some((o) => o.modelId === s.modelId && o.ctxSize === s.ctxSize)) out.push(s);
  }
  return out;
}

/** Estimated memory for loading every combo at once. Unknown models count as 0. */
export function combosBytes(combos: KeepSpec[], models: Map<string, ModelInfo>): number {
  return combos.reduce((sum, c) => sum + estimateBytes(models.get(c.modelId)?.sizeBytes ?? 0, c.ctxSize), 0);
}

/**
 * Auto mode runs models side by side when every distinct (model, ctx, budget)
 * process fits in the memory budget, otherwise one at a time.
 */
export function effectiveMode(runMode: RunMode, totalBytes: number, budgetBytes: number | undefined): ConcreteMode {
  if (runMode !== 'auto') return runMode;
  if (budgetBytes === undefined) return 'sequential';
  return totalBytes <= budgetBytes ? 'parallel' : 'sequential';
}

/**
 * The conversation one lane has seen so far: its saved-chat seed, then its own
 * answers in this chat. Failed or empty turns are skipped.
 */
export function historyFor(lane: Lane, turns: Turn[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  const push = (prompt: string, content: string) => {
    if (content.trim()) out.push({ role: 'user', content: prompt }, { role: 'assistant', content });
  };
  for (const t of lane.seed?.turns ?? []) push(t.prompt, t.answer.content);
  for (const turn of turns) {
    const answer = turn.answers[lane.id];
    if (answer) push(turn.prompt, answer.content);
  }
  return out;
}

const requestSettings = (s: ProfileSettings): ProfileSettings => ({
  systemPrompt: s.systemPrompt,
  temperature: s.temperature,
  topP: s.topP,
  maxTokens: s.maxTokens,
  ctxSize: s.ctxSize,
  thinking: s.thinking,
});

/** Stream one target's answer, reporting progress through `update`. Never throws. */
export async function runOne(
  target: Target,
  exclusive: boolean,
  signal: AbortSignal,
  update: UpdateAnswer,
  launchBudget?: number,
): Promise<void> {
  const key = target.key;
  if (signal.aborted) {
    update(key, { phase: 'stopped' });
    return;
  }
  try {
    await streamChat(
      { modelId: target.modelId, messages: target.messages, settings: requestSettings(target.settings), exclusive, launchBudget },
      {
        onStatus: (s) => {
          if (s.state === 'loading') update(key, { phase: 'loading', restarting: !!s.restart });
          if (s.state === 'generating') update(key, { phase: 'generating', restarting: false });
        },
        onReasoning: (text) => update(key, (a) => ({ reasoning: a.reasoning + text })),
        onToken: (text) => update(key, (a) => ({ content: a.content + text })),
        onStats: (stats) => update(key, { stats }),
      },
      signal,
    );
    update(key, { phase: signal.aborted ? 'stopped' : 'done' });
  } catch (err) {
    if (signal.aborted) update(key, { phase: 'stopped' });
    else update(key, { phase: 'error', error: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * Send one prompt to several targets. Parallel: unload every process no target
 * needs (keeping each target's model + launch config), then stream all at once.
 * Sequential: one at a time, each unloading everything else.
 */
export async function runRound(targets: Target[], mode: ConcreteMode, signal: AbortSignal, update: UpdateAnswer): Promise<void> {
  if (mode === 'parallel') {
    const combos = launchCombos(targets);
    await api.unload({ except: combos }).catch(() => {});
    // A "thinking off" target rides along on a sibling's process for the same model + context.
    const hint = (t: Target) =>
      budgetOf(t.settings.thinking) === null
        ? (combos.find((c) => c.modelId === t.modelId && c.ctxSize === t.settings.ctxSize)?.reasoningBudget ?? undefined)
        : undefined;
    await Promise.all(targets.map((t) => runOne(t, false, signal, update, hint(t))));
  } else {
    for (const t of targets) await runOne(t, true, signal, update);
  }
}
