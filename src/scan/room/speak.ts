/**
 * SCAN-08: the guidance said aloud, so the person can keep their eyes on the room. A prompt is spoken when it
 * changes, the same words not again within 8 seconds, and a "done" or a warning straight away. Nothing is spoken
 * where the browser has no speech; nothing leaves the phone (the browser's own voice).
 */
export interface Speaker { say(text: string, urgent?: boolean): void; stop(): void }

export function speaker(synth: Pick<SpeechSynthesis, 'speak' | 'cancel' | 'speaking'> | undefined, make: (t: string) => SpeechSynthesisUtterance | { text: string }, now: () => number = () => Date.now()): Speaker {
  let last = '', lastAt = -Infinity;
  const said = new Map<string, number>();
  return {
    say(text, urgent = false) {
      if (!synth || !text || text === last) return;
      const t = now();
      if (!urgent && (t - (said.get(text) ?? -Infinity) < 8000 || t - lastAt < 2500)) return;
      if (urgent || !synth.speaking) {
        if (urgent) synth.cancel();
        synth.speak(make(text) as SpeechSynthesisUtterance);
        last = text; lastAt = t; said.set(text, t);
      }
    },
    stop() { synth?.cancel(); last = ''; },
  };
}

export function browserSpeaker(): Speaker {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  const Utt = typeof window !== 'undefined' ? window.SpeechSynthesisUtterance : undefined;
  return speaker(Utt ? synth : undefined, (t) => { const u = new Utt!(t); u.lang = 'en-IN'; u.rate = 1.05; return u; });
}
