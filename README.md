# Local Model Arena

Compare local LLMs side by side in your browser. Pick two or more GGUF models on your machine, send one prompt,
and watch every model answer at once, with speed stats, blind voting, and repeatable prompt sets.

Everything runs on your own hardware through [llama.cpp](https://github.com/ggml-org/llama.cpp). Nothing is
sent to a cloud service.

## Features

- **Side-by-side multi-turn chat.** One prompt goes to every selected model. Each model keeps its own
  conversation history, so you can ask follow-ups. Answers stream live, with Markdown, code and math rendering.
- **Advanced stats** (toggle in the top bar): generation speed and prompt-processing speed in tokens/sec, time to
  first token, total time, token counts (including prompt-cache hits), cold vs. warm load time, parameter count,
  quantization, file size and context size. The best value in each round is highlighted with ★.
- **Shared settings.** System prompt, temperature, top-p, max tokens, and a thinking on/off switch are applied
  identically to every model, so the comparison is fair. Reasoning output is shown in a collapsible block, or
  can be hidden entirely.
- **Blind mode and leaderboard.** Columns are shuffled and labelled *Model A / B / C*. Vote for the best
  answer (or a tie) and the names are revealed. Votes build a local win-rate leaderboard.
- **Prompt presets and export.** Run a saved prompt set (coding, reasoning, writing, and more, or your own)
  through every model in one click. Export any comparison as Markdown, which renders well on GitHub, or as JSON.
- **Memory-aware run mode.** Each model's memory use is estimated against your RAM. **Auto** runs models in
  parallel when they fit, or one at a time (load → answer → unload) when they don't. You can also force either
  mode.

## Requirements

- **Node.js 20.12+**
- **llama.cpp**, specifically its `llama-server` binary
  - macOS: `brew install llama.cpp`
  - Other platforms: see the [llama.cpp install docs](https://github.com/ggml-org/llama.cpp#quick-start), or set
    `LLAMA_SERVER_BIN` to the path of your build
- One or more **`.gguf` models** on disk, for example from [Hugging Face](https://huggingface.co/models?library=gguf)

## Quick start

```bash
git clone <this repo>
cd local-model-arena
npm install
cp .env.example .env      # then set MODELS_DIR to the folder holding your .gguf files
npm run dev
```

Open **http://localhost:5173**, tick two or more models, and send a prompt.

The first message to each model takes a few seconds because the model is loading into memory. After that it
stays loaded until you switch models, press **Unload all**, or stop the app. Stopping the app with Ctrl+C also
stops every model process.

### Getting models

Download a single quantized file per model rather than a whole repository, because GGUF repos usually contain
every quantization level:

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
| `LLAMA_BASE_PORT` | `8081` | First port tried for model processes (one per loaded model) |
| `CTX_SIZE` | `8192` | Context window per model, in tokens |
| `GPU_LAYERS` | `99` | Layers offloaded to the GPU (`99` = all, `0` = CPU only) |
| `GPU_BUDGET_FRACTION` | `0.66` | Share of RAM treated as usable when choosing parallel vs. sequential |
| `LOAD_TIMEOUT_MS` | `180000` | How long to wait for a model to load |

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

- The Node server starts one `llama-server` child process per loaded model and checks `/health` until the model
  is ready. All children are stopped on exit. If the app crashes, leftover processes are cleaned up the next time
  it starts.
- Replies stream to the browser as server-sent events. Thinking output is split out with
  `--reasoning-format deepseek`, so it can be collapsed separately from the answer.
- Speed numbers come from llama.cpp's own `timings`. Time to first token and total time are measured by the
  server.
- Votes and presets are stored as JSON in `data/`, which git ignores.

### Tips for fair benchmarks

- **Parallel runs share the GPU**, so each model's tokens/sec will be lower than when it runs alone. Use
  **Sequential** mode when you care about raw speed numbers.
- The first answer after loading includes the load time in the "Model load" stat. Later answers are warm.
- Keep temperature low (for example 0–0.3) when comparing factual or coding answers. Use higher values for
  creative prompts.
- The **thinking** switch asks reasoning models (Qwen-style templates) to skip thinking. Models without that
  option ignore it.

## Project structure

```
server/            Express API + llama-server process manager
  index.ts         routes, static hosting, graceful shutdown
  llama.ts         start/stop/health-check llama-server processes
  chat.ts          streaming chat proxy → server-sent events + stats
  models.ts        GGUF discovery (shards, quantization, size)
  memory.ts        memory estimates and budget
  store.ts         votes + presets persistence (data/*.json)
web/src/           React UI
  App.tsx          layout, model selection, tabs
  runner.ts        parallel / sequential orchestration
  components/      CompareView, PresetsView, Leaderboard, ModelPicker, SettingsPanel, …
```

## License

[MIT](LICENSE)
