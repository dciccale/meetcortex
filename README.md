# MeetCortex

An extra 5 IQ in every call. MeetCortex is a macOS menu bar app that helps you find a reply, check an assumption or remember a question while the conversation is still happening.

- **Ask while you listen.** Open the floating bubble or the Live tab. Request a reply, a counterpoint or three ideas. Follow up without repeating the meeting context.
- **Remember what to ask.** Type “Remind me to ask about attribution” to pin a question. Check it off when you've asked.
- **Choose when to get help.** Enable Auto replies for one meeting to get suggestions when MeetCortex detects a question. Inspect matching transcript excerpts before relying on an answer.
- **Review afterward.** Read the transcript, decisions, tasks and an editable follow-up. Assistant chat stays separate from the notes.
- **Continue in Codex.** Optionally keep [one Codex thread per meeting](apps/meetcortex/README.md#continue-in-codex) with live questions, answers and the final recap.

Whisper processes audio locally by default. You can [enable OpenAI transcription](apps/meetcortex/README.md#transcription) with your own API key. This sends audio to OpenAI and incurs API charges. Live help and AI notes send meeting text to the assistant provider you select. To work offline, keep Whisper selected, disable automatic notes and live previews, leave Auto replies off and skip AI requests. See [notes and privacy](apps/meetcortex/README.md#notes-and-privacy).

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

For live answers and AI notes, install and sign in to [Codex CLI](https://developers.openai.com/codex/cli/) or [Claude Code](https://code.claude.com/docs/en/quickstart). Open **Settings → AI assistant** to choose a provider, model, reasoning effort and speed. Notes on finish are enabled by default.

Keep the checkout in place. The local build uses the repository root for the model, meeting history and preferences. Allow macOS microphone and system audio permissions when prompted. Get participants’ consent before recording.

See the [app guide](apps/meetcortex/README.md) for call detection, privacy, troubleshooting and CLI usage.

## Development

Turborepo runs tasks across the npm workspaces. Install dependencies once at the root with `npm ci`. The app and [marketing site](apps/web/) share a lockfile and [Web Awesome controls](packages/ui/).

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the macOS app and the site together |
| `npm run web` | Start only the Vite website |
| `npm run build:web` | Build the static site in `apps/web/dist/` |
| `npm run preview` | Preview the production site locally |
| `npm run build` | Build the app and website on macOS |
| `npm start` | Compile the Swift helper and open the [Electron app](apps/meetcortex/) |
| `npm test` | Run offline tests |
| `npm run smoke` | Run a simulated meeting using synthetic speech and real Codex requests |
| `npm run package` | Build and locally sign the macOS app |

Turbo caches the static site and offline tests. The native helper, app packaging, development servers and smoke test run without caching. Use `npm run cli -- help` for terminal commands.

## License

[MIT](LICENSE) © Denis Ciccale.
