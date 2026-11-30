/// <reference types="vite/client" />
import type { ScannerApi } from '../../shared/ipc';

declare global {
  interface Window { scanner: ScannerApi }
}
