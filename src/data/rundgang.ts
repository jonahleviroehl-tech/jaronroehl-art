import artworks from './artworks.json';

export type Artwork = (typeof artworks)[number] & { relatedBlogSlug?: string };

/**
 * Der Rundgang: Diese Werke bekommen eine eigene Stellwand, in dieser Reihenfolge.
 * Alles, was hier nicht steht, hängt automatisch im Salon am Ende der Halle.
 */
const WALLS: { id: string; wall: string }[] = [
  { id: 'mann-von-stuhl', wall: '#A9A2B4' },
  { id: 'sucht', wall: '#D4C5B2' },
  { id: 'koch', wall: '#A8B5A0' },
  { id: 'fischtube', wall: '#A9A2B4' },
  { id: 'joker-ungeschminkt', wall: '#D4C5B2' },
];

/** Reihenfolge der Salonhängung. Nicht genannte Werke werden hinten angehängt. */
const SALON_ORDER = [
  'sherlock-holmes',
  'huhn-und-kueken',
  'travis-scott',
  'fischeimer',
  'mann-am-klavier',
  'patrick-mahomes',
  'denis-rodman',
  'hsv-maskottchen',
];

const all = artworks as Artwork[];

export const stops = WALLS.flatMap(({ id, wall }) => {
  const work = all.find((a) => a.id === id);
  return work ? [{ work, wall }] : [];
});

const rank = (id: string) => (SALON_ORDER.indexOf(id) + 1 || 99);

export const salon = all
  .filter((a) => !WALLS.some((w) => w.id === a.id))
  .sort((a, b) => rank(a.id) - rank(b.id));

/** „Öl auf Leinwand, 90 × 130 cm, 2025“ */
export const caption = (a: Artwork) =>
  [a.medium, a.dimensions?.replace(/\s*x\s*/, ' × '), a.year].filter(Boolean).join(', ');

export const altText = (a: Artwork) => `${a.title}, ${caption(a)}, von Jaron Röhl`;

/** Wurzel der Fläche in Metern. Bestimmt, wie groß ein Werk im Verhältnis zu den anderen hängt. */
export const scaleOf = (a: Artwork) => {
  const [w, h] = (a.dimensions ?? '50 x 50').split('x').map((d) => parseFloat(d.replace(',', '.')) / 100);
  return Math.sqrt(w * h);
};

/** Ölbilder bekommen einen Goldrahmen, Arbeiten auf Papier ein Passepartout. */
export const isPaper = (a: Artwork) => a.medium.includes('Papier');
