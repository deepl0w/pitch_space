import { useMemo, useState } from 'react';
import { entryFor } from '../menu';
import { Actions, Panel, Picker, Readout } from '../controls';
import { usePlayer } from '../sound';
import { Score } from '../notation/Score';
import {
  CIRCLE, RELATION_LABELS, type Relation, neighboursOf, relationBetween,
} from '../../theory/circle';
import { ALL_KEYS, type Key, keyId, keyName, signatureLetters } from '../../theory/key';
import { chordSymbol, spellChord } from '../../theory/chord';
import {
  DIATONIC_SEVENTHS, DIATONIC_TRIADS, type Degree, numeral, numeralText, realizeNumeral,
} from '../../theory/roman';
import { noteValue } from '../../theory/meter';

const entry = entryFor('circle');
const DEGREES: Degree[] = [1, 2, 3, 4, 5, 6, 7];

/** Geometry. Index 0 sits at twelve o'clock and the wheel runs clockwise. */
const OUTER = 150;
const MIDDLE = 103;
const INNER = 58;
const WEDGE = 30;

function polar(radius: number, degrees: number): [number, number] {
  const rad = ((degrees - 90) * Math.PI) / 180;
  return [radius * Math.cos(rad), radius * Math.sin(rad)];
}

/** One ring segment, as an annulus sector. */
function wedgePath(index: number, rOuter: number, rInner: number): string {
  const from = index * WEDGE - WEDGE / 2;
  const to = index * WEDGE + WEDGE / 2;
  const [ax, ay] = polar(rOuter, from);
  const [bx, by] = polar(rOuter, to);
  const [cx, cy] = polar(rInner, to);
  const [dx, dy] = polar(rInner, from);
  return `M${ax} ${ay} A${rOuter} ${rOuter} 0 0 1 ${bx} ${by} `
    + `L${cx} ${cy} A${rInner} ${rInner} 0 0 0 ${dx} ${dy} Z`;
}

function signatureText(key: Key): string {
  if (key.accidentals === 0) return '—';
  return `${Math.abs(key.accidentals)}${key.accidentals > 0 ? '♯' : '♭'}`;
}

/**
 * The one or two spellings a wedge names, stacked when there are two. Each
 * signature rides in the same text run as its own name, so the browser
 * centres the pair and the two cannot overlap; separate signature rows do not
 * fit inside the ring once a wedge names two keys.
 */
const ROW_SIZE = { major: 11, minor: 9.5 } as const;

/**
 * How tall a line of this type actually draws, as a multiple of its size
 * (`getBBox().height / font-size` in Chrome). Exported so the overlap test
 * uses the same figure.
 */
export const GLYPH_HEIGHT = 1.4;

export type WedgeRow = keyof typeof ROW_SIZE;

/** A line of a wedge: what it names, and the signature that name carries. */
export interface WedgeLine {
  text: string;
  signature?: string;
}

function WedgeLabel({ x, y, lines, row, className }: {
  x: number; y: number; lines: WedgeLine[]; row: WedgeRow; className: string;
}) {
  const size = ROW_SIZE[row];
  // Centred on `y` as a block, so a twin does not shift single-line wedges.
  const gap = size * (GLYPH_HEIGHT + 0.15);
  const offset = (i: number) => (lines.length === 1 ? 0 : (i === 0 ? -gap / 2 : gap / 2));
  return (
    <>
      {lines.map((line, i) => (
        <text key={i} x={x} y={y + offset(i)} fontSize={size} className={className}>
          {line.text}
          {line.signature !== undefined && (
            <tspan className="wedge-signature" fontSize={SIGNATURE_SIZE}>
              {'\u2009'}{line.signature}
            </tspan>
          )}
        </text>
      ))}
    </>
  );
}

/**
 * One key on the wheel, as a keyboard-reachable button named for the key.
 * Not a radio group, which would owe arrow-key navigation. Space is
 * prevented so the page does not scroll.
 */
function Wedge({ className, d, name, selected, onChoose }: {
  className: string;
  d: string;
  name: string;
  selected: boolean;
  onChoose(): void;
}) {
  return (
    <path
      className={className}
      d={d}
      role="button"
      tabIndex={0}
      aria-label={name}
      aria-pressed={selected}
      onClick={onChoose}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        onChoose();
      }}
    />
  );
}

/** Small enough to read as an annotation, large enough to read at all. */
const SIGNATURE_SIZE = 8;

/**
 * `focus` is a key id, from `ui/reference.ts` when this page is opened from
 * an answer; it decides where the page starts and nothing after.
 */
export function CircleOfFifths({ focus }: { focus?: string }) {
  const [selectedId, setSelectedId] = useState(
    () => ALL_KEYS.some((k) => keyId(k) === focus) ? focus! : 'C_major',
  );
  const [sevenths, setSevenths] = useState(false);
  const play = usePlayer();

  const selected = ALL_KEYS.find((k) => keyId(k) === selectedId)!;

  const chords = useMemo(() => {
    const table = selected.mode === 'major'
      ? (sevenths ? DIATONIC_SEVENTHS.major : DIATONIC_TRIADS.major)
      : (sevenths ? DIATONIC_SEVENTHS.minor : DIATONIC_TRIADS.minor);
    const tonic = { ...selected.tonic, octave: 4 };
    return DEGREES.map((d) => {
      const n = numeral(d, table[d - 1]);
      return { numeral: n, chord: realizeNumeral({ ...selected, tonic }, n) };
    });
  }, [selected, sevenths]);

  const notes = useMemo(
    () => chords.map(({ chord }) => ({ pitches: spellChord(chord), value: noteValue('h') })),
    [chords],
  );
  const spec = useMemo(() => ({ notes, clef: 'treble' as const, key: selected }), [notes, selected]);
  const related = useMemo(() => neighboursOf(selected), [selected]);

  function classFor(key: Key): string {
    const relation: Relation = relationBetween(selected, key);
    return `wedge wedge-${relation}`;
  }

  // The selected wedge is filled with the accent, where `--ink` fails
  // contrast and `--bg` passes, so its label flips like `.chip.on` does.
  function labelClassFor(key: Key, base: string): string {
    return relationBetween(selected, key) === 'self' ? `${base} wedge-label-on-fill` : base;
  }

  return (
    <>
      <header>
        <h1>{entry.name}</h1>
        <p className="lede">{entry.lede}</p>
      </header>

      {/* Two columns where there is room, so the page fits a laptop screen. */}
      <div className="circle-page">
      <div className="circle-layout">
        {/* `group`, not `img`: an `img` role would hide the wedge buttons inside it. */}
        <svg viewBox="-168 -168 336 336" className="circle" role="group"
             aria-label="The circle of fifths. Major keys outside, their relative minors inside.">
          {CIRCLE.map((position) => {
            const major = position.major[0];
            const minor = position.minor[0];
            const [mx, my] = polar((OUTER + MIDDLE) / 2, position.index * WEDGE);
            const [nx, ny] = polar((MIDDLE + INNER) / 2, position.index * WEDGE);
            return (
              <g key={position.index}>
                <Wedge
                  className={classFor(major)}
                  d={wedgePath(position.index, OUTER, MIDDLE)}
                  name={keyName(major)}
                  selected={keyId(major) === selectedId}
                  onChoose={() => setSelectedId(keyId(major))}
                />
                <Wedge
                  className={classFor(minor)}
                  d={wedgePath(position.index, MIDDLE, INNER)}
                  name={keyName(minor)}
                  selected={keyId(minor) === selectedId}
                  onChoose={() => setSelectedId(keyId(minor))}
                />
                {/* Enharmonic twins stack on their own line, each with its own
                    signature: D♭'s five flats are not C♯'s seven sharps. */}
                <WedgeLabel x={mx} y={my} row="major"
                  className={labelClassFor(major, 'wedge-label')}
                            lines={position.major.map((k) => ({
                              text: keyName(k).replace(' major', ''),
                              signature: signatureText(k),
                            }))} />
                <WedgeLabel x={nx} y={ny} row="minor"
                  className={labelClassFor(minor, 'wedge-label wedge-label-minor')}
                            lines={position.minor.map((k) => ({
                              text: `${keyName(k).replace(' minor', '')}m`,
                            }))} />
              </g>
            );
          })}
          <text x={0} y={-4} className="circle-centre">{keyName(selected)}</text>
          <text x={0} y={12} className="circle-centre circle-centre-small">
            {signatureLetters(selected).length === 0
              ? 'no sharps or flats'
              : signatureLetters(selected).join(' ')}
          </text>
        </svg>

        <div className="circle-side">
          <h2>Related keys</h2>
          <ul className="relations">
            {related.map(({ key, relation }) => (
              <li key={keyId(key)}>
                <button className={`relation relation-${relation}`} onClick={() => setSelectedId(keyId(key))}>
                  <span className="relation-name">{keyName(key)}</span>
                  <span className="relation-kind">{RELATION_LABELS[relation]}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="circle-detail">
      <Panel>
        <Picker
          label="Chords"
          value={sevenths ? 'sevenths' : 'triads'}
          onChange={(v) => setSevenths(v === 'sevenths')}
          options={[{ value: 'triads', label: 'Triads' }, { value: 'sevenths', label: 'Sevenths' }]}
        />
      </Panel>

      <Score spec={spec} />

      <Actions>
        <button onClick={() => play(notes)}>Play each chord</button>
        <button onClick={() => play(notes, { rolled: true })}>Roll each chord</button>
      </Actions>

      <Readout
        title={`Chords in ${keyName(selected)}`}
        items={chords.map(({ numeral: n, chord }) => ({
          primary: numeralText(n),
          secondary: chordSymbol(chord),
        }))}
      />
      </div>
      </div>
    </>
  );
}
