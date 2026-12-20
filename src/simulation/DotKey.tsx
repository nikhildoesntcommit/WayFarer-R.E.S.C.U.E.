import { COLOURS } from '../draw/render';

/** What the colours of the moving dots mean. Shown wherever people are drawn moving. */
export function DotKey({ fire, colours = { still: COLOURS.inkFaint, walking: COLOURS.ink, waiting: COLOURS.brass, overcome: COLOURS.vermillion } }: { fire: boolean; colours?: { still: string; walking: string; waiting: string; overcome: string } }) {
  const items: [string, string][] = [[colours.still, 'Not yet moving'], [colours.walking, 'Walking'], [colours.waiting, 'Waiting'], ...(fire ? [[colours.overcome, 'Overcome'] as [string, string]] : [])];
  return (
    <span className="dot-key" data-testid="dot-key">
      {items.map(([c, t]) => <span key={t}><i style={{ background: c }} aria-hidden="true" />{t}</span>)}
    </span>
  );
}
