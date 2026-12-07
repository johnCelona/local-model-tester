import type { Request, Response } from 'express';
import { config } from './config.js';
import { ensureLoaded, loadState, type LaunchRequest } from './llama.js';
import { getModel } from './models.js';

interface ChatBody {
  modelId: string;
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  settings?: {
    systemPrompt?: string;
    temperature?: number;
    topP?: number;
    maxTokens?: number;
    /** Context window the model is started with. Changing it restarts the model. */
    ctxSize?: number;
    /**
     * 'off' asks the chat template to skip thinking (Qwen-style `enable_thinking`);
     * a number caps thinking tokens (llama-server --reasoning-budget); 'unlimited' = no cap.
     */
    thinking?: 'off' | 'unlimited' | number;
  };
  /** Unload every other model first (sequential run mode). */
  exclusive?: boolean;
  /**
   * With thinking off, any budget works; this says which one to use so the
   * request shares the process a sibling column is starting in parallel.
   */
  launchBudget?: number;
}

export interface ChatStats {
  cold: boolean;
  loadMs: number;
  ttftMs: number | null;
  totalMs: number;
  promptTokens: number | null;
  cachedTokens: number | null;
  completionTokens: number | null;
  promptTps: number | null;
  genTps: number | null;
  finishReason: string | null;
  maxTokens: number;
  reasoningBudget: number | null;
  nCtx: number | null;
  nCtxTrain: number | null;
  nParams: number | null;
  sizeBytes: number;
  quant: string | null;
  file: string;
}

const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));

/**
 * POST /api/chat: loads the model if needed, then streams the reply back as
 * server-sent events: status, reasoning, token, stats, error, done.
 */
export async function handleChat(req: Request, res: Response) {
  const body = req.body as ChatBody;
  if (!body?.modelId || !Array.isArray(body.messages)) {
    res.status(400).json({ error: 'modelId and messages are required' });
    return;
  }
  const model = await getModel(body.modelId);
  if (!model) {
    res.status(404).json({ error: `Unknown model: ${body.modelId}` });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();

  const send = (event: string, data: unknown) => {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const abort = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) abort.abort();
  });

  const s = body.settings ?? {};
  const ctxSize = clamp(numOrNull(s.ctxSize) ?? config.ctxSize, 2048, 131072);
  const maxTokens = clamp(numOrNull(s.maxTokens) ?? 2048, 16, ctxSize);
  const thinkingOff = s.thinking === 'off';
  const launch: LaunchRequest = {
    ctxSize,
    reasoningBudget: thinkingOff
      ? (numOrNull(body.launchBudget) ?? null)
      : typeof s.thinking === 'number'
        ? clamp(s.thinking, 0, ctxSize)
        : -1,
  };

  try {
    const state = loadState(model.id, launch);
    send('status', { state: state === 'ready' ? 'ready' : 'loading', restart: state === 'restart' });
    const load = await ensureLoaded(model, launch, { exclusive: !!body.exclusive });
    if (abort.signal.aborted) return;
    send('status', { state: 'generating', cold: load.cold, loadMs: load.loadMs });

    const messages = [
      ...(s.systemPrompt?.trim() ? [{ role: 'system' as const, content: s.systemPrompt.trim() }] : []),
      ...body.messages.filter((m) => m.role !== 'system'),
    ];

    const t0 = performance.now();
    const upstream = await fetch(`http://127.0.0.1:${load.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model.id,
        messages,
        stream: true,
        stream_options: { include_usage: true },
        ...(s.temperature !== undefined && { temperature: s.temperature }),
        ...(s.topP !== undefined && { top_p: s.topP }),
        max_tokens: maxTokens,
        ...(thinkingOff && { chat_template_kwargs: { enable_thinking: false } }),
      }),
      signal: abort.signal,
    });
    if (!upstream.ok || !upstream.body) {
      throw new Error(`llama-server returned ${upstream.status}: ${await upstream.text()}`);
    }

    let ttftMs: number | null = null;
    let finishReason: string | null = null;
    let timings: any = null;
    let usage: any = null;
    let buffer = '';
    const decoder = new TextDecoder();

    const handleLine = (line: string) => {
      if (!line.startsWith('data:')) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      let chunk: any;
      try {
        chunk = JSON.parse(payload);
      } catch {
        return;
      }
      if (chunk.error) throw new Error(chunk.error.message ?? JSON.stringify(chunk.error));
      const choice = chunk.choices?.[0];
      const delta = choice?.delta ?? {};
      if (delta.reasoning_content) {
        ttftMs ??= performance.now() - t0;
        send('reasoning', { text: delta.reasoning_content });
      }
      if (delta.content) {
        ttftMs ??= performance.now() - t0;
        send('token', { text: delta.content });
      }
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      if (chunk.timings) timings = chunk.timings;
      if (chunk.usage) usage = chunk.usage;
    };

    for await (const part of upstream.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(part, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        handleLine(buffer.slice(0, nl).trim());
        buffer = buffer.slice(nl + 1);
      }
    }
    handleLine(buffer.trim());

    const totalMs = performance.now() - t0;
    const completionTokens = numOrNull(timings?.predicted_n) ?? numOrNull(usage?.completion_tokens);
    const genWindowMs = ttftMs !== null ? totalMs - ttftMs : totalMs;
    const stats: ChatStats = {
      cold: load.cold,
      loadMs: load.loadMs,
      ttftMs,
      totalMs,
      promptTokens: numOrNull(timings?.prompt_n) ?? numOrNull(usage?.prompt_tokens),
      cachedTokens: numOrNull(timings?.cache_n),
      completionTokens,
      promptTps: numOrNull(timings?.prompt_per_second),
      genTps:
        numOrNull(timings?.predicted_per_second) ??
        (completionTokens && genWindowMs > 0 ? completionTokens / (genWindowMs / 1000) : null),
      finishReason,
      maxTokens,
      reasoningBudget: thinkingOff ? null : load.launch.reasoningBudget,
      nCtx: load.meta.nCtx,
      nCtxTrain: load.meta.nCtxTrain,
      nParams: load.meta.nParams,
      sizeBytes: model.sizeBytes,
      quant: model.quant,
      file: model.relPath,
    };
    send('stats', stats);
    send('done', {});
  } catch (err) {
    if (!abort.signal.aborted) send('error', { message: err instanceof Error ? err.message : String(err) });
  } finally {
    res.end();
  }
}
