import { SHORTCUT_HELP } from '../useShortcuts';

/** Cheat sheet of every keyboard shortcut. Esc or a click outside closes it. */
export function ShortcutsOverlay({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-backdrop shortcut-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal shortcut-sheet" role="dialog" aria-label="Keyboard shortcuts">
        <div className="panel-head">
          <h3>Keyboard shortcuts</h3>
          <button className="ghost small shortcut-close" onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        </div>
        {SHORTCUT_HELP.map((g) => (
          <section key={g.group} className="shortcut-group">
            <h2>{g.group}</h2>
            <dl>
              {g.items.map((it) => (
                <div key={it.label} className="shortcut-row">
                  <dt>
                    {it.keys.map((combo, i) => (
                      <span key={i} className="shortcut-keys">
                        {i > 0 && <span className="muted"> / </span>}
                        {combo.map((k, j) => (
                          <span key={k}>
                            {j > 0 && <span className="muted">+</span>}
                            <kbd>{k}</kbd>
                          </span>
                        ))}
                      </span>
                    ))}
                  </dt>
                  <dd>{it.label}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <p className="muted small">Single-key shortcuts are ignored while you type in a text field.</p>
      </div>
    </div>
  );
}
