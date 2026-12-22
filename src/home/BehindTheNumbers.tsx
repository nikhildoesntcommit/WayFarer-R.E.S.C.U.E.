import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { beginTour } from '../library/TemplateGallery';
import { IDEAS, type Idea } from './numbers';

const EVERY_MS = 60_000;
const W = 480, H = 210, L = 14, R = 14, T = 40, B = 34;

function Curve({ idea }: { idea: Idea }) {
  const { from, to, f, at } = idea;
  const xs = Array.from({ length: 161 }, (_, i) => from + ((to - from) * i) / 160);
  const ys = xs.map(f);
  const top = Math.max(...ys), low = Math.min(0, ...ys);
  const X = (x: number) => L + ((x - from) / (to - from)) * (W - L - R);
  const Y = (y: number) => H - B - ((y - low) / (top - low)) * (H - B - T);
  const px = X(at), py = Y(f(at));
  // the words stand on the side of the point where the curve is not
  const right = px < W * 0.55, steep = f(at + (to - from) * 0.12) > f(at);
  const dy = right ? (steep ? 24 : -12) : steep ? -14 : 24;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Curve of ${idea.y} against ${idea.x}. Marked: ${idea.point}`}>
      <path d={`M${L},${T - 12}V${H - B}H${W - R}`} className="axis" />
      <text x={L} y={T - 20}>{idea.y}</text>
      <text x={W - R} y={H - 10} textAnchor="end">{idea.x}</text>
      <path d={`M${px},${H - B}V${py}`} className="drop" />
      <path d={xs.map((x, i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(ys[i]!).toFixed(1)}`).join('')} className="curve" />
      <circle cx={px} cy={py} r="7" />
      <text x={px + (right ? 14 : -14)} y={Math.max(T + 4, Math.min(H - B - 10, py + dy))} textAnchor={right ? 'start' : 'end'} className="point">{idea.point}</text>
    </svg>
  );
}

/** a number and its unit stay on one line */
const joined = (s: string) => s.replace(/(\d) (?=[a-zA-Z%°])/g, '$1\u00a0');

/** One idea's words on top of everybody else's, unseen: the box is as large as the longest needs, so it never changes size. */
function Words({ idea, show }: { idea: Idea; show: (i: Idea, seen: boolean) => ReactNode }) {
  return <div className="numbers-fit">{IDEAS.map((i) => (i === idea ? <div key="shown">{show(i, true)}</div> : <div key={i.id} aria-hidden="true">{show(i, false)}</div>))}</div>;
}

/** Home's first panel: the mathematics the app runs on, one idea a minute, each with a worked sum and somewhere to read more. */
export function BehindTheNumbers() {
  const nav = useNavigate();
  // a different one each time Home is opened, and all of them in turn
  const [k, setK] = useState(() => Math.floor(Date.now() / EVERY_MS) % IDEAS.length);
  useEffect(() => {
    const t = window.setTimeout(() => setK((i) => (i + 1) % IDEAS.length), EVERY_MS);
    return () => window.clearTimeout(t);
  }, [k]);
  const idea = IDEAS[k]!;
  return (
    <section className="numbers" aria-labelledby="numbers-h" data-testid="numbers" data-idea={idea.id}>
      <div className="numbers-stage">
        <Words idea={idea} show={(i, seen) => <p data-testid={seen ? 'numbers-sum' : undefined}>{joined(i.sum)}</p>} />
        <Curve idea={idea} />
      </div>
      <div className="numbers-side">
        <div className="numbers-head">
          <h1 id="numbers-h">Behind the numbers</h1>
          <button type="button" className="btn ghost" onClick={() => setK((k + 1) % IDEAS.length)} aria-label="Show another" title="Show another" data-testid="numbers-next">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
          </button>
        </div>
        <Words idea={idea} show={(i, seen) => <><h2 data-testid={seen ? 'numbers-title' : undefined}>{i.title}</h2><p>{i.text}</p></>} />
        <div className="numbers-go">
          <a className="btn go" href={idea.link} target="_blank" rel="noopener noreferrer" data-testid="numbers-more">Learn more</a>
          <button type="button" className="btn" onClick={() => beginTour(nav)} data-testid="home-tour">Take the tour</button>
        </div>
      </div>
    </section>
  );
}
