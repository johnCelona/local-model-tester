import { DEFAULT_PROFILE_ID, type Lane, type ModelInfo, type Profile, type ProfileSettings, type Snapshot, type Thinking } from './types';

export const DEFAULT_SETTINGS: ProfileSettings = {
  systemPrompt: '',
  temperature: 0.7,
  topP: 0.95,
  maxTokens: 2048,
  ctxSize: 8192,
  thinking: 1024,
};

export const newId = () => Math.random().toString(36).slice(2, 10);

/** Only the profile fields (drops app-level prefs from older saved settings objects). */
export function pickSettings(raw: Partial<ProfileSettings> | null | undefined): ProfileSettings {
  const s = { ...DEFAULT_SETTINGS, ...(raw ?? {}) };
  return {
    systemPrompt: s.systemPrompt,
    temperature: s.temperature,
    topP: s.topP,
    maxTokens: s.maxTokens,
    ctxSize: s.ctxSize,
    thinking: s.thinking,
  };
}

const KEYS: (keyof ProfileSettings)[] = ['systemPrompt', 'temperature', 'topP', 'maxTokens', 'ctxSize', 'thinking'];

export const settingsEqual = (a: ProfileSettings, b: ProfileSettings) => KEYS.every((k) => a[k] === b[k]);

export const modelName = (models: Map<string, ModelInfo>, id: string) => models.get(id)?.name ?? id.split('/').pop() ?? id;

export const profileOf = (profiles: Profile[], id: string) => profiles.find((p) => p.id === id);

export function laneLabel(lane: Lane, profiles: Profile[], models: Map<string, ModelInfo>): string {
  return `${profileOf(profiles, lane.profileId)?.name ?? 'Default'} · ${modelName(models, lane.modelId)}`;
}

export function snapshotOf(lane: Lane, profiles: Profile[], models: Map<string, ModelInfo>): Snapshot {
  return {
    profileId: lane.profileId,
    profileName: profileOf(profiles, lane.profileId)?.name ?? 'Default',
    modelId: lane.modelId,
    modelName: modelName(models, lane.modelId),
    settings: { ...lane.settings },
  };
}

/** A lane that runs `profile` (Default needs a model). */
export function laneFor(profile: Profile, modelId: string, id = newId()): Lane {
  return { id, profileId: profile.id, modelId: profile.modelId ?? modelId, settings: { ...profile.settings } };
}

export const isDefault = (p: Profile | undefined) => !p || p.id === DEFAULT_PROFILE_ID;

export const fmtThinking = (t: Thinking) => (t === 'off' ? 'off' : t === 'unlimited' ? 'unlimited' : `${t.toLocaleString()} tokens`);

const short = (text: string) => {
  const t = text.trim().replace(/\s+/g, ' ');
  if (!t) return '(none)';
  return t.length > 40 ? `“${t.slice(0, 40)}…”` : `“${t}”`;
};

export interface Change {
  field: string;
  before: string;
  after: string;
}

/** Human-readable differences between two snapshots (profile, model and every setting). */
export function diffSnapshots(prev: Snapshot, next: Snapshot): Change[] {
  const out: Change[] = [];
  const add = (field: string, a: string, b: string) => {
    if (a !== b) out.push({ field, before: a, after: b });
  };
  if (prev.profileId !== next.profileId || prev.profileName !== next.profileName) add('Profile', prev.profileName, next.profileName);
  if (prev.modelId !== next.modelId) add('Model', prev.modelName, next.modelName);
  const a = prev.settings;
  const b = next.settings;
  if (a.systemPrompt !== b.systemPrompt) out.push({ field: 'System prompt', before: short(a.systemPrompt), after: short(b.systemPrompt) });
  add('Temperature', a.temperature.toFixed(2), b.temperature.toFixed(2));
  add('Top P', a.topP.toFixed(2), b.topP.toFixed(2));
  add('Max tokens', a.maxTokens.toLocaleString(), b.maxTokens.toLocaleString());
  add('Context', a.ctxSize.toLocaleString(), b.ctxSize.toLocaleString());
  add('Thinking', fmtThinking(a.thinking), fmtThinking(b.thinking));
  return out;
}

/** First prompt, trimmed to a short default name. */
export const defaultChatName = (prompt: string) => {
  const t = prompt.trim().replace(/\s+/g, ' ');
  return t.length > 50 ? `${t.slice(0, 50)}…` : t || 'Untitled chat';
};
