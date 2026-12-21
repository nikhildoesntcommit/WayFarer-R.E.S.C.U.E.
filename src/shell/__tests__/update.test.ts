import { expect, it } from 'vitest';
import { mainScript } from '../../update';

it('a version is told by the name of its main script', () => {
  expect(mainScript('<script type="module" crossorigin src="/WayFarer-R.E.S.C.U.E./assets/index-CSJ2PdiS.js"></script>')).toBe('/assets/index-CSJ2PdiS.js');
  expect(mainScript('<p>Sign in to the Wi-Fi</p>')).toBeUndefined();
});
