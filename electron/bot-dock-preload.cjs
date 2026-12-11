const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("dock", {
  act: (action) => ipcRenderer.invoke("bot-dock:act", action),
});
