import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Headphones, Lock, Play, RotateCcw, Volume2, Wand2 } from 'lucide-react';
import {
  activeAt,
  centsAt,
  CHORD_SETS,
  describeOff,
  isUnlocked,
  levelCents,
  levelName,
  makeRound,
  nextLevel,
  playbackPlan,
  playsTogether,
  positionLabels,
  scoreSour,
  soundedMidis,
  SOUR_LEVELS,
  startingLevel,
  TUNE_HOLD,
  TUNE_TAIL,
  tuneSlide,
  type ChordSet,
  type PlaybackPlan,
  type SourResult,
  type SourRound,
} from '../../audio/chords';
import { audioNow, playPlan, playTuningIn, sfx, stopChords } from '../../audio/synth';
import { ChordScope } from '../../components/ChordScope';
import { Mascot, type Mood } from '../../components/Mascot';
import { Results } from '../../components/Results';
import { useGame, type Reward } from '../../game/store';
import { DrillFrame } from './DrillFrame';
import '../../exercises/QuizExercise.css';
import './SourNote.css';

// "Sour note": a chord plays and one of its notes is slightly out of tune. Easy and Medium play it together, then note by note; harder levels play the notes one at a time. Tap the one
// that's off. It starts obvious (50 cents) and gets harder as you do well, down
// to 3 cents. No microphone needed, headphones help.

const ROUNDS = 10;

export function SourNote() {
  const nav = useNavigate();
  const tuneLevel = useGame((s) => s.tuneLevel ?? 0);
  const record = useGame((s) => s.recordActivity);
  const [setId, setSetId] = useState<ChordSet['id']>('major');
  const [playing, setPlaying] = useState(false);
  const [result, setResult] = useState<{ results: SourResult[]; reward: Reward } | null>(null);
  const chordSet = CHORD_SETS.find((c) => c.id === setId)!;

  if (result) {
    const score = scoreSour(result.results);
    return (
      <Results
        title={`Sour note · ${chordSet.name}`}
        accuracy={score.accuracy}
        precision={score.accuracy}
        sustain={score.accuracy}
        hideSubs
        reward={result.reward}
        onContinue={() => nav('/practice')}
      >
        <div className="sour__summary card card--tight">
          <p>
            <strong className="num">{score.correct}</strong> of {score.total} caught
          </p>
          <p>
            Sharpest catch: <strong className="num">{score.sharpestCents !== null ? `${score.sharpestCents} cents` : 'none yet'}</strong>
          </p>
          {score.earLevel >= 8 && <p className="sour__gold">Golden ears: you caught a sour note just 3 cents off.</p>}
        </div>
        <button
          className="btn btn--ghost btn--block"
          onClick={() => {
            setResult(null);
            setPlaying(true);
          }}
        >
          <RotateCcw size={18} /> Another round
        </button>
      </Results>
    );
  }

  return (
    <DrillFrame eyebrow="Ear gym" title={playing ? 'Find the sour note' : 'Sour note'}>
      {!playing ? (
        <div className="drill__setup">
          <p className="dim">
            A chord plays and one of its notes is a little out of tune. Tap the one that sounds off. On the easy levels you hear the whole chord, then each note on its own, low to high. On the harder levels you only hear the notes one at a time. It gets harder as you do well, all the way down to 3 cents.
          </p>
          <p className="tip">
            <Headphones size={20} /> Headphones help. On the hard levels the notes come one at a time, so you judge each pitch on its own and the small ones are very small. Cents are hundredths of a semitone.
          </p>
          <div className="sour__ladder" aria-label="How far off the note is, by level">
            {SOUR_LEVELS.map((c, i) => (
              <span key={c} data-reached={tuneLevel > i || undefined} title={levelName(i)}>
                {c}¢
              </span>
            ))}
          </div>
          <p className="mute sour__best">{tuneLevel > 0 ? `Your sharpest catch so far: ${levelCents(tuneLevel - 1)} cents.` : 'You have not caught one yet. Start easy.'}</p>
          <div className="onb__choices">
            {CHORD_SETS.map((c) => {
              const open = isUnlocked(c, tuneLevel);
              return (
                <button key={c.id} className="choice" aria-pressed={setId === c.id} disabled={!open} onClick={() => setSetId(c.id)}>
                  <span className="tile-icon tile-icon--violet">{open ? <Volume2 size={22} /> : <Lock size={22} />}</span>
                  <span className="sour__choice">
                    <strong>{c.name}</strong>
                    <span className="mute">{open ? c.blurb : `Opens when you catch a note ${levelCents(c.unlockAt - 1)} cents off`}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <button className="btn btn--primary btn--lg btn--block" onClick={() => setPlaying(true)}>
            <Play size={20} /> Start
          </button>
        </div>
      ) : (
        <Game
          chordSet={chordSet}
          startLevel={startingLevel(tuneLevel)}
          onDone={(results) => {
            const score = scoreSour(results);
            const reward = record({ kind: 'ear', label: `Sour note · ${chordSet.name}`, accuracy: score.accuracy, precision: score.accuracy, sustain: score.accuracy, tuneLevel: score.earLevel });
            setPlaying(false);
            setResult({ results, reward });
          }}
        />
      )}
    </DrillFrame>
  );
}

type Stage = 'listen' | 'answered';
/** What the answered screen is doing: the sour chord, the glide into tune, then the real chord. */
type Fix = 'sour' | 'tuning' | 'real' | 'done' | null;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function Game({ chordSet, startLevel, onDone }: { chordSet: ChordSet; startLevel: number; onDone: (r: SourResult[]) => void }) {
  const [index, setIndex] = useState(0);
  const [level, setLevel] = useState(startLevel);
  const [streak, setStreak] = useState(0);
  const [round, setRound] = useState<SourRound>(() => makeRound(startLevel, chordSet));
  const [results, setResults] = useState<SourResult[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [heard, setHeard] = useState(false);
  const [sounding, setSounding] = useState(false);
  const [stage, setStage] = useState<Stage>('listen');
  const [fix, setFix] = useState<Fix>(null);
  // Which note is sounding right now, from the audio clock (for the picture only).
  const [active, setActive] = useState<number[]>([]);
  // Cents still left to correct while the glide plays (drives the label only).
  const [liveCents, setLiveCents] = useState(0);
  const alive = useRef(true);
  // Changes whenever playback is cancelled, so a stale correction stops talking to the screen.
  const run = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      run.current++;
      stopChords();
    };
  }, []);

  /** Follows the audio clock and lights the wave of every note that is sounding. */
  const follow = useCallback((at: number, plan: PlaybackPlan, live: () => boolean) => {
    const tick = () => {
      if (!live()) return;
      const elapsed = audioNow() - at;
      setActive((prev) => {
        const now = activeAt(plan, elapsed);
        return prev.length === now.length && prev.every((v, i) => v === now[i]) ? prev : now;
      });
      if (elapsed < plan.length) requestAnimationFrame(tick);
      else setActive([]);
    };
    requestAnimationFrame(tick);
  }, []);

  // Easy and Medium: the whole chord, then each note on its own. Harder levels: each note on its own.
  const planFor = useCallback((r: SourRound) => playbackPlan(r.midis.length, playsTogether(r.level)), []);

  const sound = useCallback(
    async (midis: number[], r: SourRound) => {
      const id = ++run.current;
      const live = () => alive.current && run.current === id;
      const plan = planFor(r);
      stopChords();
      setSounding(true);
      const { at, done } = playPlan(midis, plan);
      follow(at, plan, live);
      await done;
      if (live()) {
        setSounding(false);
        setActive([]);
      }
    },
    [follow, planFor],
  );

  // The lesson in every answer: the sour note on its own slides into tune (the
  // label counts down with it), then the real notes play one by one.
  const teach = useCallback(
    async (r: SourRound) => {
      const id = ++run.current;
      const live = () => alive.current && run.current === id;
      stopChords();
      setSounding(true);
      setFix('sour');
      setLiveCents(r.cents);
      setActive([r.off]);
      const slide = tuneSlide(r.cents);
      const { at, done } = playTuningIn(r.midis[r.off], r.cents, { holdSec: TUNE_HOLD, slideSec: slide, tailSec: TUNE_TAIL });
      // Follow the audio clock so the number and the sound agree.
      const tick = () => {
        if (!live()) return;
        const elapsed = audioNow() - at;
        if (elapsed >= TUNE_HOLD) setFix('tuning');
        setLiveCents(centsAt(r.cents, Math.max(0, elapsed)));
        if (elapsed < TUNE_HOLD + slide) requestAnimationFrame(tick);
        else setLiveCents(0);
      };
      requestAnimationFrame(tick);
      await done;
      if (!live()) return;
      setLiveCents(0);
      setActive([]);
      await wait(300);
      if (!live()) return;
      setFix('real');
      const plan = planFor(r);
      const real = playPlan(r.midis, plan);
      follow(real.at, plan, live);
      await real.done;
      if (!live()) return;
      setFix('done');
      setSounding(false);
      setActive([]);
    },
    [follow, planFor],
  );

  // Each new chord plays by itself once the round starts.
  useEffect(() => {
    setHeard(false);
    const t = setTimeout(() => {
      setHeard(true);
      void sound(soundedMidis(round), round);
    }, 350);
    return () => clearTimeout(t);
  }, [round, sound]);

  const labels = useMemo(() => positionLabels(round.midis.length), [round]);
  // The picture only ever gets the IN-TUNE notes (round.midis), never soundedMidis(round):
  // this is ear training, so nothing on screen may point at the sour note.
  const notes = useMemo(() => round.midis.map((midi, i) => ({ midi, label: labels[i] })), [round, labels]);

  const pick = (i: number) => {
    if (picked !== null || !heard) return;
    const correct = i === round.off;
    setPicked(i);
    setStage('answered');
    void teach(round);
    setResults((r) => [...r, { level: round.level, correct }]);
    sfx(correct ? 'hit' : 'soft');
    const next = nextLevel(level, streak, correct);
    setLevel(next.level);
    setStreak(next.streak);
  };

  const advance = () => {
    if (index + 1 >= ROUNDS) {
      onDone(results);
      return;
    }
    run.current++;
    stopChords();
    setSounding(false);
    setActive([]);
    setFix(null);
    setIndex(index + 1);
    setPicked(null);
    setStage('listen');
    setRound(makeRound(level, chordSet, Math.random, round.off));
  };

  const correct = picked !== null && picked === round.off;
  const mood: Mood = picked === null ? (sounding ? 'listen' : 'idle') : correct ? 'cheer' : 'encourage';
  const label = positionLabels(round.midis.length)[round.off].toLowerCase();
  const direction = round.cents > 0 ? 'down' : 'up';
  const headline = picked === null ? '' : correct ? `Yes! ${describeOff(round)}.` : `Not quite. ${describeOff(round)}.`;
  const message = picked === null ? 'Listen. One note is out of tune. Which one?' : headline;
  const subline =
    picked === null
      ? `${levelName(round.level)} · ${levelCents(round.level)} cents off · ${round.type.name} chord · ${playsTogether(round.level) ? 'together, then one by one' : 'one by one'}`
      : fix === 'real'
        ? 'Now the real notes, one by one. Remember how they sound.'
        : fix === 'done'
          ? 'That is how it should sound.'
          : fix === 'tuning'
            ? `Tuning the ${label} note ${direction}...`
            : `Listen as the ${label} note is tuned ${direction}.`;

  return (
    <div className="sour">
      <div className="quiz__dots" aria-label={`Round ${index + 1} of ${ROUNDS}`}>
        {Array.from({ length: ROUNDS }, (_, k) => (
          <span key={k} data-state={k < results.length ? (results[k].correct ? 'done' : 'miss') : k === index ? 'now' : ''} />
        ))}
      </div>
      <div className="sour__status">
        <Mascot mood={mood} size={84} />
        <div>
          <p className="sour__msg" aria-live="polite">
            {message}
          </p>
          <p className="mute sour__level" aria-live="polite">
            {subline}
          </p>
        </div>
      </div>

      <ChordScope
        notes={notes}
        active={active}
        reveal={stage === 'answered' ? { index: round.off, cents: fix === 'done' || fix === 'real' ? 0 : liveCents } : null}
        picked={picked}
        onPick={pick}
        disabled={!heard}
      />

      <div className="sour__controls">
        {picked === null ? (
          <button className="btn btn--gold" onClick={() => void sound(soundedMidis(round), round)} disabled={sounding || !heard}>
            <Volume2 size={18} /> {sounding ? 'Playing...' : 'Hear it again'}
          </button>
        ) : (
          <>
            <button className="btn btn--gold" onClick={() => void teach(round)} disabled={sounding}>
              <Wand2 size={18} /> {sounding ? 'Playing...' : 'Hear it tuned again'}
            </button>
            <button className="btn" onClick={() => void sound(soundedMidis(round), round)} disabled={sounding}>
              <Volume2 size={18} /> What you heard
            </button>
            <button className="btn" onClick={() => void sound(round.midis, round)} disabled={sounding}>
              <Volume2 size={18} /> In tune
            </button>
          </>
        )}
        {picked !== null && (
          <button className="btn btn--primary sour__next" onClick={advance} autoFocus>
            {index + 1 >= ROUNDS ? 'See my result' : 'Next'} <ArrowRight size={18} />
          </button>
        )}
      </div>
    </div>
  );
}
