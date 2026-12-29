const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const terms = new Map(),
  drafts = new Map();
function terminal(id) {
  if (!terms.has(id)) {
    const t = new Terminal({
      fontFamily: "monospace",
      fontSize: 14,
      rows: 8,
      cols: 80,
      scrollback: 200,
      allowProposedApi: false,
      theme: {
        background: "#111315",
        foreground: "#d3e4dc",
        cursor: "#8de3c3",
      },
    });
    const box = document.createElement("div");
    $("term").appendChild(box);
    t.open(box);
    t.onData((chunk) => window.crew.write(id, chunk));
    terms.set(id, { box, t });
  }
  for (const [key, { box }] of terms) box.hidden = id !== key;
}
window.crew.listen((id, data) => terms.get(id)?.t.write(data));
let view = "Board",
  current;
const row = (left, right) =>
  '<div class="row"><span>' +
  esc(left) +
  "</span><small>" +
  esc(right) +
  "</small></div>";
async function choose(c, r, a = "open") {
  $("outcome").textContent = "Checking " + c + " / " + r + "…";
  try {
    await window.crew.act(c, r, a);
  } catch (e) {
    $("outcome").textContent = e.message;
  }
}
window.render = (data) => {
  current = data;
  const { catalog: d, slug, role: r, folder, diagram, proof } = data,
    c = d.crews.find((x) => x.id === slug),
    p = d.roles[r];
  $("org").textContent = d.org;
  $("list").replaceChildren();
  function button(target, html, fn, cls = "") {
    const b = document.createElement("button");
    b.className = cls;
    b.innerHTML = html;
    b.onclick = fn;
    $(target).append(b);
  }
  for (const group of d.crews)
    button(
      "list",
      (group === c ? "▾" : "▸") +
        " &nbsp; " +
        esc(group.id) +
        '<small style="margin-left:auto">' +
        group.roster.length +
        "</small>",
      () => choose(group.id, "distinguished"),
      "group " + (c === group ? "on" : ""),
    );
  const name = (k) => d.roles[k].name,
    active = c.active;
  for (const [title, keys] of [
    ["Assigned to " + c.ticket, active],
    ["Available to hire", c.roster.filter((k) => !active.includes(k))],
  ]) {
    $("list").insertAdjacentHTML(
      "beforeend",
      "<h4>" + esc(title) + " · " + keys.length + "</h4>",
    );
    for (const k of keys)
      button(
        "list",
        "<b>" +
          esc(
            name(k)
              .split(" ")
              .map((w) => w[0])
              .slice(0, 2)
              .join(""),
          ) +
          "</b>" +
          esc(name(k)) +
          (r === k ? '<span style="margin-left:auto">●</span>' : ""),
        () => choose(slug, k),
        r === k ? "on" : "",
      );
  }
  $("profile").innerHTML =
    "<strong>" +
    esc(c.ticket) +
    "</strong> &nbsp; <small>" +
    esc(c.repository) +
    "</small><h1>" +
    esc(p.name) +
    "</h1><small>Required route &nbsp; / &nbsp; " +
    esc(d.routes[r === "ui" ? "ui" : "code"]) +
    "</small><p>" +
    esc(p.mission) +
    "</p>";
  $("tabs").replaceChildren();
  for (const k of [
    "Brief",
    "Board",
    "Handoffs",
    "Architecture",
    "Memory",
    "Security",
    "Files",
  ])
    button(
      "tabs",
      k,
      () => {
        view = k;
        window.render(current);
      },
      k === view ? "on" : "",
    );
  const list = active.map(name);
  let main = "";
  if (view === "Brief") {
    main =
      "<h2>Private draft · local to this window</h2><p>" +
      esc(c.goal) +
      '</p><textarea id="draft" aria-label="Local draft" style="width:100%;height:148px;background:#24272c;color:white;font:inherit;padding:12px;border:1px solid #41464d"></textarea><p>Copy into the approved harness only after verifying its account. No send action.</p>';
  } else if (view === "Board") {
    main =
      "<h2>" +
      esc(c.title) +
      "</h2><p>" +
      esc(c.goal) +
      '</p><div class="grid">' +
      [
        ["Intake", list.slice(0, 2)],
        ["Proposed", list.slice(2, -1)],
        ["Review", [list.at(-1), "Human owner"]],
      ]
        .map(
          ([title, rows]) =>
            "<div><strong>" +
            title +
            "</strong>" +
            rows.map((t) => "<p>" + esc(t) + "</p>").join("") +
            "</div>",
        )
        .join("") +
      "</div><small>Planned work only. No pull request or approval issued.</small>";
  } else if (view === "Handoffs") {
    main =
      "<h2>Delegation order</h2>" +
      [...list, "Human owner"]
        .map((n, i) =>
          row(
            i + 1 + "   " + n,
            i === list.length
              ? "Approval gate"
              : i === 0
                ? "Intake"
                : i === 1
                  ? "Decompose"
                  : "Evidence → next owner",
          ),
        )
        .join("");
  } else if (view === "Architecture") {
    const who = (id) => diagram.participants.find((p) => p.id === id).label;
    main =
      "<h2>Archify sequence · design input</h2>" +
      diagram.messages
        .map((m) => row(who(m.from) + " → " + who(m.to), m.label))
        .join("") +
      "<p>Design assumptions only. Verify against the repository before accepting.</p>";
  } else if (view === "Memory") {
    main =
      "<h2>Rekorda · planned evidence</h2>" +
      row("Observation", c.goal) +
      row("OKF scope", d.org + " / " + slug) +
      row("Graph", c.ticket + " → " + r + " → evidence") +
      row("Source", c.repository) +
      row("Retention", "No writes in rehearsal") +
      "<p>Live observations and Neo4j are disconnected.</p>";
  } else if (view === "Security") {
    main =
      "<h2>Human controls</h2>" +
      row("Review policy", c.policy) +
      row("Assigned cluster", c.cluster + " · disconnected") +
      row("Evidence", "Image identity, SBOM, test receipt") +
      row("Credential scope", "None") +
      row("Merge and deploy", "Blocked") +
      row("Additional repositories", c.held.join(", ") || "None") +
      "<p>No finding, scan or compliance claim is implied.</p>";
  } else {
    main =
      "<h2>Filesystem</h2><pre>" +
      esc(
        "projects/" +
          slug +
          "/crew.json\narchitecture/" +
          slug +
          ".json\nroles/" +
          r +
          ".json\nworktrees/" +
          slug +
          "/" +
          r +
          "/\n  AGENTS.md\n  CLAUDE.md\n  .planeo/assignment.json\n\nAO folder  " +
          folder,
      ) +
      "</pre>";
  }
  $("detail").innerHTML = main;
  $("policy").innerHTML =
    "<h2>Workspace</h2>" +
    row("Shared MCPs", d.tools.join(" · ") + "  /  off") +
    row(
      "Agent status",
      active.includes(r) ? "Assigned · idle" : "Available · idle",
    ) +
    row("Approval", c.policy);
  if (view === "Brief") {
    const id = slug + "/" + r;
    $("draft").value =
      drafts.get(id) ??
      c.ticket +
        " · " +
        p.mission +
        " Return evidence and request human review.";
    $("draft").oninput = (e) => drafts.set(id, e.target.value);
  }
  $("url").textContent = "127.0.0.1:25711/" + slug + "/" + r;
  $("run").onclick = () => choose(slug, r, "verify");
  $("refresh").onclick = () => terms.get(slug + "-" + r).t.focus();
  $("probe").textContent = "Terminal  /  " + slug + "  /  " + r;
  terminal(slug + "-" + r);
  $("outcome").textContent =
    proof || "Waiting for a pointer test. No agent session started.";
};
window.panel = (k) => {
  view = k;
  window.render(current);
};

$("quit").onclick = () => window.crew.quit();
