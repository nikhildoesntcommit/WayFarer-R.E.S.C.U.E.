/**
 * SCAN-01. The reference sheet as it is typed on site, a line per kind of measurement, to and from the sheet's file:
 *   walls      6.02, 4.11, 6.03, 4.10           (A to B, B to C ... clockwise, metres)
 *   angles     D=270                            (inside angles that are not 90 degrees, at the corner named)
 *   diagonals  AC=7.25, BD=7.24
 *   doors      BC 0.50 0.90                     (one per line: wall, distance from its first corner, clear width)
 *   ceiling    2.80, 2.81
 */
import { REFERENCE_FORMAT, type FieldReference } from './compare';

export interface ReferenceForm { room: string; walls: string; angles: string; diagonals: string; doors: string; ceiling: string; notes: string }

export const EMPTY_FORM: ReferenceForm = { room: '', walls: '', angles: '', diagonals: '', doors: '', ceiling: '', notes: '' };

const letter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26)}`);
const numbers = (s: string): string[] => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
const decimal = (s: string): number => Number(s.replace(/m$/i, ''));

/** The form -> a reference sheet, or the problems with what was typed (each one sentence, naming the line). */
export function referenceFromForm(f: ReferenceForm): { ref: FieldReference } | { problems: string[] } {
  const problems: string[] = [];
  const room = f.room.trim();
  if (!room) problems.push('Name the room.');
  const lengths = numbers(f.walls).map(decimal);
  if (lengths.length < 3) problems.push('Type the length of every wall, at least three, in order clockwise.');
  lengths.forEach((L, i) => { if (!(L > 0.05 && L < 500)) problems.push(`Wall ${letter(i)}${letter((i + 1) % lengths.length)}: "${numbers(f.walls)[i]}" is not a length in metres.`); });
  const n = lengths.length;
  const cornerIndex = (name: string): number => {
    for (let i = 0; i < n; i++) if (letter(i) === name.toUpperCase()) return i;
    return -1;
  };
  const wallIndex = (name: string): number => {
    for (let i = 0; i < n; i++) if (`${letter(i)}${letter((i + 1) % n)}` === name.toUpperCase()) return i;
    return -1;
  };
  const walls: FieldReference['walls'] = lengths.map((lengthM) => ({ lengthM }));
  for (const a of numbers(f.angles)) {
    const m = /^([A-Za-z]\d*)=(\d+(?:\.\d+)?)$/.exec(a);
    const c = m ? cornerIndex(m[1]!) : -1;
    const deg = m ? Number(m[2]) : NaN;
    if (c < 0 || !(deg > 0 && deg < 360)) { problems.push(`Angles: "${a}" should be a corner and its inside angle, like D=270.`); continue; }
    // the angle at corner c is where wall c-1 ends
    walls[(c - 1 + n) % n] = { ...walls[(c - 1 + n) % n]!, cornerDeg: deg };
  }
  const diagonals: NonNullable<FieldReference['diagonals']> = [];
  for (const d of numbers(f.diagonals)) {
    const m = /^([A-Za-z]\d*)-?([A-Za-z]\d*)=(\d+(?:\.\d+)?)$/.exec(d);
    const a = m ? cornerIndex(m[1]!) : -1;
    const b = m ? cornerIndex(m[2]!) : -1;
    if (a < 0 || b < 0 || a === b) { problems.push(`Diagonals: "${d}" should be two corners and the distance, like AC=7.25.`); continue; }
    diagonals.push({ from: a, to: b, lengthM: Number(m![3]) });
  }
  const doors: NonNullable<FieldReference['doors']> = [];
  for (const line of f.doors.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const [w, from, width] = numbers(line);
    const k = w ? wallIndex(w) : -1;
    const fromCornerM = decimal(from ?? '');
    const widthM = decimal(width ?? '');
    if (k < 0 || !(fromCornerM >= 0) || !(widthM > 0.3)) { problems.push(`Doors: "${line}" should be the wall, the distance from its first corner and the clear width, like BC 0.50 0.90.`); continue; }
    if (fromCornerM + widthM > lengths[k]! + 0.01) { problems.push(`Doors: "${line}" does not fit on wall ${w!.toUpperCase()} (${lengths[k]} m).`); continue; }
    doors.push({ wall: k, fromCornerM, widthM });
  }
  const ceilingM = numbers(f.ceiling).map(decimal);
  if (ceilingM.some((c) => !(c > 1.5 && c < 40))) problems.push('Ceiling: type the heights in metres, like 2.80, 2.81.');
  if (problems.length) return { problems };
  return { ref: { format: REFERENCE_FORMAT, version: 1, room, walls, ...(diagonals.length ? { diagonals } : {}), ...(doors.length ? { doors } : {}), ...(ceilingM.length ? { ceilingM } : {}), ...(f.notes.trim() ? { notes: f.notes.trim() } : {}) } };
}

/** A reference sheet back into the form, to check or change it. */
export function formFromReference(r: FieldReference): ReferenceForm {
  const n = r.walls.length;
  return {
    room: r.room,
    walls: r.walls.map((w) => w.lengthM).join(', '),
    angles: r.walls.map((w, i) => (w.cornerDeg !== undefined && w.cornerDeg !== 90 ? `${letter((i + 1) % n)}=${w.cornerDeg}` : '')).filter(Boolean).join(', '),
    diagonals: (r.diagonals ?? []).map((d) => `${letter(d.from)}${letter(d.to)}=${d.lengthM}`).join(', '),
    doors: (r.doors ?? []).map((d) => `${letter(d.wall)}${letter((d.wall + 1) % n)} ${d.fromCornerM} ${d.widthM}`).join('\n'),
    ceiling: (r.ceilingM ?? []).join(', '),
    notes: r.notes ?? '',
  };
}
