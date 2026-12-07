import type { RunMode, Settings } from '../types';

interface Props {
  settings: Settings;
  onChange: (s: Settings) => void;
  onReset: () => void;
  disabled: boolean;
}

const MODES: { value: RunMode; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'Parallel if all selected models fit in memory, otherwise sequential' },
  { value: 'parallel', label: 'Parallel', hint: 'All models loaded and answering at once (they share the GPU)' },
  { value: 'sequential', label: 'Sequential', hint: 'One model at a time; best for clean speed numbers' },
];

export function SettingsPanel({ settings: s, onChange, onReset, disabled }: Props) {
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => onChange({ ...s, [key]: value });

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Settings</h2>
        <button className="ghost small" onClick={onReset} disabled={disabled}>
          Reset
        </button>
      </div>
      <p className="muted small">Applied identically to every model, so the comparison is fair.</p>

      <label className="field">
        <span>System prompt</span>
        <textarea
          rows={3}
          value={s.systemPrompt}
          placeholder="e.g. You are a concise, helpful assistant."
          onChange={(e) => set('systemPrompt', e.target.value)}
          disabled={disabled}
        />
      </label>

      <label className="field">
        <span>
          Temperature <output>{s.temperature.toFixed(2)}</output>
        </span>
        <input
          type="range"
          min={0}
          max={2}
          step={0.05}
          value={s.temperature}
          onChange={(e) => set('temperature', Number(e.target.value))}
          disabled={disabled}
        />
      </label>

      <label className="field">
        <span>
          Top P <output>{s.topP.toFixed(2)}</output>
        </span>
        <input
          type="range"
          min={0.05}
          max={1}
          step={0.05}
          value={s.topP}
          onChange={(e) => set('topP', Number(e.target.value))}
          disabled={disabled}
        />
      </label>

      <label className="field">
        <span>Max tokens per answer</span>
        <input
          type="number"
          min={16}
          max={32768}
          step={64}
          value={s.maxTokens}
          onChange={(e) => set('maxTokens', Math.max(16, Number(e.target.value) || 16))}
          disabled={disabled}
        />
      </label>

      <div className="field">
        <span>Run mode</span>
        <div className="segmented">
          {MODES.map((m) => (
            <button
              key={m.value}
              className={s.runMode === m.value ? 'active' : ''}
              onClick={() => set('runMode', m.value)}
              title={m.hint}
              disabled={disabled}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <label className="check">
        <input type="checkbox" checked={s.thinking} onChange={(e) => set('thinking', e.target.checked)} disabled={disabled} />
        <span>
          Let models think first
          <span className="muted small block">Off asks reasoning models to answer directly (faster). Not every model supports this.</span>
        </span>
      </label>

      <label className="check">
        <input type="checkbox" checked={s.hideThinking} onChange={(e) => set('hideThinking', e.target.checked)} />
        <span>Hide thinking text</span>
      </label>
    </section>
  );
}
