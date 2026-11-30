import { isSports, type CardInput, type Category, type ScannedCard, type VaultCategory } from '../shared/cards';

/**
 * A scanned card as a new vault card entry, following the database rules:
 * the sports parallel comes from `variant`; Pokémon cards carry no sports fields; raw cards no grade or cert.
 * `kind` is the session's card type, which wins over what the AI read; `category` is where it's saved
 * (that type, or the Want List).
 */
export function toCardInput(scan: ScannedCard, photos: string[], kind: VaultCategory = scan.category, category: Category = kind): CardInput {
  const sports = isSports(kind);
  const graded = scan.condition === 'Graded';
  return {
    category,
    name: scan.name.trim(),
    set: scan.set.trim(),
    number: scan.number.trim(),
    condition: scan.condition,
    grade: graded ? scan.grade.trim() : '',
    cert: graded ? scan.cert.trim() : '',
    cost: 0,
    availability: 'Available',
    photos,
    parallel: sports ? scan.variant.trim() : '',
    serial: sports ? scan.serial.trim() : '',
    unnumbered: sports && scan.unnumbered,
    traits: sports ? scan.traits : [],
  };
}

/** The database rules (name and set required, lengths, cert format). */
export { cardProblem as draftProblem } from './records';

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
