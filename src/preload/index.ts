import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type ScannerApi } from '../shared/ipc';

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const result = await ipcRenderer.invoke(channel, ...args) as { ok: true; value: T } | { ok: false; error: string };
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const api: ScannerApi = {
  setZoomDial: enabled => invoke(IPC.setZoomDial, enabled),
  onZoomDial: callback => {
    const listener = (_event: Electron.IpcRendererEvent, direction: number) => callback(direction);
    ipcRenderer.on(IPC.zoomDial, listener);
    return () => { ipcRenderer.removeListener(IPC.zoomDial, listener); };
  },
  getSettings: () => invoke(IPC.getSettings),
  saveSettings: update => invoke(IPC.saveSettings, update),
  importEnv: text => invoke(IPC.importEnv, text),
  testConnection: () => invoke(IPC.testConnection),
  getVault: () => invoke(IPC.getVault),
  identify: (kind, front, back) => invoke(IPC.identify, kind, front, back),
  research: card => invoke(IPC.research, card),
  savePurchase: purchase => invoke(IPC.savePurchase, purchase),
  addSales: (id, sales) => invoke(IPC.addSales, id, sales),
  photoUrl: name => `vault-photo://${encodeURIComponent(name)}`,
  foundImageUrl: id => `found-image://${encodeURIComponent(id)}`,
};

contextBridge.exposeInMainWorld('scanner', api);
