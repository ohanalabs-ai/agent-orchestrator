import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const frontend = resolve(here, "../../frontend");
const dep = createRequire(join(frontend, "package.json"));
const { build } = await import(dep.resolve("vite"));
if (!process.argv[3] || process.platform !== "linux")
  throw Error("Use a disposable Linux VM and supply a new output directory");
const root = resolve(process.argv[2]);
const out = resolve(process.argv[3]);
mkdirSync(out, { mode: 0o700 });
const home = mkdtempSync(join(tmpdir(), "qa-"));
try {
  process.chdir(frontend);
  await build({
    configFile: false,
    logLevel: "error",
    ssr: { noExternal: ["ws"] },
    build: {
      outDir: join(home, "bundle"),
      ssr: join(here, "browser.ts"),
      target: "node20",
      rollupOptions: {
        external: ["electron"],
        output: { format: "cjs", entryFileNames: "run.cjs" },
      },
    },
  });
  const auto = process.argv[4] !== "--show";
  const ui = join(home, "ui");
  mkdirSync(ui);
  for (const name of ["crew.html", "shell.js", "bridge.cjs"])
    copyFileSync(join(here, name), join(ui, name));
  for (const name of ["lib/xterm.js", "css/xterm.css"])
    copyFileSync(
      join(frontend, "node_modules/@xterm/xterm", name),
      join(ui, name.split("/")[1]),
    );
  const child = spawnSync(
    auto ? "xvfb-run" : dep("electron"),
    [
      ...(auto
        ? ["-a", "-s", "-screen 0 1600x1000x24 -nolisten tcp", dep("electron")]
        : []),
      "--disable-gpu",

      join(home, "bundle", "run.cjs"),
    ],
    {
      env: {
        HOME: home,
        PATH: process.env.PATH,
        LANG: "C.UTF-8",
        QA_OUT: out,
        QA_ROOT: root,
        QA_HERE: ui,
        QA_AUTO: auto ? "1" : "0",
        ...(!auto
          ? { DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY }
          : {}),
      },
      stdio: "inherit",
      timeout: auto ? 300000 : undefined,
    },
  );
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
} finally {
  rmSync(home, { recursive: true, force: true });
}
