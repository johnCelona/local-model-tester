import type { KeepSpec } from '../api';
import { combosBytes } from '../runner';
import type { ConcreteMode, ModelInfo, RunMode, SystemInfo } from '../types';
import { estimateBytes, fmtBytes } from '../util';

interface Props {
  models: ModelInfo[];
  modelMap: Map<string, ModelInfo>;
  /** Distinct (model, ctx, budget) processes the current lanes need. */
  combos: KeepSpec[];
  /** Lane letters using each model id. */
  usedBy: Map<string, string[]>;
  system: SystemInfo | null;
  runMode: RunMode;
  mode: ConcreteMode;
  busy: boolean;
  onRefresh: () => void;
  onUnload: (id: string) => void;
  onUnloadAll: () => void;
}

export function ModelLibrary(props: Props) {
  const { models, modelMap, combos, usedBy, system, runMode, mode, busy, onRefresh, onUnload, onUnloadAll } = props;
  const totalEst = combosBytes(combos, modelMap);
  const budget = system?.budgetBytes ?? 0;
  const fits = budget > 0 && totalEst <= budget;
  const pct = budget ? Math.min(100, (totalEst / budget) * 100) : 0;
  const anyLoaded = models.some((m) => m.loaded);
  const minCtx = combos.length ? Math.min(...combos.map((c) => c.ctxSize)) : 8192;

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Model library</h2>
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
          const tooBig = budget > 0 && estimateBytes(m.sizeBytes, minCtx) > budget;
          const lanes = usedBy.get(m.id);
          return (
            <li key={m.id} className={`model-row library ${lanes ? 'in-use' : ''}`} title={m.relPath}>
              <span className="model-text">
                <span className="model-name">
                  {m.name}
                  {m.loaded && (
                    <span
                      className={`dot ${m.ready ? 'on' : 'pending'}`}
                      title={`${m.ready ? 'Loaded in memory' : 'Loading'}${m.instances && m.instances > 1 ? ` (${m.instances} processes)` : ''}`}
                    />
                  )}
                </span>
                <span className="muted small">
                  {[m.quant, fmtBytes(m.sizeBytes), m.shards > 1 ? `${m.shards} parts` : null].filter(Boolean).join(' · ')}
                  {tooBig && <span className="warn"> · may not fit</span>}
                  {lanes && <span> · column {lanes.join(', ')}</span>}
                </span>
              </span>
              {m.loaded && (
                <button className="ghost small" onClick={() => onUnload(m.id)} disabled={busy} title="Free this model's memory">
                  Unload
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {combos.length > 0 && system && (
        <div className="memory">
          <div className="memory-bar">
            <div className={`memory-fill ${fits ? '' : 'over'}`} style={{ width: `${pct}%` }} />
          </div>
          <div className="muted small">
            ~{fmtBytes(totalEst)} needed to run all columns at once ({combos.length} model process{combos.length === 1 ? '' : 'es'}) · budget{' '}
            {fmtBytes(budget)} of {fmtBytes(system.totalBytes)} RAM
          </div>
          <div className="small">
            {runMode === 'auto' ? 'Auto → ' : ''}
            <strong>{mode === 'parallel' ? 'Parallel' : 'Sequential'}</strong>
            {mode === 'parallel' ? ' · all columns answer at once' : ' · one column at a time (load → answer → unload)'}
            {runMode === 'parallel' && !fits && <div className="warn">Forced parallel above the budget: expect swapping or load failures.</div>}
          </div>
        </div>
      )}
    </section>
  );
}
