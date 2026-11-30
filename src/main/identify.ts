/** Reads a card from its scan photos with OpenAI vision, using the session type's workflow prompt. */
import { TRAITS, type ScannedCard, type Trait, type VaultCategory } from '../shared/cards';
import { AiError, callOpenAi } from './net';
import { getSettings } from './settings';
import { workflow } from './workflows';
import { differentSet } from './workflows/pokemon';

const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['found', 'matchesType', 'name', 'set', 'number', 'year', 'variant', 'language', 'condition', 'grade', 'cert', 'serial', 'traits', 'confidence', 'notes'],
  properties: {
    found: { type: 'boolean' }, matchesType: { type: 'boolean' },
    name: { type: 'string' }, set: { type: 'string' }, number: { type: 'string' }, year: { type: 'string' },
    variant: { type: 'string' }, language: { type: 'string' },
    condition: { type: 'string', enum: ['Raw', 'Graded'] },
    grade: { type: 'string' }, cert: { type: 'string' }, serial: { type: 'string' },
    traits: { type: 'array', items: { type: 'string', enum: [...TRAITS] } },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    notes: { type: 'string' },
  },
} as const;

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const dataUrl = (jpeg: Uint8Array) => `data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`;
const image = (jpeg: Uint8Array) => ({ type: 'image_url', image_url: { url: dataUrl(jpeg), detail: 'high' } });

export async function identifyCard(category: VaultCategory, front: Uint8Array, back: Uint8Array | null): Promise<ScannedCard> {
  const flow = workflow(category);
  const body = await callOpenAi('chat/completions', {
    model: getSettings().visionModel || 'gpt-5-mini',
    reasoning_effort: 'low',
    messages: [
      { role: 'system', content: flow.identifyPrompt(category) },
      { role: 'user', content: [
        { type: 'text', text: back ? 'First image: card front. Second image: card back. Identify the card.' : 'Card front. Identify the card.' },
        image(front),
        ...(back ? [image(back)] : []),
      ] },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'card_identity', strict: true, schema: SCHEMA } },
  }, 60_000, 'Identifying the card');

  let raw: Record<string, unknown>;
  try { raw = JSON.parse(body.choices?.[0]?.message?.content ?? ''); }
  catch { throw new AiError('OpenAI returned an unreadable answer. Please try again.'); }

  const sports = flow.id === 'sports';
  const graded = raw.condition === 'Graded';
  const traits = Array.isArray(raw.traits) ? TRAITS.filter(t => (raw.traits as unknown[]).includes(t)) : [];
  const card: ScannedCard = {
    found: raw.found === true,
    category,
    matchesType: raw.matchesType !== false,
    name: text(raw.name, 120),
    set: text(raw.set, 120),
    number: text(raw.number, 40).replace(/^#\s*/, ''),
    year: text(raw.year, 4),
    variant: text(raw.variant, 60),
    language: text(raw.language, 30),
    condition: graded ? 'Graded' : 'Raw',
    grade: graded ? text(raw.grade, 40) : '',
    cert: graded ? text(raw.cert, 20).replace(/\D/g, '') : '',
    serial: sports ? text(raw.serial, 20).replace(/^#\s*/, '').replace(/\s+/g, '') : '',
    traits: sports ? traits as Trait[] : [],
    unnumbered: false,
    confidence: raw.confidence === 'high' || raw.confidence === 'medium' ? raw.confidence : 'low',
    notes: text(raw.notes, 300),
  };

  // Pokémon: vision often misreads set symbols, but name + collector number usually pins the set down exactly.
  if (flow.id === 'pokemon' && card.found) {
    const official = await flow.official(card);
    if (official.setName && (!card.set || differentSet(card.set, official.setName))) {
      card.notes = `Set corrected to ${official.setName} from the card number (AI read "${card.set || 'unknown'}").`;
      card.set = official.setName;
    }
  }
  return card;
}
