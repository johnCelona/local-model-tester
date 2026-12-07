import type { Answer, ModelInfo, Settings, Stats } from './types';
import { fmtBytes, fmtInt, fmtMs, fmtParams, fmtTps } from './util';

export interface ExportSection {
  heading: string;
  prompt: string;
  answers: Record<string, Answer>;
  note?: string;
}

export interface ExportInput {
  title: string;
  settings: Settings;
  modelIds: string[];
  models: Map<string, ModelInfo>;
  sections: ExportSection[];
}

const nameOf = (input: ExportInput, id: string) => input.models.get(id)?.name ?? id.split('/').pop() ?? id;

function statsLine(s: Stats): string {
  const parts = [
    fmtTps(s.genTps),
    `TTFT ${fmtMs(s.ttftMs)}`,
    `${fmtInt(s.completionTokens)} tokens`,
    `total ${fmtMs(s.totalMs)}`,
  ];
  if (s.finishReason === 'length') parts.push('truncated (max tokens)');
  return parts.join(' · ');
}

const quote = (text: string) =>
  text
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n');

export function toMarkdown(input: ExportInput): string {
  const { settings: s } = input;
  const out: string[] = [];
  out.push(`# ${input.title}`, '');
  out.push(`_Exported ${new Date().toLocaleString()} with Local Model Arena_`, '');
  out.push(
    `**Settings:** temperature ${s.temperature} · top_p ${s.topP} · max tokens ${s.maxTokens} · context ${s.ctxSize} · thinking ${
      s.thinking === 'off' ? 'off' : s.thinking === 'unlimited' ? 'unlimited' : `up to ${s.thinking} tokens`
    }`,
  );
  if (s.systemPrompt.trim()) out.push('', '**System prompt:**', '', quote(s.systemPrompt.trim()));
  out.push('', '## Models', '', '| Model | Quant | File size | Parameters |', '|---|---|---|---|');
  for (const id of input.modelIds) {
    const m = input.models.get(id);
    const params = input.sections.map((sec) => sec.answers[id]?.stats?.nParams).find((p) => p != null);
    out.push(`| ${nameOf(input, id)} | ${m?.quant ?? '—'} | ${m ? fmtBytes(m.sizeBytes) : '—'} | ${fmtParams(params)} |`);
  }

  for (const sec of input.sections) {
    out.push('', `## ${sec.heading}`, '', quote(sec.prompt));
    if (sec.note) out.push('', `_${sec.note}_`);
    for (const id of input.modelIds) {
      const a = sec.answers[id];
      out.push('', `### ${nameOf(input, id)}`, '');
      if (!a) {
        out.push('_No answer._');
        continue;
      }
      if (a.reasoning.trim()) {
        out.push('<details><summary>Thinking</summary>', '', a.reasoning.trim(), '', '</details>', '');
      }
      out.push(a.content.trim() || (a.error ? `_Error: ${a.error}_` : '_No answer._'));
      if (a.stats) out.push('', `<sub>${statsLine(a.stats)}</sub>`);
    }
  }
  out.push('');
  return out.join('\n');
}

export function toJson(input: ExportInput): string {
  return JSON.stringify(
    {
      title: input.title,
      exportedAt: new Date().toISOString(),
      settings: input.settings,
      models: input.modelIds.map((id) => {
        const m = input.models.get(id);
        return { id, name: nameOf(input, id), quant: m?.quant ?? null, sizeBytes: m?.sizeBytes ?? null };
      }),
      sections: input.sections.map((sec) => ({
        heading: sec.heading,
        prompt: sec.prompt,
        note: sec.note,
        answers: Object.fromEntries(
          input.modelIds.map((id) => {
            const a = sec.answers[id];
            return [id, a ? { content: a.content, reasoning: a.reasoning, error: a.error ?? null, stats: a.stats ?? null } : null];
          }),
        ),
      })),
    },
    null,
    2,
  );
}
