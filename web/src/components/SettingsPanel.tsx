import { isDefault } from '../lanes';
import type { Lane, Prefs, Profile, ProfileSettings, RunMode } from '../types';
import { LETTERS } from '../util';
import { SettingsFields } from './SettingsFields';

interface Props {
  lane: Lane | undefined;
  laneIndex: number;
  profile: Profile | undefined;
  modelName: string;
  modified: boolean;
  linkAll: boolean;
  laneCount: number;
  onLinkAll: (on: boolean) => void;
  onChange: (s: ProfileSettings) => void;
  onSave: () => void;
  onSaveAsNew: () => void;
  onRevert: () => void;
  disabled: boolean;
}

/** Sidebar editor for the selected lane's draft settings. */
export function SettingsPanel(props: Props) {
  const { lane, laneIndex, profile, modelName, modified, linkAll, laneCount, onLinkAll, onChange, onSave, onSaveAsNew, onRevert, disabled } =
    props;

  if (!lane) {
    return (
      <section className="panel">
        <h2>Settings</h2>
        <p className="muted small">Add a column in Compare to edit its settings.</p>
      </section>
    );
  }

  const profileName = profile?.name ?? 'Default';
  return (
    <section className="panel lane-editor">
      <div className="panel-head">
        <h2>Settings</h2>
        {laneCount > 1 && (
          <label className="check inline small" title="Apply every change to all columns at once">
            <input type="checkbox" checked={linkAll} onChange={(e) => onLinkAll(e.target.checked)} />
            <span>Link all columns</span>
          </label>
        )}
      </div>
      <div className="editing-line">
        <span className="lane-letter">{LETTERS[laneIndex]}</span>
        <span className="editing-name" title={`${profileName} · ${modelName}`}>
          Editing: {profileName} · {modelName}
        </span>
        {modified && <span className="modified-dot" title="Unsaved changes to this profile" />}
      </div>
      {linkAll && laneCount > 1 && <p className="muted small">Changes apply to all {laneCount} columns.</p>}

      <SettingsFields key={lane.id} settings={lane.settings} onChange={onChange} disabled={disabled} />

      <div className="editor-actions">
        <button className="small primary" onClick={onSave} disabled={disabled || !modified}>
          {isDefault(profile) ? 'Update Default' : 'Save to profile'}
        </button>
        <button className="small" onClick={onSaveAsNew} disabled={disabled}>
          Save as new profile…
        </button>
        <button className="small ghost" onClick={onRevert} disabled={disabled || !modified} title="Go back to the profile's saved settings">
          ↺ Revert
        </button>
      </div>
    </section>
  );
}

const MODES: { value: RunMode; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'Parallel if every column fits in memory, otherwise sequential' },
  { value: 'parallel', label: 'Parallel', hint: 'All columns loaded and answering at once (they share the GPU)' },
  { value: 'sequential', label: 'Sequential', hint: 'One column at a time; best for clean speed numbers' },
];

/** App-level run preferences (not part of any profile). */
export function RunPanel({ prefs, onChange, disabled }: { prefs: Prefs; onChange: (p: Prefs) => void; disabled: boolean }) {
  return (
    <section className="panel">
      <h2>Run</h2>
      <div className="field">
        <span>Run mode</span>
        <div className="segmented">
          {MODES.map((m) => (
            <button
              key={m.value}
              className={prefs.runMode === m.value ? 'active' : ''}
              onClick={() => onChange({ ...prefs, runMode: m.value })}
              title={m.hint}
              disabled={disabled}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <label className="check">
        <input type="checkbox" checked={prefs.hideThinking} onChange={(e) => onChange({ ...prefs, hideThinking: e.target.checked })} />
        <span>Hide thinking text</span>
      </label>
    </section>
  );
}
