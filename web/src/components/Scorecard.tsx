import type { ModelSummary, SuiteRunItem } from '../suites';
import { fmtInt, fmtMs, fmtTps, LETTERS } from '../util';

interface Props {
  suiteName: string;
  modelIds: string[];
  nameOf: (id: string) => string;
  items: SuiteRunItem[];
  summary: ModelSummary[];
  judged: boolean;
}

export function Scorecard({ suiteName, modelIds, nameOf, items, summary, judged }: Props) {
  const topWins = Math.max(...summary.map((s) => s.wins));
  const fastest = Math.max(...summary.map((s) => s.avgGenTps ?? 0));
  const label = (id: string) => `${LETTERS[modelIds.indexOf(id)]} · ${nameOf(id)}`;

  return (
    <div className="scorecard">
      <h2 className="scorecard-title">Scorecard: {suiteName}</h2>
      <table className="table">
        <thead>
          <tr>
            <th>Model</th>
            {judged && <th>Wins</th>}
            {judged && <th>Ties</th>}
            <th>Avg speed</th>
            <th>Avg first token</th>
            <th>Tokens written</th>
            <th>Cut off</th>
          </tr>
        </thead>
        <tbody>
          {summary.map((s) => (
            <tr key={s.modelId} className={judged && topWins > 0 && s.wins === topWins ? 'winner' : ''}>
              <td>
                <strong>{label(s.modelId)}</strong>
                {judged && topWins > 0 && s.wins === topWins && <span className="badge">best</span>}
              </td>
              {judged && (
                <td>
                  {s.wins}/{items.length}
                </td>
              )}
              {judged && <td>{s.ties}</td>}
              <td className={s.avgGenTps === fastest ? 'good' : ''}>{fmtTps(s.avgGenTps)}</td>
              <td>{fmtMs(s.avgTtftMs)}</td>
              <td>{fmtInt(s.totalTokens)}</td>
              <td className={s.cutOff ? 'warn' : ''}>{s.cutOff ? `${s.cutOff} answer${s.cutOff > 1 ? 's' : ''}` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {judged && (
        <>
          <h3 className="section-title">Your picks</h3>
          <ol className="pick-list">
            {items.map((it, i) => (
              <li key={i}>
                <span className="pick-prompt">{it.prompt}</span>
                <strong>{it.pick === undefined ? '—' : it.pick === null ? 'Tie' : label(it.pick)}</strong>
              </li>
            ))}
          </ol>
        </>
      )}
      {!judged && <p className="muted small">This run wasn't judged, so only speed numbers are shown.</p>}
    </div>
  );
}
