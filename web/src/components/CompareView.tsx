import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { applyPatch, emptyAnswer, historyFor, runRound, type UpdateAnswer } from '../runner';
import type { ChatState, ConcreteMode, ModelInfo, Settings } from '../types';
import { fmtBytes } from '../util';
import { ExportMenu } from './ExportMenu';
import { ColumnHeaders, RoundView } from './RoundView';

interface Props {
  chat: ChatState;
  setChat: Dispatch<SetStateAction<ChatState>>;
  models: Map<string, ModelInfo>;
  settings: Settings;
  mode: ConcreteMode;
  advanced: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onRunFinished: () => void;
  onNewChat: () => void;
}

/** How close to the bottom (px) counts as "at the bottom" for re-enabling auto-follow. */
const BOTTOM_SLACK = 40;

export function CompareView(props: Props) {
  const { chat, setChat, models, settings, mode, advanced, busy, setBusy, onRunFinished, onNewChat } = props;
  const [input, setInput] = useState('');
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
  }, [chat.order.length > 0]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (follow.current) {
      el.scrollTop = el.scrollHeight;
      lastTop.current = el.scrollTop;
    } else if (busy) {
      setShowJump(true);
    }
  }, [chat.rounds, busy]);

  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    setFollow(true);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  async function send() {
    const prompt = input.trim();
    if (!prompt || busy || chat.order.length === 0) return;
    const roundIndex = chat.rounds.length;
    const targets = chat.order.map((id) => ({
      modelId: id,
      messages: [...historyFor(chat.rounds, id), { role: 'user' as const, content: prompt }],
    }));

    setChat((c) => ({
      ...c,
      rounds: [...c.rounds, { prompt, mode, answers: Object.fromEntries(c.order.map((id) => [id, emptyAnswer()])) }],
    }));
    setInput('');
    setFollow(true); // sending is a deliberate action: show the new round

    const update: UpdateAnswer = (id, patch) =>
      setChat((c) => {
        const round = c.rounds[roundIndex];
        if (!round) return c; // chat was reset
        const rounds = [...c.rounds];
        rounds[roundIndex] = { ...round, answers: { ...round.answers, [id]: applyPatch(round.answers[id] ?? emptyAnswer(), patch) } };
        return { ...c, rounds };
      });

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    try {
      await runRound(targets, settings, mode, ctrl.signal, update);
    } finally {
      abortRef.current = null;
      setBusy(false);
      onRunFinished();
    }
  }

  const nameOf = (id: string) => models.get(id)?.name ?? id;
  const labels = chat.order.map((id) => {
    const m = models.get(id);
    return {
      key: id,
      title: nameOf(id),
      subtitle: m ? [m.quant, fmtBytes(m.sizeBytes)].filter(Boolean).join(' · ') : undefined,
    };
  });

  return (
    <div className="view compare">
      <div className="toolbar">
        <span className="muted small">
          {chat.order.length > 0
            ? `${chat.order.length} model${chat.order.length === 1 ? '' : 's'} · ${mode} · each keeps its own chat history`
            : 'No models selected'}
        </span>
        <div className="spacer" />
        <ExportMenu
          filename="comparison"
          disabled={chat.rounds.length === 0 || busy}
          disabledReason={busy ? 'Wait for the answers to finish' : 'Nothing to export yet'}
          build={() => ({
            title: 'Model comparison',
            settings,
            modelIds: chat.order,
            models,
            sections: chat.rounds.map((r, i) => ({ heading: `Turn ${i + 1}`, prompt: r.prompt, answers: r.answers })),
          })}
        />
        <button className="small" onClick={onNewChat} disabled={busy || chat.rounds.length === 0}>
          New chat
        </button>
      </div>

      {chat.order.length === 0 ? (
        <div className="empty-state">
          <h3>Pick some models</h3>
          <p className="muted">Select two or more models on the left, then send a prompt to compare their answers side by side.</p>
        </div>
      ) : (
        <>
          <ColumnHeaders labels={labels} />
          <div className="scroll-wrap">
            <div className="scroll" ref={scrollRef} tabIndex={-1}>
              {chat.rounds.length === 0 && (
                <div className="empty-state">
                  <p className="muted">
                    {chat.order.length === 1
                      ? 'One model selected. Add another to compare, or just chat.'
                      : 'Send a prompt to start. Each model keeps its own conversation history, so follow-ups work.'}
                  </p>
                </div>
              )}
              {chat.rounds.map((round, i) => (
                <RoundView
                  key={i}
                  prompt={round.prompt}
                  order={chat.order}
                  answers={round.answers}
                  mode={round.mode}
                  advanced={advanced}
                  hideIdentity={false}
                  hideThinking={settings.hideThinking}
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

      <div className="composer">
        <textarea
          rows={2}
          value={input}
          placeholder={chat.order.length ? 'Send a prompt to every selected model…  (Enter to send, Shift+Enter for a new line)' : 'Select models first'}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          disabled={chat.order.length === 0}
        />
        {busy && abortRef.current ? (
          <button className="danger" onClick={() => abortRef.current?.abort()}>
            Stop
          </button>
        ) : (
          <button className="primary" onClick={() => void send()} disabled={busy || !input.trim() || chat.order.length === 0}>
            Send
          </button>
        )}
      </div>
    </div>
  );
}
