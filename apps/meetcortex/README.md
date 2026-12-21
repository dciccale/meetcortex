# MeetCortex for macOS

Get live help during a call. Choose local Whisper or OpenAI for transcription. Ask Codex CLI or Claude Code for a reply, a counterpoint or a question worth asking. No bot joins the call.

## Use it

1. Open MeetCortex. Close the window to leave it running in the menu bar. Use **Settings** to enable launch at login in the packaged app.
2. Optionally type a title and context before a call. For example, “This is a design review. Focus on decisions that affect the mobile release.” This draft stays in memory until the next meeting starts or the app quits.
3. Start manually with **⌘ Return**, or click **Start** when the floating control detects a call. Confirm that participants agree to recording. Allow microphone and system audio access when macOS asks.
4. Drag the floating control by the waveform. Click **Ask** to type in the bubble or the sparkle button for a suggested reply. Click the timer to open the meeting. Pause and resume as needed. Add your own observations under **Notes**. Use **Generate notes** during a call for a preview and possible questions.
5. Click **Finish** to process the remaining audio and generate the final notes. Review the quotes under action items. Check off tasks, edit the draft and copy it when ready. MeetCortex never sends the draft.
6. Use **⌘ N** for another meeting or **⌘ ,** for settings. Use **⌘ Q** to quit. Finish before quitting to get automatic notes. If a request fails, reopen the saved transcript and regenerate.

## Live assistant

Use the **Live** tab or **Ask** in the floating bubble while recording or paused. Press Return to send a question. Shift + Return adds a line. Click **Hide** to collapse the bubble. No answer is sent to anyone in the call.

- **Help me reply** suggests words you could say in response to the latest question. The sparkle button does the same from the collapsed bubble.
- **Ask next** suggests one question about the current discussion. The brief helps the assistant understand your goals. You can also type a request about an earlier topic or your notes.
- **Challenge it** checks the latest claim or proposal. If someone just shared an observation, it asks a follow-up question. **3 ideas** suggests approaches to the current problem. Type “What evidence supports the second idea?” to follow up. The assistant uses meeting material and does not search the web.
- **Remind me to ask about the attribution campaign** pins a question. MeetCortex keeps the typed reminder if AI is unavailable. Mark it **Asked** to clear it from the bubble. Reminders belong to the meeting and do not schedule notifications.
- **Auto replies** starts off for every meeting. Enable it to send a request when a likely question is transcribed. It checks Mac audio, or the microphone in microphone-only mode. It uses question punctuation and common English and Spanish phrases. It can miss questions or react to unrelated audio. It waits at least 20 seconds between automatic attempts. Manual requests take priority.
- **Sources** shows matching words in the transcript with the audio source and time. Shortcuts and automatic replies require a matching quote from the last 12 speech segments. Suggestions can be wrong even when the quote matches.

The bubble shows the latest answer. The main window keeps the thread. After you finish, use the **Assistant** tab to review saved replies and reminders. Finishing cancels any pending live request.

## Detection and capture

The native helper checks macOS Core Audio every three seconds for microphone use by Zoom, Teams, FaceTime, Slack, Discord, Webex, WhatsApp and supported browsers. It checks audio process identifiers without reading calendar data, window titles or browser pages. Detection takes two consecutive samples. The default is **Ask before recording**. Automatic recording and starting at login are separate opt-ins.

Microphone use is a signal, not confirmation of a meeting. Browser dictation can trigger a prompt. Listen-only calls, some browser helpers and muted calls may go undetected. A meeting linked to a detected call finishes after 30 seconds without a recognized input. Disable automatic finish if your call app releases the microphone on mute.

The default records the system microphone and all Mac playback, including notifications and other apps. Use headphones to avoid echo. Choose **Microphone only** for in-person meetings or **Mac audio only** for playback. The transcript labels the audio source. It cannot identify individual speakers. The Mac default microphone replaces the old numeric capture ID.

## Transcription

Open **Settings → Recording** before starting a meeting. Set **Spoken language** to the language of the call. The default is Spanish. Automatic detection can be inaccurate for short phrases.

- **Whisper** is the default. It runs locally on your Mac.
- **OpenAI** uses [gpt-transcribe](https://developers.openai.com/api/docs/guides/speech-to-text/). Enter your [OpenAI API key](https://platform.openai.com/api-keys) and save. This is separate from your assistant login. OpenAI bills API usage. Confirm that participants agree to sharing audio. If you enable **Start automatically**, detected calls can send audio without another prompt.

The app encrypts the key with [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage) using macOS Keychain. It saves the encrypted file in the app data folder, separate from settings and meetings. To replace the key, enter a new one and save. To remove it, select Whisper, turn on **Delete saved OpenAI key on save** and save.

Speech appears after a pause or roughly 7 seconds of continuous speech, plus processing time. A manual request processes buffered speech before asking the model. The app skips common sound labels and shortens extreme repetition in new segments. If transcription fails, the app stops and keeps completed segments. It never switches services automatically.

## AI assistant settings

Sign in with `codex login` or `claude auth login`. Open **Settings → AI assistant** and choose the provider. MeetCortex asks the installed CLI for its models without sending a meeting. Use **Refresh** after changing accounts or updating the CLI. If discovery fails, check that the command works in Terminal. You can still transcribe locally and change recording settings.

- Each provider remembers its own model, reasoning effort and Fast mode. Switching models resets effort to the CLI default and turns Fast mode off. Unsupported options are disabled.
- Codex starts with `gpt-6.2-sol`, medium reasoning and Fast mode. Existing preferences carry over. Claude starts with Sonnet, default effort and Fast mode off.
- [Codex Fast mode](https://developers.openai.com/codex/speed/) and [Claude Fast mode](https://code.claude.com/docs/en/fast-mode) can increase usage or charges. The settings apply to MeetCortex requests. Actual availability depends on your CLI version, model and account.
- The app and `npm run cli -- ask` use the same provider. A failed request never switches providers.

## Continue in Codex

Select Codex under **Settings → AI assistant** and enable **Keep one Codex thread per meeting**. This option starts off. The first live request or final recap creates a named local Codex thread. Later requests for that meeting resume the same ID. Recording alone creates no thread. Live note previews run separately.

Click **Open in Codex** after a response to continue in the desktop app on the same Mac. The [desktop link](https://learn.chatgpt.com/docs/app/commands) opens the thread by ID. If Codex has the thread open for writing, close it before requesting another answer from MeetCortex. You can also disable this setting to use temporary sessions.

The thread retains meeting material, including transcript text, context and personal notes, alongside the conversation. Follow-ups in Codex can use that history. The local meeting still holds the transcript, quotes, tasks and a copy of the replies. Edits and deletions in MeetCortex do not change Codex history. Manage that history separately in Codex.

## Notes and privacy

- MeetCortex keeps audio in memory. Whisper processes it locally. With OpenAI selected, the app sends short WAV clips from each selected source and the optional language hint to OpenAI. It excludes meeting notes and context from transcription requests.
- **Generate notes on finish** is on by default. **Refresh live notes every 5 minutes** is off by default. It runs only when new transcript segments are available. To keep everything local, select Whisper, disable both options, leave Auto replies off and skip AI requests.
- Live help sends your request and the current meeting’s title, brief, personal notes, transcript, open reminders and last eight assistant exchanges to your selected provider. Switching providers during a meeting can share earlier exchanges with the new provider. For long meetings the assistant uses about 80,000 recent transcript characters and up to 16,000 more from earlier matching passages. It may miss older details.
- Every note request sends the current meeting's transcript, title, optional context and personal notes through the selected CLI. A persistent Codex thread also retains previous turns. Review meeting data before enabling this for confidential calls.
- By default, MeetCortex uses [Codex non-interactive mode](https://developers.openai.com/codex/noninteractive/) with temporary sessions and user configuration disabled. Persistent threads use [Codex App Server](https://learn.chatgpt.com/docs/app-server), which loads Codex configuration. Both use saved authentication, a read-only sandbox and a separate working directory with shell tools, web search, apps, plugins and subagents disabled.
- For [Claude Code](https://code.claude.com/docs/en/cli-reference), MeetCortex requests structured JSON in print mode with safe mode, restricted mode, no built-in tools, strict MCP configuration and no session persistence. Organization policies can still apply.
- The app saves plaintext transcripts, context, personal notes, assistant exchanges, reminders, tasks and generated Markdown in `meeting-sessions/`. Preferences are in `settings.json`. Both are ignored by Git. Deleting a meeting removes that local folder. Old transcript segments and Claude responses are still readable. Old system prompt files are ignored.
- Check names, assignments, dates and suggested replies before using them. A source excerpt appears only if it matches the transcript text. A match does not establish that the generated interpretation is correct.

## Build and run

Follow the [installation instructions](../../README.md#get-started) from the repository root. This app shares the root npm lockfile and uses the root `whisper-models/`, `settings.json` and `meeting-sessions/` paths. Existing checkouts need no data migration.

The locally signed app stores the absolute checkout path so the CLI and app share models, preferences and history. You can copy the app to your Applications folder. Keep the checkout in place and rebuild after moving it. This build is for your own Mac. It is not notarized for distribution.

For development, `npm start` bundles the shared UI, compiles the helper and opens Electron. For reliable macOS permission prompts, use the packaged app. Check **System Settings → Privacy & Security** for microphone and system audio access. If the Mac audio track fails, try microphone-only mode. No virtual audio driver is required.

## CLI

Run `npm run native` once first. Use one recorder at a time. The CLI records until Ctrl+C. Run `ask` explicitly to request notes.

```sh
npm run cli -- start "Focus on the release timeline"
MEET_SOURCE=mic LANGUAGE=en npm run cli -- rec
npm run cli -- ask
npm run cli -- status
npm run cli -- log
```

`MEET_SOURCE` accepts `mic`, `system` or `both`. `LANGUAGE` accepts a Whisper language code or `auto`. The CLI recorder always uses local Whisper. It cannot access the app's saved API key. The command-line process may require separate audio permissions.

## Tests

- `npm test` runs offline checks for detection, audio buffering, session isolation, compatibility, CLI model discovery, notes and settings.
- `MEETCORTEX_TEST_THREADS=1 npm run smoke -w apps/meetcortex` also creates a fictional meeting in your local Codex history and checks that live requests and the recap share its thread.
- `npm run smoke` checks key storage with a dummy key and a simulated OpenAI response. It uses macOS speech synthesis, the native audio converter, local Whisper, Electron and real Codex requests. It simulates a Zoom call and exercises the floating control, pause, resume, a reminder, a contextual follow-up, automatic and manual replies, notes and deletion. It uses synthetic data and consumes Codex usage. It writes UI previews to `apps/meetcortex/out/`. It does not test microphone permissions or real call audio.
