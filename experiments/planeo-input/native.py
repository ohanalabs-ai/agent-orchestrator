"""Run only under run-native.sh on a disposable Linux test machine."""

from pathlib import Path
from urllib.request import Request, build_opener, ProxyHandler
from urllib.error import HTTPError
import json
import os
import re
import socket
import subprocess
import sys
import time


def tk_fixture():
    import tkinter as tk

    w = tk.Tk()
    w.title("Release review · QA fixture")
    w.geometry("600x350")
    w.configure(background="#edf4f1")

    def label(text, font):
        v = tk.Label(
            w, text=text, background="#edf4f1", foreground="#103535", font=font
        )
        v.pack(anchor="w", padx=30, pady=(14, 0))
        return v

    label("PLANEO    /    NATIVE WINDOW    •    TK", "Sans 11 bold")
    label("Request a release review", "Sans 20 bold")
    label("Change reference    /    Local fixture only", "Sans 12")
    field = tk.Entry(w, font="Sans 14")

    def field_pressed(e):
        status.configure(text="Change reference selected")
        Path("selected").write_text("field")

    field.bind("<ButtonPress-1>", field_pressed)
    field.pack(fill="x", padx=30, pady=12, ipady=6)

    def clicked():
        if field.get() == "SHOP-42":
            status.configure(text="SHOP-42  ·  Pending human review")
            Path("reviewed").write_text(field.get())

    button = tk.Button(
        w,
        text="Prepare review",
        command=clicked,
        bg="#066b60",
        fg="white",
        font="Sans 12 bold",
    )
    button.pack(fill="x", padx=30, ipady=5)
    status = label("Waiting for a reference", "Sans 12")

    def ready():
        def center(control):
            return {
                "x": control.winfo_x() + control.winfo_width() // 2,
                "y": control.winfo_y() + control.winfo_height() // 2,
            }

        Path("geometry.json").write_text(json.dumps([center(field), center(button)]))

    w.after(400, ready)
    w.mainloop()


def fixture():
    import gi

    gi.require_version("Gtk", "3.0")
    from gi.repository import Gtk

    window = Gtk.Window(title="Release review · QA fixture")
    window.set_default_size(600, 350)
    window.set_border_width(28)
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=14)
    window.add(box)

    def label(s):
        v = Gtk.Label(xalign=0)
        v.set_markup(s)
        box.pack_start(v, False, False, 0)
        return v

    label(
        '<span foreground="#047469"><b>PLANEO     /     QA LAB     •     NATIVE WINDOW</b></span>'
    )
    label('<span size="x-large"><b>Request a release review</b></span>')
    label("Add a change reference to the local queue. No external actions.")
    field = Gtk.Entry()
    field.set_placeholder_text("Change reference")
    field.get_accessible().set_name("Change reference")
    box.pack_start(field, False, False, 0)
    button = Gtk.Button(label="Prepare review")
    box.pack_start(button, False, False, 0)
    status = label("Waiting for a reference")

    def clicked(*args):
        if field.get_text() == "SHOP-42":
            status.set_text("SHOP-42 • Pending human review")
            Path("reviewed").write_text(field.get_text())

    button.connect("clicked", clicked)
    window.show_all()
    window.present()

    def ready():
        def center(control):
            x, y = control.translate_coordinates(window, 0, 0)
            return {
                "x": x + control.get_allocated_width() // 2,
                "y": y + control.get_allocated_height() // 2,
            }

        Path("geometry.json").write_text(json.dumps([center(field), center(button)]))
        return False

    from gi.repository import GLib

    GLib.timeout_add(400, ready)
    Gtk.main()


def check(condition, message):
    if not condition:
        raise RuntimeError(message)
    print("PASS", message, flush=True)


def run(ao, out):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    os.environ.update(
        AO_DATA_DIR=str(Path.cwd() / "data"),
        AO_PORT=str(port),
        AO_RUN_FILE=str(Path.cwd() / "run.json"),
        AO_TELEMETRY_EVENTS="off",
        AO_HARNESS_UPDATE_CHECKS="off",
        AO_TELEMETRY_REMOTE="off",
    )
    http = build_opener(ProxyHandler({}))

    def request(route, data=None, method=None):
        req = Request(
            f"http://127.0.0.1:{port}/api/v1/" + route,
            method=method,
            data=json.dumps(data).encode() if data is not None else None,
            headers={"Content-Type": "application/json"},
        )
        try:
            with http.open(req, timeout=55) as r:
                return json.load(r)
        except HTTPError as e:
            raise RuntimeError(e.read().decode()[:500]) from e

    def cli(*opts):
        p = subprocess.run(
            [ao, "--json", *opts], capture_output=True, text=True, timeout=50
        )
        if p.returncode:
            raise RuntimeError(p.stderr[:300])
        return json.loads(p.stdout or "{}")

    info = cli("serve", "--timeout", "25s")
    check(
        not info["reused"]
        and info["port"] == port
        and info["dataDir"] == os.environ["AO_DATA_DIR"],
        "new isolated daemon",
    )

    def action(name, args=None):
        return request(
            "computer-use/call",
            dict(sessionId="qa-input", target="local", tool=name, arguments=args or {}),
        )

    def enable(on):
        request("settings/computer-use", {"enabled": on}, "PATCH")

    def denied(name, args, expected):
        try:
            action(name, args)
        except RuntimeError as exc:
            check(expected in str(exc), expected + " denied")
            return
        raise RuntimeError("expected refusal")

    gui = subprocess.Popen([sys.executable, __file__, "fixture"])
    try:
        print("DEVICE", json.dumps(cli("device", "status"))[:450], flush=True)
        print("DRIVER", str(request("computer-use/status"))[:350], flush=True)
        denied("list_windows", {}, "COMPUTER_USE_DISABLED")
        enable(True)
        for _ in range(80):
            if Path("geometry.json").exists():
                break
            time.sleep(0.1)
        field, _ = json.loads(Path("geometry.json").read_text())
        windows = action("list_windows")["result"]["windows"]
        w = next(
            v for v in windows if v["pid"] == gui.pid and "QA fixture" in v["title"]
        )
        target = dict(pid=gui.pid, window_id=w["window_id"])

        def observe(name):
            r = action("get_window_state", target)
            image = Path(r["images"][0]["path"]).resolve()
            check(
                image.is_relative_to(Path.cwd() / "data/computer-use"),
                "observation inside test profile",
            )
            (out / (name + image.suffix)).write_bytes(image.read_bytes())
            return r["result"]

        state = observe("before")
        denied(
            "click",
            {**target, **field, "delivery_mode": "foreground"},
            "COMPUTER_USE_FOREGROUND_DISABLED",
        )
        denied(
            "type_text",
            {**target, "text": "SHOP-42"},
            "COMPUTER_USE_TEXT_TARGET_REQUIRED",
        )
        if os.getenv("QA_TOOLKIT") == "gtk":

            def token(snapshot, role):
                match = re.search(r"\[(\d+)\] " + role, snapshot["tree_markdown"])
                if not match:
                    raise RuntimeError("missing " + role)
                return {"element_token": snapshot["snapshot_id"] + ":" + match.group(1)}

            field_token = token(state, 'text "Change reference"')
            action("type_text", {**field_token, "text": "SHOP-42"})
            time.sleep(0.25)
            typed = observe("typed")
            check(
                "SHOP-42" in typed["tree_markdown"],
                "native typing confirmed by readback",
            )
            denied("type_text", {**field_token, "text": "late"}, "stale_element_token")
            action("click", token(typed, 'button "Prepare review"'))
            time.sleep(0.25)
            observe("after")
            check(
                Path("reviewed").read_text() == "SHOP-42",
                "exact native input and review action",
            )
        else:
            action("click", {**target, **field})
            time.sleep(0.3)
            check(
                Path("selected").read_text() == "field",
                "Tk fixture received window-bound click",
            )
            observe("selected")
        enable(False)
        denied("list_windows", {}, "COMPUTER_USE_DISABLED")
    finally:
        gui.terminate()
        gui.wait(timeout=4)
        try:
            enable(False)
        finally:
            cli("stop")


if __name__ == "__main__":
    if os.getenv("QA_XVFB") != "1" or Path.home() != Path.cwd() / "home":
        raise SystemExit("use run-native.sh")
    if sys.argv[1] == "fixture":
        (fixture if os.getenv("QA_TOOLKIT") == "gtk" else tk_fixture)()
    else:
        run(sys.argv[1], Path(sys.argv[2]))
