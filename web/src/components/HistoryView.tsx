import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { SavedChat, SavedChatSummary } from '../types';
import { AnswerCell } from './AnswerCell';
import { ChangeMarker } from './ChangeMarker';

interface Props {
  /** True while the History tab is visible; the list reloads when it becomes visible. */
  active: boolean;
  /** Bumped when a chat is saved elsewhere. */
  version: number;
  advanced: boolean;
  hideThinking: boolean;
  busy: boolean;
  onContinue: (chat: SavedChat) => void;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Saved chats: search, read-only transcript, rename, delete, and Continue in Compare. */
export function HistoryView({ active, version, advanced, hideThinking, busy, onContinue }: Props) {
  const [list, setList] = useState<SavedChatSummary[]>([]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<SavedChat | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = async () => {
    try {
      setList(await api.chats());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  useEffect(() => {
    if (active) void reload();
  }, [active, version]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) =>
      [c.name, c.firstPrompt, c.profileName, c.modelName, c.forkedFrom?.name ?? ''].some((s) => s.toLowerCase().includes(q)),
    );
  }, [list, query]);

  const show = async (id: string) => {
    try {
      setOpen(await api.chat(id));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const rename = async (c: { id: string; name: string }) => {
    const name = prompt('Rename this saved chat:', c.name);
    if (name === null || !name.trim()) return;
    try {
      const saved = await api.renameChat(c.id, name);
      if (open?.id === c.id) setOpen(saved);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const remove = async (c: { id: string; name: string }) => {
    if (!confirm(`Delete the saved chat "${c.name}"? This cannot be undone.`)) return;
    try {
      await api.deleteChat(c.id);
      if (open?.id === c.id) setOpen(null);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (open) {
    const last = open.turns.at(-1)?.snapshot;
    return (
      <div className="view history">
        <div className="toolbar">
          <button className="ghost small" onClick={() => setOpen(null)}>
            ← All saved chats
          </button>
          <strong>{open.name}</strong>
          <span className="muted small">
            {last ? `${last.profileName} · ${last.modelName} · ` : ''}
            {open.turns.length} turn{open.turns.length === 1 ? '' : 's'} · {fmtDate(open.createdAt)}
            {open.forkedFrom && ` · forked from “${open.forkedFrom.name}”`}
          </span>
          <div className="spacer" />
          <button className="ghost small" onClick={() => void rename(open)}>
            Rename
          </button>
          <button className="ghost small" onClick={() => void remove(open)}>
            Delete
          </button>
          <button className="primary small" onClick={() => onContinue(open)} disabled={busy} title="Open a new, unsaved Compare chat that continues from here">
            Continue
          </button>
        </div>
        {error && <pre className="error">{error}</pre>}
        <div className="scroll">
          <div className="transcript">
            {open.turns.map((t, i) => (
              <section key={i} className="round">
                <ChangeMarker prev={open.turns[i - 1]?.snapshot} next={t.snapshot} />
                <div className="prompt">
                  <div className="prompt-title">Turn {i + 1}</div>
                  <div className="prompt-text">{t.prompt}</div>
                </div>
                <AnswerCell
                  answer={{ phase: 'done', content: t.answer.content, reasoning: t.answer.reasoning, stats: t.answer.stats }}
                  mode={t.mode ?? 'sequential'}
                  advanced={advanced}
                  hideIdentity={false}
                  hideThinking={hideThinking}
                  bests={{}}
                />
              </section>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="view history">
      <div className="toolbar">
        <h2>History</h2>
        <span className="muted small">Chats you saved with 💾 on a Compare column.</span>
        <div className="spacer" />
        <input className="search" type="search" placeholder="Search saved chats…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {error && <pre className="error">{error}</pre>}
      <div className="scroll">
        {list.length === 0 ? (
          <div className="empty-state">
            <h3>No saved chats yet</h3>
            <p className="muted">Chats are not saved automatically. Press 💾 on a Compare column header to save that column’s chat here.</p>
          </div>
        ) : filtered.length === 0 ? (
          <p className="muted">No saved chats match “{query}”.</p>
        ) : (
          <ul className="chat-list">
            {filtered.map((c) => (
              <li key={c.id}>
                <button className="chat-item" onClick={() => void show(c.id)}>
                  <span className="suite-name">{c.name}</span>
                  <span className="muted small">
                    {[c.profileName && c.modelName ? `${c.profileName} · ${c.modelName}` : null, `${c.turnCount} turn${c.turnCount === 1 ? '' : 's'}`, fmtDate(c.createdAt)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {c.forkedFrom && <span className="muted small">↳ forked from “{c.forkedFrom.name}”</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
