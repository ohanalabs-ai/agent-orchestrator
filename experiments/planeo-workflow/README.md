# UI verification with an AO project connector

The current Go version of Orchestrator supports MCP connectors. The earlier npm plugin loader is gone. This extension adds two read-only tools and an opt-in skill. It does not modify the desktop binary or add a global connector.

## Prove it before use

From the repository root on Linux with Git, Go as pinned in backend/go.mod and Python 3.10+:

```sh
(cd backend && go build -o ../ao-lab ./cmd/ao)
python3 -B experiments/planeo-workflow/verify.py "$PWD/ao-lab"
```

Without the argument the script checks only the stdio protocol. With the argument it also starts a disposable AO daemon, creates two empty local Git projects, verifies connector discovery scoped to qa-board, checks no sessions started and stops the daemon. No account or model is needed. It checks configuration scope, not cross-user authorization. The direct stdio tests make real tools/call requests separately.

## Add it to a disposable UI project

Review the skill and the connector. Put their trusted source outside any agent-writable worktree. Set PROJECT to the approved project's AO ID. Use a new connector key per project. AO assigns connectors to new sessions. Start a fresh session only after identity, project and provider policy are verified.

```sh
PROJECT=qa-board
KEY=review-$PROJECT
SOURCE="$PWD/experiments/planeo-workflow"
ao connector add "$KEY" --project "$PROJECT" -- "$(command -v python3)" -I -B "$SOURCE/review_mcp.py" "$PROJECT"
ao connector test "$KEY"
```

Expected tools are planeo_ui_plan and planeo_ui_review. For harnesses that discover SKILL.md, copy the reviewed planeo-ui directory into a trusted project under .agents/skills or .claude/skills as appropriate. Keep sensitive enforcement outside repository instructions. Otherwise load the skill explicitly as the session procedure.

Example request for a new managed session:

> Use planeo-ui to verify the release form with a synthetic reference. Show your next click. Confirm the field and the pending-review state, then stop. Report any missing operator controls. Do not submit anything externally.

The checklist separates the supervising surface (desktop or phone) from the target (web, window or device). For example, plan with {"surface":"phone","target":"web"}. Review with those fields plus an observed array. Missing observations block readiness. A complete report routes to human review and always returns approval=false. Unknown fields, including a caller-provided project, are refused. The project label comes from the launch argument. Only the host can authenticate callers. This server stores nothing, opens no sockets, reads no worktree and takes no actions. Self-reported checks cannot verify identity, stop input, authenticate evidence, issue approvals or enforce policy on another tool.

For rollback use `ao connector remove "$KEY"` and remove only your installed copy of the skill. Close sessions that previously saw the connector. The unrelated planeo-input experiment can be run independently.
