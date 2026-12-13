import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Headphones, Lock, Play, RotateCcw, Volume2 } from 'lucide-react';
import {
  CHORD_SETS,
  describeOff,
  isUnlocked,
  levelCents,
  levelName,
  makeRound,
  nextLevel,
  positionLabels,
  scoreSour,
  soundedMidis,
  SOUR_LEVELS,
  startingLevel,
  type ChordSet,
  type SourResult,
  type SourRound,
} from '../../audio/chords';
import { playChord, sfx } from '../../audio/synth';
import { ChordScope } from '../../components/ChordScope';
import { Mascot, type Mood } from '../../components/Mascot';
import { Results } from '../../components/Results';
import { useGame, type Reward } from '../../game/store';
import { DrillFrame } from './DrillFrame';
import '../../exercises/QuizExercise.css';
import './SourNote.css';

// "Sour note": a chord plays and one note is slightly out of tune. Tap the one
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
            A chord plays and one note is a little out of tune. Tap the one that sounds off. It starts easy and gets harder as you do well, all the way down to 3 cents.
          </p>
          <p className="tip">
            <Headphones size={20} /> Headphones make a big difference, and the small ones are very small. Cents are hundredths of a semitone.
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
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const sound = useCallback(async (midis: number[]) => {
    setSounding(true);
    await playChord(midis);
    if (alive.current) setSounding(false);
  }, []);

  // Each new chord plays by itself once the round starts.
  useEffect(() => {
    setHeard(false);
    const t = setTimeout(() => {
      setHeard(true);
      void sound(soundedMidis(round));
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
    setIndex(index + 1);
    setPicked(null);
    setStage('listen');
    setRound(makeRound(level, chordSet, Math.random, round.off));
  };

  const correct = picked !== null && picked === round.off;
  const mood: Mood = picked === null ? (sounding ? 'listen' : 'idle') : correct ? 'cheer' : 'encourage';
  const message =
    picked === null
      ? 'Listen. One note is out of tune. Which one?'
      : correct
        ? `Yes! ${describeOff(round)}.`
        : `Not quite. ${describeOff(round)}.`;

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
          <p className="mute sour__level">
            {levelName(round.level)} · {levelCents(round.level)} cents off · {round.type.name} chord
          </p>
        </div>
      </div>

      <ChordScope
        notes={notes}
        playing={sounding}
        reveal={stage === 'answered' ? { index: round.off, cents: round.cents } : null}
        picked={picked}
        onPick={pick}
        disabled={!heard}
      />

      <div className="sour__controls">
        <button className="btn btn--gold" onClick={() => void sound(soundedMidis(round))} disabled={sounding || !heard}>
          <Volume2 size={18} /> {sounding ? 'Playing...' : picked === null ? 'Hear it again' : 'Hear what you heard'}
        </button>
        {picked !== null && (
          <button className="btn" onClick={() => void sound(round.midis)} disabled={sounding}>
            <Volume2 size={18} /> Hear it in tune
          </button>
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
