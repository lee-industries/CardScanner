import type { NewPurchase, Research, ScannedCard, SaleRecord, FoundSale, VaultCard, VaultCategory } from './cards';

export type Settings = {
  /** Which keys are saved (the keys themselves never reach the page). */
  has: { database: boolean; blob: boolean; openai: boolean };
  /** Must match how the Blob store was created in Vercel (Cardfolio uses private). */
  blobAccess: 'private' | 'public';
  /** Camera deviceId; empty for the default camera. */
  cameraId: string;
  /** Scan each card's back too (flip the card between scans). */
  captureBack: boolean;
  /** Default purchase source for saved batches. */
  source: string;
  visionModel: string;
  searchModel: string;
};

export type SettingsUpdate = Partial<Omit<Settings, 'has'>> & { databaseUrl?: string; blobToken?: string; openaiKey?: string };

/** Result of Test connection: one line per service. */
export type ConnectionReport = {
  database: { ok: true; cards: number } | { ok: false; error: string };
  blob: { ok: true } | { ok: false; error: string };
  openai: { ok: true } | { ok: false; error: string };
};

/** Everything the page can ask the main process for (exposed as window.scanner). */
export type ScannerApi = {
  setZoomDial(enabled: boolean): Promise<boolean>;
  onZoomDial(callback: (direction: number) => void): () => void;
  getSettings(): Promise<Settings>;
  saveSettings(update: SettingsUpdate): Promise<Settings>;
  /** Reads DATABASE_URL, BLOB_READ_WRITE_TOKEN and OPENAI_API_KEY out of pasted .env text. */
  importEnv(text: string): Promise<Settings>;
  testConnection(): Promise<ConnectionReport>;
  getVault(): Promise<VaultCard[]>;
  identify(kind: VaultCategory, front: Uint8Array, back: Uint8Array | null): Promise<ScannedCard>;
  research(card: ScannedCard): Promise<Research>;
  /** Saves new cards as one purchase (uploads photos, then one database transaction). */
  savePurchase(purchase: NewPurchase): Promise<VaultCard[]>;
  /** Adds found sales to a saved card's sales history (skips ones it already has). */
  addSales(cardId: string, sales: FoundSale[]): Promise<VaultCard>;
  /** URL for a saved card's photo (served from Blob by the main process). */
  photoUrl(name: string): string;
  /** URL for a picture the research found. */
  foundImageUrl(id: string): string;
};

export type { SaleRecord };

export const IPC = {
  zoomDial: 'camera:zoom-dial',
  setZoomDial: 'camera:set-zoom-dial',
  getSettings: 'settings:get',
  saveSettings: 'settings:save',
  importEnv: 'settings:import-env',
  testConnection: 'settings:test',
  getVault: 'vault:read',
  identify: 'scan:identify',
  research: 'scan:research',
  savePurchase: 'vault:save-purchase',
  addSales: 'vault:add-sales',
} as const;
