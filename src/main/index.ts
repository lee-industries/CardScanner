import { app, BrowserWindow, globalShortcut, ipcMain, protocol, session, shell } from 'electron';
import { join } from 'node:path';
import { saleGrade, toSaleRecord } from '../core/records';
import type { FoundSale, NewPurchase, ScannedCard, VaultCategory } from '../shared/cards';
import { IPC, type ConnectionReport, type SettingsUpdate } from '../shared/ipc';
import { addSalesToCard, countCards, insertPurchase, readVault } from './db';
import { identifyCard } from './identify';
import { checkOpenAi } from './net';
import { checkBlob, readPhoto, savePhoto } from './photos';
import { cachedImage, researchCard } from './research';
import { parseEnv, publicSettings, saveSettings } from './settings';

/**
 * vault-photo://<name>  a saved card's photo, read from Blob with the stored token.
 * found-image://<id>    a picture the research downloaded (kept in memory until saved or discarded).
 */
protocol.registerSchemesAsPrivileged([
  { scheme: 'vault-photo', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'found-image', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;

let zoomDialEnabled = false;
function releaseZoomDial() {
  globalShortcut.unregister('VolumeUp');
  globalShortcut.unregister('VolumeDown');
}
function bindZoomDial(win: BrowserWindow): boolean {
  releaseZoomDial();
  if (!zoomDialEnabled || !win.isFocused()) return false;
  const up = globalShortcut.register('VolumeUp', () => win.webContents.send(IPC.zoomDial, 1));
  const down = globalShortcut.register('VolumeDown', () => win.webContents.send(IPC.zoomDial, -1));
  if (!up || !down) releaseZoomDial();
  return up && down;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#0b0b0d',
    title: 'Card Scanner',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.on('focus', () => { bindZoomDial(win); });
  win.on('blur', releaseZoomDial);
  win.on('closed', releaseZoomDial);
  // Sale and price-guide links open in the browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
}

function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>) {
  // Errors cross IPC as plain messages; the page shows them as-is.
  ipcMain.handle(channel, async (_event, ...args) => {
    try { return { ok: true, value: await fn(...(args as A)) }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  });
}

const settle = async (check: () => Promise<unknown>) => {
  try { await check(); return { ok: true as const }; }
  catch (error) { return { ok: false as const, error: error instanceof Error ? error.message : String(error) }; }
};

async function testConnection(): Promise<ConnectionReport> {
  const [database, blob, openai] = await Promise.all([
    countCards().then(cards => ({ ok: true as const, cards }), (error: Error) => ({ ok: false as const, error: error.message })),
    settle(checkBlob),
    settle(checkOpenAi),
  ]);
  return { database, blob, openai };
}

/** Uploads each card's photo, then saves the purchase and cards in one database transaction. */
async function savePurchase(purchase: NewPurchase) {
  const cards = [];
  for (const entry of purchase.cards) {
    let photos: string[] = [];
    if (entry.photo.kind === 'scan' && entry.scanJpeg) photos = [await savePhoto(entry.scanJpeg, 'jpg')];
    if (entry.photo.kind === 'web') {
      const image = cachedImage(entry.photo.imageId);
      if (!image) throw new Error('A chosen internet picture is no longer available. Pick the scan photo or search again.');
      photos = [await savePhoto(image.bytes, image.ext)];
    }
    const grade = saleGrade(entry.card);
    cards.push({ card: entry.card, photos, sales: entry.sales.map(s => toSaleRecord(s, grade)) });
  }
  return insertPurchase(purchase, cards);
}

app.whenReady().then(() => {
  handle(IPC.setZoomDial, (enabled: boolean) => {
    zoomDialEnabled = enabled === true;
    const win = BrowserWindow.getFocusedWindow();
    releaseZoomDial();
    return win ? bindZoomDial(win) : false;
  });
  // Only the camera is ever granted; everything else is refused.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(permission === 'media' && 'mediaTypes' in details && (details.mediaTypes ?? []).every(t => t === 'video'));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');

  protocol.handle('vault-photo', req => readPhoto(new URL(req.url).hostname));
  protocol.handle('found-image', req => {
    const image = cachedImage(new URL(req.url).hostname);
    return image ? new Response(new Uint8Array(image.bytes), { headers: { 'Content-Type': MIME[image.ext] } }) : new Response(null, { status: 404 });
  });

  handle(IPC.getSettings, () => publicSettings());
  handle(IPC.saveSettings, (update: SettingsUpdate) => saveSettings(update));
  handle(IPC.importEnv, (text: string) => {
    const update = parseEnv(String(text));
    if (!Object.keys(update).length) throw new Error('No DATABASE_URL, BLOB_READ_WRITE_TOKEN or OPENAI_API_KEY found in that text.');
    return saveSettings(update);
  });
  handle(IPC.testConnection, () => testConnection());
  handle(IPC.getVault, () => readVault());
  handle(IPC.identify, (kind: VaultCategory, front: Uint8Array, back: Uint8Array | null) => identifyCard(kind, front, back));
  handle(IPC.research, (card: ScannedCard) => researchCard(card));
  handle(IPC.savePurchase, (purchase: NewPurchase) => savePurchase(purchase));
  handle(IPC.addSales, (id: string, sales: FoundSale[]) => addSalesToCard(String(id), sales));

  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('will-quit', releaseZoomDial);
