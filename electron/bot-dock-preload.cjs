const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("dock", {
  open: (botId) => ipcRenderer.invoke("bot-dock:open", botId),
});
