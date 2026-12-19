import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { arSupported } from './arSupport';
import { CameraPrivacy } from './CameraPrivacy';

/** The room with its corners and doorway marked in the order they are aimed at. */
function ScanArt() {
  const corners: [number, number][] = [[34, 104], [112, 40], [246, 58], [196, 140]];
  return (
    <svg className="scan-art" viewBox="0 0 280 170" role="img" aria-label="A room seen from above one corner, with its four floor corners numbered and a doorway marked">
      <path d="M34 104 112 40 246 58 196 140z" fill="rgba(255,255,255,.06)" stroke="#fff" strokeWidth="3" strokeLinejoin="round" />
      <path d="M34 104V58L112 8v32M112 8l134 14v36" fill="none" stroke="rgba(255,255,255,.35)" strokeWidth="2" />
      <path d="M92 118.500 138 128.700" stroke="#3ddc84" strokeWidth="8" strokeLinecap="round" />
      {corners.map(([x, y], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r="12" fill="#FFC20E" />
          <text x={x} y={y + 4.500} textAnchor="middle" fontSize="13" fontWeight="700" fill="#0b1526">{i + 1}</text>
        </g>
      ))}
    </svg>
  );
}

/** Where a scan starts. The corner scan works on every phone; a phone with a depth camera is offered that as well. */
export function SpaceScan() {
  const [depth, setDepth] = useState(false);
  useEffect(() => {
    let alive = true;
    void arSupported().then((v) => alive && setDepth(v));
    return () => { alive = false; };
  }, []);
  const phone = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  const address = typeof location !== 'undefined' ? location.host + location.pathname.replace(/scan\/?$/, '') : '';
  return (
    <div className="scroll">
      <main className="page scan-hub" aria-label="Scan a room">
        <h1>Scan a room</h1>
        <section className="scan-start" aria-label="Corner scan">
          <ScanArt />
          <div>
            <ol>
              <li>Stand where you can see every corner.</li>
              <li>Aim at each corner of the floor in turn.</li>
              <li>Aim at both sides of each doorway.</li>
            </ol>
            <Link to="/scan/camera" className="btn go big" data-testid="scan-start">Start scanning</Link>
            {phone ? null : <p data-testid="scan-way">Scanning needs a phone. Open <strong>{address}</strong> on yours.</p>}
          </div>
        </section>
        <nav className="scan-more" aria-label="Other ways to start">
          {depth ? <Link to="/scan/room" data-testid="scan-ar"><strong>Depth scan</strong><span>Walk round with this phone's depth camera</span></Link> : null}
          <Link to="/draw?view=3d" data-testid="scan-layout"><strong>Type the sizes</strong><span>Build the room from measurements you have</span></Link>
          <Link to="/scan/practice" data-testid="scan-practice"><strong>Practice scan</strong><span>A made-up room, no camera needed</span></Link>
          <Link to="/field" data-testid="scan-field"><strong>Accuracy test</strong><span>Compare a scan with a tape measure</span></Link>
        </nav>
        <CameraPrivacy />
      </main>
    </div>
  );
}
