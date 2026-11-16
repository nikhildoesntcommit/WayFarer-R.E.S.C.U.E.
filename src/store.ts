import { create } from 'zustand';
import type { Finding, MapAnalysis, MapScenario, Plan, SimulationResult, WorldPoint } from './types';

export type Source = 'camera' | 'draw' | 'map';

export interface Signoff {
  preparedBy: string;
  checkedBy: string;
  approvedBy: string;
}
export const EMPTY_SIGNOFF: Signoff = { preparedBy: '', checkedBy: '', approvedBy: '' };

interface AppState {
  source: Source | null;
  plan: Plan | null;
  scenario: MapScenario | null;
  mapAnalysis: MapAnalysis | null;
  result: SimulationResult | null;
  findings: Finding[];
  /** Camera -> /calibrate hand-off: corner polygon in metres (plan coordinates). */
  scanPolygon: WorldPoint[] | null;
  /** REP-02: who prepared, checked and approved the analysis. Printed on the report. */
  signoff: Signoff;
  hydrated: boolean;
  /** Why the last attempt to save to the device failed (null = saving works). */
  saveError: string | null;

  setSource: (s: Source | null) => void;
  setPlan: (p: Plan | null) => void;
  /** Immutable update; stamps updatedAt (which triggers the 500 ms autosave). */
  patchPlan: (fn: (p: Plan) => Plan) => void;
  setScenario: (s: MapScenario | null) => void;
  setMapAnalysis: (m: MapAnalysis | null) => void;
  setResult: (r: SimulationResult | null, f?: Finding[]) => void;
  setScanPolygon: (p: WorldPoint[] | null) => void;
  setSignoff: (patch: Partial<Signoff>) => void;
  setHydrated: () => void;
  reset: () => void;
}

export const useApp = create<AppState>((set, get) => ({
  source: null,
  plan: null,
  scenario: null,
  mapAnalysis: null,
  result: null,
  findings: [],
  scanPolygon: null,
  signoff: { ...EMPTY_SIGNOFF },
  hydrated: false,
  saveError: null,

  setSource: (source) => set({ source }),
  setPlan: (plan) => set({ plan, result: null, findings: [] }),
  patchPlan: (fn) => {
    const p = get().plan;
    if (!p) return;
    set({ plan: { ...fn(p), updatedAt: Date.now() }, result: null, findings: [] });
  },
  setScenario: (scenario) => set({ scenario }),
  setMapAnalysis: (mapAnalysis) => set({ mapAnalysis }),
  setResult: (result, findings = []) => set({ result, findings }),
  setScanPolygon: (scanPolygon) => set({ scanPolygon }),
  setSignoff: (patch) => set({ signoff: { ...get().signoff, ...patch } }),
  setHydrated: () => set({ hydrated: true }),
  reset: () =>
    set({ source: null, plan: null, scenario: null, mapAnalysis: null, result: null, findings: [], scanPolygon: null }),
}));
