#!/bin/bash

# MeetCortex CLI
#
# NOTE: This shell workflow shares the same session format as the GUI app.
# For day-to-day use, the Electron GUI is preferred: npm start
#
# Usage:
#   ./meetcortex.sh start      Start a new meeting session
#   ./meetcortex.sh rec        Record & transcribe (Ctrl+C to stop)
#   ./meetcortex.sh ask        Analyze latest segment with Claude (streams immediately)
#   ./meetcortex.sh status     Show current session info
#   ./meetcortex.sh log        Show full session log
#
# The system prompt is read from ./system_prompt.txt (next to this script).
# Claude session is created on first ask and resumed on subsequent asks,
# so all context accumulates automatically.
#
# Requirements:
#   - whisper-cpp (brew install whisper-cpp)
#   - Model at ./whisper-models/ggml-base.bin
#   - claude CLI (Claude Code)
#
# Environment variables:
#   CAPTURE_ID  - audio device ID (default: 0)
#   LANGUAGE    - transcription language (default: es)

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MODEL="$SCRIPT_DIR/whisper-models/ggml-base.bin"
SESSIONS_DIR="$SCRIPT_DIR/meeting-sessions"
CAPTURE_ID="${CAPTURE_ID:-0}"
LANGUAGE="${LANGUAGE:-es}"
SESSION_LINK="$SESSIONS_DIR/.current"

# --- Helpers ---

current_session() {
  if [ -L "$SESSION_LINK" ] && [ -d "$(readlink "$SESSION_LINK")" ]; then
    readlink "$SESSION_LINK"
  else
    echo ""
  fi
}

require_session() {
  local session
  session=$(current_session)
  if [ -z "$session" ]; then
    echo "❌ No active session. Run: ./meetcortex.sh start"
    exit 1
  fi
  echo "$session"
}

# --- Commands ---

cmd_start() {
  mkdir -p "$SESSIONS_DIR"
  local timestamp
  timestamp=$(date +"%Y%m%d_%H%M%S")
  local session_dir="$SESSIONS_DIR/session_${timestamp}"
  mkdir -p "$session_dir"

  # Initialize session files
  echo "0" > "$session_dir/segment_counter"
  : > "$session_dir/full_log.md"

  # Write session header
  cat > "$session_dir/full_log.md" <<EOF
# Meeting Session - $(date +"%Y-%m-%d %H:%M")

---

EOF

  # Point current symlink to this session
  rm -f "$SESSION_LINK"
  ln -s "$session_dir" "$SESSION_LINK"

  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "🆕 New meeting session started"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "Session: $session_dir"
  echo ""
  echo "Next steps:"
  echo "  ./meetcortex.sh rec   → start transcribing"
  echo "  ./meetcortex.sh ask   → analyze with Claude"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
}

cmd_rec() {
  local session
  session=$(require_session)

  # Increment segment counter
  local count
  count=$(cat "$session/segment_counter")
  count=$((count + 1))
  echo "$count" > "$session/segment_counter"

  local transcript_file="$session/segment_${count}.txt"

  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "🎙️  Recording segment #$count"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "Language: $LANGUAGE | Device: $CAPTURE_ID"
  echo "File: $transcript_file"
  echo ""
  echo "📢 Transcribing... Press Ctrl+C to stop."
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo ""

  # Trap Ctrl+C
  WHISPER_PID=""
  cleanup() {
    echo ""
    echo "⏹️  Stopping transcription..."
    if [ -n "$WHISPER_PID" ]; then
      kill "$WHISPER_PID" 2>/dev/null
      wait "$WHISPER_PID" 2>/dev/null
    fi
  }
  trap cleanup INT

  # Run whisper-stream
  whisper-stream \
    --model "$MODEL" \
    --capture "$CAPTURE_ID" \
    --language "$LANGUAGE" \
    --keep-context \
    --file "$transcript_file" \
    --step 3000 \
    --length 10000 \
    2>/dev/null &
  WHISPER_PID=$!

  wait $WHISPER_PID 2>/dev/null
  trap - INT

  # Check we got content
  if [ ! -f "$transcript_file" ] || [ ! -s "$transcript_file" ]; then
    echo ""
    echo "⚠️  No content captured in this segment."
    return
  fi

  # Clean transcript
  local clean_content
  clean_content=$(sed '/^$/d; /^\[/d' "$transcript_file" | tr -s ' ')
  echo "$clean_content" > "$transcript_file"

  local word_count
  word_count=$(echo "$clean_content" | wc -w | tr -d ' ')

  # Append to session log
  cat >> "$session/full_log.md" <<EOF
## Segment #$count - $(date +"%H:%M:%S")

$clean_content

EOF

  echo ""
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "✅ Segment #$count saved ($word_count words)"
  echo ""
  echo "Next:"
  echo "  ./meetcortex.sh ask   → analyze with Claude"
  echo "  ./meetcortex.sh rec   → record another segment"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
}

cmd_ask() {
  local session
  session=$(require_session)

  # Get segment count
  local count
  count=$(cat "$session/segment_counter")

  if [ "$count" -eq 0 ]; then
    echo "⚠️  No segments recorded yet. Run: ./meetcortex.sh rec"
    exit 1
  fi

  local latest
  latest=$(cat "$session/segment_${count}.txt" 2>/dev/null)

  local claude_output_file="$session/claude_response_${count}.txt"
  local session_id_file="$session/claude_session_id"
  local system_prompt_file="$SCRIPT_DIR/system_prompt.txt"

  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "💡 Analyzing segment #$count..."
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo ""

  if [ -f "$session_id_file" ]; then
    # Resume existing Claude session, only send the new segment
    local sid
    sid=$(cat "$session_id_file")

    claude -p --resume "$sid" \
      "Nuevo segmento de transcripción (#$count):

$latest" 2>/dev/null | tee "$claude_output_file"
  else
    # First ask, create a new Claude session with system prompt and full context
    local sid
    sid=$(uuidgen | tr '[:upper:]' '[:lower:]')
    echo "$sid" > "$session_id_file"

    local full_log
    full_log=$(cat "$session/full_log.md")

    local claude_args=(-p --session-id "$sid")

    if [ -f "$system_prompt_file" ]; then
      claude_args+=(--system-prompt "$(cat "$system_prompt_file")")
    fi

    claude "${claude_args[@]}" \
      "Transcripción de la reunión hasta ahora:

$full_log" 2>/dev/null | tee "$claude_output_file"
  fi

  # Append Claude's response to the full log
  local response
  response=$(cat "$claude_output_file")
  cat >> "$session/full_log.md" <<EOF
### Claude's Analysis (Segment #$count)

$response

---

EOF

  echo ""
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "✅ Response saved to session log"
  echo ""
  echo "Next:"
  echo "  ./meetcortex.sh rec   → record another segment"
  echo "  ./meetcortex.sh log   → see full session log"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
}

cmd_status() {
  local session
  session=$(current_session)

  if [ -z "$session" ]; then
    echo "No active session. Run: ./meetcortex.sh start"
    return
  fi

  local count
  count=$(cat "$session/segment_counter")
  local total_words=0

  for i in $(seq 1 "$count"); do
    if [ -f "$session/segment_${i}.txt" ]; then
      local w
      w=$(wc -w < "$session/segment_${i}.txt" | tr -d ' ')
      total_words=$((total_words + w))
    fi
  done

  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "📊 Session Status"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "Session:  $(basename "$session")"
  echo "Segments: $count"
  echo "Words:    $total_words"
  echo "Path:     $session"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
}

cmd_log() {
  local session
  session=$(require_session)
  cat "$session/full_log.md"
}

# --- Main ---

case "${1:-}" in
  start)  cmd_start ;;
  rec)    cmd_rec ;;
  ask)    cmd_ask ;;
  status) cmd_status ;;
  log)    cmd_log ;;
  *)
    echo "Usage: ./meetcortex.sh <command>"
    echo ""
    echo "Commands:"
    echo "  start          Start a new meeting session"
    echo "  rec            Record & transcribe (Ctrl+C to stop)"
    echo "  ask            Analyze latest segment with Claude"
    echo "  status         Show current session info"
    echo "  log            Show full session log"
    ;;
esac
