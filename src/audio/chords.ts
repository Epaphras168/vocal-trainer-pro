// Ear training with chords: "Sour note". A chord plays, one of its notes is
// slightly out of tune, and the singer finds which. Everything here is pure
// (no audio, no screen), so it is easy to test.

/** How far off the sour note is, from obvious to nearly impossible. Cents: a hundred to a semitone. */
export const SOUR_LEVELS = [50, 35, 25, 18, 12, 8, 5, 3] as const;

export const MAX_LEVEL = SOUR_LEVELS.length - 1;

export function levelCents(level: number): number {
  return SOUR_LEVELS[Math.min(MAX_LEVEL, Math.max(0, level))];
}

export function levelName(level: number): string {
  if (level <= 1) return 'Easy';
  if (level <= 3) return 'Medium';
  if (level <= 5) return 'Hard';
  if (level === 6) return 'Expert';
  return 'Golden ears';
}

export interface ChordType {
  id: string;
  name: string;
  /** Semitones above the root. */
  intervals: number[];
}

export const CHORD_TYPES: Record<string, ChordType> = {
  major: { id: 'major', name: 'major', intervals: [0, 4, 7] },
  minor: { id: 'minor', name: 'minor', intervals: [0, 3, 7] },
  sus2: { id: 'sus2', name: 'sus2', intervals: [0, 2, 7] },
  sus4: { id: 'sus4', name: 'sus4', intervals: [0, 5, 7] },
  maj7: { id: 'maj7', name: 'major 7th', intervals: [0, 4, 7, 11] },
  dom7: { id: 'dom7', name: 'dominant 7th', intervals: [0, 4, 7, 10] },
  min7: { id: 'min7', name: 'minor 7th', intervals: [0, 3, 7, 10] },
};

export interface ChordSet {
  id: 'major' | 'triads' | 'fourNote' | 'mix';
  name: string;
  blurb: string;
  types: string[];
  /** Needs this "ear level" (see tuneLevel in the game store) before it opens. 0 = always open. */
  unlockAt: number;
}

// The first caught note at 18 cents (level 4) opens minor and sus chords;
// 8 cents (level 6) opens four-note chords.
export const CHORD_SETS: ChordSet[] = [
  { id: 'major', name: 'Major chords', blurb: 'Three notes. The place to start.', types: ['major'], unlockAt: 0 },
  { id: 'triads', name: 'Minor and sus', blurb: 'Three notes, new colours.', types: ['major', 'minor', 'sus2', 'sus4'], unlockAt: 4 },
  { id: 'fourNote', name: 'Four notes', blurb: 'Seventh chords: one more note to check.', types: ['maj7', 'dom7', 'min7'], unlockAt: 6 },
  { id: 'mix', name: 'Everything', blurb: 'Any chord, any time.', types: Object.keys(CHORD_TYPES), unlockAt: 6 },
];

export const isUnlocked = (set: ChordSet, tuneLevel: number): boolean => tuneLevel >= set.unlockAt;

export interface SourRound {
  type: ChordType;
  /** The notes as they should be tuned (MIDI numbers, lowest first). */
  midis: number[];
  /** Which note is out of tune (index into midis). */
  off: number;
  /** Signed: negative is flat, positive is sharp. */
  cents: number;
  level: number;
}

/** The lowest note of every chord sits in C3 to B3, so chords span a comfortable middle of the keyboard. */
export const LOWEST_MIDI = 48;

export function makeRound(level: number, set: ChordSet, rand: () => number = Math.random, previousOff?: number): SourRound {
  const typeId = set.types[Math.floor(rand() * set.types.length)];
  const type = CHORD_TYPES[typeId];
  const low = LOWEST_MIDI + Math.floor(rand() * 12);
  const midis = type.intervals.map((i) => low + i);
  let off = Math.floor(rand() * midis.length);
  // Don't repeat the same position twice in a row: it would be a free guess.
  if (previousOff !== undefined && off === previousOff) off = (off + 1 + Math.floor(rand() * (midis.length - 1))) % midis.length;
  const cents = (rand() < 0.5 ? -1 : 1) * levelCents(level);
  return { type, midis, off, cents, level };
}

/** What each note actually sounds like: the in-tune notes with the sour one nudged. */
export function soundedMidis(round: SourRound): number[] {
  return round.midis.map((m, i) => (i === round.off ? m + round.cents / 100 : m));
}

const NAMES3 = ['Low', 'Middle', 'High'];
const NAMES4 = ['Lowest', 'Low-middle', 'High-middle', 'Highest'];

export const positionLabels = (count: number): string[] => (count === 3 ? NAMES3 : count === 4 ? NAMES4 : Array.from({ length: count }, (_, i) => `Note ${i + 1}`));

export function describeOff(round: SourRound): string {
  const labels = positionLabels(round.midis.length);
  return `The ${labels[round.off].toLowerCase()} note was ${Math.abs(round.cents)} cents ${round.cents > 0 ? 'sharp' : 'flat'}`;
}

/**
 * Staircase: two right in a row makes it harder, one wrong makes it easier.
 * It settles around the level where you're right about 70% of the time, which is your real threshold.
 */
export function nextLevel(level: number, streak: number, correct: boolean): { level: number; streak: number } {
  if (!correct) return { level: Math.max(0, level - 1), streak: 0 };
  if (streak + 1 >= 2) return { level: Math.min(MAX_LEVEL, level + 1), streak: 0 };
  return { level, streak: streak + 1 };
}

export interface SourResult {
  level: number;
  correct: boolean;
}

export interface SourScore {
  correct: number;
  total: number;
  /** Highest level (0-based) answered correctly, or -1. */
  best: number;
  /** "Ear level": best + 1, so 0 means nothing caught yet. This is what gets saved. */
  earLevel: number;
  /** The smallest sour note caught, in cents, or null. */
  sharpestCents: number | null;
  /** Headline 0..100: half how often you were right, half how far up the ladder you got. */
  accuracy: number;
}

export function scoreSour(results: SourResult[]): SourScore {
  const total = results.length;
  const correct = results.filter((r) => r.correct).length;
  const best = results.reduce((b, r) => (r.correct ? Math.max(b, r.level) : b), -1);
  const ratio = total ? correct / total : 0;
  const climb = (best + 1) / SOUR_LEVELS.length;
  return {
    correct,
    total,
    best,
    earLevel: best + 1,
    sharpestCents: best >= 0 ? levelCents(best) : null,
    accuracy: Math.round((ratio * 0.5 + climb * 0.5) * 100),
  };
}

/** Where a new game starts: a notch easier than the best level reached, so it opens with a win. */
export const startingLevel = (earLevel: number): number => Math.min(MAX_LEVEL, Math.max(0, earLevel - 2));

// ---- The correction: after you answer, the sour note is tuned into place ----

/** The sour chord is held this long before the sour note starts to move, so you hear it as it was. */
export const TUNE_HOLD = 0.6;
/** How long the glide into tune takes: longer for bigger errors, so every step is audible. */
export const tuneSlide = (cents: number): number => Math.min(3.2, 1.4 + Math.abs(cents) / 25);
/** Held in tune for this long after the glide, before the clean chord plays. */
export const TUNE_TAIL = 0.7;

/** How many cents are still left to correct `elapsed` seconds after the correction started (signed, same sign as `cents`). */
export function centsAt(cents: number, elapsed: number): number {
  const slide = tuneSlide(cents);
  const done = Math.min(1, Math.max(0, (elapsed - TUNE_HOLD) / slide));
  return cents * (1 - done) + 0; // + 0 turns -0 into 0
}

// ---- How the notes are played: one after another, low to high ----

/** Each note sounds for this long, then a breath of silence before the next. */
export const NOTE_SEC = 1.1;
export const NOTE_GAP = 0.12;

/** Seconds from the start to when each note begins. */
export const noteStarts = (count: number): number[] => Array.from({ length: count }, (_, i) => i * (NOTE_SEC + NOTE_GAP));

/** How long the whole run of notes lasts. */
export const sequenceLength = (count: number): number => count * NOTE_SEC + (count - 1) * NOTE_GAP;

/** Which note is sounding `elapsed` seconds in (null in the gaps and outside the run). Drives which wave lights up. */
export function activeAt(count: number, elapsed: number): number | null {
  if (elapsed < 0) return null;
  const i = Math.floor(elapsed / (NOTE_SEC + NOTE_GAP));
  if (i >= count) return null;
  return elapsed - i * (NOTE_SEC + NOTE_GAP) <= NOTE_SEC ? i : null;
}
