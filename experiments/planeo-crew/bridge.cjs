const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("crew", {
  quit: () => ipcRenderer.send("crew:quit"),
  write: (id, text) => ipcRenderer.send("crew:input", id, text),
  listen: (fn) =>
    ipcRenderer.on("crew:output", (_, id, chunk) => fn(id, chunk)),
  act: (crew, key, action) =>
    ipcRenderer.invoke("crew:select", crew, key, action),
});
