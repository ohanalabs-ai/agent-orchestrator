import assert from "node:assert/strict";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { ipcMain, app, BrowserWindow, WebContentsView } from "electron";
import { AgentBrowserRuntime } from "../../frontend/src/main/agent-browser-runtime";
import { createBrowserViewHost } from "../../frontend/src/main/browser-view-host";

const root = process.env.QA_ROOT!,
  here = process.env.QA_HERE!;
const load = (name: string) =>
  JSON.parse(readFileSync(path.join(root, name + ".json"), "utf8"));
const catalog = load("catalog"),
  folders = load("folders");
const rect = { x: 878, y: 118, width: 722, height: 620 };
const out = process.env.QA_OUT!;
const capture = process.env.QA_AUTO === "1";
async function main() {
  await app.whenReady();
  const window = new BrowserWindow({
    show: true,
    x: 0,
    y: 0,
    width: 1600,
    height: 1000,
    useContentSize: true,
    autoHideMenuBar: true,
    frame: false,
    resizable: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(here, "bridge.cjs"),
    },
  });
  await window.loadFile(path.join(here, "crew.html"));
  window.webContents.on("will-navigate", (e) => e.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  let id = "",
    revision = 0,
    previous = "";
  const views = new Map<string, WebContentsView>();
  let initial = true;
  let view: WebContentsView;
  function FixtureView(
    options: ConstructorParameters<typeof WebContentsView>[0],
  ) {
    const v = (view = new WebContentsView(options));
    views.set(id, v);
    v.webContents.on("will-navigate", (e, url) => {
      if (!url.startsWith("http://127.0.0.1:25711/")) e.preventDefault();
    });

    const bounds = v.setBounds.bind(v),
      visible = v.setVisible.bind(v);
    v.setBounds = (r) => bounds(initial ? rect : r);
    v.setVisible = (b) => visible(initial || b);
    return v;
  }
  const handlers = new Map(),
    events = new Map();
  const shellWebContents = {
    id: 1,
    focus() {},
    send() {},
    on() {},
    getZoomFactor: () => 1,
  } as never;
  const runtime = new AgentBrowserRuntime({
    binaryPath: path.resolve("agent-browser/agent-browser"),
    dataDir: path.join(process.env.HOME!, "native"),
  });
  const host = createBrowserViewHost({
    mainWindow: window as never,
    shellWebContents,
    ipcMain: {
      handle: (k, h) => handlers.set(k, h),
      on: (k, h) => events.set(k, h),
      removeHandler: (k) => handlers.delete(k),
      off: (k) => events.delete(k),
    } as never,
    shell: {
      openExternal: async () => {
        throw Error("External links disabled");
      },
    },
    WebContentsView: FixtureView as never,
    agentBrowserRuntime: runtime,
    annotatePreloadPath: path.resolve(
      "test/fixtures/browser-action-postconditions/empty-preload.cjs",
    ),
    rendererOrigin: "http://127.0.0.1:1",
  });
  const exec = (action: string, args = {}) => host.execute(id, action, args);
  const read = (source: string) => view.webContents.executeJavaScript(source);
  async function ref(label: string) {
    const snap = (await exec("snapshot", { interactive: true })) as {
      text: string;
    };
    const line = snap.text
      .split("\n")
      .find((x) => x.includes('"' + label + '"'));
    const ref = line?.match(/\[ref=(e\d+)\]/)?.[1];
    assert(ref, snap.text);
    return ref;
  }
  const sender = { sender: shellWebContents };
  const send = (viewId: string, visible: boolean) =>
    events.get("browser:setBounds")(sender, {
      viewId,
      rect,
      revision: ++revision,
      visible,
    });
  const terminals = new Map();
  const own = (e: any) =>
    e.sender === window.webContents &&
    e.senderFrame === window.webContents.mainFrame;
  ipcMain.on("crew:input", (e, key, data) => {
    if (
      !capture &&
      !busy &&
      own(e) &&
      id === key &&
      typeof data === "string" &&
      data.length <= 8192
    )
      terminals.get(key)?.stdin.write(data);
  });
  function attach(key: string, cwd: string) {
    if (terminals.has(key)) {
      return;
    }
    const cmd = "stty rows 8 cols 80; exec /bin/bash --noprofile --norc -i";
    const p = spawn("/usr/bin/script", ["-qefc", cmd, "/dev/null"], {
      cwd,
      env: {
        HOME: process.env.HOME,
        PATH: "/usr/bin:/bin",
        LANG: "C.UTF-8",
        TERM: "xterm-256color",
        PS1: key + " $ ",
        GIT_CONFIG_NOSYSTEM: "1",
      },
    });
    terminals.set(key, p);
    p.on("exit", () => terminals.delete(key));
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", (data) => {
      if (!window.isDestroyed())
        window.webContents.send("crew:output", key, data);
    });
    p.stdin.on("error", () => {});
    p.stdin.write("git status -sb && git log -1 --oneline\r");
  }
  ipcMain.on("crew:quit", (e) => {
    if (!capture && own(e)) window.close();
  });
  const proof = new Map<string, string>();
  let busy = false;
  async function select(slug: string, key: string, action: string) {
    if (busy) throw Error("Wait for the current interaction");
    busy = true;
    try {
      const c = catalog.crews.find((x: any) => x.id === slug);
      assert(
        c &&
          c.roster.includes(key) &&
          [slug, key].every((k) => /^[a-z0-9-]+$/.test(k)),
      );
      const folder = folders[slug][catalog.roles[key].name];
      assert(folder);
      const work = path.join(root, "worktrees", slug, key);
      const branch = (...args: string[]) =>
        execFileSync(
          "git",
          [
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.hooksPath=/dev/null",
            ...args,
          ],
          { cwd: work, encoding: "utf8", timeout: 5000 },
        ).trim();
      assert.equal(branch("branch", "--show-current"), key);

      const url = "http://127.0.0.1:25711/" + slug + "/" + key;
      const next = slug + "-" + key;
      if (id !== next || !views.has(next)) {
        if (previous) send(previous, false);
        if (views.size >= 4 && !views.has(next)) {
          host.destroyAll();
          views.clear();
          proof.clear();
          previous = "";
        }
        id = next;
        initial = !views.has(id);
        if (initial) await exec("open", { url });
        view = views.get(id)!;
        const { viewId } = await handlers.get("browser:ensure")(sender, id);
        initial = false;
        send(viewId, true);
        previous = viewId;
      }
      assert.equal(view.webContents.getURL(), url);
      if (action === "verify") {
        const f = await ref("Change reference");
        await exec("click", { ref: f });
        const populated = await read('document.querySelector("input").value');
        await exec(populated ? "fill" : "type", {
          ref: await ref("Change reference"),
          text: c.ticket,
        });
        await exec("click", { ref: await ref("Prepare review") });
        const state = await read(
          '({status:document.querySelector("output").textContent,events:window.events})',
        );
        assert.equal(state.status, c.ticket + "  ·  Pending human review");
        for (const k of ["pointerdown", "pointerup", "click", "input"]) {
          assert(
            state.events.some(
              ([evt, field, t]: [string, string, boolean]) =>
                evt === k && field === (k === "input" ? "ref" : "review") && t,
            ),
          );
        }
        proof.set(
          id,
          "Verified " +
            c.ticket +
            " · Trusted input, pointer down, up and click.",
        );
        console.log("PASS", id, proof.get(id));
      }
      const payload = {
        catalog,
        slug,
        role: key,
        folder,
        diagram: load("architecture/" + slug),
        proof: proof.get(id),
      };
      await window.webContents.executeJavaScript(
        "window.render(" + JSON.stringify(payload) + ")",
      );
      attach(id, work);
    } finally {
      busy = false;
    }
  }
  ipcMain.handle("crew:select", async (e, slug, key, action) => {
    assert(
      e.sender === window.webContents &&
        e.senderFrame === window.webContents.mainFrame,
    );
    return select(slug, key, action);
  });
  try {
    for (const group of catalog.crews) {
      const keys = new Set(group.roster);
      assert.equal(keys.size, Object.keys(folders[group.id]).length);
      for (const key of keys) {
        const a = load(
          "worktrees/" + group.id + "/" + key + "/.planeo/assignment",
        );
        assert(
          a.crew === group.id &&
            a.role === key &&
            folders[group.id][catalog.roles[String(key)].name],
        );
        const res = await fetch(
          "http://127.0.0.1:25711/" + group.id + "/" + key,
          { redirect: "error" },
        );
        assert(res.ok && (await res.text()).includes(group.ticket));
      }
      console.log(
        "PASS",
        group.id,
        keys.size,
        "role bindings, worktree records and local contexts",
      );
    }
    if (!capture) {
      await select(catalog.crews[0].id, "distinguished", "open");
      await new Promise((resolve) => window.once("closed", resolve));
      return;
    }
    let count = 0;
    for (const group of catalog.crews) {
      for (const [key, panel] of [
        ["distinguished", "Board"],
        ["principal", "Handoffs"],
        ["ui", "Architecture"],
        ["ui", "Files"],
        ["ui", "Security"],
        ["ui", "Memory"],
        ["github", "Brief"],
      ]) {
        await select(
          group.id,
          key,
          key === "ui" && panel === "Architecture" ? "verify" : "open",
        );
        await window.webContents.executeJavaScript(
          "window.panel(" + JSON.stringify(panel) + ")",
        );
        const labels = await window.webContents.executeJavaScript(
          'document.getElementById("list").innerText',
        );
        for (const r of group.roster)
          assert(labels.includes(catalog.roles[r].name));
        await wait(580);
        const buffer = await window.webContents.executeJavaScript(
          'Array.from(document.querySelectorAll("#term>div:not([hidden]) .xterm-rows")).map(el=>el.innerText).join("")',
        );
        assert(buffer.includes("Bind " + key + " to " + group.id), buffer);
        execFileSync("import", [
          "-window",
          "root",
          path.join(
            out,
            String(++count).padStart(2, "0") +
              "-" +
              group.id +
              "-" +
              panel +
              ".png",
          ),
        ]);
        console.log("PASS", group.id, key, panel, "all names in renderer");
      }
    }
    for (const group of catalog.crews) {
      for (const key of group.roster) {
        await select(group.id, key, "open");
        assert.equal(
          await read('document.querySelector("main>b").textContent'),
          catalog.roles[key].name,
        );
        assert(
          await window.webContents.executeJavaScript(
            'document.getElementById("profile").innerText.includes(' +
              JSON.stringify(catalog.roles[key].name) +
              ")",
          ),
        );
      }
      console.log(
        "PASS",
        group.id,
        "selected all",
        group.roster.length,
        "contexts in Electron including reserve specialists",
      );
    }
    assert.equal(
      terminals.size,
      catalog.crews.reduce((sum: number, g: any) => sum + g.roster.length, 0),
    );
    console.log(
      "PASS",
      terminals.size,
      "independent terminals held in this window",
    );
  } finally {
    for (const proc of terminals.values()) proc.kill();
    host.destroyAll();
    await runtime.dispose();
    if (!window.isDestroyed()) window.destroy();
  }
}
main()
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
