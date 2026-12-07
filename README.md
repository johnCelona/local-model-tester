# Local Model Arena

Compare local LLMs side by side in your browser. Set up two or more columns, each running a GGUF model on your
machine with its own settings, send one prompt, and watch every column answer at once, with speed stats, saved
chats and repeatable, scored test suites.

Everything runs on your own hardware through [llama.cpp](https://github.com/ggml-org/llama.cpp). Nothing is
sent to a cloud service.

## Features

- **Side-by-side multi-turn chat in columns.** One prompt goes to every column. Each column keeps its own
  conversation history, so you can ask follow-ups. Answers stream live, with Markdown, code and math rendering.
  The chips under the text box set each column's profile: switch one at any time, mid-chat, and the new model
  receives that column's full history (like switching models in a chat app). **+ Add column** adds another and ✕
  removes one.
- **Answer actions.** Hover an answer for **Copy**, **↻ Retry** (re-runs only that column for the latest prompt,
  with the same history) and, when the answer was cut off at the max-token limit, **Continue** (retries it once
  with double the max tokens; the column's settings are left alone, and the answer records the limit it used).
- **Column controls.** On each column header: **⤢ Maximize** shrinks the other columns to narrow strips (click
  again, or a strip, to restore); **– Hide** collapses that column to a strip while it keeps answering (click the
  strip to show it again). Drag a header to reorder the columns; the chips follow.
- **Show differences.** A toolbar toggle highlights word-level additions and removals between two columns, as plain
  text. With more than two visible columns, pick which pair to compare (*Diff A vs B*).
- **Prompt recall and add to suite.** ↑ / ↓ in an empty text box (or with the caret at the start / end) steps
  through the prompts you sent this session (kept in memory only). **＋ Suite** on any prompt row appends it to a
  test suite, or starts a new one.
- **Profiles.** A profile is a saved model plus its settings (system prompt, temperature, top-p, max tokens,
  context window, thinking cap). Manage them in the **Profiles** tab: create, duplicate, delete, and *Use in
  Compare*. The built-in **Default** profile has no fixed model, so a column using it picks its model from the chip.
- **Per-column settings editor.** Click a column (its header or chip) and the sidebar edits that column. Changes
  are drafts, marked with a dot: **Save to profile** (or **Update Default**), **Save as new profile…**, or
  **↺ Revert**. *Link all columns* applies each change to every column at once.
- **Settings-change markers.** When a column's profile, model or settings change between turns, a thin ⚙ line
  appears above that answer. Hover it to see exactly what changed (before → after).
- **Saved chats (History).** Nothing is saved automatically. Press 💾 on a column header to save that column's
  chat, including thinking, stats and the settings behind each answer. The **History** tab lists saved chats:
  search, read the transcript, rename, delete, or **Continue**, which opens a new unsaved chat that picks up from
  there. Saving a continued chat creates a new entry marked "forked from …"; the original is never changed.
- **Advanced stats** (toggle in the top bar): generation speed and prompt-processing speed in tokens/sec, time to
  first token, total time, token counts (including prompt-cache hits), cold vs. warm load time, thinking cap,
  parameter count, quantization, file size and context size. The best value in each round is highlighted with ★.
- **Limits you control.** Max tokens per answer (1k–16k, or a custom value), the context window (4k–32k), and a
  **thinking cap** for reasoning models. When the cap is reached, llama.cpp makes the model stop thinking and
  answer, so a model that is going in circles can't use up the whole answer budget. If an answer is cut off, the
  app tells you which setting to raise. Limits are part of each profile, so columns can differ.
- **Test suites with scorecards.** Run a set of prompts (coding, reasoning, writing, and more, or your own)
  through every Compare column, using each column's profile and current settings. **Run again** reuses exactly the
  same profiles and settings. Pick the best answer for each prompt, with names optionally hidden while you judge, and
  get a scorecard of wins, speed and cut-offs. Each suite keeps its own standings per "Profile · Model", because
  a model that wins at coding may lose at writing. Export any comparison or run as Markdown, which renders well on GitHub, or as JSON.
- **Memory-aware run mode.** The memory needed by the columns' distinct model processes is estimated for their
  context windows and compared with your RAM. **Auto** runs columns in parallel when they fit, or one at a time
  (load → answer → unload) when they don't. You can also force either mode in the sidebar's **Run** section.
- **Model library.** The sidebar lists every model found with its quantization, size, load state and an
  **Unload** button. Hover a model for **Delete**: a confirm dialog shows the file path and size, then the model is
  unloaded and only its `.gguf` file(s) are deleted, plus its folder if nothing else is left in it. Columns using
  it are removed; profiles that point at it are marked *(missing)*.
- **Download models from Hugging Face.** **+ Add model** in the library opens a downloader. Paste whatever you
  copied: `org/repo`, a model link, a file link (`…/blob/main/file.gguf` or `…/resolve/main/file.gguf`), or an
  `hf download org/repo [file.gguf]` command. Before anything downloads you see every GGUF file in the repo
  (split files grouped, vision projectors skipped) with its download size, quantization, estimated memory at the
  selected column's context window, and a fit badge: **Fits** (within the memory budget), **Tight** (up to 15%
  over) or **Won't fit**. It also shows the parameter count, architecture, trained context length, license and
  your free disk space, and pre-selects the file you named or a recommended one (the largest Q4/Q5 that fits).
  Downloads go to `MODELS_DIR/<repo name without -GGUF>/` as a `.part` file that is renamed when complete, with
  progress, speed and **Cancel** (which removes the partial file) in the dialog and in the library. The library
  rescans when a download finishes. Repos without GGUF files (for example plain safetensors) get an explanation
  instead. For **gated** models (Llama, Gemma, …), accept the license on the model's Hugging Face page, create a
  read token at huggingface.co/settings/tokens and set `HF_TOKEN` in `.env`.
- **Usage panel.** A small panel in the bottom-right corner lists every running llama-server process: model,
  context window, thinking cap, ready or loading (with elapsed seconds), its real memory, and an **Unload** button.
  Below that: total memory used vs. the budget, and free system memory. Memory is the process's resident size,
  which includes the memory-mapped weights the GPU uses (values are approximate, marked ≈). **–** minimizes it to a
  *Usage* pill in the top bar; click the pill to bring it back.
- **Run progress.** While a Compare round or suite run is going, the browser tab title shows progress, e.g.
  `(5/12) Local Model Arena`. If a run takes longer than 20 seconds and finishes while the tab is in the
  background, a browser notification says so (permission is asked the first time you start a suite run).

### Keyboard shortcuts

Press **?** in the app for this cheat sheet. Single-key shortcuts are ignored while you type in a text field.

| Keys | Action |
| --- | --- |
| `Esc` | Stop the running Compare round or suite run (also closes the cheat sheet) |
| `Enter` / `⌘/Ctrl+Enter` | Send (`Shift+Enter` for a new line) |
| `↑` / `↓` | Recall prompts sent this session |
| `⌘/Ctrl+/` | Toggle Advanced stats |
| `1`–`9`, `0` | While judging a suite run: pick Model N, or mark a tie |
| `J` / `K` (or `←` / `→`) | While judging: previous / next prompt |
| `?` | Show the shortcuts cheat sheet |

## Requirements

- **Node.js 20.12+**
- **llama.cpp**, specifically its `llama-server` binary
  - macOS: `brew install llama.cpp`
  - Other platforms: see the [llama.cpp install docs](https://github.com/ggml-org/llama.cpp#quick-start), or set
    `LLAMA_SERVER_BIN` to the path of your build
- One or more **`.gguf` models** on disk, for example from [Hugging Face](https://huggingface.co/models?library=gguf)

## Quick start

```bash
git clone https://github.com/johnCelona/local-model-tester.git
cd local-model-tester
npm install
cp .env.example .env      # then set MODELS_DIR to the folder holding your .gguf files
npm run dev
```

Open **http://localhost:5173**, pick a model for column A with the chip under the text box, press
**+ Add column** for a second one, and send a prompt.

The first message to each model takes a few seconds because the model is loading into memory. After that it
stays loaded until no column needs it any more, you press **Unload** / **Unload all**, or you stop the app. Stopping the app with Ctrl+C also
stops every model process.

### Getting models

The easiest way is **+ Add model** in the app's model library (see Features above). To download by hand instead,
get a single quantized file per model rather than a whole repository, because GGUF repos usually contain every
quantization level:

```bash
brew install hf   # or: pip install -U huggingface_hub
hf download <org>/<model>-GGUF <model>.Q4_K_M.gguf --local-dir ./models/<model>
```

As a rule of thumb, pick a file that is at most about two thirds of your RAM, minus a gigabyte or two for the
context. `Q4_K_M` is a good default balance of size and quality.

`MODELS_DIR` is searched recursively. Split models (`-00001-of-0000N.gguf`) are detected automatically, and
vision projector files (`mmproj`) are skipped.

## Configuration

All settings are optional environment variables, read from `.env`:

| Variable | Default | Description |
|---|---|---|
| `MODELS_DIR` | `../models` | Folder containing `.gguf` files (relative to the project root, or absolute) |
| `LLAMA_SERVER_BIN` | `llama-server` | Path to the llama-server binary |
| `PORT` | `3001` | API server port. The dev UI runs on 5173 and proxies `/api` to it |
| `LLAMA_BASE_PORT` | `8081` | First port tried for model processes (one per loaded model + launch config) |
| `CTX_SIZE` | `8192` | Context window of the built-in Default profile until you change it |
| `GPU_LAYERS` | `99` | Layers offloaded to the GPU (`99` = all, `0` = CPU only) |
| `GPU_BUDGET_FRACTION` | `0.66` | Share of RAM treated as usable when choosing parallel vs. sequential |
| `LOAD_TIMEOUT_MS` | `180000` | How long to wait for a model to load |
| `DATA_DIR` | `data` | Where profiles, saved chats, suites and results are stored |
| `HF_TOKEN` | (none) | Hugging Face read token, only needed to download gated models. Sent only to huggingface.co |

## Production build

```bash
npm run build   # type-checks and bundles the UI into dist/web
npm start       # serves UI + API on http://localhost:3001
```

## How it works

```
Browser (React)  ──/api──►  Express server  ──spawns──►  llama-server per model (:8081, :8082, …)
                 ◄──SSE───                  ◄──────────  OpenAI-compatible /v1/chat/completions (streaming)
```

- The Node server starts one `llama-server` child process per model **and launch config** (context window +
  thinking cap) and checks `/health` until the model is ready. Columns that share a model and launch config share
  one process; a different context or cap gets a separate process instead of restarting the other one. All children are stopped on exit. If the app crashes, leftover processes are cleaned up the next time
  it starts.
- Replies stream to the browser as server-sent events. Thinking output is split out with
  `--reasoning-format deepseek`, so it can be collapsed separately from the answer.
- Speed numbers come from llama.cpp's own `timings`. Time to first token and total time are measured by the
  server.
- Context window and thinking cap are fixed when a llama-server process starts, so a new value starts another
  process for that model on its next answer. In parallel mode, processes that no column needs are unloaded first;
  in sequential mode everything else is unloaded before each answer. "Thinking off" is applied per request and can
  use any running process of the model.
- Profiles, saved chats, test suites and results are stored as JSON in `data/`, which git ignores. On first start,
  the Default profile takes over the settings you used before profiles existed.

### Tips for fair benchmarks

- **Parallel runs share the GPU**, so each model's tokens/sec will be lower than when it runs alone. Use
  **Sequential** mode when you care about raw speed numbers.
- The first answer after loading includes the load time in the "Model load" stat. Later answers are warm.
- Keep temperature low (for example 0–0.3) when comparing factual or coding answers. Use higher values for
  creative prompts.
- **Token limits are settings, not hardware limits.** Your hardware decides how large a context window fits in
  memory, because the KV cache grows with context, and how fast tokens are generated.
- **Max tokens includes thinking.** If a reasoning model keeps getting cut off, lower the thinking cap
  (1,024 is the default) or raise max tokens. *Thinking: Off* asks reasoning models (Qwen-style templates) to
  answer directly. Models without that option ignore it.

## Project structure

```
server/            Express API + llama-server process manager
  index.ts         routes, static hosting, graceful shutdown
  llama.ts         start/stop/health-check llama-server processes
  chat.ts          streaming chat proxy → server-sent events + stats
  models.ts        GGUF discovery (shards, quantization, size), safe model deletion
  hf.ts            Hugging Face repo inspection + downloads into MODELS_DIR
  usage.ts         real memory of running llama-server processes
  memory.ts        memory estimates and budget
  store.ts         profiles, saved chats, suites + results persistence (data/*.json)
web/src/           React UI
  App.tsx          layout, lanes (columns), profiles, tabs
  lanes.ts         lane helpers: snapshots, settings diffs, labels
  runner.ts        parallel / sequential orchestration, per-lane history
  useShortcuts.ts  window-level keyboard shortcuts + the cheat-sheet list
  useDownloads.ts  download list polling; hfInput.ts parses pasted Hugging Face names/links/commands
  useRunProgress.ts  tab-title progress + "finished" notifications
  suites.ts        scorecard + standings maths
  components/      CompareView, LaneChips, SettingsPanel, SettingsFields, ProfilesView, HistoryView,
                   ModelLibrary, AddModelDialog, UsageWidget, SuitesView, Scorecard, ChangeMarker, AddToSuite, …
```

## License

[MIT](LICENSE)
