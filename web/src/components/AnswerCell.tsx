import Markdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import type { Answer, ConcreteMode } from '../types';
import { fmtTps, type Bests } from '../util';
import { StatsPanel } from './StatsPanel';

interface Props {
  answer: Answer | undefined;
  mode: ConcreteMode;
  advanced: boolean;
  hideIdentity: boolean;
  hideThinking: boolean;
  bests: Bests;
}

/** Models often write LaTeX as \( \) and \[ \]; remark-math only understands $ and $$. */
const normalizeMath = (text: string) =>
  text
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, m: string) => `$$${m}$$`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, m: string) => `$${m}$`);

const PHASE_LABEL: Record<Answer['phase'], string> = {
  queued: 'Waiting for its turn…',
  loading: 'Loading model into memory…',
  generating: 'Generating…',
  done: '',
  error: 'Error',
  stopped: 'Stopped',
};

export function AnswerCell({ answer, mode, advanced, hideIdentity, hideThinking, bests }: Props) {
  if (!answer) return <div className="answer empty muted">No answer</div>;
  const { phase, content, reasoning, stats, error } = answer;
  const thinkingNow = phase === 'generating' && !content && !!reasoning;
  const active = phase === 'queued' || phase === 'loading' || phase === 'generating';

  return (
    <div className={`answer phase-${phase}`}>
      {reasoning && !hideThinking && (
        <details className="thinking" open={thinkingNow || undefined}>
          <summary>{thinkingNow ? 'Thinking…' : `Thinking (${reasoning.length.toLocaleString()} chars)`}</summary>
          <div className="thinking-body">{reasoning}</div>
        </details>
      )}
      {reasoning && hideThinking && thinkingNow && <div className="muted small">Thinking…</div>}

      {content && (
        <div className="markdown">
          <Markdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
            {normalizeMath(content)}
          </Markdown>
        </div>
      )}

      {active && !thinkingNow && (
        <div className="phase muted small">
          <span className="spinner" /> {PHASE_LABEL[phase]}
        </div>
      )}
      {phase === 'stopped' && <div className="phase muted small">Stopped</div>}
      {error && <pre className="error">{error}</pre>}

      {stats && !advanced && (
        <div className="stats-mini muted small">
          {fmtTps(stats.genTps)}
          {stats.finishReason === 'length' && <span className="warn"> · hit max tokens</span>}
        </div>
      )}
      {stats && advanced && <StatsPanel stats={stats} bests={bests} mode={mode} hideIdentity={hideIdentity} />}
    </div>
  );
}
