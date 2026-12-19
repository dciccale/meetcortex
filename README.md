# MeetCortex

A macOS menu bar app that transcribes meetings locally with Whisper. Add context before a call, take notes as you listen, and use Codex CLI to turn the transcript into decisions, tasks and an editable follow-up.

- **Capture** the microphone, Mac playback or both. A floating control lets you start, pause and finish without leaving the call.
- **Review** the transcript alongside your own notes. Check action items against quoted speech.
- **Choose when to use Codex.** Audio stays on the Mac. Generating notes sends the meeting text, context and personal notes to Codex. To work offline, disable automatic notes and live previews before recording.

## Get started

Build from source on macOS 14.4 or newer with Node.js 24, npm, Homebrew and Xcode Command Line Tools.

```sh
git clone https://github.com/dciccale/meetcortex.git
cd meetcortex
npm ci
brew install whisper-cpp
mkdir -p whisper-models
curl -fL https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin -o whisper-models/ggml-base.bin
npm run package
open apps/meetcortex/release/MeetCortex-darwin-*/MeetCortex.app
```

For AI notes, install and sign in to [Codex CLI](https://developers.openai.com/codex/cli/) with `npm install -g @openai/codex` and `codex login`. Notes on finish are enabled by default. Change the model, speed or note preferences in Settings.

Keep the checkout in place. The local build uses the repository root for the model, meeting history and preferences. Allow macOS microphone and system audio permissions when prompted. Get participants’ consent before recording.

See the [app guide](apps/meetcortex/README.md) for call detection, privacy, troubleshooting and CLI usage.

## Development

Turborepo runs tasks across two npm workspaces. Install dependencies once at the root with `npm ci`. The app and [marketing site](apps/web/) share a lockfile.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the macOS app and the site together |
| `npm run web` | Start only the Vite website |
| `npm run build:web` | Build the static site in `apps/web/dist/` |
| `npm run preview` | Preview the production site locally |
| `npm run build` | Build both workspaces on macOS |
| `npm start` | Compile the Swift helper and open the [Electron app](apps/meetcortex/) |
| `npm test` | Run offline tests |
| `npm run smoke` | Run a simulated meeting using synthetic speech and a real Codex request |
| `npm run package` | Build and locally sign the macOS app |

Turbo caches the static site and offline tests. The native helper, app packaging, development servers and smoke test run without caching. Use `npm run cli -- help` for terminal commands.

## License

[MIT](LICENSE) © Denis Ciccale.
