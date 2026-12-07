/**
 * Understand whatever the user pastes to name a Hugging Face model:
 *   hf download org/repo [file.gguf] [--flags]
 *   huggingface-cli download org/repo file.gguf
 *   org/repo
 *   https://huggingface.co/org/repo
 *   https://huggingface.co/org/repo/blob/main/file.gguf   (also /resolve/, /tree/)
 */
export function parseHfInput(raw: string): { repo: string; file: string | null } | null {
  let text = raw.trim().replace(/^["']|["']$/g, '');
  text = text.replace(/^(?:hf|huggingface-cli)\s+download\s+/i, '');

  // Positional words, skipping --flags and their values (e.g. --local-dir ./models).
  const words: string[] = [];
  const tokens = text.split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i].replace(/^["']|["']$/g, '');
    if (t.startsWith('-')) {
      if (!t.includes('=') && !BOOLEAN_FLAGS.has(t)) i++; // skip the flag's value
      continue;
    }
    words.push(t);
  }
  if (words.length === 0) return null;

  const first = words[0];
  const url = first.match(/^(?:https?:\/\/)?(?:www\.)?(?:huggingface\.co|hf\.co)\/(.+)$/i);
  if (url) {
    const parts = url[1].split(/[?#]/)[0].split('/').filter(Boolean).map(decodeURIComponent);
    if (parts[0] === 'models') parts.shift();
    if (parts.length < 2) return null;
    const repo = `${parts[0]}/${parts[1]}`;
    // org/repo/(blob|resolve|tree)/<revision>/<path...>
    const file = ['blob', 'resolve'].includes(parts[2]) && parts.length > 4 ? parts.slice(4).join('/') : null;
    return validRepo(repo) ? { repo, file } : null;
  }

  if (!validRepo(first)) return null;
  const file = words.slice(1).find((w) => /\.gguf$/i.test(w)) ?? null;
  return { repo: first, file };
}

/** `hf download` flags that take no value. */
const BOOLEAN_FLAGS = new Set(['--quiet', '--force-download', '--resume-download', '--local-dir-use-symlinks', '--dry-run', '-h', '--help']);

const validRepo = (s: string) => /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/.test(s);
