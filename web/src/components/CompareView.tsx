import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { api } from '../api';
import { defaultChatName, laneLabel, snapshotOf } from '../lanes';
import { applyPatch, emptyAnswer, historyFor, runRound, type Target, type UpdateAnswer } from '../runner';
import type { Answer, ChatState, ConcreteMode, Lane, ModelInfo, Profile, SavedTurn, Snapshot } from '../types';
import { fmtBytes, LETTERS } from '../util';
import { AnswerCell } from './AnswerCell';
import { ChangeMarker } from './ChangeMarker';
import { ExportMenu } from './ExportMenu';
import { LaneChips } from './LaneChips';
import { ColumnHeaders, RoundView } from './RoundView';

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
  const { selectedLaneId, onSelectLane, onSaved, notice, onDismissNotice } = props;
  const [input, setInput] = useState('');
  const [flash, setFlash] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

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
    setFollow(true); // sending is a deliberate action: show the new round

    const update: UpdateAnswer = (id, patch) =>
      setChat((c) => {
        const turn = c.turns[turnIndex];
        if (!turn) return c; // chat was reset
        const turns = [...c.turns];
        turns[turnIndex] = { ...turn, answers: { ...turn.answers, [id]: applyPatch(turn.answers[id] ?? emptyAnswer(), patch) } };
        return { ...c, turns };
      });

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    try {
      await runRound(targets, mode, ctrl.signal, update);
    } finally {
      abortRef.current = null;
      setBusy(false);
      onRunFinished();
    }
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
    return {
      key: lane.id,
      badge: LETTERS[i],
      title: laneLabel(lane, profiles, models),
      subtitle: m ? [m.quant, fmtBytes(m.sizeBytes)].filter(Boolean).join(' · ') : 'model not found',
      selected: lane.id === selectedLaneId,
      onClick: () => onSelectLane(lane.id),
      actions: (
        <button
          className="ghost small icon-btn"
          disabled={busy || !canSave}
          title={canSave ? 'Save this column’s chat to History' : lane.seed ? 'Nothing new to save yet' : 'Nothing to save yet'}
          onClick={() => void saveLane(lane)}
        >
          💾
        </button>
      ),
    };
  });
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
          <ColumnHeaders labels={labels} />
          <div className="scroll-wrap">
            <div className="scroll" ref={scrollRef} tabIndex={-1}>
              {anySeed && (
                <section className="round seed-row">
                  <div className="grid" style={{ ['--cols' as string]: order.length }}>
                    {chat.lanes.map((lane) => (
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
                    ))}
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
            rows={2}
            value={input}
            placeholder={chat.lanes.length ? 'Send a prompt to every column…  (Enter to send, Shift+Enter for a new line)' : 'Add a column first'}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            disabled={chat.lanes.length === 0}
          />
          {busy && abortRef.current ? (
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
