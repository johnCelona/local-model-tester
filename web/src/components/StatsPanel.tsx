import type { ReactNode } from 'react';
import type { ConcreteMode, Stats } from '../types';
import { fmtBytes, fmtInt, fmtMs, fmtParams, fmtTps, type Bests } from '../util';

interface Props {
  stats: Stats;
  bests: Bests;
  mode: ConcreteMode;
  /** Judging with hidden names: hide anything that would give away which model this is. */
  hideIdentity: boolean;
}

export function StatsPanel({ stats: s, bests, mode, hideIdentity }: Props) {
  const best = (on: boolean) => (on ? 'stat-value best' : 'stat-value');
  const rows: [string, ReactNode, string?][] = [
    ['Generation speed', fmtTps(s.genTps), best(s.genTps != null && s.genTps === bests.genTps)],
    ['Prompt processing', fmtTps(s.promptTps)],
    ['Time to first token', fmtMs(s.ttftMs), best(s.ttftMs != null && s.ttftMs === bests.ttftMs)],
    ['Total time', fmtMs(s.totalMs), best(s.totalMs === bests.totalMs)],
    [
      'Tokens in → out',
      <>
        {fmtInt(s.promptTokens)}
        {s.cachedTokens ? <span className="muted"> (+{fmtInt(s.cachedTokens)} cached)</span> : null} →{' '}
        {fmtInt(s.completionTokens)}
      </>,
    ],
    [
      'Finish reason',
      s.finishReason === 'length' ? <span className="warn">hit max tokens</span> : (s.finishReason ?? '—'),
    ],
    ['Thinking cap', s.reasoningBudget == null ? 'thinking off' : s.reasoningBudget < 0 ? 'unlimited' : `${fmtInt(s.reasoningBudget)} tokens`],
    ['Max tokens', fmtInt(s.maxTokens)],
    ['Model load', s.cold ? `cold start, ${fmtMs(s.loadMs)}` : 'already loaded'],
    ['Run mode', mode === 'parallel' ? 'parallel (GPU shared)' : 'sequential (GPU to itself)'],
  ];
  if (!hideIdentity) {
    rows.push(
      ['Parameters', fmtParams(s.nParams)],
      ['Quantization', s.quant ?? '—'],
      ['File size', fmtBytes(s.sizeBytes)],
      ['Context', `${fmtInt(s.nCtx)} / ${fmtInt(s.nCtxTrain)} trained`],
    );
  }

  return (
    <dl className="stats">
      {rows.map(([label, value, cls]) => (
        <div key={label} className="stat">
          <dt>{label}</dt>
          <dd className={cls ?? 'stat-value'}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
