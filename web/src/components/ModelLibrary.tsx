import { useState } from 'react';
import type { KeepSpec } from '../api';
import { combosBytes } from '../runner';
import type { ConcreteMode, DownloadInfo, ModelInfo, RunMode, SystemInfo } from '../types';
import { estimateBytes, fmtBytes } from '../util';
import { DownloadProgress } from './AddModelDialog';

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
  onAdd: () => void;
  onDelete: (model: ModelInfo) => Promise<void>;
  downloads: DownloadInfo[];
  onCancelDownload: (id: string) => void;
}

export function ModelLibrary(props: Props) {
  const { models, modelMap, combos, usedBy, system, runMode, mode, busy, onRefresh, onUnload, onUnloadAll, onAdd, downloads } = props;
  const [deleting, setDeleting] = useState<ModelInfo | null>(null);
  // Running downloads, failed ones (until dismissed) and ones that just finished.
  const shownDownloads = downloads.filter(
    (d) => d.state === 'downloading' || d.state === 'error' || (d.state === 'done' && d.finishedAt !== null && Date.now() - d.finishedAt < 30_000),
  );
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
          <button className="ghost small add-model-btn" onClick={onAdd} title="Download a GGUF model from Hugging Face">
            + Add model
          </button>
          <button className="ghost small" onClick={onRefresh} disabled={busy} title="Rescan the models folder">
            Rescan
          </button>
          <button className="ghost small" onClick={onUnloadAll} disabled={busy || !anyLoaded} title="Free all model memory">
            Unload all
          </button>
        </div>
      </div>

      {shownDownloads.length > 0 && (
        <div className="library-downloads">
          {shownDownloads.map((d) => (
            <DownloadProgress key={d.id} d={d} onCancel={() => props.onCancelDownload(d.id)} />
          ))}
        </div>
      )}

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
              <span className="row gap-s model-actions">
                {m.loaded && (
                  <button className="ghost small" onClick={() => onUnload(m.id)} disabled={busy} title="Free this model's memory">
                    Unload
                  </button>
                )}
                <button
                  className="ghost small model-delete"
                  onClick={() => setDeleting(m)}
                  disabled={busy}
                  title="Delete this model's file from disk"
                  aria-label={`Delete ${m.name}`}
                >
                  Delete
                </button>
              </span>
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
      {deleting && (
        <DeleteModelDialog
          model={deleting}
          modelsDir={system?.modelsDir ?? 'MODELS_DIR'}
          lanes={usedBy.get(deleting.id)}
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            await props.onDelete(deleting);
            setDeleting(null);
          }}
        />
      )}
    </section>
  );
}

function DeleteModelDialog(props: {
  model: ModelInfo;
  modelsDir: string;
  lanes: string[] | undefined;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const { model, modelsDir, lanes, onCancel } = props;
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    setWorking(true);
    setError(null);
    try {
      await props.onConfirm();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setWorking(false);
    }
  };
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && !working && onCancel()}
      onKeyDown={(e) => {
        e.stopPropagation(); // app shortcuts stay off while the dialog is open
        if (e.key === 'Escape' && !working) onCancel();
      }}
    >
      <div className="modal delete-model-dialog" role="dialog" aria-label="Delete model">
        <h3>Delete {model.name}?</h3>
        <p className="small">
          This permanently deletes {model.shards > 1 ? `these ${model.shards} files` : 'this file'} ({fmtBytes(model.sizeBytes)}) from disk:
        </p>
        <code className="delete-path">
          {modelsDir}/{model.relPath}
          {model.shards > 1 && ` (+${model.shards - 1} more part${model.shards > 2 ? 's' : ''})`}
        </code>
        <p className="muted small">
          {model.loaded && 'It is unloaded first. '}
          {lanes && `Column${lanes.length > 1 ? 's' : ''} ${lanes.join(', ')} use${lanes.length > 1 ? '' : 's'} it and will be removed. `}
          The folder is removed too if nothing else is left in it.
        </p>
        {error && <div className="error">{error}</div>}
        <div className="row gap-s modal-actions">
          <div className="spacer" />
          <button className="ghost delete-model-cancel" onClick={onCancel} disabled={working} autoFocus>
            Cancel
          </button>
          <button className="danger delete-model-confirm" onClick={() => void confirm()} disabled={working}>
            {working ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}
