import { diffWords } from 'diff';
import { useEffect, useMemo, useState } from 'react';
import Markdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import type { Answer, ConcreteMode } from '../types';
import { fmtTps, type Bests } from '../util';
import { StatsPanel } from './StatsPanel';

/** Optional Compare-only extras: hover actions and a diff view. */
export interface AnswerExtras {
  /** Show the hover action bar (Copy, plus Retry / Continue when given). */
  showActions?: boolean;
  onRetry?: () => void;
  /** Only offered when the answer was cut off at the max-token limit. */
  onContinue?: () => void;
  actionsDisabled?: boolean;
  /** Render the answer as plain text diffed against `other`. `side` 'old' marks removals, 'new' marks additions. */
  diff?: { other: string; side: 'old' | 'new'; otherLabel: string };
}

interface Props extends AnswerExtras {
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

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Clipboard API unavailable (e.g. not a secure context): fall back to a hidden textarea.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

/** Word-level diff of this answer against another, as plain text with highlights. */
function DiffText({ text, other, side, otherLabel }: { text: string; other: string; side: 'old' | 'new'; otherLabel: string }) {
  const parts = useMemo(() => {
    const [a, b] = side === 'old' ? [text, other] : [other, text];
    // Bounded so two very different long answers can't freeze the page.
    return diffWords(a, b, { timeout: 400 });
  }, [text, other, side]);
  if (!parts) return <div className="diff-text">{text}<div className="muted small diff-note">Too different to diff.</div></div>;
  return (
    <div className="diff-text" title={`Compared with ${otherLabel}`}>
      {parts.map((p, i) =>
        p.added ? (
          side === 'new' ? <span key={i} className="diff-add">{p.value}</span> : null
        ) : p.removed ? (
          side === 'old' ? <span key={i} className="diff-del">{p.value}</span> : null
        ) : (
          <span key={i}>{p.value}</span>
        ),
      )}
    </div>
  );
}

export function AnswerCell({ answer, mode, advanced, hideIdentity, hideThinking, bests, showActions, onRetry, onContinue, actionsDisabled, diff }: Props) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  if (!answer) return <div className="answer empty muted">No answer</div>;
  const { phase, content, reasoning, stats, error } = answer;
  const thinkingNow = phase === 'generating' && !content && !!reasoning;
  const active = phase === 'queued' || phase === 'loading' || phase === 'generating';
  const cutOff = stats?.finishReason === 'length';
  const canContinue = !!onContinue && cutOff;

  return (
    <div className={`answer phase-${phase}`}>
      {showActions && (content || onRetry) && (
        <div className="answer-actions">
          {content && (
            <button
              className="answer-action answer-copy"
              title="Copy the answer"
              onClick={() => {
                void copyText(content);
                setCopied(true);
              }}
            >
              {copied ? 'Copied ✓' : 'Copy'}
            </button>
          )}
          {onRetry && (
            <button className="answer-action answer-retry" title="Run this column again for this prompt" disabled={actionsDisabled} onClick={onRetry}>
              ↻ Retry
            </button>
          )}
          {canContinue && (
            <button
              className="answer-action answer-continue"
              title={`Retry with ${((stats?.maxTokens ?? 0) * 2).toLocaleString()} max tokens (this answer only)`}
              disabled={actionsDisabled}
              onClick={onContinue}
            >
              Continue
            </button>
          )}
        </div>
      )}
      {reasoning && !hideThinking && (
        <details className="thinking" open={thinkingNow || undefined}>
          <summary>{thinkingNow ? 'Thinking…' : `Thinking (${reasoning.length.toLocaleString()} chars)`}</summary>
          <div className="thinking-body">{reasoning}</div>
        </details>
      )}
      {reasoning && hideThinking && thinkingNow && <div className="muted small">Thinking…</div>}

      {content && diff && !active && (
        <DiffText text={content} other={diff.other} side={diff.side} otherLabel={diff.otherLabel} />
      )}
      {content && !(diff && !active) && (
        <div className="markdown">
          <Markdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
            {normalizeMath(content)}
          </Markdown>
        </div>
      )}

      {active && !thinkingNow && (
        <div className="phase muted small">
          <span className="spinner" />{' '}
          {phase === 'loading' && answer.restarting ? 'Reloading model with new limits…' : PHASE_LABEL[phase]}
        </div>
      )}
      {phase === 'stopped' && <div className="phase muted small">Stopped</div>}
      {error && <pre className="error">{error}</pre>}

      {cutOff && stats && (
        <div className="limit-notice small">
          <strong>Cut off at the max-token limit ({stats.maxTokens.toLocaleString()}).</strong> Raise <em>Max tokens</em> in
          Settings → Limits.
          {reasoning.length > content.length * 2 && (
            <> Most of the output was thinking, so a lower <em>Thinking</em> cap would leave room for the answer.</>
          )}
          {canContinue && <> Or hover the answer and press <em>Continue</em> to retry this answer with double the limit.</>}
        </div>
      )}

      {stats && !advanced && <div className="stats-mini muted small">{fmtTps(stats.genTps)}</div>}
      {stats && advanced && <StatsPanel stats={stats} bests={bests} mode={mode} hideIdentity={hideIdentity} />}
    </div>
  );
}
