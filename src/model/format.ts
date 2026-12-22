/**
 * The WayFarer project file, format version 3 (MODEL-01). This description is the single source of truth: the loader
 * validates against it, docs/format/plan-v3.schema.json is generated from it, and docs/format/plan-v3.md explains it.
 *
 * Shape: project -> buildings -> levels. Version 3 holds exactly one building with one level (the app is single-storey
 * until the multi-storey work lands); the nesting is there so that later versions add levels without moving anything.
 * Only what the user made is stored. Everything that can be derived (thick wall polygons, which doors are final exits,
 * the traced outline of closed walls) is rebuilt on load, so a file can never disagree with itself.
 */
import { arr, bool, exactly, int, json, map, num, obj, oneOf, str, type Desc } from './schema';
import type { ScanInfo, WallSegment } from '../types';

export const FORMAT_NAME = 'wayfarer-project';
export const FORMAT_VERSION = 3;

/** Limits. Generous for real buildings, small enough that no file can exhaust the device. */
export const LIMITS = {
  coordM: 50_000, // plan coordinates, metres from the origin
  walls: 20_000,
  openings: 5_000,
  obstacles: 5_000,
  zones: 2_000,
  areas: 2_000,
  hotspots: 2_000,
  hazards: 500,
  polygonPoints: 2_000,
  peoplePerSource: 100_000,
  name: 200,
  label: 120,
  underlayBytes: 8 * 1024 * 1024,
  extrasBytes: 64 * 1024,
  fileBytes: 40 * 1024 * 1024,
} as const;

const ID = '^[A-Za-z0-9_.:-]{1,64}$';
const id = (doc?: string) => str(64, doc, ID);
const coord = num(-LIMITS.coordM, LIMITS.coordM);
const point = obj({ x: coord, y: coord });
const polygon = (doc?: string) => arr(point, LIMITS.polygonPoints, doc, 3);
const mix = obj({ adult: num(0, 1), child: num(0, 1), elderly: num(0, 1), wheelchair: num(0, 1) }, [], 'Shares of each kind of person; normalised when used.');
const time = (doc: string) => num(0, 86_400, doc);

const wall = obj({
  id: id(), a: point, b: point,
  thicknessM: num(0.02, 2, 'Thickness in metres. Absent: 0.2 m.'),
  kind: oneOf(['solid', 'barrier', 'glazed', 'partition', 'fence'], 'What the wall is. Every kind stops people. Absent: solid.'),
  curve: obj({ id: id(), cx: num(-1e6, 1e6), cy: num(-1e6, 1e6), radiusM: num(0.05, 1e6) }, [], 'Set on each straight piece of a curved wall: the arc they approximate.'),
}, ['thicknessM', 'kind', 'curve'], 'A wall centre-line.');
const opening = obj({
  id: id(), wallId: id('The wall this opening is cut into.'), a: point, b: point,
  widthM: num(0.1, 100, 'Clear width. Below 0.4 m the engine refuses to simulate.'),
  doorType: oneOf(['opening', 'hinged', 'double', 'sliding', 'revolving', 'turnstile', 'roller-shutter', 'gate'], 'What kind of door. Absent: a plain opening.'),
  leaves: int(1, 2, 'Number of leaves.'),
  swing: oneOf(['left', 'right', 'none'], 'Side the leaf swings into, walking from the wall\'s start to its end.'),
  lockedFromS: time('Locked or shut from this many seconds after the start; nobody passes after it.'),
  selfClosing: bool('Closes by itself, so that it holds back smoke.'),
  entrance: bool('An exit that people normally come in by. Absent on every exit: the widest ones are taken.'),
  capacityBasis: oneOf(['sfpe', 'emergent', 'measured', 'code'], 'Where the capacity comes from. Absent: the default for the door type.'),
  capacityPps: num(0.01, 100, 'Measured or code basis: persons per second through the whole door.'),
  capacitySource: str(LIMITS.label, 'Measured or code basis: where the value comes from.'),
}, ['doorType', 'leaves', 'swing', 'lockedFromS', 'selfClosing', 'entrance', 'capacityBasis', 'capacityPps', 'capacitySource'], 'A door or other opening. Whether it is a final exit is worked out from where it sits, never stored.');
const obstacle = obj({ id: id(), label: str(LIMITS.label), polygon: polygon(), heightM: num(0.05, 100, 'How high it stands (only drawn, never used by the simulation).') }, ['heightM'], 'Furniture or a fixed object that people walk round.');
const slowZone = obj({
  id: id(), kind: oneOf(['stairs', 'ramp', 'seating', 'rough']), label: str(LIMITS.label), polygon: polygon(),
  speedFactor: num(0.2, 1, 'Walking speed here as a share of open level floor.'),
});
const peopleArea = obj({
  id: id(), label: str(LIMITS.label), polygon: polygon(), people: int(0, LIMITS.peoplePerSource), mix,
}, [], 'Floor over which a number of people are spread when the alarm sounds.');
const hotspot = obj({
  id: id(), label: str(LIMITS.label), at: point, people: int(0, LIMITS.peoplePerSource), radiusM: num(0.1, 100), mix,
}, [], 'A point around which extra people are gathered.');
const hazard = obj({
  id: id(),
  kind: oneOf(['fire_origin', 'blocked_exit', 'no_go_zone']),
  activeAtS: time('Seconds after the start at which the hazard begins.'),
  at: point,
  polygon: polygon(),
  openingId: id('blocked_exit: the exit that goes out of use.'),
  effect: oneOf(['closed', 'slow', 'lethal'], 'no_go_zone: what the zone does. Absent means lethal at once (files made before this field existed).'),
  speedFactor: num(0.1, 1),
  lethalAfterS: num(0, 3600),
}, ['at', 'polygon', 'openingId', 'effect', 'speedFactor', 'lethalAfterS'], 'fire_origin needs `at`; no_go_zone needs `polygon`; blocked_exit needs `openingId`.');
const underlay = obj({
  dataUrl: str(LIMITS.underlayBytes, 'A PNG or JPEG as a data URL. Nothing else is accepted.', '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]*$'),
  x: coord, y: coord, widthM: num(0.01, 2 * LIMITS.coordM), heightM: num(0.01, 2 * LIMITS.coordM), opacity: num(0, 1),
  rotationDeg: num(-360, 360, 'Turned about its centre, degrees anticlockwise.'),
  crop: obj({ left: num(0, 1), right: num(0, 1), top: num(0, 1), bottom: num(0, 1) }, [], 'Fractions of the picture cut from each side.'),
}, ['rotationDeg', 'crop'], 'A picture shown under the drawing so that it can be traced.');
const scan = obj({
  method: str(LIMITS.label), capturedAt: num(0, 4e12), wallSupport: num(0, 1, 'Share of the outline backed by wall measurements.'),
  rmsM: num(0, 10, 'Scatter of the wall measurements about the fitted walls (RMS), metres.'), note: str(500),
  device: str(LIMITS.label, 'The device as its browser describes it.'),
  sensor: oneOf(['depth', 'rays', 'orientation', 'motion', 'simulated', 'typed'], 'What measured the room.'),
  walls: int(0, LIMITS.walls), inferredWalls: arr(int(1, LIMITS.walls), LIMITS.walls, 'Walls (from 1, in outline order) drawn without measurements behind them.'),
  samples: int(0, 1e9), squared: bool('Corners squared to right angles at review.'),
  calibration: obj({ measuredM: num(0, 2 * LIMITS.coordM), trueM: num(0, 2 * LIMITS.coordM), scale: num(0.01, 100) }, [], 'One tape measurement that rescaled the plan.'),
  reconstruction: int(1, 1000, 'SCAN-02: version of the room reconstruction that drew the walls from the evidence.'),
  measuredFace: oneOf(['inner'], 'The measured outline is the inside face of the walls (absent: the walls are centred on it, as before version 5.0.0).'),
}, ['wallSupport', 'rmsM', 'note', 'device', 'sensor', 'walls', 'inferredWalls', 'samples', 'squared', 'calibration', 'reconstruction', 'measuredFace'], 'SCAN-09: how a scanned level was captured and how well the walls were supported by the data.');

export const levelSchema: Desc = obj({
  id: id(),
  name: str(LIMITS.name),
  elevationM: num(-1000, 10_000, 'Height of this floor above the building datum.'),
  heightM: num(1.5, 100, 'Floor-to-ceiling height.'),
  origin: oneOf(['drawn', 'scan', 'typed', 'imported'], 'How the level came to be.'),
  metresPerCell: num(0.05, 100, 'Navigation grid size. Recomputed from the size of the building when walls change.'),
  outline: arr(point, LIMITS.polygonPoints, 'The outline to use while the walls do not close (a scan keeps its measured outline). Empty for a drawn plan.'),
  walls: arr(wall, LIMITS.walls),
  wallPolygons: arr(polygon(), LIMITS.walls, 'Only in files converted from version 1 plans that had no wall centre-lines.'),
  openings: arr(opening, LIMITS.openings),
  annotations: arr(obj({ id: id(), kind: oneOf(['text', 'dimension', 'arrow', 'title']), a: point, b: point, text: str(LIMITS.label) }, ['b', 'text'], 'A note on the drawing. Never read by the simulation.'), LIMITS.zones, 'Notes on the drawing (optional).'),
  northDeg: num(-360, 360, 'Where north is: degrees anticlockwise from the top of the plan. Absent: no north arrow.'),
  rooms: arr(obj({ id: id(), label: str(LIMITS.label), use: str(40), heightM: num(1, 100), at: point }, ['use', 'heightM'], 'What is known about a room: its name, use and height, pinned to a point inside it.'), LIMITS.zones, 'Named rooms (optional).'),
  windows: arr(obj({ id: id(), wallId: id('The wall the window is in.'), a: point, b: point, widthM: num(0.1, 50), sillM: num(0, 10) }, ['sillM'], 'A window: an opening people cannot pass.'), LIMITS.openings, 'Windows (optional).'),
  obstacles: arr(obstacle, LIMITS.obstacles),
  slowZones: arr(slowZone, LIMITS.zones),
  assemblyAreas: arr(obj({ id: id(), label: str(LIMITS.label), polygon: polygon(), capacity: int(0, 1_000_000) }, ['capacity'], 'An assembly area outside the building.'), LIMITS.zones, 'Where people gather once they are out (optional).'),
  peopleAreas: arr(peopleArea, LIMITS.areas),
  hotspots: arr(hotspot, LIMITS.hotspots),
  hazards: arr(hazard, LIMITS.hazards),
  underlay,
  moreUnderlays: arr(underlay, 8, 'Further pictures on the same level (optional).'),
  scan,
  scanEvidence: str(LIMITS.underlayBytes * 2, 'SCAN-02: the room scan\'s evidence grids (format wayfarer-scan-evidence), or SCAN-23: the Space capture (format wayfarer-roomplan), from which the walls can be drawn again. Measurements only, never a picture.', '^\\{"format":"wayfarer-(scan-evidence|roomplan)"'),
  extras: json(LIMITS.extrasBytes, 'Anything a later version stored here. Kept, never interpreted.'),
}, ['heightM', 'metresPerCell', 'wallPolygons', 'underlay', 'scan', 'scanEvidence', 'extras', 'assemblyAreas', 'windows', 'rooms', 'annotations', 'northDeg', 'moreUnderlays']);

export const projectSchema: Desc = obj({
  format: exactly(FORMAT_NAME),
  formatVersion: exactly(FORMAT_VERSION),
  app: obj({ name: str(80), version: str(40) }, [], 'The program that wrote the file.'),
  project: obj({ id: id(), name: str(LIMITS.name), createdAt: num(0, 4e12), updatedAt: num(0, 4e12) }),
  buildings: arr(obj({
    id: id(), name: str(LIMITS.name),
    levels: arr(levelSchema, 1, 'Exactly one level in format version 3.', 1),
  }), 1, 'Exactly one building in format version 3.', 1),
  scenario: obj({
    alarmTimeS: time('Seconds after the start at which the alarm sounds.'),
    response: oneOf(['immediate', 'drilled', 'typical', 'slow', 'asleep'], 'How quickly people start to move.'),
    exitKnowledge: oneOf(['all', 'regular', 'visitors'], 'Which exits people know: all of them, those of a building they use, or mostly the door they came in by. Absent: follows from the response.'),
    maxTimeS: num(60, 8 * 3600, 'Stop each run after this long. Absent: chosen from the building and the crowd.'),
    targetTimeS: num(1, 8 * 3600, 'A clearance time to judge the result against.'),
    targetSource: str(LIMITS.label, 'Where the target time comes from (a clause, a guide, a decision).'),
    masterSeed: int(0, 4294967295, 'Seed of the random numbers: the same seed gives the same result.'),
    exitAssignment: map(id(), LIMITS.areas + LIMITS.hotspots, 'People area or hotspot id -> the exit its people are told to use.', ID),
  }, ['exitKnowledge', 'maxTimeS', 'targetTimeS', 'targetSource']),
  extras: json(LIMITS.extrasBytes, 'Anything a later version stored here. Kept, never interpreted.'),
}, ['extras'], 'A WayFarer R.E.S.C.U.E. project, format version 3.');

// ---- the same shape as TypeScript types ----
export interface FilePoint { x: number; y: number }
export interface FileMix { adult: number; child: number; elderly: number; wheelchair: number }
export interface FileHazard {
  id: string; kind: 'fire_origin' | 'blocked_exit' | 'no_go_zone'; activeAtS: number;
  at?: FilePoint; polygon?: FilePoint[]; openingId?: string; effect?: 'closed' | 'slow' | 'lethal'; speedFactor?: number; lethalAfterS?: number;
}
export interface FileLevel {
  id: string; name: string; elevationM: number; heightM?: number; origin: 'drawn' | 'scan' | 'typed' | 'imported'; metresPerCell?: number;
  outline: FilePoint[];
  walls: { id: string; a: FilePoint; b: FilePoint; thicknessM?: number; kind?: WallSegment['kind']; curve?: WallSegment['curve'] }[];
  wallPolygons?: FilePoint[][];
  openings: {
    id: string; wallId: string; a: FilePoint; b: FilePoint; widthM: number;
    doorType?: import('../types').DoorType; leaves?: 1 | 2; swing?: 'left' | 'right' | 'none'; lockedFromS?: number; selfClosing?: boolean; entrance?: boolean;
    capacityBasis?: import('../types').CapacityBasis; capacityPps?: number; capacitySource?: string;
  }[];
  obstacles: { id: string; label: string; polygon: FilePoint[]; heightM?: number }[];
  slowZones: { id: string; kind: 'stairs' | 'ramp' | 'seating' | 'rough'; label: string; polygon: FilePoint[]; speedFactor: number }[];
  assemblyAreas?: { id: string; label: string; polygon: FilePoint[]; capacity?: number }[];
  windows?: { id: string; wallId: string; a: FilePoint; b: FilePoint; widthM: number; sillM?: number }[];
  rooms?: { id: string; label: string; use?: string; heightM?: number; at: FilePoint }[];
  annotations?: { id: string; kind: 'text' | 'dimension' | 'arrow' | 'title'; a: FilePoint; b?: FilePoint; text?: string }[];
  northDeg?: number;
  peopleAreas: { id: string; label: string; polygon: FilePoint[]; people: number; mix: FileMix }[];
  hotspots: { id: string; label: string; at: FilePoint; people: number; radiusM: number; mix: FileMix }[];
  hazards: FileHazard[];
  underlay?: import('../types').Underlay;
  moreUnderlays?: import('../types').Underlay[];
  scan?: ScanInfo;
  scanEvidence?: string;
  extras?: unknown;
}
export interface ProjectFile {
  format: typeof FORMAT_NAME;
  formatVersion: typeof FORMAT_VERSION;
  app: { name: string; version: string };
  project: { id: string; name: string; createdAt: number; updatedAt: number };
  buildings: { id: string; name: string; levels: FileLevel[] }[];
  scenario: { alarmTimeS: number; response: 'immediate' | 'drilled' | 'typical' | 'slow' | 'asleep'; exitKnowledge?: 'all' | 'regular' | 'visitors'; maxTimeS?: number; targetTimeS?: number; targetSource?: string; masterSeed: number; exitAssignment: Record<string, string> };
  extras?: unknown;
}
