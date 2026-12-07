import { useEffect, useMemo, useState, type MutableRefObject } from 'react';
import { api } from '../api';
import { applyPatch, emptyAnswer, runOne, runRound, type Target, type UpdateAnswer } from '../runner';
import { contestantLabel, describeResult, standings, summarize, type SuiteRunItem } from '../suites';
import type { ConcreteMode, ModelInfo, Snapshot, Suite, SuiteResult } from '../types';
import { requestNotificationPermission, useRunProgress } from '../useRunProgress';
import { useShortcuts } from '../useShortcuts';
import { fmtBytes, isFinished, LETTERS, shuffle, useStored } from '../util';
import { ExportMenu } from './ExportMenu';
import { ColumnHeaders, RoundView } from './RoundView';
import { Scorecard } from './Scorecard';
import { SuiteEditor } from './SuiteEditor';

/** One column of a suite run: a lane's profile, model and settings at the time of the run. */
export interface Contestant {
  id: string;
  snapshot: Snapshot;
}

interface Props {
  models: Map<string, ModelInfo>;
  /** The current Compare lanes, as contestants. */
  contestants: Contestant[];
  mode: ConcreteMode;
  hideThinking: boolean;
  advanced: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  /** Shared with Compare so Esc can stop whichever run is going. */
  abortRef: MutableRefObject<AbortController | null>;
  /** True while the Test suites tab is visible (enables judging shortcuts). */
  active: boolean;
  /** Bumped when suites change elsewhere (e.g. a Compare prompt was added to one). */
  version: number;
  onRunFinished: () => void;
}

interface SuiteRun {
  suite: Suite;
  /** Contestant ids in column order. */
  modelIds: string[];
  /** Kept with the run so "Run again" reuses the same profiles and settings. */
  contestants: Contestant[];
  mode: ConcreteMode;
  judge: boolean;
  hideNames: boolean;
  items: SuiteRunItem[];
  current: number;
  showScorecard: boolean;
  saved: boolean;
}

export function SuitesView(props: Props) {
  const { models, contestants: laneContestants, mode, hideThinking, advanced, busy, setBusy, abortRef, active, version, onRunFinished } = props;
  const [suites, setSuites] = useState<Suite[]>([]);
  const [results, setResults] = useState<SuiteResult[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [editing, setEditing] = useState<{ suite: Suite | null } | null>(null);
  const [judge, setJudge] = useStored('arena.suite.judge', true);
  const [hideNames, setHideNames] = useStored('arena.suite.hideNames', true);
  const [run, setRun] = useState<SuiteRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** True while this view (not Compare) owns the running request. */
  const [running, setRunning] = useState(false);

  const suite = suites.find((s) => s.id === selectedId);
  const snapOf = (id: string) => run?.contestants.find((c) => c.id === id)?.snapshot;
  const nameOf = (id: string) => {
    const snap = snapOf(id);
    return snap ? contestantLabel(snap) : id;
  };

  const reload = async (preferId?: string) => {
    try {
      const [list, res] = await Promise.all([api.suites(), api.results()]);
      setSuites(list);
      setResults(res);
      setSelectedId((cur) => preferId ?? (list.some((s) => s.id === cur) ? cur : (list[0]?.id ?? '')));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  useEffect(() => {
    void reload();
  }, [version]);

  const resultsBySuite = useMemo(() => {
    const map = new Map<string, SuiteResult[]>();
    for (const r of results) map.set(r.suiteId, [...(map.get(r.suiteId) ?? []), r]);
    return map;
  }, [results]);

  // ------------------------------------------------------------ running

  async function start(s: Suite, contestants: Contestant[], mode: ConcreteMode) {
    if (busy || contestants.length === 0) return;
    requestNotificationPermission(); // so a long run can say when it's done
    const judging = judge && contestants.length >= 2;
    const ids = contestants.map((c) => c.id);
    const modelIds = judging && hideNames ? shuffle(ids) : ids;
    const byId = new Map(contestants.map((c) => [c.id, c.snapshot]));
    const target = (id: string, prompt: string): Target => {
      const snap = byId.get(id)!;
      return { key: id, modelId: snap.modelId, settings: snap.settings, messages: [{ role: 'user', content: prompt }] };
    };
    setRun({
      suite: s,
      modelIds,
      contestants,
      mode,
      judge: judging,
      hideNames: judging && hideNames,
      items: s.prompts.map((prompt) => ({ prompt, answers: Object.fromEntries(modelIds.map((id) => [id, emptyAnswer()])) })),
      current: 0,
      showScorecard: false,
      saved: false,
    });

    const updateFor =
      (i: number): UpdateAnswer =>
      (id, patch) =>
        setRun((r) => {
          if (!r) return r;
          const items = [...r.items];
          items[i] = { ...items[i], answers: { ...items[i].answers, [id]: applyPatch(items[i].answers[id] ?? emptyAnswer(), patch) } };
          return { ...r, items };
        });

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setBusy(true);
    try {
      if (mode === 'parallel') {
        // Prompt by prompt, every model at once.
        for (let i = 0; i < s.prompts.length; i++) {
          await runRound(
            modelIds.map((id) => target(id, s.prompts[i])),
            'parallel',
            ctrl.signal,
            updateFor(i),
          );
        }
      } else {
        // Model by model, so each model loads only once for the whole suite.
        for (const id of modelIds) {
          for (let i = 0; i < s.prompts.length; i++) {
            await runOne(target(id, s.prompts[i]), true, ctrl.signal, updateFor(i));
          }
        }
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
      setBusy(false);
      onRunFinished();
      // Without judging there is nothing left to do: go straight to the scorecard.
      setRun((r) => (r && !r.judge && !ctrl.signal.aborted ? { ...r, showScorecard: true } : r));
    }
  }

  const allJudged = !!run && run.items.every((it) => it.pick !== undefined);
  const namesHidden = !!run && run.hideNames && !allJudged;

  function pick(i: number, winner: string | null) {
    setRun((r) => {
      if (!r) return r;
      const items = r.items.map((it, j) => (j === i ? { ...it, pick: winner } : it));
      const nextUnjudged = items.findIndex((it, j) => j > i && it.pick === undefined);
      const done = items.every((it) => it.pick !== undefined);
      return { ...r, items, current: nextUnjudged >= 0 ? nextUnjudged : i, showScorecard: done ? true : r.showScorecard };
    });
  }

  // Save a scorecard the first time it is shown.
  useEffect(() => {
    if (!run?.showScorecard || run.saved) return;
    const summary = summarize(run.modelIds, run.items);
    setRun((r) => (r ? { ...r, saved: true } : r));
    api
      .saveResult({
        suiteId: run.suite.id,
        suiteName: run.suite.name,
        models: run.modelIds.map((id) => ({ id, name: nameOf(id), snapshot: snapOf(id) })),
        picks: run.judge ? run.items.filter((it) => it.pick !== undefined).map((it) => ({ prompt: it.prompt, winnerId: it.pick ?? null })) : [],
        summary: summary.map(({ modelId, avgGenTps, avgTtftMs, totalTokens }) => ({ modelId, avgGenTps, avgTtftMs, totalTokens })),
      })
      .then(() => api.results().then(setResults))
      .catch((err) => setError(`Could not save the result: ${err instanceof Error ? err.message : err}`));
  }, [run?.showScorecard]);

  // Judging shortcuts: 1–9 pick Model N, 0 ties, J/K or ←/→ move between prompts.
  const judging = active && !!run && run.judge && !run.showScorecard;
  const judgeItemDone = judging && run!.modelIds.every((id) => isFinished(run!.items[run!.current].answers[id]));
  const go = (delta: number) => setRun((r) => (r ? { ...r, current: Math.min(r.items.length - 1, Math.max(0, r.current + delta)) } : r));
  useShortcuts([
    {
      keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9'],
      enabled: judgeItemDone,
      run: (e) => {
        const id = run?.modelIds[Number(e.key) - 1];
        if (id) pick(run!.current, id);
      },
    },
    { keys: ['0'], enabled: judgeItemDone, run: () => pick(run!.current, null) },
    { keys: ['j', 'ArrowLeft'], enabled: judging, run: () => go(-1) },
    { keys: ['k', 'ArrowRight'], enabled: judging, run: () => go(1) },
  ]);

  function backToSuites() {
    if (run && !run.saved && !confirm('Leave this run? Its answers will be discarded.')) return;
    setRun(null);
  }

  // ------------------------------------------------------------ editing

  async function saveSuite(name: string, prompts: string[]) {
    const saved = await api.saveSuite({ id: editing?.suite?.id, name, prompts });
    setEditing(null);
    await reload(saved.id);
  }

  async function deleteSuite(s: Suite) {
    if (!confirm(`Delete the suite "${s.name}"?`)) return;
    await api.deleteSuite(s.id);
    await reload();
  }

  async function restoreBuiltIns() {
    if (!confirm('Restore the built-in suites? Suites you created or edited will be replaced.')) return;
    await api.resetSuites();
    await reload();
  }

  async function resetStandings(s: Suite) {
    if (!confirm(`Delete all saved results for "${s.name}"?`)) return;
    await api.clearResults(s.id);
    await reload(s.id);
  }

  const runTotal = run ? run.items.length * run.modelIds.length : 0;
  const runFinished = run ? run.items.reduce((n, it) => n + run.modelIds.filter((id) => isFinished(it.answers[id])).length, 0) : 0;
  useRunProgress(running, runFinished, runTotal, `Suite '${run?.suite.name ?? ''}' finished`);

  // ------------------------------------------------------------ render: run + scorecard

  if (run) {
    const total = runTotal;
    const finished = runFinished;
    const judgedCount = run.items.filter((it) => it.pick !== undefined).length;
    const item = run.items[run.current];
    const itemDone = run.modelIds.every((id) => isFinished(item.answers[id]));
    const label = (id: string, i: number) => (namesHidden ? `Model ${LETTERS[i]}` : run.hideNames ? `${LETTERS[i]} · ${nameOf(id)}` : nameOf(id));
    const summary = summarize(run.modelIds, run.items);

    return (
      <div className="view suites">
        <div className="toolbar">
          <button className="ghost small" onClick={backToSuites} disabled={busy}>
            ← Back to suites
          </button>
          <strong>{run.suite.name}</strong>
          <span className="muted small">
            {finished}/{total} answers{run.judge ? ` · ${judgedCount}/${run.items.length} judged` : ''} · {run.mode}
          </span>
          <div className="spacer" />
          {busy && running && (
            <button className="danger small" onClick={() => abortRef.current?.abort()}>
              Stop
            </button>
          )}
          {!busy && !run.showScorecard && (
            <button className="primary small" onClick={() => setRun({ ...run, showScorecard: true })}>
              {run.judge && !allJudged ? 'Finish without judging the rest' : 'See scorecard'}
            </button>
          )}
          {run.showScorecard && (
            <>
              <ExportMenu
                filename={`suite-${run.suite.name.toLowerCase().replace(/\W+/g, '-')}`}
                build={() => ({
                  title: `Test suite: ${run.suite.name}`,
                  columns: run.modelIds.map((id) => ({ key: id, title: nameOf(id), modelId: snapOf(id)?.modelId, settings: snapOf(id)?.settings })),
                  models,
                  sections: run.items.map((it, i) => ({
                    heading: `Prompt ${i + 1}`,
                    prompt: it.prompt,
                    answers: it.answers,
                    note: it.pick === undefined ? undefined : `Pick: ${it.pick === null ? 'tie' : nameOf(it.pick)}`,
                  })),
                })}
              />
              <button className="small" onClick={() => setRun({ ...run, showScorecard: false })}>
                Review answers
              </button>
              <button
                className="primary small"
                onClick={() => void start(run.suite, run.contestants, run.mode)}
                disabled={busy}
                title="Run the suite again with the same profiles and settings"
              >
                Run again
              </button>
            </>
          )}
        </div>

        {error && <pre className="error">{error}</pre>}

        {run.showScorecard ? (
          <div className="scroll">
            <Scorecard
              suiteName={run.suite.name}
              modelIds={run.modelIds}
              nameOf={nameOf}
              items={run.items}
              summary={summary}
              judged={run.judge && judgedCount > 0}
            />
          </div>
        ) : (
          <>
            <div className="stepper">
              <button className="ghost small" disabled={run.current === 0} onClick={() => setRun({ ...run, current: run.current - 1 })}>
                ‹
              </button>
              <span>
                Prompt {run.current + 1} of {run.items.length}
              </span>
              <button
                className="ghost small"
                disabled={run.current === run.items.length - 1}
                onClick={() => setRun({ ...run, current: run.current + 1 })}
              >
                ›
              </button>
              <div className="dots">
                {run.items.map((it, i) => {
                  const done = run.modelIds.every((id) => isFinished(it.answers[id]));
                  const state = it.pick !== undefined ? 'judged' : done ? 'done' : 'pending';
                  return (
                    <button
                      key={i}
                      className={`dot-btn ${state} ${i === run.current ? 'current' : ''}`}
                      title={`Prompt ${i + 1}: ${state}`}
                      onClick={() => setRun({ ...run, current: i })}
                    />
                  );
                })}
              </div>
            </div>
            <ColumnHeaders
              labels={run.modelIds.map((id, i) => {
                const snap = snapOf(id);
                const m = snap ? models.get(snap.modelId) : undefined;
                return {
                  key: id,
                  title: label(id, i),
                  subtitle: namesHidden || !m ? undefined : [m.quant, fmtBytes(m.sizeBytes)].filter(Boolean).join(' · '),
                };
              })}
            />
            <div className="scroll">
              <RoundView
                key={run.current}
                prompt={item.prompt}
                order={run.modelIds}
                answers={item.answers}
                mode={run.mode}
                advanced={advanced}
                hideIdentity={namesHidden}
                hideThinking={hideThinking}
                footer={
                  run.judge && (
                    <div className="vote-bar">
                      {itemDone ? (
                        <>
                          <span>Which answer is best?</span>
                          {run.modelIds.map((id, i) => (
                            <button key={id} className={item.pick === id ? 'primary' : ''} onClick={() => pick(run.current, id)}>
                              {namesHidden ? `Model ${LETTERS[i]}` : label(id, i)}
                            </button>
                          ))}
                          <button className={item.pick === null ? 'primary' : 'ghost'} onClick={() => pick(run.current, null)}>
                            Tie
                          </button>
                        </>
                      ) : (
                        <span className="muted">You can pick the best answer once every model has answered this prompt.</span>
                      )}
                    </div>
                  )
                }
              />
            </div>
          </>
        )}
      </div>
    );
  }

  // ------------------------------------------------------------ render: suite list

  const suiteStandings = suite ? standings(resultsBySuite.get(suite.id) ?? []) : [];
  const canJudge = laneContestants.length >= 2;

  return (
    <div className="view suites">
      <div className="toolbar">
        <h2>Test suites</h2>
        <span className="muted small">Run the same prompts through every Compare column and score the answers.</span>
        <div className="spacer" />
        <button className="ghost small" onClick={() => void restoreBuiltIns()} disabled={busy}>
          Restore built-in suites
        </button>
      </div>
      {error && <pre className="error">{error}</pre>}

      <div className="scroll">
        <div className="suite-grid">
          {suites.map((s) => {
            const last = resultsBySuite.get(s.id)?.at(-1);
            return (
              <button key={s.id} className={`suite-card ${s.id === selectedId ? 'selected' : ''}`} onClick={() => setSelectedId(s.id)}>
                <span className="suite-name">{s.name}</span>
                <span className="muted small">
                  {s.prompts.length} prompt{s.prompts.length === 1 ? '' : 's'}
                </span>
                <span className="muted small">{last ? describeResult(last) : 'Not run yet'}</span>
              </button>
            );
          })}
          <button className="suite-card new" onClick={() => setEditing({ suite: null })} disabled={busy}>
            <span className="suite-name">+ New suite</span>
          </button>
        </div>

        {suite && (
          <div className="suite-detail panel">
            <div className="panel-head">
              <h3>{suite.name}</h3>
              <div className="row gap-s">
                <button className="ghost small" onClick={() => setEditing({ suite })} disabled={busy}>
                  Edit
                </button>
                <button className="ghost small" onClick={() => void deleteSuite(suite)} disabled={busy}>
                  Delete
                </button>
              </div>
            </div>

            <ol className="preset-list">
              {suite.prompts.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ol>

            <div className="run-options">
              <label className="check inline" title={canJudge ? '' : 'Add at least two Compare columns to judge'}>
                <input type="checkbox" checked={judge && canJudge} disabled={!canJudge} onChange={(e) => setJudge(e.target.checked)} />
                <span>Pick the best answer for each prompt</span>
              </label>
              <label className="check inline">
                <input
                  type="checkbox"
                  checked={hideNames && judge && canJudge}
                  disabled={!judge || !canJudge}
                  onChange={(e) => setHideNames(e.target.checked)}
                />
                <span>Hide model names while judging</span>
              </label>
              <div className="spacer" />
              <button className="primary" disabled={busy || laneContestants.length === 0} onClick={() => void start(suite, laneContestants, mode)}>
                Run on {laneContestants.length} column{laneContestants.length === 1 ? '' : 's'}
              </button>
            </div>
            <p className="muted small">
              {laneContestants.length === 0
                ? 'Add columns in Compare first.'
                : `Uses the Compare columns’ profiles and current settings: ${laneContestants.map((c) => contestantLabel(c.snapshot)).join(', ')}.`}
            </p>

            <div className="panel-head standings-head">
              <h3>Standings for this suite</h3>
              {suiteStandings.length > 0 && (
                <button className="ghost small" onClick={() => void resetStandings(suite)} disabled={busy}>
                  Reset
                </button>
              )}
            </div>
            {suiteStandings.length === 0 ? (
              <p className="muted small">No judged runs yet. Run this suite with judging on to see which model does best at it.</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Profile · Model</th>
                    <th>Win rate</th>
                    <th>Wins</th>
                    <th>Ties</th>
                    <th>Prompts judged</th>
                  </tr>
                </thead>
                <tbody>
                  {suiteStandings.map((r, i) => (
                    <tr key={r.id}>
                      <td>{i + 1}</td>
                      <td>{r.name}</td>
                      <td>
                        <div className="winrate">
                          <div className="winrate-bar" style={{ width: `${r.winRate * 100}%` }} />
                          <span>{Math.round(r.winRate * 100)}%</span>
                        </div>
                      </td>
                      <td>{r.wins}</td>
                      <td>{r.ties}</td>
                      <td>{r.judged}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {editing && <SuiteEditor suite={editing.suite} onSave={saveSuite} onCancel={() => setEditing(null)} />}
    </div>
  );
}
