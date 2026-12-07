import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { api } from '../api';
import { applyPatch, emptyAnswer, historyFor, runRound, type UpdateAnswer } from '../runner';
import type { ChatState, ConcreteMode, ModelInfo, Settings } from '../types';
import { fmtBytes, isFinished, LETTERS } from '../util';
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
  onToggleBlind: (blind: boolean) => void;
}

export function CompareView(props: Props) {
  const { chat, setChat, models, settings, mode, advanced, busy, setBusy, onRunFinished, onNewChat, onToggleBlind } = props;
  const [input, setInput] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const hidden = chat.blind && !chat.revealed;
  const nameOf = (id: string) => models.get(id)?.name ?? id;
  const labels = chat.order.map((id, i) => {
    const m = models.get(id);
    return {
      key: id,
      title: hidden ? `Model ${LETTERS[i]}` : chat.blind ? `${LETTERS[i]} · ${nameOf(id)}` : nameOf(id),
      subtitle: hidden || !m ? undefined : [m.quant, fmtBytes(m.sizeBytes)].filter(Boolean).join(' · '),
    };
  });

  // Follow the stream unless the user has scrolled up to read.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    };
    el.addEventListener('scroll', onScroll);
    return () => el.removeEventListener('scroll', onScroll);
  }, []);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [chat.rounds]);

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
    stickToBottom.current = true;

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

  async function vote(winnerId: string | null) {
    const last = chat.rounds.length - 1;
    const round = chat.rounds[last];
    try {
      await api.vote({
        prompt: round.prompt,
        contestants: chat.order.map((id) => ({ id, name: nameOf(id) })),
        winnerId,
      });
    } catch (err) {
      alert(`Could not save the vote: ${err instanceof Error ? err.message : err}`);
      return;
    }
    setChat((c) => {
      const rounds = [...c.rounds];
      rounds[last] = { ...rounds[last], vote: { winnerId } };
      return { ...c, revealed: true, rounds };
    });
  }

  const lastIndex = chat.rounds.length - 1;

  return (
    <div className="view compare">
      <div className="toolbar">
        <label className="check inline" title={chat.order.length < 2 ? 'Select at least two models' : 'Hide model names until you vote'}>
          <input
            type="checkbox"
            checked={chat.blind}
            disabled={busy || chat.order.length < 2}
            onChange={(e) => onToggleBlind(e.target.checked)}
          />
          <span>Blind mode</span>
        </label>
        <div className="spacer" />
        <ExportMenu
          filename="comparison"
          disabled={chat.rounds.length === 0 || hidden || busy}
          disabledReason={hidden ? 'Vote or reveal first' : 'Nothing to export yet'}
          build={() => ({
            title: 'Model comparison',
            settings,
            modelIds: chat.order,
            models,
            sections: chat.rounds.map((r, i) => ({
              heading: `Turn ${i + 1}`,
              prompt: r.prompt,
              answers: r.answers,
              note: r.vote ? `Blind vote winner: ${r.vote.winnerId ? nameOf(r.vote.winnerId) : 'tie'}` : undefined,
            })),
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
          <div className="scroll" ref={scrollRef}>
            {chat.rounds.length === 0 && (
              <div className="empty-state">
                <p className="muted">
                  {chat.order.length === 1
                    ? 'One model selected. Add another to compare, or just chat.'
                    : chat.blind
                      ? 'Blind mode: columns are shuffled and names are hidden until you vote.'
                      : 'Send a prompt to start. Each model keeps its own conversation history.'}
                </p>
              </div>
            )}
            {chat.rounds.map((round, i) => {
              const allDone = chat.order.every((id) => isFinished(round.answers[id]));
              const showVote = hidden && i === lastIndex && allDone && chat.order.length >= 2;
              return (
                <RoundView
                  key={i}
                  prompt={round.prompt}
                  order={chat.order}
                  answers={round.answers}
                  mode={round.mode}
                  advanced={advanced}
                  hideIdentity={hidden}
                  hideThinking={settings.hideThinking}
                  footer={
                    showVote ? (
                      <div className="vote-bar">
                        <span>Which answer is best?</span>
                        {chat.order.map((id, idx) => (
                          <button key={id} onClick={() => vote(id)}>
                            Model {LETTERS[idx]}
                          </button>
                        ))}
                        <button className="ghost" onClick={() => vote(null)}>
                          Tie
                        </button>
                        <button className="ghost" onClick={() => setChat((c) => ({ ...c, revealed: true }))}>
                          Reveal without voting
                        </button>
                      </div>
                    ) : round.vote ? (
                      <div className="vote-result small">
                        You voted:{' '}
                        <strong>
                          {round.vote.winnerId
                            ? `${LETTERS[chat.order.indexOf(round.vote.winnerId)]} · ${nameOf(round.vote.winnerId)}`
                            : 'Tie'}
                        </strong>
                      </div>
                    ) : null
                  }
                />
              );
            })}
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
