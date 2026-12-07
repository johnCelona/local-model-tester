import { fmtThinking } from './lanes';
import type { Answer, ModelInfo, ProfileSettings, Stats } from './types';
import { fmtBytes, fmtInt, fmtMs, fmtParams, fmtTps } from './util';

export interface ExportSection {
  heading: string;
  prompt: string;
  answers: Record<string, Answer>;
  note?: string;
}

/** One column of the export: a lane or a suite contestant. Answers are keyed by `key`. */
export interface ExportColumn {
  key: string;
  title: string;
  modelId?: string;
  settings?: ProfileSettings;
}

export interface ExportInput {
  title: string;
  columns: ExportColumn[];
  models: Map<string, ModelInfo>;
  sections: ExportSection[];
}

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
  const out: string[] = [];
  out.push(`# ${input.title}`, '');
  out.push(`_Exported ${new Date().toLocaleString()} with Local Model Arena_`, '');
  out.push(
    '## Columns',
    '',
    '| Column | Quant | File size | Parameters | Temperature | Top P | Max tokens | Context | Thinking |',
    '|---|---|---|---|---|---|---|---|---|',
  );
  for (const col of input.columns) {
    const m = col.modelId ? input.models.get(col.modelId) : undefined;
    const s = col.settings;
    const params = input.sections.map((sec) => sec.answers[col.key]?.stats?.nParams).find((p) => p != null);
    out.push(
      `| ${col.title} | ${m?.quant ?? '—'} | ${m ? fmtBytes(m.sizeBytes) : '—'} | ${fmtParams(params)} | ${s ? s.temperature : '—'} | ${
        s ? s.topP : '—'
      } | ${s ? s.maxTokens : '—'} | ${s ? s.ctxSize : '—'} | ${s ? fmtThinking(s.thinking) : '—'} |`,
    );
  }
  for (const col of input.columns) {
    const prompt = col.settings?.systemPrompt.trim();
    if (prompt) out.push('', `**System prompt (${col.title}):**`, '', quote(prompt));
  }

  for (const sec of input.sections) {
    out.push('', `## ${sec.heading}`, '', quote(sec.prompt));
    if (sec.note) out.push('', `_${sec.note}_`);
    for (const col of input.columns) {
      const a = sec.answers[col.key];
      out.push('', `### ${col.title}`, '');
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
      columns: input.columns.map((col) => {
        const m = col.modelId ? input.models.get(col.modelId) : undefined;
        return { key: col.key, title: col.title, modelId: col.modelId ?? null, quant: m?.quant ?? null, sizeBytes: m?.sizeBytes ?? null, settings: col.settings ?? null };
      }),
      sections: input.sections.map((sec) => ({
        heading: sec.heading,
        prompt: sec.prompt,
        note: sec.note,
        answers: Object.fromEntries(
          input.columns.map(({ key }) => {
            const a = sec.answers[key];
            return [key, a ? { content: a.content, reasoning: a.reasoning, error: a.error ?? null, stats: a.stats ?? null } : null];
          }),
        ),
      })),
    },
    null,
    2,
  );
}
