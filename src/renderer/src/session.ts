import type { CardInput, PhotoChoice, Research, ScannedCard } from '../../shared/cards';
import type { Shot } from './capture';

/**
 * One physical card that was scanned.
 *   awaiting-back → identifying → review → queued (in the batch) → saved
 *                            ↘ error      ↘ skipped (already in the vault)
 * Research (found sales and pictures) runs alongside review, right after identification.
 */
export type ItemStatus = 'awaiting-back' | 'identifying' | 'review' | 'error' | 'queued' | 'skipped' | 'saved';

export type ResearchState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'done'; result: Research }
  | { status: 'error'; error: string };

export type Item = {
  id: string;
  at: number;
  front: Shot;
  back: Shot | null;
  status: ItemStatus;
  scan: ScannedCard | null;
  /** The editable new-card entry; created from the scan, changed by the user before it's queued. */
  draft: CardInput | null;
  error: string;
  research: ResearchState;
  /** Found sales (indexes into research.result.sales) chosen for the card's sales history. */
  keep: number[];
  photo: PhotoChoice;
  /** Vault cards whose sales history got this scan's found sales. */
  addedTo: string[];
};

export type Action =
  | { type: 'captured'; item: Item }
  | { type: 'back'; id: string; back: Shot }
  | { type: 'identifying'; id: string }
  | { type: 'identified'; id: string; scan: ScannedCard; draft: CardInput }
  | { type: 'failed'; id: string; error: string }
  | { type: 'edit'; id: string; draft: CardInput }
  | { type: 'status'; id: string; status: ItemStatus }
  | { type: 'research'; id: string; state: ResearchState }
  | { type: 'toggle-sale'; id: string; index: number }
  | { type: 'photo'; id: string; photo: PhotoChoice }
  | { type: 'added-sales'; id: string; cardId: string }
  | { type: 'saved'; ids: string[] }
  | { type: 'remove'; id: string }
  | { type: 'clear' };

const release = (item: Item) => { URL.revokeObjectURL(item.front.url); if (item.back) URL.revokeObjectURL(item.back.url); };

export function reducer(items: Item[], action: Action): Item[] {
  const update = (id: string, patch: (i: Item) => Partial<Item>) => items.map(i => (i.id === id ? { ...i, ...patch(i) } : i));
  switch (action.type) {
    case 'captured': return [action.item, ...items];
    case 'back': return update(action.id, () => ({ back: action.back }));
    case 'identifying': return update(action.id, () => ({ status: 'identifying', error: '' }));
    case 'identified': return update(action.id, () => ({ status: 'review', scan: action.scan, draft: action.draft }));
    case 'failed': return update(action.id, () => ({ status: 'error', error: action.error }));
    case 'edit': return update(action.id, () => ({ draft: action.draft }));
    case 'status': return update(action.id, () => ({ status: action.status }));
    case 'research':
      return update(action.id, i => ({
        research: action.state,
        // Verified sales are kept by default; unverified ones are opt-in.
        ...(action.state.status === 'done' ? { keep: action.state.result.sales.flatMap((s, n) => (s.verified ? [n] : [])), photo: i.photo.kind === 'web' ? { kind: 'scan' } : i.photo, addedTo: [] } : {}),
      }));
    case 'toggle-sale': return update(action.id, i => ({ keep: i.keep.includes(action.index) ? i.keep.filter(n => n !== action.index) : [...i.keep, action.index].sort((a, b) => a - b) }));
    case 'photo': return update(action.id, () => ({ photo: action.photo }));
    case 'added-sales': return update(action.id, i => ({ addedTo: [...i.addedTo, action.cardId] }));
    case 'saved': return items.map(i => (action.ids.includes(i.id) ? { ...i, status: 'saved' } : i));
    case 'remove': {
      const gone = items.find(i => i.id === action.id);
      if (gone) release(gone);
      return items.filter(i => i.id !== action.id);
    }
    case 'clear':
      items.forEach(release);
      return [];
  }
}

export const newItem = (front: Shot, awaitingBack: boolean): Item => ({
  id: crypto.randomUUID(), at: Date.now(), front, back: null,
  status: awaitingBack ? 'awaiting-back' : 'identifying', scan: null, draft: null, error: '',
  research: { status: 'idle' }, keep: [], photo: { kind: 'scan' }, addedTo: [],
});

/** The found sales chosen for the sales history. */
export const keptSales = (item: Item) => (item.research.status === 'done' ? item.keep.map(n => (item.research as { result: Research }).result.sales[n]).filter(Boolean) : []);

export const STATUS_LABEL: Record<ItemStatus, string> = {
  'awaiting-back': 'Flip it: scan the back',
  identifying: 'Identifying…',
  review: 'Needs review',
  error: 'Could not identify',
  queued: 'In batch',
  skipped: 'Skipped',
  saved: 'Saved to vault',
};
