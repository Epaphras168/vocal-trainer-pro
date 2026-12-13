import { describe, expect, it } from 'vitest';
import {
  activeAt,
  centsAt,
  CHORD_SETS,
  CHORD_TYPES,
  describeOff,
  isUnlocked,
  CHORD_PAUSE,
  CHORD_SEC,
  levelName,
  NOTE_GAP,
  NOTE_SEC,
  playbackPlan,
  playsTogether,
  levelCents,
  makeRound,
  MAX_LEVEL,
  nextLevel,
  positionLabels,
  scoreSour,
  soundedMidis,
  SOUR_LEVELS,
  startingLevel,
  TUNE_HOLD,
  tuneSlide,
} from './chords';

function seeded(seed = 3) {
  let a = seed;
  return () => ((a = (a * 1103515245 + 12345) % 2147483648) / 2147483648);
}

describe('levels', () => {
  it('start obvious and end at 3 cents, getting strictly smaller', () => {
    expect(SOUR_LEVELS[0]).toBe(50);
    expect(SOUR_LEVELS[MAX_LEVEL]).toBe(3);
    for (let i = 1; i < SOUR_LEVELS.length; i++) expect(SOUR_LEVELS[i]).toBeLessThan(SOUR_LEVELS[i - 1]);
  });
  it('clamps out-of-range levels', () => {
    expect(levelCents(-4)).toBe(50);
    expect(levelCents(99)).toBe(3);
  });
});

describe('rounds', () => {
  const major = CHORD_SETS[0];
  it('make real chords in a comfortable octave, with exactly one sour note', () => {
    const rand = seeded();
    for (let i = 0; i < 300; i++) {
      const level = i % SOUR_LEVELS.length;
      const r = makeRound(level, CHORD_SETS[3], rand);
      expect(Math.min(...r.midis)).toBeGreaterThanOrEqual(48);
      expect(Math.max(...r.midis)).toBeLessThanOrEqual(72);
      expect(r.off).toBeGreaterThanOrEqual(0);
      expect(r.off).toBeLessThan(r.midis.length);
      expect(Math.abs(r.cents)).toBe(SOUR_LEVELS[level]);
      const sounded = soundedMidis(r);
      sounded.forEach((m, k) => expect(m).toBeCloseTo(k === r.off ? r.midis[k] + r.cents / 100 : r.midis[k], 9));
    }
  });
  it('starts with major triads only', () => {
    const rand = seeded(9);
    for (let i = 0; i < 100; i++) {
      const r = makeRound(0, major, rand);
      expect(r.type.id).toBe('major');
      const low = r.midis[0];
      expect(r.midis.map((m) => m - low)).toEqual([0, 4, 7]);
    }
  });
  it('uses every sour position, in both directions, and never repeats the last position', () => {
    const rand = seeded(5);
    const seen = new Set<number>();
    const dirs = new Set<number>();
    let prev: number | undefined;
    for (let i = 0; i < 200; i++) {
      const r = makeRound(2, major, rand, prev);
      if (prev !== undefined) expect(r.off).not.toBe(prev);
      prev = r.off;
      seen.add(r.off);
      dirs.add(Math.sign(r.cents));
    }
    expect([...seen].sort()).toEqual([0, 1, 2]);
    expect(dirs.size).toBe(2);
  });
  it('four-note chords have four positions', () => {
    const r = makeRound(0, CHORD_SETS[2], seeded(1));
    expect(r.midis).toHaveLength(4);
    expect(positionLabels(4)).toHaveLength(4);
    expect(positionLabels(3)).toEqual(['Low', 'Middle', 'High']);
  });
  it('describes the sour note in words', () => {
    const r = { type: CHORD_TYPES.major, midis: [48, 52, 55], off: 1, cents: -18, level: 3 };
    expect(describeOff(r)).toBe('The middle note was 18 cents flat');
    expect(describeOff({ ...r, cents: 5 })).toBe('The middle note was 5 cents sharp');
  });
});

describe('the staircase', () => {
  it('goes up after two right, down after one wrong, and stays in bounds', () => {
    let s = { level: 0, streak: 0 };
    s = nextLevel(s.level, s.streak, true);
    expect(s).toEqual({ level: 0, streak: 1 });
    s = nextLevel(s.level, s.streak, true);
    expect(s).toEqual({ level: 1, streak: 0 });
    s = nextLevel(s.level, s.streak, false);
    expect(s).toEqual({ level: 0, streak: 0 });
    expect(nextLevel(0, 0, false).level).toBe(0);
    expect(nextLevel(MAX_LEVEL, 1, true).level).toBe(MAX_LEVEL);
  });
  it('settles near the level where you are right about two times in three', () => {
    // A listener who hears everything down to 12 cents (level 4) and guesses at random below that.
    const rand = seeded(11);
    let s = { level: 0, streak: 0 };
    const visited: number[] = [];
    for (let i = 0; i < 400; i++) {
      visited.push(s.level);
      const correct = s.level <= 4 ? true : rand() < 1 / 3;
      s = nextLevel(s.level, s.streak, correct);
    }
    const tail = visited.slice(100);
    const avg = tail.reduce((a, b) => a + b, 0) / tail.length;
    expect(avg).toBeGreaterThan(3.5);
    expect(avg).toBeLessThan(6);
  });
});

describe('scoring and unlocking', () => {
  it('scores the sharpest catch and rewards climbing, not just being right', () => {
    const easy = scoreSour(Array.from({ length: 10 }, () => ({ level: 0, correct: true })));
    const climbed = scoreSour([
      { level: 0, correct: true },
      { level: 1, correct: true },
      { level: 2, correct: true },
      { level: 3, correct: true },
      { level: 4, correct: false },
      { level: 3, correct: true },
      { level: 4, correct: true },
      { level: 5, correct: false },
      { level: 4, correct: true },
      { level: 5, correct: true },
    ]);
    expect(easy.sharpestCents).toBe(50);
    expect(climbed.sharpestCents).toBe(8);
    expect(climbed.earLevel).toBe(6);
    expect(climbed.accuracy).toBeGreaterThan(easy.accuracy);
  });
  it('gives nothing for a game of misses', () => {
    const none = scoreSour(Array.from({ length: 5 }, () => ({ level: 0, correct: false })));
    expect(none).toMatchObject({ correct: 0, best: -1, earLevel: 0, sharpestCents: null, accuracy: 0 });
  });
  it('opens minor/sus at 18 cents and four-note chords at 8 cents', () => {
    const [major, triads, four] = CHORD_SETS;
    expect(isUnlocked(major, 0)).toBe(true);
    expect(isUnlocked(triads, 3)).toBe(false);
    expect(isUnlocked(triads, 4)).toBe(true); // level 4 = caught 18 cents
    expect(isUnlocked(four, 5)).toBe(false);
    expect(isUnlocked(four, 6)).toBe(true); // level 6 = caught 8 cents
  });
  it('starts a notch easier than your best', () => {
    expect(startingLevel(0)).toBe(0);
    expect(startingLevel(1)).toBe(0);
    expect(startingLevel(4)).toBe(2);
    expect(startingLevel(8)).toBe(6);
  });
});

describe('tuning the sour note into place', () => {
  it('holds the sour sound first, then moves steadily to zero without changing sign', () => {
    for (const cents of [-50, -18, -3, 3, 25, 50]) {
      expect(centsAt(cents, 0)).toBe(cents);
      expect(centsAt(cents, TUNE_HOLD)).toBe(cents);
      expect(centsAt(cents, TUNE_HOLD + tuneSlide(cents))).toBe(0);
      expect(centsAt(cents, 99)).toBe(0);
      let prev = Math.abs(cents);
      for (let t = TUNE_HOLD; t <= TUNE_HOLD + tuneSlide(cents); t += 0.05) {
        const now = Math.abs(centsAt(cents, t));
        expect(now).toBeLessThanOrEqual(prev + 1e-9);
        expect(Math.sign(centsAt(cents, t)) || Math.sign(cents)).toBe(Math.sign(cents));
        prev = now;
      }
    }
  });
  it('is halfway through at the middle of the glide', () => {
    expect(centsAt(40, TUNE_HOLD + tuneSlide(40) / 2)).toBeCloseTo(20, 9);
    expect(centsAt(-40, TUNE_HOLD + tuneSlide(40) / 2)).toBeCloseTo(-20, 9);
  });
  it('takes longer for bigger errors, within sensible bounds', () => {
    expect(tuneSlide(3)).toBeGreaterThanOrEqual(1.4);
    expect(tuneSlide(3)).toBeLessThan(tuneSlide(50));
    expect(tuneSlide(50)).toBeLessThanOrEqual(3.2);
  });
});

describe('how the notes are played', () => {
  it('plays together first only on the Easy and Medium levels', () => {
    for (let level = 0; level <= MAX_LEVEL; level++) {
      const name = levelName(level);
      expect(playsTogether(level), `level ${level} (${name})`).toBe(name === 'Easy' || name === 'Medium');
    }
    expect(playsTogether(0)).toBe(true);
    expect(playsTogether(3)).toBe(true);
    expect(playsTogether(4)).toBe(false);
    expect(playsTogether(MAX_LEVEL)).toBe(false);
  });

  it('on harder levels, plays each note on its own, in order, each after the last finished', () => {
    const plan = playbackPlan(3, false);
    expect(plan.segments.map((s) => s.notes)).toEqual([[0], [1], [2]]);
    expect(plan.segments[0].start).toBe(0);
    for (let i = 1; i < 3; i++) expect(plan.segments[i].start - plan.segments[i - 1].start).toBeCloseTo(NOTE_SEC + NOTE_GAP, 9);
    expect(plan.length).toBeCloseTo(plan.segments[2].start + NOTE_SEC, 9);
  });

  it('on easier levels, plays the whole chord first, a pause, then the notes one by one', () => {
    const plan = playbackPlan(3, true);
    expect(plan.segments.map((s) => s.notes)).toEqual([[0, 1, 2], [0], [1], [2]]);
    expect(plan.segments[0]).toMatchObject({ start: 0, dur: CHORD_SEC });
    expect(plan.segments[1].start).toBeCloseTo(CHORD_SEC + CHORD_PAUSE, 9);
    // nothing overlaps
    for (let i = 1; i < plan.segments.length; i++) expect(plan.segments[i].start).toBeGreaterThanOrEqual(plan.segments[i - 1].start + plan.segments[i - 1].dur);
    expect(playbackPlan(4, true).segments).toHaveLength(5);
    expect(playbackPlan(4, false).segments).toHaveLength(4);
  });

  it('says which notes are sounding, and none in the gaps', () => {
    const plan = playbackPlan(3, true);
    expect(activeAt(plan, -0.5)).toEqual([]);
    expect(activeAt(plan, 0.1)).toEqual([0, 1, 2]);
    expect(activeAt(plan, CHORD_SEC + CHORD_PAUSE / 2)).toEqual([]);
    expect(activeAt(plan, plan.segments[1].start + 0.1)).toEqual([0]);
    expect(activeAt(plan, plan.segments[3].start + 0.1)).toEqual([2]);
    expect(activeAt(plan, plan.length + 1)).toEqual([]);
    expect(activeAt(playbackPlan(3, false), 0.1)).toEqual([0]);
  });
});
