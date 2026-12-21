import { describe, expect, it } from 'vitest';
import { mainScript } from '../../update';
import { tooSmall } from '../write';

describe('which devices the AI is started on', () => {
  it('not an iPhone or a phone with little memory; a computer and an iPad are left to try', () => {
    expect(tooSmall({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) Version/27.0 Safari/604.1' })).toBe(true);
    expect(tooSmall({ userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/140', deviceMemory: 2 })).toBe(true);
    expect(tooSmall({ userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/140', deviceMemory: 8 })).toBe(false);
    expect(tooSmall({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/27.0 Safari/605.1.15' })).toBe(false);
  });
  it('a version is told by the name of its main script', () => {
    expect(mainScript('<script type="module" crossorigin src="/WayFarer-R.E.S.C.U.E./assets/index-CSJ2PdiS.js"></script>')).toBe('/assets/index-CSJ2PdiS.js');
    expect(mainScript('<p>Sign in to the Wi-Fi</p>')).toBeUndefined();
  });
});
