import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { AddModelDialog } from './components/AddModelDialog';
import { CompareView } from './components/CompareView';
import { HistoryView } from './components/HistoryView';
import { ModelLibrary } from './components/ModelLibrary';
import { ProfilesView } from './components/ProfilesView';
import { RunPanel, SettingsPanel } from './components/SettingsPanel';
import { ShortcutsOverlay } from './components/ShortcutsOverlay';
import { SuitesView, type Contestant } from './components/SuitesView';
import { UsagePill, UsageWidget, useUsage } from './components/UsageWidget';
import { DEFAULT_SETTINGS, laneFor, modelName, newId, pickSettings, settingsEqual, snapshotOf } from './lanes';
import { combosBytes, effectiveMode, launchCombos } from './runner';
import { DEFAULT_PROFILE_ID, type ChatState, type Lane, type ModelInfo, type Prefs, type Profile, type ProfileSettings, type SavedChat, type SystemInfo } from './types';
import { useDownloads } from './useDownloads';
import { useShortcuts } from './useShortcuts';
import { fmtBytes, LETTERS, useStored } from './util';

type Tab = 'compare' | 'suites' | 'profiles' | 'history';
const TABS: { id: Tab; label: string }[] = [
  { id: 'compare', label: 'Compare' },
  { id: 'suites', label: 'Test suites' },
  { id: 'profiles', label: 'Profiles' },
  { id: 'history', label: 'History' },
];

const LANES_KEY = 'arena.lanes.v1';
/** Settings from before profiles existed (global settings + run prefs). */
const LEGACY_SETTINGS_KEY = 'arena.settings.v2';
const LEGACY_SELECTED_KEY = 'arena.selected';

function readStorage(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

const legacySettings = () => readStorage(LEGACY_SETTINGS_KEY) as (Partial<ProfileSettings & Prefs> & object) | null;

/** Lanes remembered from the last visit, or columns built from the old model selection. */
function initialLanes(): Lane[] {
  const stored = readStorage(LANES_KEY);
  if (Array.isArray(stored)) {
    return stored
      .filter((l) => l && typeof l.id === 'string' && typeof l.modelId === 'string')
      .map((l) => ({ id: l.id, profileId: typeof l.profileId === 'string' ? l.profileId : DEFAULT_PROFILE_ID, modelId: l.modelId, settings: pickSettings(l.settings) }));
  }
  const selected = readStorage(LEGACY_SELECTED_KEY);
  if (Array.isArray(selected)) {
    const settings = pickSettings(legacySettings());
    return selected
      .filter((id): id is string => typeof id === 'string')
      .map((modelId) => ({ id: newId(), profileId: DEFAULT_PROFILE_ID, modelId, settings: { ...settings } }));
  }
  return [];
}

export default function App() {
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profilesLoaded, setProfilesLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [prefs, setPrefs] = useStored<Prefs>('arena.prefs', {
    runMode: legacySettings()?.runMode ?? 'auto',
    hideThinking: legacySettings()?.hideThinking ?? false,
  });
  const [advanced, setAdvanced] = useStored('arena.advancedStats', false);
  const [linkAll, setLinkAll] = useStored('arena.linkAll', false);
  const [tab, setTab] = useState<Tab>('compare');
  const [chat, setChat] = useState<ChatState>(() => ({ lanes: initialLanes(), turns: [] }));
  const [selectedLaneId, setSelectedLaneId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [suitesVersion, setSuitesVersion] = useState(0);
  /** Prompts sent in Compare this session (memory only), for ↑ / ↓ recall. */
  const [sentPrompts, setSentPrompts] = useState<string[]>([]);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showAddModel, setShowAddModel] = useState(false);
  const [usageCollapsed, setUsageCollapsed] = useStored('arena.usageCollapsed', false);
  /** The running Compare round or suite run (only one runs at a time). */
  const abortRef = useRef<AbortController | null>(null);

  useShortcuts([
    {
      keys: ['Escape'],
      allowInInput: true,
      run: () => {
        if (showShortcuts) setShowShortcuts(false);
        else abortRef.current?.abort();
      },
    },
    { keys: ['/'], mod: true, allowInInput: true, run: () => setAdvanced((a) => !a) },
    { keys: ['?'], run: () => setShowShortcuts((v) => !v) },
  ]);

  const modelMap = useMemo(() => new Map(models.map((m) => [m.id, m])), [models]);
  const defaultProfile = profiles.find((p) => p.id === DEFAULT_PROFILE_ID);
  const runnable = chat.lanes.filter((l) => modelMap.has(l.modelId));
  const combos = useMemo(() => launchCombos(runnable), [chat.lanes, modelMap]);
  const mode = effectiveMode(prefs.runMode, combosBytes(combos, modelMap), system?.budgetBytes);

  const selectedLane = chat.lanes.find((l) => l.id === selectedLaneId) ?? chat.lanes[0];
  const selectedIndex = selectedLane ? chat.lanes.indexOf(selectedLane) : -1;
  const selectedProfile = selectedLane ? profiles.find((p) => p.id === selectedLane.profileId) ?? defaultProfile : undefined;
  const isModified = (lane: Lane) => {
    const p = profiles.find((x) => x.id === lane.profileId) ?? defaultProfile;
    return !!p && !settingsEqual(lane.settings, p.settings);
  };

  const usedBy = useMemo(() => {
    const map = new Map<string, string[]>();
    chat.lanes.forEach((l, i) => map.set(l.modelId, [...(map.get(l.modelId) ?? []), LETTERS[i]]));
    return map;
  }, [chat.lanes]);

  const contestants: Contestant[] = useMemo(
    () => runnable.map((lane) => ({ id: lane.id, snapshot: snapshotOf(lane, profiles, modelMap) })),
    [chat.lanes, profiles, modelMap],
  );

  // ------------------------------------------------------------ loading

  const refreshModels = useCallback(async () => {
    try {
      setModels(await api.models());
      setModelsLoaded(true);
      setLoadError(null);
    } catch (err) {
      setLoadError(`Cannot reach the API server: ${err instanceof Error ? err.message : err}`);
    }
  }, []);

  const loadProfiles = useCallback(async () => {
    try {
      let list = await api.profiles();
      // First run with profiles: carry the old global settings over into Default.
      const def = list.find((p) => p.id === DEFAULT_PROFILE_ID);
      const legacy = legacySettings();
      if (def && !def.updatedAt && legacy) {
        const saved = await api.saveProfile({ id: DEFAULT_PROFILE_ID, name: 'Default', modelId: null, settings: pickSettings(legacy) });
        list = list.map((p) => (p.id === DEFAULT_PROFILE_ID ? saved : p));
      }
      setProfiles(list);
      setProfilesLoaded(true);
    } catch (err) {
      setLoadError(`Cannot load profiles: ${err instanceof Error ? err.message : err}`);
    }
  }, []);

  const { downloads, start: startDownload, cancel: cancelDownload } = useDownloads(() => void refreshModels());
  const { usage, refresh: refreshUsage } = useUsage(usageCollapsed);

  useEffect(() => {
    api.system().then(setSystem, (err) => setLoadError(`Cannot reach the API server: ${err.message}`));
    void refreshModels();
    void loadProfiles();
  }, [refreshModels, loadProfiles]);

  // Remember the columns (not the chat) across visits.
  useEffect(() => {
    try {
      localStorage.setItem(LANES_KEY, JSON.stringify(chat.lanes.map(({ id, profileId, modelId, settings }) => ({ id, profileId, modelId, settings }))));
    } catch {
      // storage full or unavailable
    }
  }, [chat.lanes]);

  // Keep lanes valid: drop ones whose model file is gone, re-home deleted profiles, and start with one column.
  useEffect(() => {
    if (!modelsLoaded || !profilesLoaded || models.length === 0 || busy) return;
    setChat((c) => {
      let lanes = c.lanes
        .filter((l) => modelMap.has(l.modelId))
        .map((l) => (profiles.some((p) => p.id === l.profileId) ? l : { ...l, profileId: DEFAULT_PROFILE_ID }));
      if (lanes.length === 0) lanes = [laneFor(defaultProfile ?? { id: DEFAULT_PROFILE_ID, name: 'Default', modelId: null, settings: DEFAULT_SETTINGS }, models[0].id)];
      const same = lanes.length === c.lanes.length && lanes.every((l, i) => l === c.lanes[i]);
      return same ? c : { ...c, lanes };
    });
  }, [modelsLoaded, profilesLoaded, modelMap, profiles]);

  // ------------------------------------------------------------ lanes

  const updateLanes = (fn: (lanes: Lane[]) => Lane[]) => setChat((c) => ({ ...c, lanes: fn(c.lanes) }));

  const switchLane = (laneId: string, profileId: string, modelId: string) => {
    const profile = profiles.find((p) => p.id === profileId);
    if (!profile) return;
    setSelectedLaneId(laneId);
    updateLanes((lanes) =>
      lanes.map((l) => {
        if (l.id !== laneId) return l;
        // Same profile, new model (Default): keep the lane's draft settings.
        if (l.profileId === profileId) return { ...l, modelId: profile.modelId ?? modelId };
        return { ...l, profileId, modelId: profile.modelId ?? modelId, settings: { ...profile.settings } };
      }),
    );
  };

  const addLane = (profile?: Profile) => {
    const p = profile ?? defaultProfile;
    if (!p || models.length === 0 || chat.lanes.length >= LETTERS.length) return;
    const lane = laneFor(p, models[0].id);
    updateLanes((lanes) => [...lanes, lane]);
    setSelectedLaneId(lane.id);
  };

  const removeLane = (laneId: string) => {
    const idx = chat.lanes.findIndex((l) => l.id === laneId);
    const hasAnswers = chat.turns.some((t) => t.answers[laneId]?.content.trim());
    if (hasAnswers && !confirm(`Remove column ${LETTERS[idx]}? Its answers in this chat will be discarded.`)) return;
    setChat((c) => ({
      lanes: c.lanes.filter((l) => l.id !== laneId),
      turns: c.turns.map((t) => {
        const { [laneId]: _gone, ...answers } = t.answers;
        return { ...t, answers };
      }),
    }));
    if (selectedLaneId === laneId) setSelectedLaneId(null);
  };

  const editLane = (settings: ProfileSettings) => {
    if (!selectedLane) return;
    if (linkAll) {
      const changed = (Object.keys(settings) as (keyof ProfileSettings)[]).filter((k) => settings[k] !== selectedLane.settings[k]);
      updateLanes((lanes) =>
        lanes.map((l) => {
          const next = { ...l.settings };
          for (const k of changed) (next as Record<string, unknown>)[k] = settings[k];
          return { ...l, settings: next };
        }),
      );
    } else {
      updateLanes((lanes) => lanes.map((l) => (l.id === selectedLane.id ? { ...l, settings } : l)));
    }
  };

  const revertLane = () => {
    const revert = (l: Lane) => {
      const p = profiles.find((x) => x.id === l.profileId) ?? defaultProfile;
      return p ? { ...l, settings: { ...p.settings } } : l;
    };
    updateLanes((lanes) => lanes.map((l) => (linkAll || l.id === selectedLane?.id ? revert(l) : l)));
  };

  // ------------------------------------------------------------ profiles

  /** Save a profile, then bring lanes using it up to date (lanes with unsaved drafts keep them). */
  const upsertProfile = async (input: Partial<Profile> & { name: string; modelId: string | null; settings: ProfileSettings }) => {
    const before = input.id ? profiles.find((p) => p.id === input.id) : undefined;
    const saved = await api.saveProfile(input);
    setProfiles((list) => (list.some((p) => p.id === saved.id) ? list.map((p) => (p.id === saved.id ? saved : p)) : [...list, saved]));
    if (before) {
      updateLanes((lanes) =>
        lanes.map((l) => {
          if (l.profileId !== saved.id) return l;
          const settings = settingsEqual(l.settings, before.settings) ? { ...saved.settings } : l.settings;
          return { ...l, modelId: saved.modelId ?? l.modelId, settings };
        }),
      );
    }
    return saved;
  };

  const deleteProfile = async (p: Profile) => {
    await api.deleteProfile(p.id);
    setProfiles((list) => list.filter((x) => x.id !== p.id));
    updateLanes((lanes) => lanes.map((l) => (l.profileId === p.id ? { ...l, profileId: DEFAULT_PROFILE_ID } : l)));
  };

  const saveLaneToProfile = async () => {
    if (!selectedLane || !selectedProfile) return;
    try {
      await upsertProfile({ ...selectedProfile, settings: { ...selectedLane.settings } });
    } catch (err) {
      alert(`Could not save the profile: ${err instanceof Error ? err.message : err}`);
    }
  };

  const saveLaneAsNew = async () => {
    if (!selectedLane) return;
    const name = prompt('Name for the new profile:', `${modelName(modelMap, selectedLane.modelId)} custom`);
    if (name === null || !name.trim()) return;
    try {
      const saved = await upsertProfile({ name: name.trim(), modelId: selectedLane.modelId, settings: { ...selectedLane.settings } });
      updateLanes((lanes) => lanes.map((l) => (l.id === selectedLane.id ? { ...l, profileId: saved.id } : l)));
    } catch (err) {
      alert(`Could not save the profile: ${err instanceof Error ? err.message : err}`);
    }
  };

  const applyProfile = (p: Profile) => {
    addLane(p);
    setTab('compare');
  };

  // ------------------------------------------------------------ history

  const continueChat = (saved: SavedChat) => {
    if (busy) return;
    if (chat.turns.length > 0 && !confirm('Continue replaces the current Compare chat; its unsaved answers will be lost. Continue?')) return;
    const last = saved.turns.at(-1)?.snapshot;
    const profile = last ? profiles.find((p) => p.id === last.profileId) : undefined;
    const modelId = profile?.modelId ?? last?.modelId;
    let lane: Lane;
    if (last && profile && modelId && modelMap.has(modelId)) {
      lane = { id: newId(), profileId: profile.id, modelId, settings: { ...last.settings } };
      setNotice(null);
    } else {
      if (!defaultProfile || models.length === 0) return;
      lane = laneFor(defaultProfile, models[0].id);
      setNotice(
        `“${saved.name}” used ${last ? `${last.profileName} · ${last.modelName}` : 'a profile'}, which no longer exists. Continuing with ${defaultProfile.name} · ${models[0].name}.`,
      );
    }
    lane.seed = { chatId: saved.id, name: saved.name, turns: saved.turns };
    setChat({ lanes: [lane], turns: [] });
    setSelectedLaneId(lane.id);
    setTab('compare');
  };

  // ------------------------------------------------------------ misc

  const unloadAll = async () => {
    await api.unload({ except: [] }).catch(() => {});
    await refreshModels();
    void refreshUsage();
  };
  const unloadOne = async (id: string) => {
    await api.unload({ ids: [id] }).catch(() => {});
    await refreshModels();
    void refreshUsage();
  };
  const unloadInstance = async (key: string) => {
    await api.unload({ keys: [key] }).catch(() => {});
    await Promise.all([refreshModels(), refreshUsage()]);
  };
  /** Delete a model's file(s). Lanes using it are dropped by the lane check once the list refreshes. */
  const deleteModel = async (m: ModelInfo) => {
    await api.deleteModel(m.id);
    await refreshModels();
    void refreshUsage();
  };

  return (
    <div className={`app ${usageCollapsed ? '' : 'usage-open'}`}>
      <header className="topbar">
        <div className="brand">
          <span className="logo">⚖︎</span> Local Model Arena
        </div>
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'tab active' : 'tab'} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <label className="check inline advanced-toggle">
          <input type="checkbox" checked={advanced} onChange={(e) => setAdvanced(e.target.checked)} />
          <span>Advanced stats</span>
        </label>
        <button className="ghost small icon-btn shortcuts-btn" title="Keyboard shortcuts (?)" onClick={() => setShowShortcuts(true)}>
          ?
        </button>
        {usageCollapsed && <UsagePill usage={usage} onExpand={() => setUsageCollapsed(false)} />}
      </header>
      {showShortcuts && <ShortcutsOverlay onClose={() => setShowShortcuts(false)} />}
      {showAddModel && (
        <AddModelDialog
          ctxSize={selectedLane?.settings.ctxSize ?? system?.ctxSize ?? 8192}
          downloads={downloads}
          onStart={startDownload}
          onCancel={cancelDownload}
          onClose={() => setShowAddModel(false)}
        />
      )}
      {!usageCollapsed && (
        <UsageWidget usage={usage} onCollapse={() => setUsageCollapsed(true)} onUnload={(inst) => unloadInstance(inst.key)} />
      )}

      <aside className="sidebar">
        {loadError && <pre className="error">{loadError}</pre>}
        {system && !system.llama.found && (
          <div className="error">
            <strong>llama-server not found.</strong> Install llama.cpp (<code>brew install llama.cpp</code>) or set{' '}
            <code>LLAMA_SERVER_BIN</code> in <code>.env</code>.
          </div>
        )}
        <SettingsPanel
          lane={selectedLane}
          laneIndex={selectedIndex}
          profile={selectedProfile}
          modelName={selectedLane ? modelName(modelMap, selectedLane.modelId) : ''}
          modified={!!selectedLane && isModified(selectedLane)}
          linkAll={linkAll}
          laneCount={chat.lanes.length}
          onLinkAll={setLinkAll}
          onChange={editLane}
          onSave={() => void saveLaneToProfile()}
          onSaveAsNew={() => void saveLaneAsNew()}
          onRevert={revertLane}
          disabled={busy}
        />
        <RunPanel prefs={prefs} onChange={setPrefs} disabled={busy} />
        <ModelLibrary
          models={models}
          modelMap={modelMap}
          combos={combos}
          usedBy={usedBy}
          system={system}
          runMode={prefs.runMode}
          mode={mode}
          busy={busy}
          onRefresh={() => void refreshModels()}
          onUnload={(id) => void unloadOne(id)}
          onUnloadAll={() => void unloadAll()}
          onAdd={() => setShowAddModel(true)}
          onDelete={deleteModel}
          downloads={downloads}
          onCancelDownload={(id) => void cancelDownload(id)}
        />
        {system && (
          <div className="system muted small">
            {system.cpu ?? system.platform} · {fmtBytes(system.totalBytes)} RAM
            <br />
            llama.cpp {system.llama.version ?? '(unknown version)'}
          </div>
        )}
      </aside>

      <main className="main">
        <div hidden={tab !== 'compare'} className="tab-panel">
          <CompareView
            chat={chat}
            setChat={setChat}
            models={modelMap}
            modelList={models}
            profiles={profiles}
            mode={mode}
            advanced={advanced}
            hideThinking={prefs.hideThinking}
            busy={busy}
            setBusy={setBusy}
            abortRef={abortRef}
            active={tab === 'compare' && !showShortcuts}
            onRunFinished={() => void refreshModels()}
            onNewChat={() => {
              setChat((c) => ({ lanes: c.lanes.map(({ seed: _seed, ...l }) => l), turns: [] }));
              setNotice(null);
            }}
            selectedLaneId={selectedLane?.id ?? null}
            onSelectLane={setSelectedLaneId}
            onSwitchLane={switchLane}
            onAddLane={() => addLane()}
            onRemoveLane={removeLane}
            onSaved={() => setHistoryVersion((v) => v + 1)}
            notice={notice}
            onDismissNotice={() => setNotice(null)}
            sentPrompts={sentPrompts}
            onPromptSent={(p) => setSentPrompts((list) => (list.at(-1) === p ? list : [...list, p]))}
            onSuitesChanged={() => setSuitesVersion((v) => v + 1)}
          />
        </div>
        <div hidden={tab !== 'suites'} className="tab-panel">
          <SuitesView
            models={modelMap}
            contestants={contestants}
            mode={mode}
            hideThinking={prefs.hideThinking}
            advanced={advanced}
            busy={busy}
            setBusy={setBusy}
            abortRef={abortRef}
            active={tab === 'suites' && !showShortcuts}
            version={suitesVersion}
            onRunFinished={() => void refreshModels()}
          />
        </div>
        <div hidden={tab !== 'profiles'} className="tab-panel">
          <ProfilesView
            profiles={profiles}
            models={models}
            modelMap={modelMap}
            busy={busy}
            onSave={upsertProfile}
            onDelete={deleteProfile}
            onUse={applyProfile}
          />
        </div>
        <div hidden={tab !== 'history'} className="tab-panel">
          <HistoryView
            active={tab === 'history'}
            version={historyVersion}
            advanced={advanced}
            hideThinking={prefs.hideThinking}
            busy={busy}
            onContinue={continueChat}
          />
        </div>
      </main>
    </div>
  );
}
