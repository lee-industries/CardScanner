import { categoryLabel, VAULT_CATEGORIES, type VaultCard, type VaultCategory } from '../../shared/cards';

export const CATEGORY_TILE: Record<VaultCategory, { icon: string; hint: string }> = {
  Pokemon: { icon: '⚡', hint: 'Raw cards & slabs: grade and cert #' },
  Baseball: { icon: '⚾', hint: 'MLB & prospects' },
  Basketball: { icon: '🏀', hint: 'NBA & WNBA' },
  Football: { icon: '🏈', hint: 'NFL & college' },
};

const ORDER: VaultCategory[] = ['Pokemon', 'Baseball', 'Basketball', 'Football'];

type Props = { vault: VaultCard[] | null; onPick: (category: VaultCategory) => void };

/** First screen: every scanning session is one type of card, like a batch in Cardfolio's Add cards wizard. */
export function CategoryPicker({ vault, onPick }: Props) {
  const count = (c: VaultCategory) => vault?.filter(card => card.category === c).length;
  return (
    <div className="picker">
      <h2>What are you scanning?</h2>
      <p className="muted">Every card in this session is that type. You can switch between batches.</p>
      <div className="tiles">
        {ORDER.filter(c => VAULT_CATEGORIES.includes(c)).map(c => (
          <button key={c} className="tile" onClick={() => onPick(c)}>
            <span className="tile-icon" aria-hidden>{CATEGORY_TILE[c].icon}</span>
            <span className="tile-name">{categoryLabel(c)}</span>
            <span className="tile-hint">{CATEGORY_TILE[c].hint}</span>
            <span className="tile-count">{count(c) === undefined ? ' ' : `${count(c)} in your vault`}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
