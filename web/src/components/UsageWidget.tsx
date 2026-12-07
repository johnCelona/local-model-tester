import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import type { UsageInfo, UsageInstance } from '../types';
import { fmtBytes } from '../util';

/** Polls GET /api/usage: every 2s while the panel is open, every 10s while collapsed. */
export function useUsage(collapsed: boolean) {
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const refresh = useCallback(async () => {
    try {
      setUsage(await api.usage());
    } catch {
      // keep the last reading
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, collapsed ? 10_000 : 2000);
    return () => clearInterval(timer);
  }, [collapsed, refresh]);
  return { usage, refresh };
}

const thinkingLabel = (budget: number) => (budget < 0 ? 'thinking unlimited' : `thinking ≤${budget.toLocaleString()}`);

/** Ticks once a second so loading timers count up between polls. */
function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

interface Props {
  usage: UsageInfo | null;
  onCollapse: () => void;
  onUnload: (inst: UsageInstance) => Promise<void>;
}

/** Floating bottom-right panel: running llama-server processes and their real memory. */
export function UsageWidget({ usage, onCollapse, onUnload }: Props) {
  const [unloading, setUnloading] = useState<Set<string>>(new Set());
  const loading = !!usage?.instances.some((i) => !i.ready);
  const now = useNow(loading);
  const used = usage?.usedBytes ?? 0;
  const budget = usage?.budgetBytes ?? 0;
  const pct = budget ? Math.min(100, (used / budget) * 100) : 0;

  const unload = async (inst: UsageInstance) => {
    setUnloading((s) => new Set(s).add(inst.key));
    try {
      await onUnload(inst);
    } finally {
      setUnloading((s) => {
        const next = new Set(s);
        next.delete(inst.key);
        return next;
      });
    }
  };

  return (
    <aside className="usage-widget" aria-label="Memory usage">
      <div className="usage-head">
        <strong>Usage</strong>
        <div className="spacer" />
        <button className="ghost small icon-btn usage-minimize" onClick={onCollapse} title="Minimize to the top bar">
          –
        </button>
      </div>

      {!usage ? (
        <div className="muted small">Measuring…</div>
      ) : usage.instances.length === 0 ? (
        <div className="muted small usage-empty">No models loaded.</div>
      ) : (
        <ul className="usage-list">
          {usage.instances.map((i) => (
            <li key={i.key} className="usage-row" data-key={i.key}>
              <div className="usage-row-main">
                <span className="usage-name" title={i.id}>
                  {i.name}
                </span>
                <span className="muted small">
                  ctx {i.ctxSize.toLocaleString()} · {thinkingLabel(i.reasoningBudget)}
                </span>
                <span className="small usage-state">
                  {i.ready ? (
                    <>
                      <span className="dot on" /> ready
                    </>
                  ) : (
                    <>
                      <span className="spinner" /> loading {Math.max(0, Math.round((now - i.startedAt) / 1000))} s
                    </>
                  )}
                </span>
              </div>
              <div className="usage-row-side">
                <span className="usage-mem" title="Resident memory of the llama-server process (weights + KV cache)">
                  {i.memBytes != null ? `≈${fmtBytes(i.memBytes)}` : '—'}
                </span>
                <button className="ghost small usage-unload" onClick={() => void unload(i)} disabled={unloading.has(i.key)}>
                  {unloading.has(i.key) ? '…' : 'Unload'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {usage && (
        <div className="usage-total">
          <div className="memory-bar">
            <div className={`memory-fill ${used > budget ? 'over' : ''}`} style={{ width: `${pct}%` }} />
          </div>
          <div className="muted small">
            ≈{fmtBytes(used)} of {fmtBytes(budget)} budget · ≈{fmtBytes(usage.freeBytes)} free of {fmtBytes(usage.totalBytes)}
          </div>
        </div>
      )}
    </aside>
  );
}

/** The collapsed widget: a small pill in the top bar. */
export function UsagePill({ usage, onExpand }: { usage: UsageInfo | null; onExpand: () => void }) {
  const n = usage?.instances.length ?? 0;
  const loading = !!usage?.instances.some((i) => !i.ready);
  return (
    <button className="usage-pill" onClick={onExpand} title="Show memory usage">
      {loading ? <span className="spinner" /> : <span className={`dot ${n ? 'on' : ''}`} />}
      Usage
      {n > 0 && <span className="muted">≈{fmtBytes(usage!.usedBytes)}</span>}
    </button>
  );
}
