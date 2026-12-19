# MeetCortex

A macOS menu bar app for meetings. Whisper transcribes microphone and Mac audio locally. Codex CLI turns the transcript into notes, decisions, tasks, open questions and a follow-up draft. No meeting bot joins the call.

## Use it

1. Open MeetCortex. Close the window to leave it running in the menu bar. Use **Settings** to enable launch at login in the packaged app.
2. Optionally type a title and context before a call. For example, “This is a design review. Focus on decisions that affect the mobile release.” This draft stays in memory until the next meeting starts or the app quits.
3. Start manually with **⌘ Return**, or click **Start** when the floating control detects a call. Confirm that participants agree to recording. Allow microphone and system audio access when macOS asks.
4. Drag the floating control by the waveform. Click the timer to open the meeting. Pause and resume as needed. Add your own observations under **Notes**. Use **Generate notes** during a call for a preview and possible questions.
5. Click **Finish** to process the remaining audio and generate the final notes. Review the quotes under action items. Check off tasks, edit the draft and copy it when ready. MeetCortex never sends the draft.
6. Use **⌘ N** for another meeting or **⌘ ,** for settings. Use **⌘ Q** to quit. Finish before quitting to get automatic notes. If a request fails, reopen the saved transcript and regenerate.

## Detection and capture

The native helper checks macOS Core Audio every three seconds for microphone use by Zoom, Teams, FaceTime, Slack, Discord, Webex, WhatsApp and supported browsers. It checks audio process identifiers without reading calendar data, window titles or browser pages. Detection takes two consecutive samples. The default is **Ask before recording**. Automatic recording and starting at login are separate opt-ins.

Microphone use is a signal, not confirmation of a meeting. Browser dictation can trigger a prompt. Listen-only calls, some browser helpers and muted calls may go undetected. A meeting linked to a detected call finishes after 30 seconds without a recognized input. Disable automatic finish if your call app releases the microphone on mute.

The default records the system microphone and all Mac playback, including notifications and other apps. Use headphones to avoid echo. Choose **Microphone only** for in-person meetings or **Mac audio only** for playback. The transcript labels the audio source. It cannot identify individual speakers. The Mac default microphone replaces the old numeric capture ID.

Speech appears after a pause or roughly 12 seconds of continuous speech, plus processing time. Settings default to Spanish. Choose a language or automatic detection before starting. Automatic language detection can be inaccurate for short phrases.

## Notes and privacy

- Audio passes through memory to local `whisper-cli`. MeetCortex does not save audio recordings.
- **Generate notes on finish** is on by default. **Refresh live notes every 5 minutes** is off by default. It runs only when new transcript segments are available. Disable both to keep transcription local until you explicitly request notes.
- Every note request sends the current meeting's transcript, title, optional context and personal notes to the model through the signed-in Codex CLI. No other meetings or previous AI responses are included. Review meeting data before enabling this for confidential calls.
- The default is `gpt-6.2-sol` with medium reasoning and Fast mode. [Fast mode](https://developers.openai.com/codex/speed/) can use more of your allowance. Change the model, reasoning level or speed in Settings. These choices only affect MeetCortex.
- MeetCortex uses [Codex non-interactive mode](https://developers.openai.com/codex/noninteractive/) with an output schema, ephemeral sessions, a read-only sandbox and a separate working directory. It ignores user configuration and disables shell tools, web search, apps, plugins and subagents. The CLI still uses your saved authentication.
- The app saves plaintext transcripts, context, personal notes, tasks and generated Markdown in `meeting-sessions/`. Preferences are in `settings.json`. Both are ignored by Git. Deleting a meeting removes that local folder. Old transcript segments and Claude responses are still readable. Old system prompt files are ignored.
- Check names, assignments, dates and suggested replies before using them. A source excerpt appears only if it matches the transcript text. A match does not establish that the generated interpretation is correct.

## Local setup

Use macOS 14.4 or newer, Xcode Command Line Tools with a recent SDK, Node 24, npm, Homebrew, and a current Codex CLI. The development build was tested with Codex CLI 0.179.0.

```sh
brew install whisper-cpp
npm install -g @openai/codex
codex login
npm ci
mkdir -p whisper-models
curl -fL https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin -o whisper-models/ggml-base.bin
npm run package
open release/MeetCortex-darwin-*/MeetCortex.app
```

The locally signed app stores the absolute checkout path so the CLI and app share models, preferences and history. You can copy the app to your Applications folder. Keep the checkout in place and rebuild after moving it. This build is for your own Mac. It is not notarized for distribution.

For development, `npm start` compiles the helper and opens Electron. For reliable macOS permission prompts, use the packaged app. Check **System Settings → Privacy & Security** for microphone and system audio access. If the Mac audio track fails, try microphone-only mode. No virtual audio driver is required.

## CLI

Run `npm run native` once first. Use one recorder at a time. The CLI records until Ctrl+C. Run `ask` explicitly to request notes.

```sh
./meetcortex.sh start "Focus on the release timeline"
MEET_SOURCE=mic LANGUAGE=en ./meetcortex.sh rec
./meetcortex.sh ask
./meetcortex.sh status
./meetcortex.sh log
```

`MEET_SOURCE` accepts `mic`, `system` or `both`. `LANGUAGE` accepts a Whisper language code or `auto`. The app and CLI read the same settings. The command-line process may require separate audio permissions.

## Tests

- `npm test` runs offline checks for detection, audio buffering, session isolation, compatibility, notes and settings.
- `npm run smoke` uses macOS speech synthesis, the native audio converter, local Whisper, Electron and a real Codex request. It simulates a Zoom call and exercises the floating control, pause, resume, notes and deletion. It uses synthetic data and consumes Codex usage. It writes UI previews to `out/`. It does not test microphone permissions or real call audio.
