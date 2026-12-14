// The only door between the shell page and the main process.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("solina", {
  onStatus: (handler) => {
    const listener = (_event, status) => handler(status);
    ipcRenderer.on("status", listener);
    return () => ipcRenderer.removeListener("status", listener);
  },
  getStatus: () => ipcRenderer.invoke("status:get"),
  copyCode: () => ipcRenderer.invoke("copy:code"),
  openPairing: () => ipcRenderer.invoke("pair:open"),
  openSite: () => ipcRenderer.invoke("site:open"),
  confirmPairing: () => ipcRenderer.invoke("pair:confirm"),
  restartBridge: () => ipcRenderer.invoke("bridge:restart"),
  openLink: (url) => ipcRenderer.invoke("link:open", url),
});
