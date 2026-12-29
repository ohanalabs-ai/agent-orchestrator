"""Populate a fresh, local AO rehearsal. Never spawns an agent or uses a real checkout."""

import json
import socket
import subprocess
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def check(ok, label):
    if not ok:
        raise RuntimeError(label)
    print("PASS", label, flush=True)


def write(path, value):
    path.write_text(
        json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


def run(root, ao):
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
        GIT_CONFIG_NOSYSTEM="1",
    )
    if any((root / f).exists() for f in ("data", "run.json", "folders.json")):
        raise RuntimeError("Expected a new lab without AO state")
    data = json.loads((root / "catalog.json").read_text())
    roster = {
        c["id"]: {
            "group": data["org"],
            "name": c["id"],
            "roles": {k: data["roles"][k]["name"] for k in c["roster"]},
        }
        for c in data["crews"]
    }
    record = {}

    def cli(*args):
        p = subprocess.run(
            [ao, "--json", *args],
            cwd=root,
            env=env,
            capture_output=True,
            text=True,
            timeout=65,
        )
        if p.returncode:
            raise RuntimeError(p.stderr[:180])
        return json.loads(p.stdout or "{}")

    opener = build_opener(ProxyHandler({}), NoRedirect())

    def api(path, data=None):
        req = Request(
            f"http://127.0.0.1:{port}/api/v1/" + path,
            data=json.dumps(data).encode() if data is not None else None,
            headers={"Content-Type": "application/json"},
        )
        try:
            with opener.open(req, timeout=80) as r:
                return json.load(r)
        except HTTPError as e:
            raise RuntimeError(path + " " + e.read().decode()[:260]) from e

    info = cli("serve", "--timeout", "48s")
    check(
        not info["reused"]
        and info["port"] == port
        and info["dataDir"] == env["AO_DATA_DIR"],
        "dedicated loopback AO daemon",
    )
    try:
        for k, c in roster.items():
            pid = "lab-" + k
            code = "claude-code"
            cfg = dict(
                defaultBranch="main",
                worker=dict(agent=code),
                orchestrator=dict(agent=code),
                reviewers=[dict(harness=code)],
                agentConfig=dict(permissions="default"),
                autoInjectCI=False,
                autoInjectReview=False,
                terminateOnPrMerge=False,
                autoReview=False,
            )
            data = dict(
                path=str(root / "projects" / k),
                projectId=pid,
                name=c["group"] + " / " + c["name"],
                config=cfg,
            )
            api("projects", data)
            actual = api("projects/" + pid)["project"]["config"]
            if (
                actual["worker"]["agent"] != code
                or actual["orchestrator"]["agent"] != code
                or actual["reviewers"][0]["harness"] != code
            ):
                raise RuntimeError("harness mismatch")
            for r, role in c["roles"].items():
                result = api(
                    f"projects/{pid}/session-folders", dict(name=role, sessionIds=[])
                )
                if result["folder"]["name"] != role:
                    raise RuntimeError("folder mismatch")
            folders = api("session-folders?project=" + pid)["folders"]
            if {f["name"] for f in folders} != set(c["roles"].values()):
                raise RuntimeError("missing folders")
            record[k] = {f["name"]: f["id"] for f in folders}
            check(
                len(record[k]) == len(c["roles"]),
                f"{pid}, {len(folders)} folders, project read back",
            )
        check(not cli("session", "ls", "--all")["data"], "no live agents")
        write(root / "folders.json", record)
    finally:
        cli("stop")


if __name__ == "__main__":
    run(Path(sys.argv[1]).resolve(), str(Path(sys.argv[2]).resolve()))
