import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { DownloadInfo } from './types';

/**
 * Model downloads, polled every second while one is running. `onFinished` runs
 * when a download completes, so the model list can be rescanned.
 */
export function useDownloads(onFinished: () => void) {
  const [downloads, setDownloads] = useState<DownloadInfo[]>([]);
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;
  const seenDone = useRef<Set<string> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const list = await api.downloads();
      // The first fetch only records what was already done before this page loaded.
      const first = seenDone.current === null;
      const seen = (seenDone.current ??= new Set());
      let newlyDone = false;
      for (const d of list) {
        if (d.state === 'done' && !seen.has(d.id)) {
          seen.add(d.id);
          if (!first) newlyDone = true;
        }
      }
      setDownloads(list);
      if (newlyDone) finishedRef.current();
    } catch {
      // server unreachable: keep the last known list
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const active = downloads.some((d) => d.state === 'downloading');
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), 1000);
    return () => clearInterval(timer);
  }, [active, refresh]);

  const start = async (repo: string, file: string) => {
    const d = await api.startDownload(repo, file);
    setDownloads((list) => [...list.filter((x) => x.id !== d.id), d]);
    return d;
  };

  /** Cancel a running download, or clear a finished one from the list. */
  const cancel = async (id: string) => {
    await api.cancelDownload(id).catch(() => {});
    await refresh();
  };

  return { downloads, start, cancel, refresh };
}
