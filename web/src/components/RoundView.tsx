import type { ReactNode } from 'react';
import type { Answer, ConcreteMode } from '../types';
import { bestsOf } from '../util';
import { AnswerCell } from './AnswerCell';

interface Props {
  title?: string;
  prompt: string;
  order: string[];
  answers: Record<string, Answer>;
  mode: ConcreteMode;
  advanced: boolean;
  hideIdentity: boolean;
  hideThinking: boolean;
  footer?: ReactNode;
}

/** One prompt and every model's answer, side by side. */
export function RoundView({ title, prompt, order, answers, mode, advanced, hideIdentity, hideThinking, footer }: Props) {
  const bests = bestsOf(order.map((id) => answers[id]).filter(Boolean));
  return (
    <section className="round">
      <div className="prompt">
        {title && <div className="prompt-title">{title}</div>}
        <div className="prompt-text">{prompt}</div>
      </div>
      <div className="grid" style={{ ['--cols' as string]: order.length }}>
        {order.map((id) => (
          <AnswerCell
            key={id}
            answer={answers[id]}
            mode={mode}
            advanced={advanced}
            hideIdentity={hideIdentity}
            hideThinking={hideThinking}
            bests={bests}
          />
        ))}
      </div>
      {footer}
    </section>
  );
}

/** Sticky header row naming each column. */
export function ColumnHeaders({ labels }: { labels: { key: string; title: string; subtitle?: string }[] }) {
  return (
    <div className="grid column-headers" style={{ ['--cols' as string]: labels.length }}>
      {labels.map((l) => (
        <div key={l.key} className="column-header">
          <div className="column-title">{l.title}</div>
          {l.subtitle && <div className="column-subtitle muted small">{l.subtitle}</div>}
        </div>
      ))}
    </div>
  );
}
