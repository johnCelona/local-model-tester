import { api, streamChat } from './api';
import type { Answer, ChatMessage, ConcreteMode, ModelInfo, Round, RunMode, Settings } from './types';
import { estimateBytes } from './util';

export type AnswerPatch = Partial<Answer> | ((prev: Answer) => Partial<Answer>);
export type UpdateAnswer = (modelId: string, patch: AnswerPatch) => void;

export interface Target {
  modelId: string;
  messages: ChatMessage[];
}

export const emptyAnswer = (): Answer => ({ phase: 'queued', content: '', reasoning: '' });

export function applyPatch(prev: Answer, patch: AnswerPatch): Answer {
  return { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) };
}

/**
 * Auto mode runs models side by side when they all fit in the memory budget,
 * otherwise one at a time.
 */
export function effectiveMode(
  runMode: RunMode,
  models: ModelInfo[],
  budgetBytes: number | undefined,
  ctxSize: number,
): ConcreteMode {
  if (runMode !== 'auto') return runMode;
  if (budgetBytes === undefined) return 'sequential';
  const total = models.reduce((sum, m) => sum + estimateBytes(m.sizeBytes, ctxSize), 0);
  return total <= budgetBytes ? 'parallel' : 'sequential';
}

/** The conversation one model has seen so far. Failed or empty turns are skipped. */
export function historyFor(rounds: Round[], modelId: string): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const round of rounds) {
    const answer = round.answers[modelId];
    if (!answer?.content.trim()) continue;
    out.push({ role: 'user', content: round.prompt }, { role: 'assistant', content: answer.content });
  }
  return out;
}

function requestSettings(s: Settings): Partial<Settings> {
  return {
    systemPrompt: s.systemPrompt,
    temperature: s.temperature,
    topP: s.topP,
    maxTokens: s.maxTokens,
    ctxSize: s.ctxSize,
    thinking: s.thinking,
  };
}

/** Stream one model's answer, reporting progress through `update`. Never throws. */
export async function runOne(
  target: Target,
  settings: Settings,
  exclusive: boolean,
  signal: AbortSignal,
  update: UpdateAnswer,
): Promise<void> {
  const id = target.modelId;
  if (signal.aborted) {
    update(id, { phase: 'stopped' });
    return;
  }
  try {
    await streamChat(
      { modelId: id, messages: target.messages, settings: requestSettings(settings), exclusive },
      {
        onStatus: (s) => {
          if (s.state === 'loading') update(id, { phase: 'loading', restarting: !!s.restart });
          if (s.state === 'generating') update(id, { phase: 'generating', restarting: false });
        },
        onReasoning: (text) => update(id, (a) => ({ reasoning: a.reasoning + text })),
        onToken: (text) => update(id, (a) => ({ content: a.content + text })),
        onStats: (stats) => update(id, { stats }),
      },
      signal,
    );
    update(id, { phase: signal.aborted ? 'stopped' : 'done' });
  } catch (err) {
    if (signal.aborted) update(id, { phase: 'stopped' });
    else update(id, { phase: 'error', error: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * Send one prompt to several models. Parallel: unload everything else, then
 * stream all at once. Sequential: one model at a time, each unloading the last.
 */
export async function runRound(
  targets: Target[],
  settings: Settings,
  mode: ConcreteMode,
  signal: AbortSignal,
  update: UpdateAnswer,
): Promise<void> {
  if (mode === 'parallel') {
    await api.unload({ except: targets.map((t) => t.modelId) }).catch(() => {});
    await Promise.all(targets.map((t) => runOne(t, settings, false, signal, update)));
  } else {
    for (const t of targets) await runOne(t, settings, true, signal, update);
  }
}
