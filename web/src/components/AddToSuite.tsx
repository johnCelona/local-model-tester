import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Suite } from '../types';

interface Props {
  prompt: string;
  /** Called after a suite was changed or created, so other views can reload. */
  onAdded: () => void;
}

/** "＋ Suite" on a Compare prompt row: a popover to append the prompt to a test suite. */
export function AddToSuite({ prompt, onAdded }: Props) {
  const [open, setOpen] = useState(false);
  const [suites, setSuites] = useState<Suite[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setSuites(null);
    setError(null);
    api.suites().then(setSuites, (err) => setError(err instanceof Error ? err.message : String(err)));
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(null), 2500);
    return () => clearTimeout(t);
  }, [done]);

  const add = async (suite: Suite | null) => {
    let name = suite?.name;
    if (!suite) {
      const input = window.prompt('Name for the new suite:', '');
      if (input === null || !input.trim()) return;
      name = input.trim();
    }
    setSaving(true);
    try {
      await api.saveSuite(suite ? { id: suite.id, name: suite.name, prompts: [...suite.prompts, prompt] } : { name: name!, prompts: [prompt] });
      setOpen(false);
      setDone(name!);
      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="add-to-suite"
      ref={rootRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          e.preventDefault();
          setOpen(false);
        }
      }}
    >
      <button
        className={`ghost small add-to-suite-btn ${done ? 'done' : ''}`}
        title={done ? `Added to “${done}”` : 'Add this prompt to a test suite'}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {done ? 'Added ✓' : '＋ Suite'}
      </button>
      {open && (
        <div className="suite-popover" role="menu">
          <div className="suite-popover-head muted small">Add prompt to suite</div>
          {suites === null && !error && <div className="muted small suite-popover-status">Loading…</div>}
          {suites?.map((s) => {
            const has = s.prompts.includes(prompt);
            return (
              <button
                key={s.id}
                role="menuitem"
                className="suite-popover-item"
                disabled={saving || has}
                title={has ? 'Already in this suite' : undefined}
                onClick={() => void add(s)}
              >
                <span>{s.name}</span>
                <span className="muted small">{has ? '✓' : s.prompts.length}</span>
              </button>
            );
          })}
          <button role="menuitem" className="suite-popover-item suite-popover-new" disabled={saving} onClick={() => void add(null)}>
            New suite…
          </button>
          {error && <div className="error">{error}</div>}
        </div>
      )}
    </div>
  );
}
