import { useEffect, useRef } from 'react';

export interface Shortcut {
  /** `KeyboardEvent.key` values (letters match either case). */
  keys: string[];
  /** Requires ⌘ (macOS) or Ctrl. Without it, the shortcut only fires with no ⌘/Ctrl/Alt held. */
  mod?: boolean;
  /** Also fire while focus is in an input, textarea or select. */
  allowInInput?: boolean;
  /** Skip the shortcut when false. */
  enabled?: boolean;
  run: (e: KeyboardEvent) => void;
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && !!target.closest('input, textarea, select, [contenteditable="true"]');

/** Shortcuts as shown in the cheat sheet, grouped by where they apply. */
/** `keys` lists alternatives; each alternative is a key combo. */
export const SHORTCUT_HELP: { group: string; items: { keys: string[][]; label: string }[] }[] = [
  {
    group: 'Anywhere',
    items: [
      { keys: [['Esc']], label: 'Stop the running Compare round or suite run' },
      { keys: [['⌘/Ctrl', '/']], label: 'Toggle Advanced stats' },
      { keys: [['?']], label: 'Show this cheat sheet' },
    ],
  },
  {
    group: 'Compare',
    items: [
      { keys: [['Enter']], label: 'Send (Shift+Enter for a new line)' },
      { keys: [['⌘/Ctrl', 'Enter']], label: 'Send' },
      { keys: [['↑'], ['↓']], label: 'Recall prompts sent this session (empty box, or caret at the start / end)' },
    ],
  },
  {
    group: 'Judging a suite run',
    items: [
      { keys: [['1–9']], label: 'Pick Model N as the best answer' },
      { keys: [['0']], label: 'Mark a tie' },
      { keys: [['J'], ['←']], label: 'Previous prompt' },
      { keys: [['K'], ['→']], label: 'Next prompt' },
    ],
  },
];

/**
 * Window-level keyboard shortcuts. Plain-key shortcuts are ignored while the user
 * types in a form field (unless `allowInInput`), and events a component already
 * handled (`defaultPrevented`) are skipped.
 */
export function useShortcuts(shortcuts: Shortcut[]) {
  const ref = useRef(shortcuts);
  ref.current = shortcuts;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const mod = e.metaKey || e.ctrlKey;
      const typing = isTyping(e.target);
      for (const s of ref.current) {
        if (s.enabled === false) continue;
        if (!!s.mod !== mod || (!s.mod && e.altKey)) continue;
        if (typing && !s.allowInInput) continue;
        const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        if (!s.keys.some((k) => (k.length === 1 ? k.toLowerCase() : k) === key)) continue;
        e.preventDefault();
        s.run(e);
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
