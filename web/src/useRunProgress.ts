import { useEffect, useRef } from 'react';

const TITLE = 'Local Model Arena';
const NOTIFY_AFTER_MS = 20_000;

/**
 * While a run is going, show "(done/total) Local Model Arena" as the tab title.
 * When a run that took more than 20s ends while the tab is in the background,
 * show a browser notification with `message` (if permission was granted).
 */
export function useRunProgress(running: boolean, done: number, total: number, message: string) {
  const messageRef = useRef(message);
  messageRef.current = message;

  useEffect(() => {
    if (running) document.title = `(${done}/${total}) ${TITLE}`;
  }, [running, done, total]);

  useEffect(() => {
    if (!running) return;
    const startedAt = Date.now();
    return () => {
      document.title = TITLE;
      if (Date.now() - startedAt < NOTIFY_AFTER_MS || !document.hidden) return;
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      try {
        new Notification(messageRef.current, { body: TITLE, tag: 'arena-run' });
      } catch {
        // some browsers only allow notifications from a service worker
      }
    };
  }, [running]);
}

/** Ask for notification permission once, the first time it could be useful. */
export function requestNotificationPermission() {
  if (typeof Notification === 'undefined' || Notification.permission !== 'default') return;
  void Notification.requestPermission().catch(() => {});
}
