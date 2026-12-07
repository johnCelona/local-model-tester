import { useEffect, useState } from 'react';
import { api } from '../api';
import type { LeaderboardRow, Vote } from '../types';

export function Leaderboard({ active }: { active: boolean }) {
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [votes, setVotes] = useState<Vote[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const [r, v] = await Promise.all([api.leaderboard(), api.votes()]);
      setRows(r);
      setVotes(v.slice(-15).reverse());
      setError(null);
    } catch (err) {
      setError(String(err));
    }
  };

  useEffect(() => {
    if (active) void load();
  }, [active]);

  async function reset() {
    if (!confirm('Delete all saved votes?')) return;
    await api.clearVotes();
    await load();
  }

  return (
    <div className="view leaderboard">
      <div className="toolbar">
        <h2>Leaderboard</h2>
        <span className="muted small">From your blind-mode votes</span>
        <div className="spacer" />
        <button className="ghost small" onClick={() => void reset()} disabled={rows.length === 0}>
          Reset votes
        </button>
      </div>
      {error && <pre className="error">{error}</pre>}
      <div className="scroll">
        {rows.length === 0 ? (
          <div className="empty-state">
            <h3>No votes yet</h3>
            <p className="muted">Turn on Blind mode in the Compare tab, send a prompt, and vote for the best answer.</p>
          </div>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Model</th>
                  <th>Win rate</th>
                  <th>Wins</th>
                  <th>Ties</th>
                  <th>Losses</th>
                  <th>Battles</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id}>
                    <td>{i + 1}</td>
                    <td title={r.id}>{r.name}</td>
                    <td>
                      <div className="winrate">
                        <div className="winrate-bar" style={{ width: `${r.winRate * 100}%` }} />
                        <span>{Math.round(r.winRate * 100)}%</span>
                      </div>
                    </td>
                    <td>{r.wins}</td>
                    <td>{r.ties}</td>
                    <td>{r.losses}</td>
                    <td>{r.appearances}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <h3 className="section-title">Recent votes</h3>
            <ul className="vote-list">
              {votes.map((v) => {
                const winner = v.contestants.find((c) => c.id === v.winnerId);
                return (
                  <li key={v.id}>
                    <span className="muted small">{new Date(v.createdAt).toLocaleString()}</span>
                    <span className="vote-prompt">{v.prompt}</span>
                    <span className="small">
                      <strong>{winner ? winner.name : 'Tie'}</strong>
                      <span className="muted">
                        {winner ? ' beat ' : ' between '}
                        {v.contestants
                          .filter((c) => c.id !== v.winnerId)
                          .map((c) => c.name)
                          .join(', ')}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
