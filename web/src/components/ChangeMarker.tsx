import { diffSnapshots } from '../lanes';
import type { Snapshot } from '../types';

/**
 * A thin ⚙ hairline shown above an answer whose profile, model or settings
 * differ from the lane's previous answer. Hover lists what changed.
 */
export function ChangeMarker({ prev, next }: { prev: Snapshot | undefined; next: Snapshot | undefined }) {
  if (!prev || !next) return null;
  const changes = diffSnapshots(prev, next);
  if (changes.length === 0) return null;
  return (
    <div className="change-marker" tabIndex={0} aria-label={`Settings changed: ${changes.map((c) => c.field).join(', ')}`}>
      <span className="change-line" />
      <span className="change-icon">⚙</span>
      <span className="change-line" />
      <div className="change-pop" role="tooltip">
        {changes.map((c) => (
          <div key={c.field} className="change-row">
            <span className="change-field">{c.field}</span>
            <span className="change-before">{c.before}</span>
            <span className="muted">→</span>
            <span className="change-after">{c.after}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
