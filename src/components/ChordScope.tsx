import { useEffect, useRef } from 'react';
import { Check, X } from 'lucide-react';
import { midiToFreq, midiToName } from '../audio/notes';
import './ChordScope.css';

// The chord as animated waves, one lane per note, and each lane is also the
// button you tap to say "that one's off". While the chord sounds the waves
// swell and drift. After you answer, the sour note's wave is drawn against a
// faint copy of how it should have been, so you can SEE it slip out of step.

export interface ScopeNote {
  label: string;
  midi: number;
}

interface Props {
  notes: ScopeNote[];
  playing: boolean;
  /** Set once the singer has answered. `cents` is signed (negative = flat). */
  reveal: { index: number; cents: number } | null;
  picked: number | null;
  onPick: (index: number) => void;
  disabled?: boolean;
}

const LANE_COLORS = ['--accent', '--gold', '--teal', '--pink'];

function read(el: HTMLElement) {
  const cs = getComputedStyle(el);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return { colors: LANE_COLORS.map(v), miss: v('--miss'), dim: v('--text-mute'), bg: v('--roll-bg') };
}

export function ChordScope({ notes, playing, reveal, picked, onPick, disabled = false }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ notes, playing, reveal });
  live.current = { notes, playing, reveal };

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
    // Smoothly following the sound: 0 silent, 1 full.
    let level = 0;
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
      const { notes: ns, playing: on, reveal: rv } = live.current;
      const t = reduce ? 0 : (performance.now() - t0) / 1000;
      level += ((on ? 1 : rv ? 0.45 : 0.14) - level) * 0.12;
      g.clearRect(0, 0, w, h);
      const lane = h / ns.length;
      const base = midiToFreq(ns[0].midi);
      ns.forEach((n, i) => {
        const cy = lane * (i + 0.5);
        const color = colors.colors[i % colors.colors.length];
        const cycles = 3 * (midiToFreq(n.midi) / base);
        const amp = lane * 0.3 * (0.35 + 0.65 * level) * (on && !reduce ? 0.8 + 0.2 * Math.sin(t * 5 + i * 1.7) : 1);
        const isOff = rv?.index === i;
        // The slip is exaggerated so a 3-cent error is visible: a quarter turn at 50 cents.
        const drift = isOff ? Math.sign(rv.cents) * Math.min(0.9, Math.sqrt(Math.abs(rv.cents) / 50)) * 0.5 : 0;

        const wave = (extra: number, style: string, width: number, dash: number[] = []) => {
          g.beginPath();
          g.setLineDash(dash);
          for (let x = 0; x <= w; x += 3) {
            const u = x / w;
            const phase = (cycles + extra) * u * Math.PI * 2 - t * 2.2;
            const y = cy + Math.sin(phase) * amp;
            if (x === 0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
          g.strokeStyle = style;
          g.lineWidth = width;
          g.lineCap = 'round';
          g.stroke();
          g.setLineDash([]);
        };

        const dimmed = rv && !isOff;
        g.globalAlpha = dimmed ? 0.35 : 1;
        if (isOff) {
          wave(0, colors.dim, 2.5, [6, 6]); // how it should have been
          wave(drift, colors.miss, 5); // how it was
        } else {
          wave(0, color, 5);
        }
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
        const state = reveal ? (reveal.index === i ? 'off' : 'ok') : '';
        const wrong = picked === i && reveal && reveal.index !== i;
        return (
          <button
            key={i}
            type="button"
            className="scope__lane"
            style={{ top: `${(i / notes.length) * 100}%`, height: `${100 / notes.length}%` }}
            data-state={state}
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
                {Math.abs(reveal.cents)}¢ {reveal.cents > 0 ? 'sharp' : 'flat'}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
