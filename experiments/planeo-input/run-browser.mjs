import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const frontend = resolve(here, "../../frontend");
const dep = createRequire(join(frontend, "package.json"));
const { build } = await import(dep.resolve("vite"));
if (!process.argv[2] || process.platform !== "linux")
	throw Error("Use a disposable Linux VM and supply a new output directory");
const out = resolve(process.argv[2]);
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
			rollupOptions: { external: ["electron"], output: { format: "cjs", entryFileNames: "run.cjs" } },
		},
	});
	const child = spawnSync(
		"xvfb-run",
		[
			"-a",
			"-s",
			"-screen 0 1280x900x24 -nolisten tcp",
			dep("electron"),
			"--disable-gpu",
			"--no-sandbox",
			join(home, "bundle", "run.cjs"),
		],
		{
			env: {
				HOME: home,
				PATH: process.env.PATH,
				LANG: "C.UTF-8",
				QA_OUT: out,
				QA_HTML: join(here, "review.html"),
			},
			stdio: "inherit",
			timeout: 120000,
		},
	);
	if (child.error) throw child.error;
	process.exitCode = child.status ?? 1;
} finally {
	rmSync(home, { recursive: true, force: true });
}
