import { useState, type DragEvent, type ReactNode } from 'react';
import type { Answer, ConcreteMode } from '../types';
import { bestsOf } from '../util';
import { AnswerCell, type AnswerExtras } from './AnswerCell';

/**
 * grid-template-columns for a row of columns where some are collapsed to strips.
 * Headers, seed rows and every round use the same tracks so they stay aligned.
 */
export const gridTracks = (collapsed: boolean[]) => collapsed.map((c) => (c ? 'var(--strip-w)' : 'minmax(var(--col-min), 1fr)')).join(' ');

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
  /** Per-column extras (hover actions, diff). */
  extras?: (key: string) => AnswerExtras | undefined;
  /** Columns shown as narrow strips; clicking one calls `onExpand`. */
  collapsed?: Set<string>;
  onExpand?: (key: string) => void;
  /** Controls shown at the right of the prompt row. */
  promptActions?: ReactNode;
}

const isActive = (a: Answer | undefined) => !!a && (a.phase === 'queued' || a.phase === 'loading' || a.phase === 'generating');

/** One prompt and every column's answer, side by side. */
export function RoundView(props: Props) {
  const {
    title,
    prompt,
    order,
    answers,
    mode,
    advanced,
    hideIdentity,
    hideThinking,
    footer,
    renderAbove,
    extras,
    collapsed,
    onExpand,
    promptActions,
  } = props;
  const bests = bestsOf(order.map((id) => answers[id]).filter(Boolean));
  return (
    <section className="round">
      <div className="prompt">
        <div className="prompt-main">
          {title && <div className="prompt-title">{title}</div>}
          <div className="prompt-text">{prompt}</div>
        </div>
        {promptActions && <div className="prompt-actions">{promptActions}</div>}
      </div>
      <div className="grid" style={{ gridTemplateColumns: gridTracks(order.map((id) => !!collapsed?.has(id))) }}>
        {order.map((id) =>
          collapsed?.has(id) ? (
            <div
              key={id}
              className={`cell lane-strip-cell ${isActive(answers[id]) ? 'active' : ''}`}
              title="Collapsed column: click to show it"
              onClick={() => onExpand?.(id)}
            >
              {isActive(answers[id]) && <span className="spinner" />}
            </div>
          ) : (
            <div key={id} className="cell">
              {renderAbove?.(id)}
              <AnswerCell
                answer={answers[id]}
                mode={mode}
                advanced={advanced}
                hideIdentity={hideIdentity}
                hideThinking={hideThinking}
                bests={bests}
                {...extras?.(id)}
              />
            </div>
          ),
        )}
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
  /** Shown as a narrow strip with only the badge; clicking it calls `onExpand`. */
  collapsed?: boolean;
  /** Why it is collapsed, for the strip's tooltip. */
  collapsedHint?: string;
  onExpand?: () => void;
}

interface HeaderProps {
  labels: ColumnLabel[];
  /** Enables drag-to-reorder: move column `from` to where column `to` is. */
  onReorder?: (from: string, to: string) => void;
}

/** Sticky header row naming each column. */
export function ColumnHeaders({ labels, onReorder }: HeaderProps) {
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);

  const dragProps = (key: string) =>
    onReorder
      ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            setDragKey(key);
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', key);
          },
          onDragOver: (e: DragEvent) => {
            if (!dragKey) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (overKey !== key) setOverKey(key);
          },
          onDragLeave: () => setOverKey((k) => (k === key ? null : k)),
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            const from = dragKey ?? e.dataTransfer.getData('text/plain');
            if (from && from !== key) onReorder(from, key);
            setDragKey(null);
            setOverKey(null);
          },
          onDragEnd: () => {
            setDragKey(null);
            setOverKey(null);
          },
        }
      : {};

  const dragClass = (key: string) => `${dragKey === key ? 'dragging' : ''} ${overKey === key && dragKey !== key ? 'drag-over' : ''}`;

  return (
    <div className="grid column-headers" style={{ gridTemplateColumns: gridTracks(labels.map((l) => !!l.collapsed)) }}>
      {labels.map((l) =>
        l.collapsed ? (
          <button
            key={l.key}
            className={`lane-strip ${dragClass(l.key)}`}
            title={`${l.badge ? `${l.badge} · ` : ''}${l.title}${l.collapsedHint ? ` (${l.collapsedHint})` : ''}. Click to show.`}
            onClick={l.onExpand}
            {...dragProps(l.key)}
          >
            {l.badge && <span className="lane-letter">{l.badge}</span>}
          </button>
        ) : (
          <div
            key={l.key}
            className={`column-header ${l.onClick ? 'clickable' : ''} ${l.selected ? 'selected' : ''} ${dragClass(l.key)}`}
            onClick={l.onClick}
            {...dragProps(l.key)}
          >
            {onReorder && (
              <span className="drag-handle" title="Drag to reorder columns" aria-hidden>
                ⠿
              </span>
            )}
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
        ),
      )}
    </div>
  );
}
