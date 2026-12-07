import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { applyPatch, emptyAnswer, runOne, runRound, type UpdateAnswer } from '../runner';
import type { Answer, ConcreteMode, ModelInfo, Preset, Settings } from '../types';
import { fmtBytes, isFinished } from '../util';
import { ExportMenu } from './ExportMenu';
import { ColumnHeaders, RoundView } from './RoundView';

interface Props {
  models: Map<string, ModelInfo>;
  selected: string[];
  settings: Settings;
  mode: ConcreteMode;
  advanced: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onRunFinished: () => void;
}

interface PresetRun {
  presetName: string;
  modelIds: string[];
  mode: ConcreteMode;
  items: { prompt: string; answers: Record<string, Answer> }[];
}

const SEPARATOR = '\n---\n';
const splitPrompts = (text: string) =>
  text
    .split(/^\s*---\s*$/m)
    .map((p) => p.trim())
    .filter(Boolean);

export function PresetsView({ models, selected, settings, mode, advanced, busy, setBusy, onRunFinished }: Props) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [draft, setDraft] = useState<{ id?: string; name: string; text: string } | null>(null);
  const [run, setRun] = useState<PresetRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const active = presets.find((p) => p.id === activeId);

  const load = async (preferId?: string) => {
    try {
      const list = await api.presets();
      setPresets(list);
      setActiveId((cur) => preferId ?? (list.some((p) => p.id === cur) ? cur : (list[0]?.id ?? '')));
    } catch (err) {
      setError(String(err));
    }
  };
  useEffect(() => {
    void load();
  }, []);

  async function save() {
    if (!draft) return;
    const prompts = splitPrompts(draft.text);
    if (!draft.name.trim() || prompts.length === 0) {
      alert('Give the preset a name and at least one prompt.');
      return;
    }
    const saved = await api.savePreset({ id: draft.id, name: draft.name, prompts });
    setDraft(null);
    await load(saved.id);
  }

  async function remove() {
    if (!active || !confirm(`Delete the preset "${active.name}"?`)) return;
    await api.deletePreset(active.id);
    await load();
  }

  async function resetDefaults() {
    if (!confirm('Restore the built-in presets? Your custom presets will be removed.')) return;
    await api.resetPresets();
    setDraft(null);
    await load();
  }

  async function start() {
    if (!active || selected.length === 0 || busy) return;
    const modelIds = [...selected];
    setRun({
      presetName: active.name,
      modelIds,
      mode,
      items: active.prompts.map((prompt) => ({ prompt, answers: Object.fromEntries(modelIds.map((id) => [id, emptyAnswer()])) })),
    });

    const updateFor =
      (itemIndex: number): UpdateAnswer =>
      (id, patch) =>
        setRun((r) => {
          if (!r) return r;
          const items = [...r.items];
          const item = items[itemIndex];
          items[itemIndex] = { ...item, answers: { ...item.answers, [id]: applyPatch(item.answers[id] ?? emptyAnswer(), patch) } };
          return { ...r, items };
        });
    const fresh = (prompt: string) => [{ role: 'user' as const, content: prompt }];

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    try {
      if (mode === 'parallel') {
        // Prompt by prompt, every model at once.
        for (let i = 0; i < active.prompts.length; i++) {
          const targets = modelIds.map((modelId) => ({ modelId, messages: fresh(active.prompts[i]) }));
          await runRound(targets, settings, 'parallel', ctrl.signal, updateFor(i));
        }
      } else {
        // Model by model, so each model is loaded only once for the whole set.
        for (const modelId of modelIds) {
          for (let i = 0; i < active.prompts.length; i++) {
            await runOne({ modelId, messages: fresh(active.prompts[i]) }, settings, true, ctrl.signal, updateFor(i));
          }
        }
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
      onRunFinished();
    }
  }

  const total = run ? run.items.length * run.modelIds.length : 0;
  const finished = run ? run.items.reduce((n, it) => n + run.modelIds.filter((id) => isFinished(it.answers[id])).length, 0) : 0;

  return (
    <div className="view presets">
      <div className="toolbar">
        <select value={activeId} onChange={(e) => setActiveId(e.target.value)} disabled={busy || !!draft}>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.prompts.length})
            </option>
          ))}
        </select>
        <button className="ghost small" disabled={busy || !active || !!draft} onClick={() => active && setDraft({ id: active.id, name: active.name, text: active.prompts.join(SEPARATOR) })}>
          Edit
        </button>
        <button className="ghost small" disabled={busy || !!draft} onClick={() => setDraft({ name: '', text: '' })}>
          New
        </button>
        <button className="ghost small" disabled={busy || !active || !!draft} onClick={() => void remove()}>
          Delete
        </button>
        <div className="spacer" />
        {run && (
          <span className="muted small">
            {finished}/{total} answers
          </span>
        )}
        <ExportMenu
          filename="preset-run"
          disabled={!run || busy}
          disabledReason={busy ? 'Wait for the run to finish' : 'Run a preset first'}
          build={() => ({
            title: `Preset run: ${run!.presetName}`,
            settings,
            modelIds: run!.modelIds,
            models,
            sections: run!.items.map((it, i) => ({ heading: `Prompt ${i + 1}`, prompt: it.prompt, answers: it.answers })),
          })}
        />
        {busy && abortRef.current ? (
          <button className="danger small" onClick={() => abortRef.current?.abort()}>
            Stop
          </button>
        ) : (
          <button className="primary small" disabled={busy || !active || selected.length === 0 || !!draft} onClick={() => void start()}>
            Run on {selected.length} model{selected.length === 1 ? '' : 's'}
          </button>
        )}
      </div>

      {error && <pre className="error">{error}</pre>}

      {draft && (
        <div className="editor panel">
          <label className="field">
            <span>Preset name</span>
            <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. My coding tests" />
          </label>
          <label className="field">
            <span>
              Prompts <span className="muted small">(separate prompts with a line containing only <code>---</code>)</span>
            </span>
            <textarea rows={12} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
          </label>
          <div className="row gap-s">
            <button className="primary small" onClick={() => void save()}>
              Save
            </button>
            <button className="ghost small" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <div className="spacer" />
            <button className="ghost small" onClick={() => void resetDefaults()}>
              Restore built-in presets
            </button>
          </div>
        </div>
      )}

      {!run ? (
        <div className="scroll">
          {active && !draft && (
            <div className="empty-state left">
              <p className="muted">
                Runs every prompt in <strong>{active.name}</strong> through each selected model as a fresh conversation.
                {mode === 'sequential' ? ' Sequential mode: each model runs the whole set, then the next model loads.' : ''}
              </p>
              <ol className="preset-list">
                {active.prompts.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ol>
            </div>
          )}
        </div>
      ) : (
        <>
          <ColumnHeaders
            labels={run.modelIds.map((id) => {
              const m = models.get(id);
              return { key: id, title: m?.name ?? id, subtitle: m ? [m.quant, fmtBytes(m.sizeBytes)].filter(Boolean).join(' · ') : undefined };
            })}
          />
          <div className="scroll">
            {run.items.map((it, i) => (
              <RoundView
                key={i}
                title={`Prompt ${i + 1} of ${run.items.length}`}
                prompt={it.prompt}
                order={run.modelIds}
                answers={it.answers}
                mode={run.mode}
                advanced={advanced}
                hideIdentity={false}
                hideThinking={settings.hideThinking}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
