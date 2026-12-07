import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, fmtThinking, modelName, settingsEqual } from '../lanes';
import { DEFAULT_PROFILE_ID, type ModelInfo, type Profile, type ProfileSettings } from '../types';
import { SettingsFields } from './SettingsFields';

interface Props {
  profiles: Profile[];
  models: ModelInfo[];
  modelMap: Map<string, ModelInfo>;
  busy: boolean;
  onSave: (p: Partial<Profile> & { name: string; modelId: string | null; settings: ProfileSettings }) => Promise<Profile>;
  onDelete: (p: Profile) => Promise<void>;
  onUse: (p: Profile) => void;
}

interface Draft {
  name: string;
  modelId: string | null;
  settings: ProfileSettings;
}

const draftOf = (p: Profile): Draft => ({ name: p.name, modelId: p.modelId, settings: { ...p.settings } });

export function ProfilesView({ profiles, models, modelMap, busy, onSave, onDelete, onUse }: Props) {
  const [selectedId, setSelectedId] = useState(DEFAULT_PROFILE_ID);
  const profile = profiles.find((p) => p.id === selectedId) ?? profiles[0];
  const [draft, setDraft] = useState<Draft | null>(profile ? draftOf(profile) : null);
  const [error, setError] = useState<string | null>(null);

  // Reset the editor when another profile is selected or the saved one changes.
  useEffect(() => {
    setDraft(profile ? draftOf(profile) : null);
  }, [profile?.id, profile?.updatedAt]);

  const isDefault = profile?.id === DEFAULT_PROFILE_ID;
  const dirty =
    !!profile && !!draft && (draft.name !== profile.name || draft.modelId !== profile.modelId || !settingsEqual(draft.settings, profile.settings));

  const select = (id: string) => {
    if (dirty && !confirm('Discard the unsaved changes to this profile?')) return;
    setSelectedId(id);
  };

  const run = async (fn: () => Promise<unknown>) => {
    try {
      setError(null);
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const create = () =>
    run(async () => {
      if (dirty && !confirm('Discard the unsaved changes to this profile?')) return;
      const def = profiles.find((p) => p.id === DEFAULT_PROFILE_ID);
      const saved = await onSave({ name: 'New profile', modelId: models[0]?.id ?? null, settings: { ...(def?.settings ?? DEFAULT_SETTINGS) } });
      setSelectedId(saved.id);
    });

  const duplicate = (p: Profile) =>
    run(async () => {
      const saved = await onSave({ name: `${p.name} copy`, modelId: p.modelId ?? models[0]?.id ?? null, settings: { ...p.settings } });
      setSelectedId(saved.id);
    });

  const remove = (p: Profile) =>
    run(async () => {
      if (!confirm(`Delete the profile "${p.name}"? Columns using it switch to Default.`)) return;
      await onDelete(p);
      setSelectedId(DEFAULT_PROFILE_ID);
    });

  const save = () =>
    run(async () => {
      if (!profile || !draft) return;
      if (!isDefault && !draft.modelId) throw new Error('Pick a model for this profile.');
      await onSave({ id: profile.id, ...draft });
    });

  return (
    <div className="view profiles">
      <div className="toolbar">
        <h2>Profiles</h2>
        <span className="muted small">A profile is a model plus its settings. Use one in a Compare column with the chips under the text box.</span>
        <div className="spacer" />
        <button className="small primary" onClick={() => void create()} disabled={busy || models.length === 0}>
          + New profile
        </button>
      </div>
      {error && <pre className="error">{error}</pre>}

      <div className="scroll">
        <div className="profiles-layout">
          <ul className="profile-list">
            {profiles.map((p) => (
              <li key={p.id}>
                <button className={`profile-item ${p.id === profile?.id ? 'selected' : ''}`} onClick={() => select(p.id)}>
                  <span className="suite-name">{p.name}</span>
                  <span className="muted small">
                    {p.modelId ? modelName(modelMap, p.modelId) : 'Model chosen per column'}
                    {p.modelId && !modelMap.has(p.modelId) && <span className="warn"> (missing)</span>}
                  </span>
                  <span className="muted small">
                    temp {p.settings.temperature.toFixed(2)} · ctx {p.settings.ctxSize / 1024}k · thinking {fmtThinking(p.settings.thinking)}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {profile && draft && (
            <section className="panel profile-editor">
              <div className="panel-head">
                <h3>
                  {profile.name}
                  {dirty && <span className="modified-dot" title="Unsaved changes" />}
                </h3>
                <div className="row gap-s">
                  <button className="ghost small" onClick={() => onUse(profile)} disabled={busy || models.length === 0} title="Add a Compare column with this profile">
                    Use in Compare
                  </button>
                  <button className="ghost small" onClick={() => void duplicate(profile)} disabled={busy}>
                    Duplicate
                  </button>
                  {!isDefault && (
                    <button className="ghost small" onClick={() => void remove(profile)} disabled={busy}>
                      Delete
                    </button>
                  )}
                </div>
              </div>

              <label className="field">
                <span>Name</span>
                <input
                  value={draft.name}
                  disabled={isDefault}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  title={isDefault ? 'The built-in Default profile cannot be renamed' : undefined}
                />
              </label>
              <label className="field">
                <span>Model</span>
                {isDefault ? (
                  <select disabled value="">
                    <option value="">Chosen per column</option>
                  </select>
                ) : (
                  <select value={draft.modelId ?? ''} onChange={(e) => setDraft({ ...draft, modelId: e.target.value || null })}>
                    {!draft.modelId && <option value="">Pick a model…</option>}
                    {draft.modelId && !modelMap.has(draft.modelId) && <option value={draft.modelId}>{modelName(modelMap, draft.modelId)} (missing)</option>}
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                        {m.quant ? ` · ${m.quant}` : ''}
                      </option>
                    ))}
                  </select>
                )}
                {isDefault && <span className="hint">Columns using Default pick their model with the chip under the text box.</span>}
              </label>

              <SettingsFields key={profile.id} settings={draft.settings} onChange={(settings) => setDraft({ ...draft, settings })} disabled={busy} />

              <div className="editor-actions">
                <button className="primary small" onClick={() => void save()} disabled={busy || !dirty}>
                  Save profile
                </button>
                <button className="ghost small" onClick={() => setDraft(draftOf(profile))} disabled={!dirty}>
                  ↺ Revert
                </button>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
