import type { ChatMessage, DownloadInfo, HfInspect, ModelInfo, Profile, ProfileSettings, SavedChat, SavedChatSummary, SavedTurn, Stats, Suite, SuiteResult, SystemInfo, UsageInfo } from './types';

/** An instance to keep when unloading. `reasoningBudget: null` matches any budget. */
export interface KeepSpec {
  modelId: string;
  ctxSize: number;
  reasoningBudget: number | null;
}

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
  unload: (body: { ids?: string[]; except?: KeepSpec[]; keys?: string[] }) => json<unknown>('/api/unload', send('POST', body)),
  deleteModel: (id: string) => json<{ ok: boolean; removed: number }>(`/api/models?id=${encodeURIComponent(id)}`, send('DELETE')),
  usage: () => json<UsageInfo>('/api/usage'),
  inspectHf: (repo: string, file: string | null, ctx: number) =>
    json<HfInspect>(`/api/hf/inspect?${new URLSearchParams({ repo, ctx: String(ctx), ...(file ? { file } : {}) })}`),
  downloads: () => json<DownloadInfo[]>('/api/downloads'),
  startDownload: (repo: string, file: string) => json<DownloadInfo>('/api/downloads', send('POST', { repo, file })),
  cancelDownload: (id: string) => json<unknown>(`/api/downloads/${encodeURIComponent(id)}`, send('DELETE')),
  profiles: () => json<Profile[]>('/api/profiles'),
  saveProfile: (p: Partial<Profile> & { name: string; settings: ProfileSettings }) => json<Profile>('/api/profiles', send('POST', p)),
  deleteProfile: (id: string) => json<unknown>(`/api/profiles/${encodeURIComponent(id)}`, send('DELETE')),
  chats: () => json<SavedChatSummary[]>('/api/chats'),
  chat: (id: string) => json<SavedChat>(`/api/chats/${encodeURIComponent(id)}`),
  saveChat: (c: { name: string; forkedFrom?: { id: string; name: string }; turns: SavedTurn[] }) => json<SavedChat>('/api/chats', send('POST', c)),
  renameChat: (id: string, name: string) => json<SavedChat>(`/api/chats/${encodeURIComponent(id)}`, send('PATCH', { name })),
  deleteChat: (id: string) => json<unknown>(`/api/chats/${encodeURIComponent(id)}`, send('DELETE')),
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
  body: { modelId: string; messages: ChatMessage[]; settings: ProfileSettings; exclusive: boolean; launchBudget?: number },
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
