import { workflowFor, type VaultCategory } from '../../shared/cards';
import { pokemon } from './pokemon';
import { sports } from './sports';
import type { CardWorkflow } from './types';

export const workflow = (category: VaultCategory): CardWorkflow => (workflowFor(category) === 'pokemon' ? pokemon : sports);
export type { CardWorkflow, ResearchQuery } from './types';
