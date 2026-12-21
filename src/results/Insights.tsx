import type { Note } from '../insights/notes';
import type { Passage } from '../insights/useInsights';
import { WRITER } from '../insights/write';
import { installWriter, progressText, tryAgain, useWriter } from '../insights/writer';

/** What the on-device AI wrote about this result. Without it there is an offer to install it, and no text in its place. */
export function Insights({ notes, passages, writing, failed, retry }: { notes: Note[]; passages: Passage[]; writing: boolean; failed: boolean; retry: () => void }) {
  const { status, share, leftS, starting } = useWriter();
  if (!notes.length || status === 'checking') return null;
  if (status === 'unsupported') return <p className="ai-none muted" data-testid="ai-none">AI advice needs a browser with WebGPU, which this one does not have. Every measurement is below.</p>;
  if (status === 'small') return <p className="ai-none muted" data-testid="ai-none">AI advice needs more memory than this phone gives a web page. For that, open the app on a computer. Every measurement is below.</p>;
  if (status === 'crashed') return <p className="ai-none muted" data-testid="ai-crashed">The AI is off: the page closed while it was running, probably because it ran out of memory. Every measurement is below. <button className="btn small" onClick={() => void tryAgain()} data-testid="ai-try-again">Try it again</button></p>;
  if (status === 'ready') {
    return (
      <section className="ai" aria-label="AI insights" data-testid="insights">
        <h2>AI insights</h2>
        {passages.map((p) => (
          <article key={p.id} className="ai-note" data-testid={`insight-${p.id}`}>
            <h3>{p.heading}</h3>
            <p>{p.text}</p>
          </article>
        ))}
        {writing ? <p className="ai-working" role="status"><span className="spin" aria-hidden="true" />{passages.length ? 'Writing more' : 'Reading your result'}</p> : null}
        {failed ? <p className="ai-working">The AI stopped. <button className="btn small" onClick={retry}>Try again</button></p> : null}
        {!writing && !failed && !passages.length ? <p className="muted">What the AI wrote did not match the measurements, so it is left out.</p> : null}
        {!writing && !failed && passages.length ? <p className="ai-by muted">Written on this device by {WRITER.name}. The app checked its figures.</p> : null}
      </section>
    );
  }
  return (
    <section className="ai ai-offer" aria-label="AI insights" data-testid="ai-offer">
      <div>
        <h2>AI insights</h2>
        {status === 'installing' ? <p role="status">Installing: {progressText({ share, leftS, starting })}{starting ? '' : '.'} You can keep using the app.</p>
          : <p>{status === 'failed' ? 'The download stopped. Check the connection and try again.' : `Get advice written for this building. It runs on this device: about ${WRITER.downloadMB} MB, downloaded once. You can also do this later in Settings.`}</p>}
        {status === 'installing' ? <progress max={1} value={starting ? undefined : share} aria-label="Installed" /> : null}
      </div>
      {status === 'installing' ? null : <button className="btn primary" onClick={() => void installWriter()} data-testid="install-from-results">{status === 'failed' ? 'Try again' : 'Install the AI'}</button>}
    </section>
  );
}
