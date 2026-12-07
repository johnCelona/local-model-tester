import type { ConcreteMode, ModelInfo, RunMode, SystemInfo } from '../types';
import { estimateBytes, fmtBytes } from '../util';

interface Props {
  models: ModelInfo[];
  selected: string[];
  onChange: (ids: string[]) => void;
  system: SystemInfo | null;
  runMode: RunMode;
  mode: ConcreteMode;
  ctxSize: number;
  busy: boolean;
  onRefresh: () => void;
  onUnloadAll: () => void;
}

export function ModelPicker({ models, selected, onChange, system, runMode, mode, ctxSize, busy, onRefresh, onUnloadAll }: Props) {
  const chosen = models.filter((m) => selected.includes(m.id));
  const totalEst = chosen.reduce((sum, m) => sum + estimateBytes(m.sizeBytes, ctxSize), 0);
  const budget = system?.budgetBytes ?? 0;
  const fits = budget > 0 && totalEst <= budget;
  const pct = budget ? Math.min(100, (totalEst / budget) * 100) : 0;
  const anyLoaded = models.some((m) => m.loaded);

  const toggle = (id: string) =>
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Models</h2>
        <div className="row gap-s">
          <button className="ghost small" onClick={onRefresh} disabled={busy} title="Rescan the models folder">
            Rescan
          </button>
          <button className="ghost small" onClick={onUnloadAll} disabled={busy || !anyLoaded} title="Free all model memory">
            Unload all
          </button>
        </div>
      </div>

      {models.length === 0 && (
        <p className="muted small">
          No <code>.gguf</code> files found in <code>{system?.modelsDir ?? 'MODELS_DIR'}</code>
          {system && !system.modelsDirExists && ' (folder does not exist)'}. Set <code>MODELS_DIR</code> in{' '}
          <code>.env</code> and press Rescan.
        </p>
      )}

      <ul className="model-list">
        {models.map((m) => {
          const tooBig = budget > 0 && estimateBytes(m.sizeBytes, ctxSize) > budget;
          return (
            <li key={m.id}>
              <label className={`model-row ${selected.includes(m.id) ? 'checked' : ''}`} title={m.relPath}>
                <input type="checkbox" checked={selected.includes(m.id)} onChange={() => toggle(m.id)} disabled={busy} />
                <span className="model-text">
                  <span className="model-name">
                    {m.name}
                    {m.loaded && <span className={`dot ${m.ready ? 'on' : 'pending'}`} title={m.ready ? 'Loaded in memory' : 'Loading'} />}
                  </span>
                  <span className="muted small">
                    {[m.quant, fmtBytes(m.sizeBytes), m.shards > 1 ? `${m.shards} parts` : null].filter(Boolean).join(' · ')}
                    {tooBig && <span className="warn"> · may not fit</span>}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>

      {chosen.length > 0 && system && (
        <div className="memory">
          <div className="memory-bar">
            <div className={`memory-fill ${fits ? '' : 'over'}`} style={{ width: `${pct}%` }} />
          </div>
          <div className="muted small">
            ~{fmtBytes(totalEst)} needed to load all {chosen.length} at once ({ctxSize / 1024}k context each) · budget{' '}
            {fmtBytes(budget)} of {fmtBytes(system.totalBytes)} RAM
          </div>
          <div className="small">
            {runMode === 'auto' ? 'Auto → ' : ''}
            <strong>{mode === 'parallel' ? 'Parallel' : 'Sequential'}</strong>
            {mode === 'parallel'
              ? ' · all models answer at once'
              : ' · one model at a time (load → answer → unload)'}
            {runMode === 'parallel' && !fits && <div className="warn">Forced parallel above the budget: expect swapping or load failures.</div>}
          </div>
        </div>
      )}
    </section>
  );
}
