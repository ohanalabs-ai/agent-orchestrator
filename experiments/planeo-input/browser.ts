import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { app, BrowserWindow, WebContentsView } from "electron";
import { AgentBrowserRuntime } from "../../frontend/src/main/agent-browser-runtime";
import { createBrowserViewHost } from "../../frontend/src/main/browser-view-host";
import { containBrowserFrame, normalizedFramePoint } from "../../packages/mobile/lib/browserLiveProtocol";

const out = process.env.QA_OUT!;
const emit = (name: string, b: Buffer | string) => writeFileSync(path.join(out, name), b);
const id = "qa-1";
const rect = { x: 0, y: 0, width: 980, height: 660 };
const html = readFileSync(process.env.QA_HTML!);
const server = createServer((req, res) => {
	if (!["/desktop", "/phone"].includes(req.url!)) return res.writeHead(404).end();
	res.writeHead(200, {
		"Content-Type": "text/html; charset=utf-8",
		"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
	});
	res.end(html);
});
async function main() {
	await app.whenReady();
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const addr = server.address();
	assert(addr && typeof addr === "object");
	const url = "http://127.0.0.1:" + addr.port;
	const window = new BrowserWindow({ show: true, useContentSize: true, autoHideMenuBar: true, ...rect });
	await window.loadURL("data:text/html,<title>QA host</title>");
	let initial = true;
	let view: WebContentsView;
	function FixtureView(options: ConstructorParameters<typeof WebContentsView>[0]) {
		const v = (view = new WebContentsView(options));
		const bounds = v.setBounds.bind(v),
			visible = v.setVisible.bind(v);
		v.setBounds = (r) => bounds(initial ? rect : r);
		v.setVisible = (b) => visible(initial || b);
		return v;
	}
	const handlers = new Map(),
		events = new Map();
	const shellWebContents = { id: 1, focus() {}, send() {}, on() {}, getZoomFactor: () => 1 } as never;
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
		annotatePreloadPath: path.resolve("test/fixtures/browser-action-postconditions/empty-preload.cjs"),
		rendererOrigin: "http://127.0.0.1:1",
	});
	const exec = (action: string, args = {}) => host.execute(id, action, args);
	const read = (source: string) => view.webContents.executeJavaScript(source);
	async function shot(name: string) {
		await wait(180);
		const img = await view.webContents.capturePage();
		assert(!img.isEmpty());
		emit(name + ".png", img.toPNG());
	}
	async function ref(label: string) {
		const snap = (await exec("snapshot", { interactive: true })) as { text: string };
		const line = snap.text.split("\n").find((x) => x.includes('"' + label + '"'));
		const ref = line?.match(/\[ref=(e\d+)\]/)?.[1];
		assert(ref, snap.text);
		return ref;
	}
	async function verify(name: string, value: string) {
		await shot(name + "-after");
		const state = await read(
			'({value:document.querySelector("input").value,status:document.querySelector("output").textContent,events:window.events})',
		);
		emit(name + ".json", JSON.stringify(state, null, 2));
		assert.equal(state.value, value);
		assert.equal(state.status, value + "  ·  Pending human review");
		for (const [evt, field] of [
			["click", "ticket"],
			["input", "ticket"],
			["pointerdown", "prepare"],
			["pointerup", "prepare"],
			["click", "prepare"],
		]) {
			assert(
				state.events.some(([e, f, t]) => e === evt && f === field && t),
				JSON.stringify(state),
			);
		}
		console.log(
			"PASS",
			name,
			"trusted click, input, button pointer down/up and click, exact postcondition",
			state.status,
		);
	}
	try {
		await exec("open", { url: url + "/desktop" });
		const sender = { sender: shellWebContents };
		const { viewId } = await handlers.get("browser:ensure")(sender, id);
		initial = false;
		events.get("browser:setBounds")(sender, { viewId, rect, revision: 1, visible: true });
		await shot("desktop-before");
		const field = await ref("Change reference");
		await exec("hover", { ref: field });
		await exec("click", { ref: field });
		await exec("type", { ref: await ref("Change reference"), text: "SHOP-42" });
		await shot("desktop-typed");
		await exec("click", { ref: await ref("Prepare review") });
		await verify("desktop", "SHOP-42");
		await exec("open", { url: url + "/phone" });
		window.blur();
		await shot("mobile-before");
		const text = (value: string) => host.handleRemoteInput(id, { kind: "text", value });
		await assert.rejects(text("no-stream"), /not active/);
		console.log("PASS detached remote input refused");
		let frames = 0,
			last: Buffer | undefined;
		const errors: string[] = [];
		const state = await host.startLiveStream(id, 1, {
			state() {},
			frame: (f) => {
				frames++;
				last = f.jpeg;
			},
			error: (c, m) => errors.push(c + " " + m),
		});
		let fit = containBrowserFrame({ width: 390, height: 844 }, state);
		assert.equal(normalizedFramePoint(fit, { x: 1, y: 1 }), null);
		await assert.rejects(host.handleRemoteInput(id, { kind: "pointer", phase: "down", x: 2, y: 0 }), /invalid/);
		console.log("PASS letterbox and invalid coordinates refused");
		async function tap(tag: string) {
			const [x, y] = await read(
				'(()=>{const r=document.querySelector("' +
					tag +
					'").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()',
			);
			const point = normalizedFramePoint(fit, {
				x: fit.left + (x * fit.width) / state.width,
				y: fit.top + (y * fit.height) / state.height,
			});
			assert(point);
			for (const phase of ["move", "down", "up"] as const)
				await host.handleRemoteInput(id, { kind: "pointer", phase, ...point, button: "left" });
			await wait(140);
		}
		await tap("input");
		const busy = exec("wait", { ms: 2500 });
		try {
			for (let i = 0; i < 100 && !host.getProfileSwitchInfo(viewId)?.agentActive; i++) await wait(15);
			assert(host.getProfileSwitchInfo(viewId)?.agentActive);
			await assert.rejects(text("conflicting"), /read-only while the agent is active/);
			console.log("PASS agent command blocks concurrent phone typing");
		} finally {
			await busy;
		}
		async function confirmDesktopFocus(expected: boolean) {
			for (let i = 0; i < 100 && window.isFocused() !== expected; i++) await wait(25);
			assert.equal(window.isFocused(), expected, "desktop focus state must be confirmed");
		}
		window.focus();
		view.webContents.focus();
		await confirmDesktopFocus(true);
		await assert.rejects(text("desktop-active"), /Desktop browser control is active/);
		window.blur();
		await confirmDesktopFocus(false);
		await assert.rejects(text("x".repeat(16385)), /Text input is invalid/);
		assert.equal(await read('document.querySelector("input").value'), "");
		console.log("PASS desktop focus and overlong phone text refused without changing the field");
		await tap("input");
		await text("VOTE-17");
		await shot("mobile-typed");
		fit = containBrowserFrame({ width: 844, height: 390 }, state);
		assert(fit.left > 0);
		assert.equal(normalizedFramePoint(fit, { x: 1, y: 195 }), null);
		await tap("button");
		console.log("PASS portrait field and landscape button on one stream");
		await verify("mobile", "VOTE-17");
		await wait(500);
		assert.deepEqual(errors, []);
		assert(last && last[0] === 255 && last[1] === 216, "expected a JPEG from live stream");
		emit("live.jpg", last);
		console.log("PASS", frames, "live frames", state.width, state.height);
		await host.stopLiveStream(id, 1);
		await assert.rejects(text("late"), /not active/);
		console.log("PASS stopped stream refused input");
	} finally {
		host.destroyAll();
		await runtime.dispose();
		window.destroy();
		server.close();
	}
}
main()
	.then(() => app.exit(0))
	.catch((e) => {
		console.error(e);
		app.exit(1);
	});
