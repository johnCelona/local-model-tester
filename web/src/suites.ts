import { DEFAULT_PROFILE_ID, type Answer, type Snapshot, type SuiteResult } from './types';

export interface SuiteRunItem {
  prompt: string;
  answers: Record<string, Answer>;
  /** undefined = not judged yet, null = tie, otherwise the winning contestant id. */
  pick?: string | null;
}

export interface ModelSummary {
  modelId: string;
  wins: number;
  ties: number;
  avgGenTps: number | null;
  avgTtftMs: number | null;
  totalTokens: number;
  cutOff: number;
  errors: number;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** "Profile · Model" for a suite contestant. */
export const contestantLabel = (snap: Snapshot) => `${snap.profileName} · ${snap.modelName}`;

/** Per-contestant numbers for one run: judged wins plus averaged speed stats. */
export function summarize(modelIds: string[], items: SuiteRunItem[]): ModelSummary[] {
  return modelIds.map((id) => {
    const answers = items.map((it) => it.answers[id]).filter((a): a is Answer => !!a);
    const stats = answers.map((a) => a.stats).filter((s) => !!s);
    return {
      modelId: id,
      wins: items.filter((it) => it.pick === id).length,
      ties: items.filter((it) => it.pick === null).length,
      avgGenTps: avg(stats.map((s) => s.genTps).filter((x): x is number => x != null)),
      avgTtftMs: avg(stats.map((s) => s.ttftMs).filter((x): x is number => x != null)),
      totalTokens: stats.reduce((sum, s) => sum + (s.completionTokens ?? 0), 0),
      cutOff: stats.filter((s) => s.finishReason === 'length').length,
      errors: answers.filter((a) => a.phase === 'error').length,
    };
  });
}

export interface Standing {
  id: string;
  name: string;
  wins: number;
  ties: number;
  judged: number;
  winRate: number;
}

/**
 * Aggregate judged picks across every saved run of one suite, keyed by
 * profile + model. Results saved before profiles existed have no snapshot; they
 * ran on the old global settings, so they count as the Default profile.
 */
export function standings(results: SuiteResult[]): Standing[] {
  const rows = new Map<string, Standing>();
  for (const r of results) {
    for (const pick of r.picks) {
      for (const m of r.models) {
        const key = m.snapshot ? `${m.snapshot.profileId}|${m.snapshot.modelId}` : `${DEFAULT_PROFILE_ID}|${m.id}`;
        const name = m.snapshot ? contestantLabel(m.snapshot) : `Default · ${m.name}`;
        const row = rows.get(key) ?? { id: key, name, wins: 0, ties: 0, judged: 0, winRate: 0 };
        row.name = name;
        row.judged++;
        if (pick.winnerId === null) row.ties++;
        else if (pick.winnerId === m.id) row.wins++;
        rows.set(key, row);
      }
    }
  }
  return [...rows.values()]
    .map((r) => ({ ...r, winRate: r.judged ? r.wins / r.judged : 0 }))
    .sort((a, b) => b.winRate - a.winRate || b.wins - a.wins);
}

/** One-line summary of a saved run for the suite card. */
export function describeResult(r: SuiteResult): string {
  const date = new Date(r.createdAt).toLocaleDateString();
  if (r.picks.length === 0) return `Last run ${date} · not judged`;
  const best = standings([r])[0];
  return best && best.wins > 0
    ? `Last run ${date} · ${best.name} won ${best.wins}/${r.picks.length}`
    : `Last run ${date} · all ties`;
}
