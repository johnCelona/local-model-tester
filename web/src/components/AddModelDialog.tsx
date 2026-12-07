import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { parseHfInput } from '../hfInput';
import type { DownloadInfo, Fit, HfInspect } from '../types';
import { fmtBytes, fmtParams } from '../util';

interface Props {
  /** Context window used for the memory estimate (the selected column's). */
  ctxSize: number;
  downloads: DownloadInfo[];
  onStart: (repo: string, file: string) => Promise<DownloadInfo>;
  onCancel: (id: string) => Promise<void>;
  onClose: () => void;
}

const FIT_LABEL: Record<Fit, string> = { fits: 'Fits', tight: 'Tight', no: "Won't fit" };
const FIT_TITLE: Record<Fit, string> = {
  fits: 'Estimated memory is within the budget',
  tight: 'Within 15% over the budget: may work, may swap',
  no: 'Well over the memory budget',
};

export function AddModelDialog({ ctxSize, downloads, onStart, onCancel, onClose }: Props) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<HfInspect | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [downloadId, setDownloadId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  const download = downloads.find((d) => d.id === downloadId);
  const downloading = download?.state === 'downloading';

  async function lookUp() {
    let parsed: ReturnType<typeof parseHfInput> = null;
    try {
      parsed = parseHfInput(input);
    } catch {
      parsed = null;
    }
    if (!parsed) {
      setError('Paste a repo name like "org/name", a huggingface.co link, or an "hf download …" command.');
      return;
    }
    setLoading(true);
    setError(null);
    setInfo(null);
    setDownloadId(null);
    try {
      const result = await api.inspectHf(parsed.repo, parsed.file, ctxSize);
      setInfo(result);
      setSelected(result.requested?.found ?? result.recommended ?? result.files.find((f) => !f.local)?.name ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function startDownload() {
    if (!info || !selected) return;
    setError(null);
    try {
      const d = await onStart(info.repo, selected);
      setDownloadId(d.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const choice = info?.files.find((f) => f.name === selected);
  const diskShort = !!choice && info?.freeDiskBytes != null && choice.sizeBytes > info.freeDiskBytes;
  const close = () => onClose(); // a running download keeps going and shows in the library

  return (
    <div
      className="modal-backdrop add-model-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
      onKeyDown={(e) => {
        e.stopPropagation(); // app shortcuts stay off while the dialog is open
        if (e.key === 'Escape') close();
      }}
    >
      <div className="modal add-model-dialog" role="dialog" aria-label="Add a model">
        <div className="panel-head">
          <h3>Add a model from Hugging Face</h3>
          <button className="ghost small" onClick={close} title="Close (Esc)">
            ✕
          </button>
        </div>

        <form
          className="row gap-s"
          onSubmit={(e) => {
            e.preventDefault();
            void lookUp();
          }}
        >
          <input
            ref={inputRef}
            className="add-model-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="org/repo, a huggingface.co link, or hf download org/repo file.gguf"
            spellCheck={false}
          />
          <button className="primary add-model-lookup" type="submit" disabled={loading || !input.trim()}>
            {loading ? 'Looking…' : 'Look up'}
          </button>
        </form>
        {!info && !loading && !error && (
          <p className="muted small">
            Paste what you copied from Hugging Face: <code>org/repo</code>, a model or file link, or an{' '}
            <code>hf download org/repo file.gguf</code> command. You'll see every GGUF file with its size and whether it fits in memory
            before anything downloads.
          </p>
        )}
        {loading && (
          <div className="row gap-s muted small">
            <span className="spinner" /> Checking Hugging Face…
          </div>
        )}
        {error && <div className="error add-model-error">{error}</div>}

        {info && (
          <>
            <div className="hf-summary small">
              <a href={`https://huggingface.co/${info.repo}`} target="_blank" rel="noreferrer">
                <strong>{info.repo}</strong>
              </a>
              <div className="muted">
                {[
                  info.params != null ? `${info.paramsSource === 'name' ? '~' : ''}${fmtParams(info.params)} params` : null,
                  info.architecture,
                  info.contextLength ? `trained context ${info.contextLength.toLocaleString()}` : null,
                  info.license ? `license: ${info.license}` : null,
                  info.gated ? 'gated' : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              <div className="muted">
                Memory estimate at {ctxSize.toLocaleString()} context · budget {fmtBytes(info.budgetBytes)}
                {info.freeDiskBytes != null && ` · ${fmtBytes(info.freeDiskBytes)} free disk`}
              </div>
            </div>

            {info.gated && !info.hasToken && (
              <div className="notice-inline warn small">
                This model is gated. Accept the license on its Hugging Face page, then set <code>HF_TOKEN</code> in <code>.env</code> and
                restart the app.
              </div>
            )}
            {info.noGguf && <div className="error hf-no-gguf">{info.noGguf}</div>}
            {info.requested && !info.requested.found && (
              <div className="notice-inline warn small">
                <code>{info.requested.file}</code> isn't a GGUF file in this repo. Pick one below.
              </div>
            )}

            {info.files.length > 0 && (
              <div className="hf-files-wrap">
                <table className="table hf-files">
                  <thead>
                    <tr>
                      <th />
                      <th>File</th>
                      <th>Quant</th>
                      <th>Download</th>
                      <th title={`Estimated memory to run it at ${ctxSize.toLocaleString()} tokens of context`}>Memory</th>
                      <th>Fit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {info.files.map((f) => {
                      const isSel = f.name === selected;
                      const pick = () => !downloading && setSelected(f.name);
                      return (
                        <tr
                          key={f.name}
                          className={`hf-file-row ${isSel ? 'selected' : ''} ${f.local ? 'local' : ''}`}
                          data-file={f.name}
                          onClick={pick}
                        >
                          <td>
                            <input type="radio" name="hf-file" checked={isSel} onChange={pick} disabled={downloading} />
                          </td>
                          <td className="hf-file-name">
                            {f.name}
                            {f.files.length > 1 && <span className="muted"> ({f.files.length} parts)</span>}
                            {f.name === info.recommended && <span className="badge hf-recommended">Recommended</span>}
                            {f.local && <span className="badge hf-local">Downloaded</span>}
                          </td>
                          <td>{f.quant ?? '—'}</td>
                          <td className="num">{fmtBytes(f.sizeBytes)}</td>
                          <td className="num">≈{fmtBytes(f.estBytes)}</td>
                          <td>
                            <span className={`fit-badge fit-${f.fit}`} title={FIT_TITLE[f.fit]}>
                              {FIT_LABEL[f.fit]}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {choice && !download && (
              <div className="small">
                {choice.local && <div className="warn">This file is already in your models folder.</div>}
                {choice.fit === 'no' && <div className="warn">This one probably won't fit in memory at this context size.</div>}
                {diskShort && <div className="warn">Not enough free disk space for this file.</div>}
                <div className="muted">
                  Saves to <code>MODELS_DIR/{info.folder}/</code>
                </div>
              </div>
            )}
          </>
        )}

        {download && <DownloadProgress d={download} />}

        <div className="row gap-s modal-actions">
          <div className="spacer" />
          {downloading ? (
            <>
              <button className="ghost download-hide" onClick={close} title="Keep downloading in the background">
                Hide
              </button>
              <button className="danger download-cancel" onClick={() => void onCancel(download.id)}>
                Cancel download
              </button>
            </>
          ) : download?.state === 'done' ? (
            <button className="primary add-model-close" onClick={close}>
              Done
            </button>
          ) : (
            <>
              <button className="ghost add-model-cancel" onClick={close}>
                Cancel
              </button>
              <button
                className="primary add-model-download"
                onClick={() => void startDownload()}
                disabled={!choice || choice.local || diskShort}
              >
                Download{choice ? ` ${fmtBytes(choice.sizeBytes)}` : ''}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Bytes, speed and time left for one download. */
export function DownloadProgress({ d, onCancel }: { d: DownloadInfo; onCancel?: () => void }) {
  const pct = d.totalBytes ? Math.min(100, (d.receivedBytes / d.totalBytes) * 100) : 0;
  const left = d.bytesPerSec > 0 ? (d.totalBytes - d.receivedBytes) / d.bytesPerSec : null;
  return (
    <div className={`download-progress ${d.state}`} data-id={d.id}>
      <div className="row gap-s small">
        <span className="download-name" title={`${d.repo} · ${d.name}`}>
          {d.name}
        </span>
        <div className="spacer" />
        {onCancel && (
          <button className="ghost small icon-btn download-cancel" onClick={onCancel} title={d.state === 'downloading' ? 'Cancel download' : 'Dismiss'}>
            ✕
          </button>
        )}
      </div>
      <div className="memory-bar">
        <div className={`memory-fill ${d.state === 'error' ? 'over' : ''}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="muted small download-status">
        {d.state === 'downloading' && (
          <>
            {fmtBytes(d.receivedBytes)} of {fmtBytes(d.totalBytes)}
            {d.bytesPerSec > 0 && ` · ${fmtBytes(d.bytesPerSec)}/s`}
            {left !== null && ` · ${fmtDuration(left)} left`}
          </>
        )}
        {d.state === 'done' && <span className="good">Downloaded · now in your library</span>}
        {d.state === 'cancelled' && 'Cancelled · partial file removed'}
        {d.state === 'error' && <span className="warn">{d.error ?? 'Download failed'}</span>}
      </div>
    </div>
  );
}

function fmtDuration(s: number) {
  if (s < 60) return `${Math.ceil(s)} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
}
