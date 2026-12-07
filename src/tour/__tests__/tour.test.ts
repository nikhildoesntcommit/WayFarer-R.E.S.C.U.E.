import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEMPLATES } from '../../templates/catalogue';
import { advance, readTour, startTour, TOUR_TEMPLATE, writeTour } from '../tour';

describe('the guided tour (DOC-01)', () => {
  // unit tests run without a browser: a stand-in for this device's storage
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), clear: () => m.clear() });
  });

  it('is offered on a device that has never seen it, and remembers being skipped or finished', () => {
    expect(readTour()).toEqual({ status: 'offer', step: 'open' });
    writeTour({ status: 'skipped', step: 'run' });
    expect(readTour().status).toBe('skipped');
    startTour();
    expect(readTour()).toEqual({ status: 'active', step: 'open' });
  });

  it('survives a damaged stored state', () => {
    localStorage.setItem('wayfarer.tour.v1', '{not json');
    expect(readTour()).toEqual({ status: 'offer', step: 'open' });
    localStorage.setItem('wayfarer.tour.v1', JSON.stringify({ status: 'nonsense', step: 'nowhere' }));
    expect(readTour()).toEqual({ status: 'offer', step: 'open' });
  });

  it('moves on only when the person has done the real thing', () => {
    const at = { path: '/', hasPlan: false, hasResult: false };
    expect(advance('open', at)).toBe('open');
    expect(advance('open', { ...at, path: '/mark' })).toBe('open'); // no plan yet
    expect(advance('open', { ...at, path: '/mark', hasPlan: true })).toBe('run');
    expect(advance('run', { ...at, path: '/simulate', hasPlan: true })).toBe('run');
    expect(advance('run', { ...at, path: '/results', hasPlan: true })).toBe('run'); // no result yet
    expect(advance('run', { ...at, path: '/results', hasPlan: true, hasResult: true })).toBe('read');
    expect(advance('read', { ...at, path: '/results', hasPlan: true, hasResult: true })).toBe('read');
    expect(advance('read', { ...at, path: '/results', hasPlan: true, hasResult: true, event: 'evidence' })).toBe('change');
    expect(advance('change', { ...at, path: '/results', hasPlan: true, hasResult: true, event: 'evidence' })).toBe('change');
    expect(advance('change', { ...at, path: '/results', hasPlan: true, hasResult: true, event: 'whatif-outcome' })).toBe('done');
    expect(advance('done', { ...at, event: 'whatif-outcome' })).toBe('done');
  });

  it('opens an example that exists', () => {
    expect(TEMPLATES.some((t) => t.id === TOUR_TEMPLATE)).toBe(true);
  });
});
