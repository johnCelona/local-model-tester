import type { ChatMessage, ModelInfo, Settings, Stats, Suite, SuiteResult, SystemInfo } from './types';

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      message = (await res.json()).error ?? message;
    } catch {
      // not JSON
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const api = {
  system: () => json<SystemInfo>('/api/system'),
  models: () => json<ModelInfo[]>('/api/models'),
  unload: (body: { ids?: string[]; except?: string[] }) => json<unknown>('/api/unload', send('POST', body)),
  suites: () => json<Suite[]>('/api/suites'),
  saveSuite: (suite: Partial<Suite> & { name: string; prompts: string[] }) => json<Suite>('/api/suites', send('POST', suite)),
  deleteSuite: (id: string) => json<unknown>(`/api/suites/${encodeURIComponent(id)}`, send('DELETE')),
  resetSuites: () => json<Suite[]>('/api/suites/reset', send('POST')),
  results: (suiteId?: string) => json<SuiteResult[]>(`/api/results${suiteId ? `?suiteId=${encodeURIComponent(suiteId)}` : ''}`),
  saveResult: (result: Omit<SuiteResult, 'id' | 'createdAt'>) => json<SuiteResult>('/api/results', send('POST', result)),
  clearResults: (suiteId: string) => json<unknown>(`/api/results?suiteId=${encodeURIComponent(suiteId)}`, send('DELETE')),
};

export interface StreamHandlers {
  onStatus?: (status: { state: 'loading' | 'ready' | 'generating'; restart?: boolean; cold?: boolean; loadMs?: number }) => void;
  onToken?: (text: string) => void;
  onReasoning?: (text: string) => void;
  onStats?: (stats: Stats) => void;
}

/** POST /api/chat and dispatch the server-sent events. Rejects on an `error` event. */
export async function streamChat(
  body: { modelId: string; messages: ChatMessage[]; settings: Partial<Settings>; exclusive: boolean },
  handlers: StreamHandlers,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/chat', { ...send('POST', body), signal });
  if (!res.ok || !res.body) {
    let message = `${res.status} ${res.statusText}`;
    try {
      message = (await res.json()).error ?? message;
    } catch {
      // not JSON
    }
    throw new Error(message);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let streamError: string | null = null;

  const dispatch = (block: string) => {
    let event = 'message';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!data) return;
    const payload = JSON.parse(data);
    switch (event) {
      case 'status':
        handlers.onStatus?.(payload);
        break;
      case 'token':
        handlers.onToken?.(payload.text);
        break;
      case 'reasoning':
        handlers.onReasoning?.(payload.text);
        break;
      case 'stats':
        handlers.onStats?.(payload);
        break;
      case 'error':
        streamError = payload.message;
        break;
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep: number;
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      dispatch(buffer.slice(0, sep));
      buffer = buffer.slice(sep + 2);
    }
  }
  if (buffer.trim()) dispatch(buffer);
  if (streamError) throw new Error(streamError);
}
