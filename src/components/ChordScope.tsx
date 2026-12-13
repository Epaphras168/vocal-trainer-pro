import { useEffect, useRef } from 'react';
import { Check, X } from 'lucide-react';
import { midiToFreq, midiToName } from '../audio/notes';
import './ChordScope.css';

// The chord as animated waves, one lane per note, and each lane is also the
// button you tap to say "that one's off".
//
// THIS IS EAR TRAINING, SO THE PICTURE MUST NEVER HELP. Every lane is drawn
// from the IN-TUNE note and moves exactly like the others: nothing wobbles,
// drifts or colours differently for the sour note, before or after the answer.
// After you answer, the right lane is only labelled (and the others dimmed).
// The component is never given the detuned pitch, so it couldn't leak it.

export interface ScopeNote {
  label: string;
  midi: number;
}

interface Props {
  notes: ScopeNote[];
  /** Which notes are sounding right now (from the audio clock); empty in the gaps. Timing only; says nothing about pitch. */
  active: number[];
  /** Set only once the singer has answered. `cents` is signed (negative = flat) and counts down to 0 as the note is tuned. Used for the label, never to draw the wave. */
  reveal: { index: number; cents: number } | null;
  picked: number | null;
  onPick: (index: number) => void;
  disabled?: boolean;
}

const LANE_COLORS = ['--accent', '--gold', '--teal', '--pink'];

function read(el: HTMLElement) {
  const cs = getComputedStyle(el);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return { colors: LANE_COLORS.map(v) };
}

export function ChordScope({ notes, active, reveal, picked, onPick, disabled = false }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ notes, active, reveal });
  live.current = { notes, active, reveal };

  useEffect(() => {
    const cv = canvas.current!;
    const box = wrap.current!;
    const g = cv.getContext('2d')!;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let colors = read(box);
    let w = 0;
    let h = 0;
    let raf = 0;
    let frame = 0;
    // Smoothly following the sound, per lane: 0 silent, 1 full.
    const levels: number[] = [];
    const t0 = performance.now();

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = box.clientWidth;
      h = box.clientHeight;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(box);
    resize();

    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (++frame % 90 === 0) colors = read(box);
      const { notes: ns, active: now, reveal: rv } = live.current;
      const t = reduce ? 0 : (performance.now() - t0) / 1000;
      g.clearRect(0, 0, w, h);
      const lane = h / ns.length;
      const base = midiToFreq(ns[0].midi);
      ns.forEach((n, i) => {
        const cy = lane * (i + 0.5);
        const color = colors.colors[i % colors.colors.length];
        const cycles = 3 * (midiToFreq(n.midi) / base);
        // The lane of the note that is sounding swells; the others rest. (Timing only: it never depends on which note is out of tune.)
        const on = now.includes(i);
        levels[i] = (levels[i] ?? 0.14) + ((on ? 1 : rv ? 0.3 : 0.14) - (levels[i] ?? 0.14)) * 0.14;
        const amp = lane * 0.3 * (0.35 + 0.65 * levels[i]) * (on && !reduce ? 0.85 + 0.15 * Math.sin(t * 5 + i * 1.7) : 1);
        // Same wave for every lane; only the answer, once given, dims the wrong lanes.
        g.beginPath();
        for (let x = 0; x <= w; x += 3) {
          const phase = cycles * (x / w) * Math.PI * 2 - t * 2.2;
          const y = cy + Math.sin(phase) * amp;
          if (x === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.strokeStyle = color;
        g.lineWidth = 5;
        g.lineCap = 'round';
        g.globalAlpha = rv && rv.index !== i ? 0.35 : 1;
        g.stroke();
        g.globalAlpha = 1;
      });
    };
    draw();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return (
    <div ref={wrap} className="scope" role="group" aria-label="The chord. Tap the note that is out of tune.">
      <canvas ref={canvas} aria-hidden="true" />
      {notes.map((n, i) => {
        const fixed = reveal?.index === i && Math.round(Math.abs(reveal.cents)) === 0;
        const state = reveal ? (reveal.index === i ? (fixed ? 'fixed' : 'off') : 'ok') : '';
        const wrong = picked === i && reveal && reveal.index !== i;
        return (
          <button
            key={i}
            type="button"
            className="scope__lane"
            style={{ top: `${(i / notes.length) * 100}%`, height: `${100 / notes.length}%` }}
            data-state={state || undefined}
            data-picked={picked === i || undefined}
            data-wrong={wrong || undefined}
            disabled={disabled || picked !== null}
            onClick={() => onPick(i)}
          >
            <span className="scope__tag">
              {picked === i && reveal && (reveal.index === i ? <Check size={15} /> : <X size={15} />)}
              {n.label}
              {reveal && <em>{midiToName(n.midi)}</em>}
            </span>
            {reveal?.index === i && (
              <span className="scope__cents num">
                {fixed ? (
                  <>
                    <Check size={14} /> In tune
                  </>
                ) : (
                  <>
                    {Math.round(Math.abs(reveal.cents))}¢ {reveal.cents > 0 ? 'sharp' : 'flat'}
                  </>
                )}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
