// The only bridge between the page and the main process. The page itself has no Node access.
// (Sandboxed preload scripts must be CommonJS.)

const { contextBridge, ipcRenderer } = require('electron');

const INCOMING = ['data', 'settings', 'view'];

contextBridge.exposeInMainWorld('bridge', {
  on(channel, listener) {
    if (INCOMING.includes(channel)) ipcRenderer.on(channel, (_event, payload) => listener(payload));
  },
  send(type, payload) {
    ipcRenderer.send('ui', type, payload);
  },
});
