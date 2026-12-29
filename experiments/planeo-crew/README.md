# Two crews in the Orchestrator Electron host

This opt-in Linux test mounts the production BrowserView host and agent-browser runtime in a separate Electron window. It uses the AO HTTP API to create two projects and 38 empty role folders in a disposable daemon. The renderer reads a snapshot of those folders after the daemon stops. No change to the default application, agent startup or account selection. There are no provider calls.

Use an isolated Linux desktop with Python 3.10+, Node 24, Go matching backend/go.mod, npm, Git, bash, util-linux script, Xvfb, xauth and ImageMagick with import. Allow 1600×1000. Use trusted, unmodified lab data only. The terminals are real local shells under your OS user, including filesystem permissions. An empty HOME is not a sandbox. Do not use customer code or paste secrets. Use only one test server on the specified port.

From the AO checkout, put this directory at experiments/planeo-crew. The fork includes synthetic inputs in that directory. In the private kit use LAB pointing to the absolute crew-verification directory instead.

```bash
set -eu
LAB=${LAB:-"$PWD/experiments/planeo-crew"}
EXT="$PWD/experiments/planeo-crew"
RUN=$(mktemp -d)
(cd backend && go build -o "$RUN/ao" ./cmd/ao)
(cd frontend && npm ci && npm run browser-runtime:prepare)
python3 -B "$LAB/build.py" "$RUN/lab"
python3 -B "$EXT/register.py" "$RUN/lab" "$RUN/ao"
python3 -B "$LAB/preview.py" > "$RUN/preview.log" 2>&1 &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null || true' EXIT
sleep 1
kill -0 "$SERVER"
node "$EXT/run.mjs" "$RUN/lab" "$RUN/screens"
node "$EXT/run.mjs" "$RUN/lab" "$RUN/interactive" --show
```

Run in a fresh shell to make the EXIT trap local. Each invocation needs a new output directory. If a runtime download fails, check the official package checksums and the matching Linux architecture. The first run creates 14 captures on Xvfb, verifies pointer events on two review pages and selects all 38 role contexts. The second opens an interactive window in your desktop display. Click the crew and role, inspect its board, handoffs and files, then Verify with pointer. Type git status -sb in Focus terminal. Click × to exit. Stop the preview by exiting that shell.

Browser pages are synthetic and loopback only. Each role uses a distinct AO session key. A bounded cache clears all browser views when a fifth distinct view opens. Do not assume cookie isolation or long-term browser retention. Brief is an unsent, window-local draft. Board and handoffs model a proposed plan. Architecture reads a supplied sequence, not a live source scan. Memory and Security show requirements, not active enforcement. Terminals live for this window. The app is built for a trusted test OS account and does not provision an agent sandbox. Verify production account and workspace policy separately.
