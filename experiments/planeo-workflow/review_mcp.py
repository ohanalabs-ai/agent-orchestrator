"""Project-bound, read-only UI rehearsal checklist over newline-delimited stdio MCP."""

import argparse
import json
import re
import sys

SUPPORTED = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
TARGETS = {
    "web": "Identify the browser profile, approved origin and tab. Re-snapshot after every navigation. Use a trusted click and input.",
    "window": "Identify application, PID, window and field in a fresh accessibility snapshot. Never force foreground delivery.",
    "device": "Check the session device lease and app ID. Use only the bound agent-device invocation. Verify a tap and text entry.",
}
SURFACES = ("desktop", "phone")
CHECKS = (
    "route_verified",
    "target_approved",
    "visible_pointer",
    "before",
    "click_or_tap",
    "text_entered",
    "outcome_observed",
    "after",
    "stop_verified",
    "redacted",
)
PLAN = "planeo_ui_plan"
REVIEW = "planeo_ui_review"
base = {
    "surface": {"type": "string", "enum": list(SURFACES)},
    "target": {"type": "string", "enum": list(TARGETS)},
}


def tool(name, description, properties):
    return dict(
        name=name,
        description=description,
        annotations={"readOnlyHint": True, "openWorldHint": False},
        inputSchema=dict(
            type="object",
            properties=properties,
            required=list(properties),
            additionalProperties=False,
        ),
    )


TOOLS = [
    tool(PLAN, "Plan a visible click and type check. No execution.", base),
    tool(
        REVIEW,
        "Check reported milestones for a human handoff. Never grants approval.",
        {
            **base,
            "observed": {
                "type": "array",
                "items": {"type": "string", "enum": list(CHECKS)},
                "uniqueItems": True,
            },
        },
    ),
]


def evaluate(project, name, args):
    if name not in (PLAN, REVIEW) or not isinstance(args, dict):
        raise ValueError
    if set(args) != set(base) | ({"observed"} if name == REVIEW else set()):
        raise ValueError
    surface, target = args["surface"], args["target"]
    if surface not in SURFACES or not isinstance(target, str) or target not in TARGETS:
        raise ValueError
    observed = args.get("observed", [])
    if (
        not isinstance(observed, list)
        or len(observed) > len(CHECKS)
        or any(v not in CHECKS for v in observed)
        or len(set(observed)) != len(observed)
    ):
        raise ValueError
    missing = [c for c in CHECKS if c not in observed]
    return dict(
        project=project,
        surface=surface,
        target=target,
        direction=TARGETS[target],
        supervision="Show the target, live action and stop control. Pause on loss of control or approval.",
        transport="Require an authenticated, paired operator link. Never repurpose a phone as a desktop credential."
        if surface == "phone"
        else "Use the visible session control panel.",
        missing=missing,
        state="plan" if name == PLAN else "blocked" if missing else "human_review",
        approval=False,
        source="self-report only",
    )


def respond(project, msg):
    reply = {"jsonrpc": "2.0", "id": None}

    def reject(code):
        return {
            **reply,
            "error": {
                "code": code,
                "message": "Unsupported request or invalid arguments",
            },
        }

    if (
        not isinstance(msg, dict)
        or msg.get("jsonrpc") != "2.0"
        or not isinstance(msg.get("method"), str)
    ):
        return reject(-32600)
    if "id" not in msg:
        return None
    reply["id"] = msg["id"]
    method = msg["method"]
    params = msg.get("params", {})
    if not isinstance(params, dict):
        return reject(-32602)
    if method == "initialize":
        version = params.get("protocolVersion")
        result = dict(
            protocolVersion=version if version in SUPPORTED else SUPPORTED[0],
            capabilities={"tools": {}},
            serverInfo={"name": "planeo-ui-review", "version": "1.0.0"},
        )
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": TOOLS}
    elif method == "tools/call":
        try:
            answer = evaluate(project, params.get("name"), params.get("arguments"))
        except ValueError:
            return reject(-32602)
        result = {"content": [{"type": "text", "text": json.dumps(answer)}]}
    else:
        return reject(-32601)
    return {**reply, "result": result}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project")
    project = parser.parse_args().project
    if not re.fullmatch("[a-zA-Z0-9_.-]{1,80}", project):
        parser.error("invalid project ID")
    for line in sys.stdin:
        try:
            r = respond(project, json.loads(line))
        except (ValueError, RecursionError):
            r = {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32700, "message": "Malformed JSON"},
            }
        if r:
            print(json.dumps(r), flush=True)
