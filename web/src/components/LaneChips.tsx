import { modelName } from '../lanes';
import { DEFAULT_PROFILE_ID, type Lane, type ModelInfo, type Profile } from '../types';
import { LETTERS } from '../util';

interface Props {
  lanes: Lane[];
  profiles: Profile[];
  models: ModelInfo[];
  modelMap: Map<string, ModelInfo>;
  selectedLaneId: string | null;
  onSelect: (laneId: string) => void;
  /** Switch a lane to a profile (and, for Default, a model). */
  onSwitch: (laneId: string, profileId: string, modelId: string) => void;
  onAdd: () => void;
  onRemove: (laneId: string) => void;
  disabled: boolean;
}

const valueOf = (lane: Lane, profiles: Profile[]) =>
  lane.profileId !== DEFAULT_PROFILE_ID && profiles.some((p) => p.id === lane.profileId) ? `p:${lane.profileId}` : `d:${lane.modelId}`;

/** One chip per Compare column, under the composer: pick its profile, select it, or remove it. */
export function LaneChips({ lanes, profiles, models, modelMap, selectedLaneId, onSelect, onSwitch, onAdd, onRemove, disabled }: Props) {
  const named = profiles.filter((p) => p.id !== DEFAULT_PROFILE_ID && p.modelId);
  const defaultName = profiles.find((p) => p.id === DEFAULT_PROFILE_ID)?.name ?? 'Default';

  return (
    <div className="lane-chips">
      {lanes.map((lane, i) => {
        const value = valueOf(lane, profiles);
        const laneModelMissing = !modelMap.has(lane.modelId);
        return (
          <div
            key={lane.id}
            className={`lane-chip ${lane.id === selectedLaneId ? 'selected' : ''}`}
            onClick={() => onSelect(lane.id)}
            title="Click to edit this column's settings in the sidebar"
          >
            <span className="lane-letter">{LETTERS[i]}</span>
            <select
              value={value}
              disabled={disabled}
              onClick={(e) => e.stopPropagation()}
              onFocus={() => onSelect(lane.id)}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('p:')) {
                  const p = named.find((x) => x.id === v.slice(2));
                  if (p?.modelId) onSwitch(lane.id, p.id, p.modelId);
                } else {
                  onSwitch(lane.id, DEFAULT_PROFILE_ID, v.slice(2));
                }
              }}
            >
              {named.length > 0 && (
                <optgroup label="Profiles">
                  {named.map((p) => (
                    <option key={p.id} value={`p:${p.id}`} disabled={!modelMap.has(p.modelId!)}>
                      {p.name} · {modelName(modelMap, p.modelId!)}
                      {modelMap.has(p.modelId!) ? '' : ' (missing)'}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label={`${defaultName} (pick a model)`}>
                {models.map((m) => (
                  <option key={m.id} value={`d:${m.id}`}>
                    {defaultName} · {m.name}
                  </option>
                ))}
                {laneModelMissing && value.startsWith('d:') && (
                  <option value={value} disabled>
                    {defaultName} · {modelName(modelMap, lane.modelId)} (missing)
                  </option>
                )}
              </optgroup>
            </select>
            {lanes.length > 1 && (
              <button
                className="chip-remove"
                title="Remove this column"
                disabled={disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(lane.id);
                }}
              >
                ✕
              </button>
            )}
          </div>
        );
      })}
      <button className="ghost small add-lane" onClick={onAdd} disabled={disabled || models.length === 0 || lanes.length >= 26}>
        + Add column
      </button>
    </div>
  );
}
