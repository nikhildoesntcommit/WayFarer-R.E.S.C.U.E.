import { describe, expect, it } from 'vitest';
import { speaker } from '../speak';

describe('spoken guidance (SCAN-08)', () => {
  it('says each new prompt once, not the same one over and over, and warnings straight away', () => {
    let t = 0, speaking = false;
    const out: string[] = [];
    const synth = { speak: (u: SpeechSynthesisUtterance) => { out.push(u.text); }, cancel: () => out.push('(cut)'), get speaking() { return speaking; } };
    const s = speaker(synth, (text) => ({ text }), () => t);
    s.say('The wall on your left has not been seen yet.');
    s.say('The wall on your left has not been seen yet.'); // the same: not again
    t = 1000; s.say('The wall ahead has not been seen yet.'); // too soon after the last
    t = 3000; s.say('The wall ahead has not been seen yet.');
    t = 4000; s.say('The wall on your left has not been seen yet.'); // said 4 s ago: not yet
    speaking = true;
    t = 20000; s.say('Keep going round the room.'); // still speaking: wait
    t = 20100; s.say('Turn more slowly.', true); // a warning cuts in
    expect(out).toEqual(['The wall on your left has not been seen yet.', 'The wall ahead has not been seen yet.', '(cut)', 'Turn more slowly.']);
  });

  it('is silent where the browser has no speech', () => {
    expect(() => speaker(undefined, (text) => ({ text })).say('anything', true)).not.toThrow();
  });
});
