import { useState } from 'react';
import type { Suite } from '../types';

interface Props {
  suite: Suite | null; // null = new suite
  onSave: (name: string, prompts: string[]) => Promise<void>;
  onCancel: () => void;
}

export function SuiteEditor({ suite, onSave, onCancel }: Props) {
  const [name, setName] = useState(suite?.name ?? '');
  const [prompts, setPrompts] = useState<string[]>(suite?.prompts.length ? suite.prompts : ['']);
  const [saving, setSaving] = useState(false);

  const filled = prompts.map((p) => p.trim()).filter(Boolean);
  const canSave = name.trim() !== '' && filled.length > 0 && !saving;

  const setPrompt = (i: number, value: string) => setPrompts((ps) => ps.map((p, j) => (j === i ? value : p)));

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal" role="dialog" aria-label={suite ? 'Edit suite' : 'New suite'}>
        <h3>{suite ? 'Edit suite' : 'New suite'}</h3>
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. My coding tests" />
        </label>
        <div className="field">
          <span>Prompts</span>
          <div className="prompt-editor">
            {prompts.map((p, i) => (
              <div key={i} className="prompt-edit-row">
                <span className="muted small">{i + 1}.</span>
                <textarea rows={2} value={p} onChange={(e) => setPrompt(i, e.target.value)} placeholder="Type a prompt…" />
                <button
                  className="ghost small"
                  title="Remove this prompt"
                  disabled={prompts.length === 1}
                  onClick={() => setPrompts((ps) => ps.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
          <button className="ghost small add-prompt" onClick={() => setPrompts((ps) => [...ps, ''])}>
            + Add prompt
          </button>
        </div>
        <div className="row gap-s modal-actions">
          <div className="spacer" />
          <button className="ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={!canSave}
            onClick={async () => {
              setSaving(true);
              try {
                await onSave(name.trim(), filled);
              } finally {
                setSaving(false);
              }
            }}
          >
            Save suite
          </button>
        </div>
      </div>
    </div>
  );
}
