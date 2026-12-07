import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { api } from '../api';
import { defaultChatName, laneLabel, snapshotOf } from '../lanes';
import { applyPatch, budgetOf, emptyAnswer, historyFor, launchCombos, runOne, runRound, type Target, type UpdateAnswer } from '../runner';
import type { Answer, ChatState, ConcreteMode, Lane, ModelInfo, Profile, ProfileSettings, SavedTurn, Snapshot } from '../types';
import { useRunProgress } from '../useRunProgress';
import { useShortcuts } from '../useShortcuts';
import { fmtBytes, isFinished, LETTERS } from '../util';
import { AddToSuite } from './AddToSuite';
import { AnswerCell, type AnswerExtras } from './AnswerCell';
import { ChangeMarker } from './ChangeMarker';
import { ExportMenu } from './ExportMenu';
import { LaneChips } from './LaneChips';
import { ColumnHeaders, gridTracks, RoundView } from './RoundView';

interface Props {
  chat: ChatState;
  setChat: Dispatch<SetStateAction<ChatState>>;
  models: Map<string, ModelInfo>;
  modelList: ModelInfo[];
  profiles: Profile[];
  mode: ConcreteMode;
  advanced: boolean;
  hideThinking: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  /** Shared with the suite runner so Esc can stop whichever run is going. */
  abortRef: MutableRefObject<AbortController | null>;
  /** True while the Compare tab is visible (enables its shortcuts). */
  active: boolean;
  onRunFinished: () => void;
  onNewChat: () => void;
  selectedLaneId: string | null;
  onSelectLane: (laneId: string) => void;
  onSwitchLane: (laneId: string, profileId: string, modelId: string) => void;
  onAddLane: () => void;
  onRemoveLane: (laneId: string) => void;
  /** Called after a lane was saved to History. */
  onSaved: () => void;
  notice: string | null;
  onDismissNotice: () => void;
  /** Prompts sent this session, oldest first (for ↑ / ↓ recall). */
  sentPrompts: string[];
  onPromptSent: (prompt: string) => void;
  /** A prompt was added to a test suite. */
  onSuitesChanged: () => void;
}

/** A lane's answered turns in this chat, in the saved-chat format. */
function ownSavedTurns(lane: Lane, chat: ChatState): SavedTurn[] {
  return chat.turns.flatMap((t) => {
    const a = t.answers[lane.id];
    if (!a?.snapshot || !a.content.trim() || a.phase !== 'done') return [];
    return [{ prompt: t.prompt, answer: { content: a.content, reasoning: a.reasoning, stats: a.stats }, snapshot: a.snapshot, mode: t.mode }];
  });
}

/** The snapshot of the lane's answer before turn `index` (falling back to its saved-chat seed). */
function previousSnapshot(lane: Lane, chat: ChatState, index: number): Snapshot | undefined {
  for (let i = index - 1; i >= 0; i--) {
    const snap = chat.turns[i].answers[lane.id]?.snapshot;
    if (snap) return snap;
  }
  return lane.seed?.turns.at(-1)?.snapshot;
}

const savedAnswer = (t: SavedTurn): Answer => ({ phase: 'done', content: t.answer.content, reasoning: t.answer.reasoning, stats: t.answer.stats });

/** How close to the bottom (px) counts as "at the bottom" for re-enabling auto-follow. */
const BOTTOM_SLACK = 40;

export function CompareView(props: Props) {
  const { chat, setChat, models, modelList, profiles, mode, advanced, hideThinking, busy, setBusy, onRunFinished, onNewChat } = props;
  const { selectedLaneId, onSelectLane, onSaved, notice, onDismissNotice, abortRef, active, sentPrompts } = props;
  const [input, setInput] = useState('');
  const [flash, setFlash] = useState<string | null>(null);
  /** True while this view (not the suite runner) owns the running request. */
  const [running, setRunning] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Column layout: one maximized lane and/or hidden lanes, shown as narrow strips.
  const [maximizedId, setMaximizedId] = useState<string | null>(null);
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set());
  const laneIds = chat.lanes.map((l) => l.id);
  const maximized = maximizedId && laneIds.includes(maximizedId) ? maximizedId : null;
  const collapsed = new Set(laneIds.filter((id) => (maximized ? id !== maximized : hiddenIds.has(id))));
  const visibleIds = laneIds.filter((id) => !collapsed.has(id));

  const expand = (id: string) => {
    setMaximizedId(null);
    setHiddenIds((s) => {
      const next = new Set(s);
      next.delete(id);
      return next;
    });
  };
  const hide = (id: string) => setHiddenIds((s) => new Set(s).add(id));
  const moveLane = (from: string, to: string) =>
    setChat((c) => {
      const lanes = [...c.lanes];
      const fi = lanes.findIndex((l) => l.id === from);
      const ti = lanes.findIndex((l) => l.id === to);
      if (fi < 0 || ti < 0) return c;
      const [moved] = lanes.splice(fi, 1);
      lanes.splice(ti, 0, moved);
      return { ...c, lanes };
    });

  // Show differences: two visible lanes, picked when more than two are visible.
  const [showDiff, setShowDiff] = useState(false);
  const [diffPick, setDiffPick] = useState<[string, string] | null>(null);
  const diffPair: [string, string] | null =
    visibleIds.length < 2
      ? null
      : visibleIds.length === 2
        ? [visibleIds[0], visibleIds[1]]
        : diffPick && diffPick[0] !== diffPick[1] && diffPick.every((id) => visibleIds.includes(id))
          ? diffPick
          : [visibleIds[0], visibleIds[1]];
  const diffOn = showDiff && !!diffPair;
  const letterOf = (id: string) => LETTERS[laneIds.indexOf(id)] ?? '?';

  // ↑ / ↓ prompt recall: index into sentPrompts, or null while editing the draft.
  const recallIdx = useRef<number | null>(null);
  const recallDraft = useRef('');
  const pendingCaret = useRef<'start' | 'end' | null>(null);

  // Auto-follow: on while the user is at the bottom; off as soon as they scroll up.
  const follow = useRef(true);
  const lastTop = useRef(0);
  const [showJump, setShowJump] = useState(false);

  const setFollow = (on: boolean) => {
    follow.current = on;
    if (on) setShowJump(false);
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = () => el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_SLACK;
    let userUpAt = 0;
    const userScrolledUp = () => {
      userUpAt = performance.now();
      setFollow(false);
    };
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) userScrolledUp(); // intent to read upward, before the scroll even lands
    };
    const onScroll = () => {
      const movedUp = el.scrollTop < lastTop.current - 1;
      if (movedUp && !atBottom()) {
        // Scrollbar drag or keyboard. (Our own scrolls only move down; a collapsing
        // thinking block can clamp scrollTop, but that leaves us at the bottom.)
        setFollow(false);
      } else if (atBottom() && performance.now() - userUpAt > 300) {
        setFollow(true); // the user came back down to the latest content
      }
      lastTop.current = el.scrollTop;
    };
    const onKey = (e: KeyboardEvent) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) userScrolledUp();
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('keydown', onKey);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('keydown', onKey);
    };
  }, [chat.lanes.length > 0]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (follow.current) {
      el.scrollTop = el.scrollHeight;
      lastTop.current = el.scrollTop;
    } else if (busy) {
      setShowJump(true);
    }
  }, [chat.turns, busy]);

  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    setFollow(true);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  async function send() {
    const prompt = input.trim();
    if (!prompt || busy || chat.lanes.length === 0) return;
    const turnIndex = chat.turns.length;
    const lanes = chat.lanes;
    const runnable = lanes.filter((l) => models.has(l.modelId));
    const targets: Target[] = runnable.map((lane) => ({
      key: lane.id,
      modelId: lane.modelId,
      settings: lane.settings,
      messages: [...historyFor(lane, chat.turns), { role: 'user' as const, content: prompt }],
    }));
    const answers: Record<string, Answer> = Object.fromEntries(
      lanes.map((lane) => [
        lane.id,
        models.has(lane.modelId)
          ? { ...emptyAnswer(), snapshot: snapshotOf(lane, profiles, models) }
          : { ...emptyAnswer(), phase: 'error' as const, error: `Model not found: ${lane.modelId}` },
      ]),
    );

    setChat((c) => ({ ...c, turns: [...c.turns, { prompt, mode, answers }] }));
    setInput('');
    recallIdx.current = null;
    props.onPromptSent(prompt);
    setFollow(true); // sending is a deliberate action: show the new round

    await track((signal) => runRound(targets, mode, signal, updaterFor(turnIndex)));
  }

  /** Patches answers of one turn; ignores updates after the chat was reset. */
  const updaterFor =
    (turnIndex: number): UpdateAnswer =>
    (id, patch) =>
      setChat((c) => {
        const turn = c.turns[turnIndex];
        if (!turn) return c; // chat was reset
        const turns = [...c.turns];
        turns[turnIndex] = { ...turn, answers: { ...turn.answers, [id]: applyPatch(turn.answers[id] ?? emptyAnswer(), patch) } };
        return { ...c, turns };
      });

  /** Run something with the app's busy flag and a Stop-able abort controller. */
  async function track(fn: (signal: AbortSignal) => Promise<void>) {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setBusy(true);
    try {
      await fn(ctrl.signal);
    } finally {
      abortRef.current = null;
      setRunning(false);
      setBusy(false);
      onRunFinished();
    }
  }

  /**
   * Re-run one lane for the latest turn with the same history. `doubleTokens`
   * (Continue) doubles the cut-off answer's max tokens for this answer only; the
   * lane's draft settings are left alone.
   */
  async function rerun(laneId: string, doubleTokens: boolean) {
    const turnIndex = chat.turns.length - 1;
    const turn = chat.turns[turnIndex];
    const lane = chat.lanes.find((l) => l.id === laneId);
    if (busy || !turn || !lane || !models.has(lane.modelId)) return;
    const prev = turn.answers[laneId];
    const settings: ProfileSettings = doubleTokens
      ? { ...lane.settings, maxTokens: (prev?.stats?.maxTokens ?? prev?.snapshot?.settings.maxTokens ?? lane.settings.maxTokens) * 2 }
      : { ...lane.settings };
    const target: Target = {
      key: laneId,
      modelId: lane.modelId,
      settings,
      messages: [...historyFor(lane, chat.turns.slice(0, turnIndex)), { role: 'user', content: turn.prompt }],
    };
    const snapshot: Snapshot = { ...snapshotOf(lane, profiles, models), settings: { ...settings } };
    updaterFor(turnIndex)(laneId, () => ({ ...emptyAnswer(), stats: undefined, error: undefined, restarting: false, snapshot }));

    await track(async (signal) => {
      if (mode === 'sequential') {
        await runOne(target, true, signal, updaterFor(turnIndex));
        return;
      }
      // Parallel: keep every lane's process (as in a normal round), then run this one alongside.
      const items = chat.lanes.filter((l) => models.has(l.modelId)).map((l) => (l.id === laneId ? { modelId: l.modelId, settings } : l));
      const combos = launchCombos(items);
      await api.unload({ except: combos }).catch(() => {});
      const hint =
        budgetOf(settings.thinking) === null
          ? (combos.find((c) => c.modelId === lane.modelId && c.ctxSize === settings.ctxSize)?.reasoningBudget ?? undefined)
          : undefined;
      await runOne(target, false, signal, updaterFor(turnIndex), hint);
    });
  }

  // Tab title shows the latest round's progress; a notification fires if it finished in the background.
  const lastAnswers = Object.values(chat.turns.at(-1)?.answers ?? {});
  useRunProgress(running, lastAnswers.filter(isFinished).length, lastAnswers.length, 'All columns answered');

  // ⌘/Ctrl+Enter sends from anywhere on the Compare tab.
  useShortcuts([{ keys: ['Enter'], mod: true, allowInInput: true, enabled: active, run: () => void send() }]);

  // Put the caret where recall wants it once the recalled text is rendered.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el || !pendingCaret.current) return;
    const pos = pendingCaret.current === 'start' ? 0 : el.value.length;
    el.setSelectionRange(pos, pos);
    pendingCaret.current = null;
  }, [input]);

  /** ↑ / ↓ through prompts sent this session. Returns true if the key was used. */
  function recall(e: ReactKeyboardEvent<HTMLTextAreaElement>): boolean {
    if (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || sentPrompts.length === 0) return false;
    const el = e.currentTarget;
    const caret = el.selectionStart;
    const collapsedCaret = caret === el.selectionEnd;
    // An unedited recalled prompt navigates from anywhere on its first / last line,
    // so a one-line prompt needs a single key press per step.
    const unedited = recallIdx.current !== null && el.value === sentPrompts[recallIdx.current];
    const atStart = el.value === '' || (collapsedCaret && (caret === 0 || (unedited && !el.value.slice(0, caret).includes('\n'))));
    const atEnd = el.value === '' || (collapsedCaret && (caret === el.value.length || (unedited && !el.value.slice(caret).includes('\n'))));
    if (e.key === 'ArrowUp') {
      if (!atStart) return false;
      const cur = recallIdx.current;
      if (cur === null) recallDraft.current = input;
      const next = cur === null ? sentPrompts.length - 1 : Math.max(0, cur - 1);
      recallIdx.current = next;
      pendingCaret.current = 'start';
      setInput(sentPrompts[next]);
      return true;
    }
    if (e.key === 'ArrowDown') {
      const cur = recallIdx.current;
      if (cur === null || !atEnd) return false;
      pendingCaret.current = 'end';
      if (cur >= sentPrompts.length - 1) {
        recallIdx.current = null;
        setInput(recallDraft.current);
      } else {
        recallIdx.current = cur + 1;
        setInput(sentPrompts[cur + 1]);
      }
      return true;
    }
    return false;
  }

  async function saveLane(lane: Lane) {
    const own = ownSavedTurns(lane, chat);
    const turns = [...(lane.seed?.turns ?? []), ...own];
    if (own.length === 0) return;
    const name = prompt('Save this column to History as:', defaultChatName(turns[0].prompt));
    if (name === null) return;
    try {
      const saved = await api.saveChat({
        name: name.trim() || defaultChatName(turns[0].prompt),
        forkedFrom: lane.seed ? { id: lane.seed.chatId, name: lane.seed.name } : undefined,
        turns,
      });
      setFlash(`Saved “${saved.name}” to History.`);
      onSaved();
    } catch (err) {
      setFlash(`Could not save: ${err instanceof Error ? err.message : err}`);
    }
  }

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 4000);
    return () => clearTimeout(t);
  }, [flash]);

  const order = chat.lanes.map((l) => l.id);
  const labels = chat.lanes.map((lane, i) => {
    const m = models.get(lane.modelId);
    const canSave = ownSavedTurns(lane, chat).length > 0;
    const isMax = maximized === lane.id;
    return {
      key: lane.id,
      badge: LETTERS[i],
      title: laneLabel(lane, profiles, models),
      subtitle: m ? [m.quant, fmtBytes(m.sizeBytes)].filter(Boolean).join(' · ') : 'model not found',
      selected: lane.id === selectedLaneId,
      onClick: () => onSelectLane(lane.id),
      collapsed: collapsed.has(lane.id),
      collapsedHint: maximized ? 'another column is maximized' : 'hidden, still answering',
      onExpand: () => expand(lane.id),
      actions: (
        <div className="row lane-controls">
          <button
            className={`ghost small icon-btn lane-maximize ${isMax ? 'active' : ''}`}
            disabled={chat.lanes.length < 2}
            title={isMax ? 'Restore all columns' : 'Maximize this column'}
            aria-pressed={isMax}
            onClick={() => setMaximizedId(isMax ? null : lane.id)}
          >
            {isMax ? '⤡' : '⤢'}
          </button>
          <button
            className="ghost small icon-btn lane-hide"
            disabled={visibleIds.length < 2}
            title="Hide this column (it still answers; click its strip to show it)"
            onClick={() => hide(lane.id)}
          >
            –
          </button>
          <button
            className="ghost small icon-btn"
            disabled={busy || !canSave}
            title={canSave ? 'Save this column’s chat to History' : lane.seed ? 'Nothing new to save yet' : 'Nothing to save yet'}
            onClick={() => void saveLane(lane)}
          >
            💾
          </button>
        </div>
      ),
    };
  });

  /** Hover actions (and the diff view) for one lane's answer in turn `i`. */
  const extrasFor = (i: number, laneId: string): AnswerExtras => {
    const turn = chat.turns[i];
    const latest = i === chat.turns.length - 1;
    const lane = chat.lanes.find((l) => l.id === laneId);
    const canRun = latest && !!lane && models.has(lane.modelId) && !!turn.answers[laneId];
    let diff: AnswerExtras['diff'];
    if (diffOn && diffPair!.includes(laneId)) {
      const otherId = diffPair![0] === laneId ? diffPair![1] : diffPair![0];
      const mine = turn.answers[laneId];
      const other = turn.answers[otherId];
      if (isFinished(mine) && isFinished(other) && other!.content) {
        diff = { other: other!.content, side: diffPair![0] === laneId ? 'old' : 'new', otherLabel: `column ${letterOf(otherId)}` };
      }
    }
    return {
      showActions: true,
      onRetry: canRun ? () => void rerun(laneId, false) : undefined,
      onContinue: canRun ? () => void rerun(laneId, true) : undefined,
      actionsDisabled: busy,
      diff,
    };
  };
  const anySeed = chat.lanes.some((l) => l.seed);

  return (
    <div className="view compare">
      <div className="toolbar">
        <span className="muted small">
          {chat.lanes.length > 0
            ? `${chat.lanes.length} column${chat.lanes.length === 1 ? '' : 's'} · ${mode} · each keeps its own chat history`
            : 'No columns'}
        </span>
        <div className="spacer" />
        {chat.lanes.length >= 2 && (
          <label
            className="check inline small diff-toggle"
            title={
              visibleIds.length < 2
                ? 'Needs two visible columns'
                : 'Highlight word-level differences between two columns (plain text instead of Markdown)'
            }
          >
            <input type="checkbox" checked={diffOn} disabled={visibleIds.length < 2} onChange={(e) => setShowDiff(e.target.checked)} />
            <span>Show differences</span>
          </label>
        )}
        {diffOn && visibleIds.length > 2 && (
          <span className="diff-picker small">
            Diff
            <select className="diff-pick-a" value={diffPair![0]} onChange={(e) => setDiffPick([e.target.value, diffPair![1]])}>
              {visibleIds.map((id) => (
                <option key={id} value={id} disabled={id === diffPair![1]}>
                  {letterOf(id)}
                </option>
              ))}
            </select>
            vs
            <select className="diff-pick-b" value={diffPair![1]} onChange={(e) => setDiffPick([diffPair![0], e.target.value])}>
              {visibleIds.map((id) => (
                <option key={id} value={id} disabled={id === diffPair![0]}>
                  {letterOf(id)}
                </option>
              ))}
            </select>
          </span>
        )}
        <ExportMenu
          filename="comparison"
          disabled={chat.turns.length === 0 || busy}
          disabledReason={busy ? 'Wait for the answers to finish' : 'Nothing to export yet'}
          build={() => ({
            title: 'Model comparison',
            columns: chat.lanes.map((lane, i) => ({
              key: lane.id,
              title: `${LETTERS[i]} · ${laneLabel(lane, profiles, models)}`,
              modelId: lane.modelId,
              settings: lane.settings,
            })),
            models,
            sections: chat.turns.map((t, i) => ({ heading: `Turn ${i + 1}`, prompt: t.prompt, answers: t.answers })),
          })}
        />
        <button className="small" onClick={onNewChat} disabled={busy || (chat.turns.length === 0 && !anySeed)}>
          New chat
        </button>
      </div>
      {notice && (
        <div className="notice small">
          <span>{notice}</span>
          <button className="ghost small" onClick={onDismissNotice} title="Dismiss">
            ✕
          </button>
        </div>
      )}
      {flash && <div className="notice small">{flash}</div>}

      {chat.lanes.length === 0 ? (
        <div className="empty-state">
          <h3>No models yet</h3>
          <p className="muted">Add .gguf files to your models folder and press Rescan, then add columns to compare them side by side.</p>
        </div>
      ) : (
        <>
          <ColumnHeaders labels={labels} onReorder={moveLane} />
          <div className="scroll-wrap">
            <div className="scroll" ref={scrollRef} tabIndex={-1}>
              {anySeed && (
                <section className="round seed-row">
                  <div className="grid" style={{ gridTemplateColumns: gridTracks(order.map((id) => collapsed.has(id))) }}>
                    {chat.lanes.map((lane) =>
                      collapsed.has(lane.id) ? (
                        <div
                          key={lane.id}
                          className="cell lane-strip-cell"
                          title="Collapsed column: click to show it"
                          onClick={() => expand(lane.id)}
                        />
                      ) : (
                        <div key={lane.id} className="cell">
                          {lane.seed && (
                            <details className="seed-block">
                              <summary>
                                From saved chat “{lane.seed.name}” ({lane.seed.turns.length} turn{lane.seed.turns.length === 1 ? '' : 's'})
                              </summary>
                              {lane.seed.turns.map((t, i) => (
                                <div key={i} className="seed-turn">
                                  <ChangeMarker prev={lane.seed!.turns[i - 1]?.snapshot} next={t.snapshot} />
                                  <div className="prompt">
                                    <div className="prompt-text">{t.prompt}</div>
                                  </div>
                                  <AnswerCell
                                    answer={savedAnswer(t)}
                                    mode={t.mode ?? 'sequential'}
                                    advanced={advanced}
                                    hideIdentity={false}
                                    hideThinking={hideThinking}
                                    bests={{}}
                                  />
                                </div>
                              ))}
                            </details>
                          )}
                        </div>
                      ),
                    )}
                  </div>
                </section>
              )}
              {chat.turns.length === 0 && (
                <div className="empty-state">
                  <p className="muted">
                    {chat.lanes.length === 1
                      ? 'One column. Add another below to compare, or just chat.'
                      : 'Send a prompt to start. Each column keeps its own conversation history, so follow-ups work.'}
                  </p>
                </div>
              )}
              {chat.turns.map((turn, i) => (
                <RoundView
                  key={i}
                  prompt={turn.prompt}
                  order={order}
                  answers={turn.answers}
                  mode={turn.mode}
                  advanced={advanced}
                  hideIdentity={false}
                  hideThinking={hideThinking}
                  renderAbove={(laneId) => {
                    const lane = chat.lanes.find((l) => l.id === laneId);
                    const snap = turn.answers[laneId]?.snapshot;
                    return lane && snap ? <ChangeMarker prev={previousSnapshot(lane, chat, i)} next={snap} /> : null;
                  }}
                  extras={(laneId) => extrasFor(i, laneId)}
                  collapsed={collapsed}
                  onExpand={expand}
                  promptActions={<AddToSuite prompt={turn.prompt} onAdded={props.onSuitesChanged} />}
                />
              ))}
            </div>
            {showJump && (
              <button className="jump" onClick={jumpToLatest}>
                ↓ Jump to latest
              </button>
            )}
          </div>
        </>
      )}

      <div className="composer-area">
        <div className="composer">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            placeholder={
              chat.lanes.length
                ? 'Send a prompt to every column…  (Enter to send, Shift+Enter for a new line, ↑ for earlier prompts)'
                : 'Add a column first'
            }
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && recall(e)) {
                e.preventDefault();
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            disabled={chat.lanes.length === 0}
          />
          {busy && running ? (
            <button className="danger" onClick={() => abortRef.current?.abort()}>
              Stop
            </button>
          ) : (
            <button className="primary" onClick={() => void send()} disabled={busy || !input.trim() || chat.lanes.length === 0}>
              Send
            </button>
          )}
        </div>
        <LaneChips
          lanes={chat.lanes}
          profiles={profiles}
          models={modelList}
          modelMap={models}
          selectedLaneId={selectedLaneId}
          onSelect={onSelectLane}
          onSwitch={props.onSwitchLane}
          onAdd={props.onAddLane}
          onRemove={props.onRemoveLane}
          disabled={busy}
        />
      </div>
    </div>
  );
}
