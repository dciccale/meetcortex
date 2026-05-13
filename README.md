# MeetCortex

Live AI support for sharper meetings.

Electron app and companion CLI for live meeting transcription with local Whisper plus Claude follow-up analysis.

The project is designed to keep meeting data on your machine. Runtime transcripts, Claude responses, local settings, and optional prompt overrides are intentionally ignored by git.

## What You Need

- macOS
- Node.js 18+ and npm
- `whisper.cpp` with the `whisper-stream` binary available in `PATH`
- Anthropic Claude Code CLI installed and authenticated
- Optional: `BlackHole 2ch` if you want to capture system audio from calls instead of microphone-only input

## Install

### 1. Install system dependencies

Using Homebrew:

```bash
brew install whisper-cpp
brew install blackhole-2ch
npm install -g @anthropic-ai/claude-code
claude login
```

If you install BlackHole, reboot macOS before testing audio capture.

### 2. Install app dependencies

From the repository root:

```bash
npm install
```

### 3. Download a Whisper model

This repository does not commit model binaries. Download the default model expected by the app:

```bash
mkdir -p whisper-models
curl -L -o whisper-models/ggml-base.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin
```

### 4. Optional: create a local prompt override

If you want a default prompt for Claude, create a local `system_prompt.txt` from the example:

```bash
cp system_prompt.example.txt system_prompt.txt
```

That file is gitignored on purpose.

## Naming

The project is published as `MeetCortex`.
The npm package name is `meetcortex`.
The CLI entrypoint in this repository is `./meetcortex.sh`.

## Run

### GUI

```bash
npm start
```

### CLI

```bash
./meetcortex.sh start
./meetcortex.sh rec
./meetcortex.sh ask
./meetcortex.sh status
./meetcortex.sh log
```

## Configuration

### GUI settings

The Electron app stores local capture preferences in `settings.json`. If the file does not exist, the app falls back to:

```json
{
  "captureId": "0",
  "language": "es"
}
```

Use the app settings screen to update those values. `settings.json` stays local and is not meant to be committed.

### CLI environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `CAPTURE_ID` | `0` | Audio input device ID for `whisper-stream` |
| `LANGUAGE` | `es` | Whisper transcription language |
| `MEET_CLAUDE_MODEL` | `sonnet` | Claude model passed to the CLI |
| `MEET_CLAUDE_EFFORT` | `low` | Claude reasoning effort |
| `MEET_CLAUDE_BARE` | `1` | Use Claude CLI `--bare` mode when nonzero |
| `MEET_CLAUDE_DISABLE_TOOLS` | `1` | Pass `--tools ''` when nonzero |
| `MEET_CLAUDE_RESPONSE_HINT` | built-in prompt | Custom instruction appended to Claude requests |

Example:

```bash
LANGUAGE=en CAPTURE_ID=3 ./meetcortex.sh rec
```

## Session Storage and Privacy

The app writes runtime data under `meeting-sessions/`, including:

- transcript segments
- Claude responses
- the rolling `full_log.md`
- the local Claude conversation ID used for session continuity

None of that data should be committed. The provided `.gitignore` excludes:

- `meeting-sessions/`
- `settings.json`
- `system_prompt.txt`
- `whisper-models/*.bin`
- `node_modules/`

If you plan to publish the repo, verify with:

```bash
git status --ignored
```

## Audio Capture Notes

By default, `whisper-stream` records from an input device. To capture remote participants from Google Meet, Zoom, or other call software, route system audio through BlackHole.

### 1. Create a Multi-Output Device

1. Open **Audio MIDI Setup**.
2. Create a new **Multi-Output Device**.
3. Enable your speakers or headphones and `BlackHole 2ch`.
4. Keep your speakers or headphones as the primary output device.

### 2. Optional: create an Aggregate Device

Do this only if you also want your microphone transcribed alongside call audio.

1. Create a new **Aggregate Device**.
2. Enable your microphone and `BlackHole 2ch`.
3. Set the clock source to your microphone.

### 3. Find the audio device ID

```bash
whisper-stream --list-audio-devices 2>&1
```

Then set the matching device ID in the GUI settings or via `CAPTURE_ID` for CLI usage.

## Development Notes

- `main.js` boots the Electron app and IPC handlers.
- `lib/whisper.js` wraps `whisper-stream`.
- `lib/claude.js` streams Claude CLI output and persists responses into the current session.
- `lib/sessions.js` manages session directories and prompt loading.
- `meetcortex.sh` provides the shell-based workflow using the same session format as the GUI.

## Troubleshooting

### `whisper-stream` not found

Confirm Homebrew installed `whisper-cpp` and that the binary is available in your shell:

```bash
which whisper-stream
```

### `claude` not found or not authenticated

Check the CLI is installed and logged in:

```bash
which claude
claude doctor
```

### No audio is captured

- Confirm macOS microphone permissions for the terminal or Electron app.
- Re-check the device ID with `whisper-stream --list-audio-devices`.
- If you use BlackHole, confirm macOS sound output is routed through the multi-output device you created.
