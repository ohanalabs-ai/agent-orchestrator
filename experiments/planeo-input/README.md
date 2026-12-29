# Reproduce click and type in Orchestrator

This is a lab for the stock host. No production imports point here. Use a fresh, single-user Linux x86-64 VM with no accounts, credentials, shared displays or existing AO daemon. Run as a regular user. Each command requires a **new** output directory. No agent, model or external service is needed during the run.

## Embedded browser and mobile input

From the repository root, use Node 24 and the Electron runtime libraries plus Xvfb, xauth and installed fonts. Review the pinned dependencies before installing. Mobile dependencies supply the Expo base tsconfig for the shared input mapping. The browser test follows the upstream Electron integration runner and uses Chromium's `--no-sandbox` only inside this disposable VM. Never use the runner for third-party pages. It serves two fixed local routes, starts a separate X display and uses a fresh profile. Xvfb alone is not a security boundary.

```sh
(cd packages/mobile && npm ci --ignore-scripts)
(cd frontend && npm ci --ignore-scripts && node node_modules/electron/install.js && npm run browser-runtime:prepare)
node experiments/planeo-input/run-browser.mjs "$PWD/web-results"
```

Tested against Electron 44.13.1 and the repository-pinned agent-browser 0.45.0. If the Node downloader is behind an enterprise proxy, install your approved CA. Keep release checksum verification enabled.

* Desktop uses the production Electron view host and agent-browser. It snapshots, hovers, clicks, types SHOP-42, snapshots again and clicks Prepare review.
* Mobile uses the mobile package's letterbox mapping for a 390 × 844 control surface, the live stream and the same host's remote input handler. It taps a field, inserts VOTE-17, refits the view to 844 × 390 and taps the button. The field must stay empty during a concurrent agent command, desktop browser focus and an oversized text attempt. It must reject out-of-frame input, input without a stream and input after stop. The saved JPEG comes from the stream. This tests two frame geometries in one process. A real orientation event needs a paired phone.
* Check the PNGs and JSON events. Both pages must report the exact reference pending human review. The input and click events must carry DOM isTrusted. This browser flag distinguishes browser-generated events from script dispatch. It says nothing about operator identity. The fixture draws the orange ring.
* The harness supplies shell IPC and layout, reads back geometry and outcomes, and invokes the host in process. It does not pair a phone, traverse the network relay or start a model. The loopback fixture has no submission endpoint.

## Native app

Use Go as specified in backend/go.mod, Node, Xvfb, xauth, xfwm4, dbus-run-session, AT-SPI, GTK 3, and system Python 3.10+ with Tk, gi and the GTK introspection bindings. For Debian these include python3-tk, python3-gi, gir1.2-gtk-3.0 and at-spi2-core. Use a trusted Linux release of [Cua Driver](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.88.0). The tested archive cua-driver-rs-0.88.0-linux-x86_64-cli.tar.gz has SHA-256 `5b397253b1a5ee42c0b3639007bc6ceb57dc354e30d8a7af28c37e40e73f7ac8`. Verify before extracting. Supply the absolute path to the extracted cua-driver executable.

```sh
(cd backend && go build -o ../ao-lab ./cmd/ao)
driver=/absolute/path/to/cua-driver
bash experiments/planeo-input/run-native.sh "$PWD/ao-lab" "$driver" "$PWD/gtk-results" gtk
bash experiments/planeo-input/run-native.sh "$PWD/ao-lab" "$driver" "$PWD/tk-results" tk
```

The script owns its temporary HOME, local AO daemon and X display. It confirms the computer-use off switch, enables it only on that daemon, verifies a PID and window, then checks that foreground input and typing without a field token are refused. GTK uses a fresh accessibility token for the text field, reads back SHOP-42, tests stale-token rejection, and presses the identified button. Tk independently checks a coordinate click at geometry reported by the test widget. No keyboard input is sent to Tk. GTK may discard background coordinate clicks on Xvfb. Do not force foreground delivery. The script disables computer use, checks denial and stops its daemon. Review device status separately. A real simulator, emulator or paired phone requires its own test.

Discard the VM after the run. Do not commit output directories, binaries or profiles.
