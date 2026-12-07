import { useState } from 'react';
import type { ProfileSettings, Thinking } from '../types';

interface Props {
  settings: ProfileSettings;
  onChange: (s: ProfileSettings) => void;
  disabled?: boolean;
}

const MAX_TOKEN_OPTIONS = [1024, 2048, 4096, 8192, 16384];
const CTX_OPTIONS = [4096, 8192, 16384, 32768];
const THINKING_OPTIONS: { value: Thinking; label: string }[] = [
  { value: 'off', label: 'Off (answer directly)' },
  { value: 512, label: 'Up to 512 tokens' },
  { value: 1024, label: 'Up to 1,024 tokens' },
  { value: 2048, label: 'Up to 2,048 tokens' },
  { value: 4096, label: 'Up to 4,096 tokens' },
  { value: 'unlimited', label: 'Unlimited' },
];

const k = (n: number) => `${n / 1024}k`;

/** The generation settings of a profile or lane: system prompt, sampling and limits. */
export function SettingsFields({ settings: s, onChange, disabled }: Props) {
  const set = <K extends keyof ProfileSettings>(key: K, value: ProfileSettings[K]) => onChange({ ...s, [key]: value });
  const [customMaxChosen, setCustomMax] = useState(false);
  const customMax = customMaxChosen || !MAX_TOKEN_OPTIONS.includes(s.maxTokens);
  const ctxOptions = CTX_OPTIONS.includes(s.ctxSize) ? CTX_OPTIONS : [...CTX_OPTIONS, s.ctxSize].sort((a, b) => a - b);
  const thinkingOptions = THINKING_OPTIONS.some((o) => o.value === s.thinking)
    ? THINKING_OPTIONS
    : [...THINKING_OPTIONS, { value: s.thinking, label: `Up to ${String(s.thinking)} tokens` }];

  const effectiveMax = Math.min(s.maxTokens, s.ctxSize);
  const budget = typeof s.thinking === 'number' ? s.thinking : null;

  return (
    <>
      <label className="field">
        <span>System prompt</span>
        <textarea
          rows={3}
          value={s.systemPrompt}
          placeholder="e.g. You are a concise, helpful assistant."
          onChange={(e) => set('systemPrompt', e.target.value)}
          disabled={disabled}
        />
      </label>

      <label className="field">
        <span>
          Temperature <output>{s.temperature.toFixed(2)}</output>
        </span>
        <input
          type="range"
          min={0}
          max={2}
          step={0.05}
          value={s.temperature}
          onChange={(e) => set('temperature', Number(e.target.value))}
          disabled={disabled}
        />
      </label>

      <label className="field">
        <span>
          Top P <output>{s.topP.toFixed(2)}</output>
        </span>
        <input
          type="range"
          min={0.05}
          max={1}
          step={0.05}
          value={s.topP}
          onChange={(e) => set('topP', Number(e.target.value))}
          disabled={disabled}
        />
      </label>

      <h3 className="subhead">Limits</h3>

      <label className="field">
        <span>Max tokens per answer</span>
        <select
          value={customMax ? 'custom' : String(s.maxTokens)}
          onChange={(e) => {
            if (e.target.value === 'custom') return setCustomMax(true);
            setCustomMax(false);
            set('maxTokens', Number(e.target.value));
          }}
          disabled={disabled}
        >
          {MAX_TOKEN_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {n.toLocaleString()}
              {n === 2048 ? ' (default)' : ''}
            </option>
          ))}
          <option value="custom">Custom…</option>
        </select>
        {customMax && (
          <input
            type="number"
            min={16}
            max={131072}
            step={256}
            value={s.maxTokens}
            onChange={(e) => set('maxTokens', Math.max(16, Number(e.target.value) || 16))}
            disabled={disabled}
          />
        )}
        <span className="hint">Includes thinking tokens. An answer that reaches this limit is cut off.</span>
        {effectiveMax < s.maxTokens && (
          <span className="hint warn">Capped at {effectiveMax.toLocaleString()} by the context window below.</span>
        )}
      </label>

      <label className="field">
        <span>Context window</span>
        <select value={s.ctxSize} onChange={(e) => set('ctxSize', Number(e.target.value))} disabled={disabled}>
          {ctxOptions.map((n) => (
            <option key={n} value={n}>
              {k(n)} tokens{n === 8192 ? ' (default)' : ''}
            </option>
          ))}
        </select>
        <span className="hint">
          Working memory for the model: the whole chat + thinking + answer. Bigger uses more RAM. A new value starts a
          separate model process.
        </span>
      </label>

      <label className="field">
        <span>Thinking</span>
        <select
          value={String(s.thinking)}
          onChange={(e) => {
            const v = e.target.value;
            set('thinking', v === 'off' || v === 'unlimited' ? v : Number(v));
          }}
          disabled={disabled}
        >
          {thinkingOptions.map((o) => (
            <option key={String(o.value)} value={String(o.value)}>
              {o.label}
              {o.value === 1024 ? ' (default)' : ''}
            </option>
          ))}
        </select>
        <span className="hint">
          For reasoning models. A cap stops a model that is going in circles and makes it answer. A new cap starts a
          separate model process.
        </span>
        {budget !== null && budget >= effectiveMax && (
          <span className="hint warn">The thinking cap is at or above max tokens, so there may be no room left for the answer.</span>
        )}
      </label>
    </>
  );
}
