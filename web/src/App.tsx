import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { CompareView } from './components/CompareView';
import { Leaderboard } from './components/Leaderboard';
import { ModelPicker } from './components/ModelPicker';
import { PresetsView } from './components/PresetsView';
import { SettingsPanel } from './components/SettingsPanel';
import { effectiveMode } from './runner';
import type { ChatState, ModelInfo, Settings, SystemInfo } from './types';
import { fmtBytes, shuffle, useStored } from './util';

const DEFAULT_SETTINGS: Settings = {
  systemPrompt: '',
  temperature: 0.7,
  topP: 0.95,
  maxTokens: 2048,
  runMode: 'auto',
  thinking: true,
  hideThinking: false,
};

type Tab = 'compare' | 'presets' | 'leaderboard';
const TABS: { id: Tab; label: string }[] = [
  { id: 'compare', label: 'Compare' },
  { id: 'presets', label: 'Presets' },
  { id: 'leaderboard', label: 'Leaderboard' },
];

const newChat = (ids: string[], blind: boolean): ChatState => ({
  order: blind ? shuffle(ids) : [...ids],
  blind,
  revealed: false,
  rounds: [],
});

export default function App() {
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useStored<string[]>('arena.selected', []);
  const [settings, setSettings] = useStored<Settings>('arena.settings', DEFAULT_SETTINGS);
  const [advanced, setAdvanced] = useStored('arena.advancedStats', false);
  const [blindPref, setBlindPref] = useStored('arena.blind', false);
  const [tab, setTab] = useState<Tab>('compare');
  const [chat, setChat] = useState<ChatState>(() => newChat(selected, blindPref && selected.length >= 2));
  const [busy, setBusy] = useState(false);

  const modelMap = useMemo(() => new Map(models.map((m) => [m.id, m])), [models]);
  const chosen = useMemo(() => selected.map((id) => modelMap.get(id)).filter((m): m is ModelInfo => !!m), [selected, modelMap]);
  const mode = effectiveMode(settings.runMode, chosen, system?.budgetBytes);

  const refreshModels = useCallback(async () => {
    try {
      setModels(await api.models());
      setLoadError(null);
    } catch (err) {
      setLoadError(`Cannot reach the API server: ${err instanceof Error ? err.message : err}`);
    }
  }, []);

  useEffect(() => {
    api.system().then(setSystem, (err) => setLoadError(`Cannot reach the API server: ${err.message}`));
    void refreshModels();
  }, [refreshModels]);

  // Drop remembered selections whose files are gone.
  useEffect(() => {
    if (models.length === 0) return;
    const valid = selected.filter((id) => modelMap.has(id));
    if (valid.length !== selected.length) {
      setSelected(valid);
      setChat(newChat(valid, chat.blind && valid.length >= 2));
    }
  }, [models]);

  const confirmReset = () => chat.rounds.length === 0 || confirm('This starts a new chat. Continue?');

  const changeSelection = (ids: string[]) => {
    if (!confirmReset()) return;
    setSelected(ids);
    setChat(newChat(ids, chat.blind && ids.length >= 2));
  };

  const toggleBlind = (blind: boolean) => {
    if (!confirmReset()) return;
    setBlindPref(blind);
    setChat(newChat(selected, blind));
  };

  const unloadAll = async () => {
    await api.unload({ except: [] }).catch(() => {});
    await refreshModels();
  };

  return (
    <div className="app">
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
      </header>

      <aside className="sidebar">
        {loadError && <pre className="error">{loadError}</pre>}
        {system && !system.llama.found && (
          <div className="error">
            <strong>llama-server not found.</strong> Install llama.cpp (<code>brew install llama.cpp</code>) or set{' '}
            <code>LLAMA_SERVER_BIN</code> in <code>.env</code>.
          </div>
        )}
        <ModelPicker
          models={models}
          selected={selected}
          onChange={changeSelection}
          system={system}
          runMode={settings.runMode}
          mode={mode}
          busy={busy}
          onRefresh={() => void refreshModels()}
          onUnloadAll={() => void unloadAll()}
        />
        <SettingsPanel
          settings={settings}
          onChange={setSettings}
          onReset={() => setSettings(DEFAULT_SETTINGS)}
          disabled={busy}
        />
        {system && (
          <div className="system muted small">
            {system.cpu ?? system.platform} · {fmtBytes(system.totalBytes)} RAM
            <br />
            llama.cpp {system.llama.version ?? '(unknown version)'} · ctx {system.ctxSize.toLocaleString()}
          </div>
        )}
      </aside>

      <main className="main">
        <div hidden={tab !== 'compare'} className="tab-panel">
          <CompareView
            chat={chat}
            setChat={setChat}
            models={modelMap}
            settings={settings}
            mode={mode}
            advanced={advanced}
            busy={busy}
            setBusy={setBusy}
            onRunFinished={() => void refreshModels()}
            onNewChat={() => setChat(newChat(selected, chat.blind))}
            onToggleBlind={toggleBlind}
          />
        </div>
        <div hidden={tab !== 'presets'} className="tab-panel">
          <PresetsView
            models={modelMap}
            selected={selected}
            settings={settings}
            mode={mode}
            advanced={advanced}
            busy={busy}
            setBusy={setBusy}
            onRunFinished={() => void refreshModels()}
          />
        </div>
        <div hidden={tab !== 'leaderboard'} className="tab-panel">
          <Leaderboard active={tab === 'leaderboard'} />
        </div>
      </main>
    </div>
  );
}
