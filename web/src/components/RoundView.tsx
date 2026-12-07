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
  /** Optional content shown above a column's answer (e.g. a settings-change marker). */
  renderAbove?: (key: string) => ReactNode;
}

/** One prompt and every column's answer, side by side. */
export function RoundView({ title, prompt, order, answers, mode, advanced, hideIdentity, hideThinking, footer, renderAbove }: Props) {
  const bests = bestsOf(order.map((id) => answers[id]).filter(Boolean));
  return (
    <section className="round">
      <div className="prompt">
        {title && <div className="prompt-title">{title}</div>}
        <div className="prompt-text">{prompt}</div>
      </div>
      <div className="grid" style={{ ['--cols' as string]: order.length }}>
        {order.map((id) => (
          <div key={id} className="cell">
            {renderAbove?.(id)}
            <AnswerCell
              answer={answers[id]}
              mode={mode}
              advanced={advanced}
              hideIdentity={hideIdentity}
              hideThinking={hideThinking}
              bests={bests}
            />
          </div>
        ))}
      </div>
      {footer}
    </section>
  );
}

export interface ColumnLabel {
  key: string;
  title: string;
  subtitle?: string;
  /** Small letter badge before the title. */
  badge?: string;
  selected?: boolean;
  onClick?: () => void;
  actions?: ReactNode;
}

/** Sticky header row naming each column. */
export function ColumnHeaders({ labels }: { labels: ColumnLabel[] }) {
  return (
    <div className="grid column-headers" style={{ ['--cols' as string]: labels.length }}>
      {labels.map((l) => (
        <div
          key={l.key}
          className={`column-header ${l.onClick ? 'clickable' : ''} ${l.selected ? 'selected' : ''}`}
          onClick={l.onClick}
        >
          <div className="column-header-text">
            <div className="column-title">
              {l.badge && <span className="lane-letter">{l.badge}</span>}
              {l.title}
            </div>
            {l.subtitle && <div className="column-subtitle muted small">{l.subtitle}</div>}
          </div>
          {l.actions && (
            <div className="column-actions" onClick={(e) => e.stopPropagation()}>
              {l.actions}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
