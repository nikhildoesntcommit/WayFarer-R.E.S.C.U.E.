import { create } from 'zustand';
import type { ScoutMessage } from './protocol';
import { connectDemo, connectManual, connectUsb, type ScoutLink, type ScoutLinkKind } from './sources';
import { DEFAULT_ROOM, type RoomSpec } from './occupancy';

/** One crossing as the page saw it: the device's message and the moment it arrived (ms since epoch). */
export interface Crossing { /** 'set': the count was typed in, nobody was seen crossing */ dir: 'in' | 'out' | 'set'; at: number; occ: number; seq: number }

export interface SavedDrill {
  id: string;
  label: string;
  startMs: number;
  endMs: number;
  occupantsAtStart: number;
  doorWidthM: number;
  exitTimesMs: number[];
  source: ScoutLinkKind;
}

interface ScoutState {
  link: ScoutLink | null;
  linkKind: ScoutLinkKind | null;
  status: 'idle' | 'connecting' | 'live' | 'lost';
  error: string;
  deviceId: string;
  occ: number;
  totalIn: number;
  totalOut: number;
  cap: number | null;
  distA: number | null;
  distB: number | null;
  baseA: number | null;
  baseB: number | null;
  lastSeen: number;
  missed: number;
  crossings: Crossing[];
  /** occupancy over time for the chart: [ms, occupancy] */
  history: [number, number][];
  room: RoomSpec;
  targetS: number;
  drill: { startMs: number; occupantsAtStart: number; exits: number[] } | null;
  drills: SavedDrill[];

  /** `arg` is the first count for the typed-in link */
  connect(kind: ScoutLinkKind, arg?: string): Promise<void>;
  disconnect(): Promise<void>;
  send(cmd: string): Promise<void>;
  setRoom(patch: Partial<RoomSpec>): void;
  setTarget(s: number): void;
  startDrill(): void;
  stopDrill(label: string): SavedDrill | null;
  deleteDrill(id: string): void;
}

const ROOM_KEY = 'wayfarer.scout.room';
const DRILLS_KEY = 'wayfarer.scout.drills';
const TARGET_KEY = 'wayfarer.scout.target';
const read = <T,>(k: string, d: T): T => {
  try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; }
};
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked: keep it in memory */ } };

const HISTORY_MS = 10 * 60 * 1000;

export const useScout = create<ScoutState>((set, get) => {
  const onMessage = (m: ScoutMessage) => {
    const now = Date.now();
    const s = get();
    const patch: Partial<ScoutState> = {
      status: 'live', deviceId: m.id, occ: m.occ, totalIn: m.in, totalOut: m.out, cap: m.cap ?? s.cap, lastSeen: now, error: '',
    };
    if (m.dA !== null) patch.distA = m.dA;
    if (m.dB !== null) patch.distB = m.dB;
    if (m.bA !== null) patch.baseA = m.bA;
    if (m.bB !== null) patch.baseB = m.bB;
    if (m.ev === 'in' || m.ev === 'out' || m.ev === 'set') {
      const prev = s.crossings[s.crossings.length - 1];
      if (prev && m.seq > prev.seq + 1 && prev.seq > 0) patch.missed = s.missed + (m.seq - prev.seq - 1);
      patch.crossings = [...s.crossings.slice(-499), { dir: m.ev, at: now, occ: m.occ, seq: m.seq }];
      // in a drill a typed count that went down means that many people have come out since the last one
      const left = m.ev === 'out' ? 1 : m.ev === 'set' ? Math.max(0, s.occ - m.occ) : 0;
      if (left > 0 && s.drill) patch.drill = { ...s.drill, exits: [...s.drill.exits, ...new Array<number>(left).fill(now)] };
    }
    if (m.ev === 'reset') patch.crossings = [];
    const h = s.history;
    if (!h.length || h[h.length - 1]![1] !== m.occ || now - h[h.length - 1]![0] > 5000) {
      patch.history = [...h.filter(([t]) => now - t < HISTORY_MS), [now, m.occ]];
    }
    set(patch);
  };
  const onClosed = (why: string) => set({ status: 'lost', error: why, link: null });

  return {
    link: null, linkKind: null, status: 'idle', error: '', deviceId: '', occ: 0, totalIn: 0, totalOut: 0, cap: null,
    distA: null, distB: null, baseA: null, baseB: null, lastSeen: 0, missed: 0, crossings: [], history: [],
    room: { ...DEFAULT_ROOM, ...read<Partial<RoomSpec>>(ROOM_KEY, {}) }, targetS: read(TARGET_KEY, 150), drill: null, drills: read<SavedDrill[]>(DRILLS_KEY, []),

    async connect(kind, arg) {
      await get().disconnect();
      set({ status: 'connecting', error: '', linkKind: kind, crossings: [], history: [], missed: 0 });
      try {
        const cb = { onMessage, onClosed };
        const link = kind === 'usb' ? await connectUsb(cb)
          : kind === 'manual' ? connectManual(cb, Number(arg) || 0)
          : connectDemo(cb);
        set({ link, status: 'live' });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // the user closing the browser's port chooser is not an error worth a red box
        set({ status: 'idle', linkKind: null, error: /No port selected|cancel/i.test(msg) ? '' : msg });
      }
    },
    async disconnect() {
      const l = get().link;
      set({ link: null, status: 'idle', linkKind: null });
      if (l) await l.close().catch(() => {});
    },
    async send(cmd) { await get().link?.send(cmd).catch(() => {}); },
    setRoom(patch) { const room = { ...get().room, ...patch }; write(ROOM_KEY, room); set({ room }); },
    setTarget(s) { write(TARGET_KEY, s); set({ targetS: s }); },
    startDrill() { set({ drill: { startMs: Date.now(), occupantsAtStart: get().occ, exits: [] } }); },
    stopDrill(label) {
      const s = get();
      if (!s.drill) return null;
      const d: SavedDrill = {
        id: `drill-${s.drill.startMs}`, label: label || `Drill ${new Date(s.drill.startMs).toLocaleString()}`, startMs: s.drill.startMs, endMs: Date.now(),
        occupantsAtStart: s.drill.occupantsAtStart, doorWidthM: s.room.doorWidthM, exitTimesMs: s.drill.exits, source: s.linkKind ?? 'demo',
      };
      const drills = [d, ...s.drills].slice(0, 30);
      write(DRILLS_KEY, drills);
      set({ drill: null, drills });
      return d;
    },
    deleteDrill(id) { const drills = get().drills.filter((d) => d.id !== id); write(DRILLS_KEY, drills); set({ drills }); },
  };
});
