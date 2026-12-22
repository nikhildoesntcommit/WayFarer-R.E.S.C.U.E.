import type { Insights as Written } from '../insights/useInsights';
import { WRITER } from '../insights/write';
import { installWriter, progressText, tryAgain, useWriter } from '../insights/writer';

/** What the on-device AI makes of this result. Until it is there, the page says how to get it and never fills in for it. */
export function Insights({ count, trying, ai }: { count: number; /** the changes it reasons from are still being tried */ trying: boolean; ai: Written }) {
  const { status, share } = useWriter();
  if (status === 'checking' || (count === 0 && !trying)) return null;
  const title = 'What to change, and why';

  if (status === 'unsupported' || status === 'crashed') return (
    <section className="ai ai-off" aria-label={title}>
      <h2>{title}</h2>
      {status === 'unsupported'
        ? <p data-testid="ai-none">The written advice comes from an AI on this device, and this browser cannot run it: it needs WebGPU. Chrome or Edge on a laptop, or Safari on an iPhone with iOS 26, can. Everything measured is above.</p>
        : <div data-testid="ai-crashed"><p>The AI is off, because the page closed while it was running. That happens when the device is short of memory. Close other apps and tabs, then try again.</p><button className="btn" onClick={() => void tryAgain()} data-testid="ai-try-again">Try again</button></div>}
    </section>
  );

  if (status !== 'ready') return (
    <section className="ai ai-offer" aria-label={title} data-testid="ai-offer">
      <div>
        <h2>{title}</h2>
        {status === 'installing' ? <p role="status">Installing the AI: {progressText(share)}. You can keep using the app.</p>
          : <p>{status === 'failed' ? 'The download stopped. Check the connection and try again; what has arrived is kept.' : `An AI can read these results and write down what it would change. It runs on this device and sends nothing away. About ${WRITER.downloadMB} MB, downloaded once.`}</p>}
        {status === 'installing' ? <progress max={1} value={share || undefined} aria-label="Installed" /> : null}
      </div>
      {status === 'installing' ? null : <button className="btn primary" onClick={() => void installWriter()} data-testid="install-from-results">{status === 'failed' ? 'Try again' : 'Install the AI'}</button>}
    </section>
  );

  const { passages, state, retry } = ai;
  const busy = trying || state === 'loading' || state === 'writing';
  const drafting = passages.some((p) => p.draft);
  return (
    <section className="ai" aria-label={title} aria-busy={busy} data-testid="insights">
      <h2>{title}</h2>
      {passages.length ? (
        <div className="ai-notes">
          {passages.map((p) => (
            <article key={p.id} className={`ai-note${p.draft ? ' draft' : ''}`} data-testid={`insight-${p.id}`}>
              <h3>{p.heading}</h3>
              <p>{p.text}{p.draft ? <span className="caret" aria-hidden="true" /> : null}</p>
            </article>
          ))}
        </div>
      ) : null}
      {busy && !drafting ? <p className="working" role="status"><span className="spin" aria-hidden="true" />{trying ? 'Waiting for the changes that are being tried' : state === 'loading' ? 'Starting the AI' : passages.length ? 'Thinking about the next point' : 'Reading the results'}</p> : null}
      {state === 'failed' ? <p className="working">The AI stopped before it was done. <button className="btn small" onClick={retry}>Try again</button></p> : null}
      {!busy && state !== 'failed' && !passages.length ? <p className="muted">The AI had nothing usable to say about this result. The figures above stand on their own.</p> : null}
      {!busy && state !== 'failed' && passages.length ? <p className="ai-by muted">Written on this device by {WRITER.name}, a small AI. It can be wrong; the charts above are the measured result.</p> : null}
    </section>
  );
}
