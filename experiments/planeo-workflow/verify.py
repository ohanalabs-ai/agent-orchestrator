"""Exercise the connector over stdio and through a clean AO daemon."""

import argparse
import json
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

from review_mcp import CHECKS, PLAN, REVIEW, SURFACES, TARGETS

connector = Path(__file__).resolve().with_name("review_mcp.py")
key = "planeo-review"


def check(ok, message):
    if not ok:
        raise RuntimeError(message)
    print("PASS", message, flush=True)


def stdio():
    msgs = []

    def add(method, **params):
        msgs.append(dict(jsonrpc="2.0", id=len(msgs) + 1, method=method, params=params))

    add("initialize", protocolVersion="2025-06-18")
    add("tools/list")
    for surface in SURFACES:
        for target in TARGETS:
            args = dict(surface=surface, target=target)
            add("tools/call", name=PLAN, arguments=args)
            for observations in [CHECKS] + [
                tuple(c for c in CHECKS if c != missing) for missing in CHECKS
            ]:
                add(
                    "tools/call",
                    name=REVIEW,
                    arguments=dict(args, observed=observations),
                )
    for bad in [
        dict(args, project="other"),
        dict(args, observed=["bad"]),
        dict(args, observed=["after"] * 2),
        dict(args, target="other"),
        dict(args, secret="fake"),
    ]:
        add("tools/call", name=REVIEW, arguments=bad)
    add("tools/call", name="unavailable", arguments={})
    lines = list(map(json.dumps, msgs))
    lines.insert(1, json.dumps(dict(jsonrpc="2.0", method="notifications/initialized")))
    p = subprocess.run(
        [sys.executable, "-I", "-B", str(connector), "qa-board"],
        input="\n".join(lines) + "\n",
        text=True,
        capture_output=True,
        timeout=10,
        check=True,
    )
    replies = [json.loads(x) for x in p.stdout.splitlines()]
    check(
        [x["id"] for x in replies] == list(range(1, len(msgs) + 1)),
        "stdio order and initialization notification",
    )
    check(
        replies[0]["result"]["protocolVersion"] == "2025-06-18"
        and {t["name"] for t in replies[1]["result"]["tools"]} == {PLAN, REVIEW},
        "protocol and both tools",
    )
    for msg, res in zip(msgs[2:-6], replies[2:-6]):
        data = json.loads(res["result"]["content"][0]["text"])
        req = msg["params"]["arguments"]
        missing = set(CHECKS) - set(req.get("observed", []))
        expected = (
            "plan"
            if "observed" not in req
            else "blocked"
            if missing
            else "human_review"
        )
        if (
            data["project"] != "qa-board"
            or data["approval"] is not False
            or data["state"] != expected
            or data["target"] != req["target"]
            or data["surface"] != req["surface"]
            or set(data["missing"]) != missing
        ):
            raise RuntimeError("incorrect gate")
    check(
        all(r.get("error", {}).get("code") == -32602 for r in replies[-6:]),
        "unknown or malformed calls refused",
    )
    print(
        "PASS 6 surface/target combinations, 60 single omissions blocked, no approval"
    )


def daemon(ao, root):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = dict(
        HOME=str(root),
        PATH="/usr/bin:/bin",
        SHELL="/bin/bash",
        LANG="C.UTF-8",
        AO_PORT=str(port),
        AO_RUN_FILE=str(root / "run.json"),
        AO_DATA_DIR=str(root / "data"),
        AO_TELEMETRY_EVENTS="off",
        AO_TELEMETRY_REMOTE="off",
        AO_HARNESS_UPDATE_CHECKS="off",
    )

    def call(*args):
        r = subprocess.run(
            [ao, "--json", *args],
            env=env,
            cwd=root,
            text=True,
            capture_output=True,
            timeout=40,
        )
        if r.returncode:
            raise RuntimeError(r.stderr[:240])
        return json.loads(r.stdout or "{}")

    info = call("serve", "--timeout", "25s")
    check(
        not info["reused"]
        and info["port"] == port
        and info["dataDir"] == env["AO_DATA_DIR"],
        "fresh isolated daemon",
    )
    try:
        for project in ["qa-board", "qa-controls"]:
            repo = root / project
            repo.mkdir()
            for argv in [
                ["init", "-q", "-b", "main"],
                [
                    "-c",
                    "user.name=QA",
                    "-c",
                    "user.email=qa@example.invalid",
                    "commit",
                    "--allow-empty",
                    "-qm",
                    "seed",
                ],
            ]:
                subprocess.run(["git", *argv], cwd=repo, env=env, check=True)
            call(
                "project",
                "add",
                "--id",
                project,
                "--path",
                str(repo),
                "--default-branch",
                "main",
                "--worker-agent",
                "codex",
                "--orchestrator-agent",
                "codex",
            )
        call(
            "connector",
            "add",
            key,
            "--project",
            "qa-board",
            "--",
            sys.executable,
            "-I",
            "-B",
            str(connector),
            "qa-board",
        )
        c = call("connector", "test", key)["connector"]
        check(
            c["projectId"] == "qa-board"
            and c["status"] == "connected"
            and set(c["tools"]) == {PLAN, REVIEW},
            "AO discovered the two tools in the configured project",
        )
        check(call("session", "ls", "--all")["data"] == [], "no agent sessions started")
    finally:
        call("stop")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("ao", type=Path, nargs="?")
    args = parser.parse_args()
    stdio()
    if args.ao:
        with tempfile.TemporaryDirectory() as temp:
            daemon(args.ao.resolve(strict=True), Path(temp))
