import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IndiaMap } from './IndiaMap';
import { loadIndiaData, type IndiaData } from './data/loader';
import { buildOverlay } from './overlay';
import { MAP, SEEDS } from '../constants';
import { analyseScenario, riversOf } from '../engine/disaster/analyse';
import { checkPlace } from '../engine/disaster/place';
import { assessRainfall } from '../engine/disaster/climate';
import { defaultHeadingDeg } from '../engine/disaster/cyclone';
import { assessMagnitude, computeEarthquake } from '../engine/disaster/earthquake';
import { useApp } from '../store';
import type { MapAnalysis, MapScenario } from '../types';
import { uid } from '../draw/tools';
import { roundPeople } from '../utils/people';

type Kind = MapScenario['disasterKind'];
type Step = 'kind' | 'origin' | 'result';

const KINDS: { id: Kind; title: string; text: string; icon: JSX.Element }[] = [
  {
    id: 'earthquake', title: 'Earthquake',
    text: 'Choose where the ground breaks and how strongly. A large earthquake tears open a long fault, and it shakes hardest along it.',
    icon: <svg viewBox="0 0 56 40" aria-hidden="true"><path d="M2 20h10l4-12 6 24 6-20 5 14 4-6h17" /></svg>,
  },
  {
    id: 'flood', title: 'Flood',
    text: 'Choose a point on a river and a day of rain. The river rises, and the water spreads over the low ground beside it.',
    icon: <svg viewBox="0 0 56 40" aria-hidden="true"><path d="M2 14q7-8 13 0t13 0 13 0 13 0M2 26q7-8 13 0t13 0 13 0 13 0" /></svg>,
  },
  {
    id: 'cyclone', title: 'Cyclone',
    text: 'Choose where the storm reaches the coast and how strong it is. It weakens over land; its wind and the sea it pushes ahead close the roads.',
    icon: <svg viewBox="0 0 56 40" aria-hidden="true"><path d="M28 20m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M28 17c0-8 10-12 16-8M28 23c0 8-10 12-16 8M31 20c8 0 12 10 8 16M25 20c-8 0-12-10-8-16" /></svg>,
  },
];

const fmt = roundPeople;

/** Regional wizard: choose disaster -> origin and severity -> affected area and population. */
export function DisasterSetup() {
  const nav = useNavigate();
  const setSource = useApp((s) => s.setSource);
  const setScenario = useApp((s) => s.setScenario);
  const setMapAnalysis = useApp((s) => s.setMapAnalysis);
  const [data, setData] = useState<IndiaData | null>(null);
  const [dataError, setDataError] = useState('');
  const [mapError, setMapError] = useState('');
  const [step, setStep] = useState<Step>('kind');
  const [kind, setKind] = useState<Kind>('earthquake');
  const [pin, setPin] = useState<{ lat: number; lon: number } | null>(null);
  const [latStr, setLatStr] = useState('');
  const [lonStr, setLonStr] = useState('');
  const [magnitude, setMagnitude] = useState(7.0);
  const [rain, setRain] = useState(200);
  const [strike, setStrike] = useState<number>(MAP.earthquake.strikeDegDefault);
  const [autoHeading, setAutoHeading] = useState(true);
  const [heading, setHeading] = useState(315);
  const [speed, setSpeed] = useState<number>(MAP.cyclone.translationKmhDefault);
  const [lead, setLead] = useState<number>(MAP.cyclone.leadHoursDefault);
  const [category, setCategory] = useState<1 | 2 | 3 | 4 | 5>(3);
  const [analysis, setAnalysis] = useState<MapAnalysis | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSource('map');
    let alive = true;
    void loadIndiaData().then((r) => {
      if (!alive) return;
      if (r.status === 'ok') setData(r.data);
      else setDataError(r.reason);
    });
    return () => {
      alive = false;
    };
  }, [setSource]);

  /** can this begin here at all? Asked the moment a place is chosen. */
  const spot = useMemo(() => (data && pin ? checkPlace(kind, pin.lat, pin.lon, data.grid, riversOf(data)) : null), [data, pin, kind]);
  const rainCheck = useMemo(() => (pin ? assessRainfall(pin.lat, pin.lon, rain) : null), [pin, rain]);
  const quakeCheck = useMemo(() => (spot?.ok ? assessMagnitude(spot.landLat, spot.landLon, magnitude) : null), [spot, magnitude]);
  // an epicentre outside the country: does the shaking reach anybody this map knows about?
  const reaches = useMemo(() => !(kind === 'earthquake' && data && spot?.ok && spot.offLandKm > 0) || computeEarthquake(spot.lat, spot.lon, magnitude, MAP.earthquake.depthKmDefault, data.grid, strike).affectedCellIndices.length > 0, [kind, data, spot, magnitude, strike]);
  const autoHeadingDeg = useMemo(() => (data && pin ? defaultHeadingDeg(data.grid, pin.lat, pin.lon) : null), [data, pin]);
  const blocked = spot?.ok === false || !reaches || (kind === 'flood' && rainCheck?.level === 'not_credible') || (kind === 'earthquake' && quakeCheck?.level === 'not_credible');

  const [moved, setMoved] = useState('');
  /** back to where the person came from; a map opened by its own address has nowhere to go back to */
  const leave = () => { if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) nav(-1); else nav('/'); };
  const place = (lat0: number, lon0: number) => {
    let lat = lat0, lon = lon0;
    // a tap near a river or a coast is moved onto it
    const c = data ? checkPlace(kind, lat, lon, data.grid, riversOf(data)) : null;
    setMoved(c?.ok && c.movedKm > 0 ? `Moved ${Math.round(c.movedKm)} km to the nearest ${kind === 'flood' ? 'river' : 'coast'}.` : '');
    if (c?.ok) { lat = c.lat; lon = c.lon; }
    setPin({ lat, lon });
    setLatStr(lat.toFixed(3));
    setLonStr(lon.toFixed(3));
    setAnalysis(null);
    setMessage('');
  };

  const typed = () => {
    if (latStr.trim() === '' || lonStr.trim() === '') return; // one of the two is still to come
    const lat = Number(latStr);
    const lon = Number(lonStr);
    if (pin && latStr === pin.lat.toFixed(3) && lonStr === pin.lon.toFixed(3)) { setMessage(''); return; } // left without a change
    if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= 6 && lat <= 38 && lon >= 67 && lon <= 98) place(lat, lon);
    else { setPin(null); setAnalysis(null); setMoved(''); setMessage('Latitude must be 6–38 and longitude 67–98 (decimal degrees).'); }
  };

  const compute = () => {
    if (!data || !pin) return;
    setBusy(true);
    setMessage('');
    // let the button repaint before the (short) synchronous computation
    window.setTimeout(() => {
      const scenario: MapScenario = {
        id: uid('scn'), disasterKind: kind, originLat: pin.lat, originLon: pin.lon, masterSeed: SEEDS.master, createdAt: Date.now(),
        ...(kind === 'earthquake' ? { magnitude, strikeDeg: strike } : {}),
        ...(kind === 'flood' ? { rainfallMm: rain } : {}),
        ...(kind === 'cyclone' ? { category, speedKmh: speed, leadHours: lead, ...(autoHeading ? {} : { headingDeg: heading }) } : {}),
      };
      const r = analyseScenario(scenario, data);
      setBusy(false);
      if (r.status !== 'ok') {
        setMessage(r.reason);
        return;
      }
      setScenario(scenario);
      setMapAnalysis(r.data);
      setAnalysis(r.data);
      setStep('result');
    }, 20);
  };

  const overlay = useMemo(() => (analysis && data ? buildOverlay(analysis, data.grid) : null), [analysis, data]);
  const vmax = MAP.cyclone.categoryVmaxMS[category - 1]!;

  if (dataError) {
    return (
      <div className="screen"><div className="page">
        <h1>Map data unavailable</h1>
        <p className="danger" role="alert" data-testid="map-data-error">{dataError}</p>
        <p>The map path needs the bundled data files. Load the app once with a connection so they are stored for offline use.</p>
        <button className="btn" onClick={leave}>Back</button>
      </div></div>
    );
  }

  const at = KINDS.find((k) => k.id === kind)!;
  const changed = <T,>(f: (v: T) => void) => (v: T) => { f(v); setAnalysis(null); };
  const problem = (level: string) => (level === 'not_credible' ? 'danger' : 'muted');

  if (step === 'kind') return (
    <div className="screen">
      <header className="topbar"><Link to="/" className="btn small hide-wide">Home</Link><h2>Disaster map</h2></header>
      <div className="scroll"><div className="page">
      <p className="page-lead">See who has to leave when a disaster hits a region of India, and how long it takes them.</p>
      <div className="disasters">
        {KINDS.map((k) => (
          <button key={k.id} className="card" data-testid={`kind-${k.id}`} onClick={() => { if (k.id !== kind) { setPin(null); setLatStr(''); setLonStr(''); setMoved(''); } setKind(k.id); setAnalysis(null); setMessage(''); setStep('origin'); }}>
            {k.icon}
            <span><strong>{k.title}</strong>{k.text}</span>
          </button>
        ))}
      </div>
      </div></div>
    </div>
  );

  return (
    <div className="screen">
      <header className="topbar">
        <button className="btn small" onClick={() => setStep(step === 'result' ? 'origin' : 'kind')}>Back</button>
        <h2>{at.title}</h2>
      </header>
      <div className="map-screen">
        <div className="map-wrap">
          {data ? (
            <IndiaMap data={data} pin={pin} overlay={step === 'result' ? overlay : null} kind={kind} fitOverlay={step === 'result'} onPick={step === 'origin' ? place : undefined} onUnavailable={setMapError} />
          ) : <p className="muted map-wait">Loading the map…</p>}
        </div>
        <aside className="map-side">
          {step === 'origin' ? (
            <>
              <h3>{kind === 'flood' ? 'Which river, and how much rain?' : kind === 'earthquake' ? 'Where, and how strong?' : 'Where does it reach the coast, and how strong is it?'}</h3>
              <p className="muted">{mapError ? <span className="danger">{mapError} Enter the coordinates instead.</span> : kind === 'flood' ? 'Tap a point on a river, or type it.' : kind === 'earthquake' ? 'Tap the place on the map, or type it.' : 'Tap a point on the coast, or type it.'}</p>
              <div className="pair">
                <label className="field"><span className="label">Latitude, °N</span>
                  <input value={latStr} inputMode="decimal" onChange={(e) => { setLatStr(e.target.value); setMessage(''); }} onBlur={typed} onKeyDown={(e) => e.key === 'Enter' && typed()} aria-label="Latitude" data-testid="lat" /></label>
                <label className="field"><span className="label">Longitude, °E</span>
                  <input value={lonStr} inputMode="decimal" onChange={(e) => { setLonStr(e.target.value); setMessage(''); }} onBlur={typed} onKeyDown={(e) => e.key === 'Enter' && typed()} aria-label="Longitude" data-testid="lon" /></label>
              </div>
              {spot && !spot.ok ? <p className="danger" role="alert" data-testid="place-problem">{spot.reason}</p> : null}
              {moved ? <p className="muted" role="status" data-testid="place-moved">{moved}</p> : null}
              {spot?.ok && spot.offLandKm > 0 ? <p className={reaches ? 'muted' : 'danger'} role={reaches ? undefined : 'alert'} data-testid="place-off">{reaches ? `This is ${Math.round(spot.offLandKm)} km outside India. Only the damage inside India is counted.` : `This is ${Math.round(spot.offLandKm)} km outside India, and at magnitude ${magnitude.toFixed(1)} the damaging shaking does not reach it. Raise the magnitude or move closer.`}</p> : null}
              {kind === 'earthquake' ? (
                <>
                  <Slider label="Magnitude" value={magnitude.toFixed(1)} aria="Magnitude" testId="magnitude" min={MAP.earthquake.magnitudeMin} max={MAP.earthquake.magnitudeMax} step={0.1} at={magnitude} onChange={changed(setMagnitude)} />
                  <Slider label="Direction of the fault" value={`${strike}° from north`} aria="Fault direction" testId="strike" min={0} max={175} step={5} at={strike} onChange={changed(setStrike)} />
                  {quakeCheck ? <p className={problem(quakeCheck.level)} role={quakeCheck.level === 'not_credible' ? 'alert' : undefined} data-testid="plausibility">{quakeCheck.note}</p> : null}
                </>
              ) : null}
              {kind === 'flood' ? (
                <>
                  <Slider label="Rain in 24 hours" value={`${rain} mm`} aria="Rainfall in 24 hours" testId="rain" min={50} max={700} step={10} at={rain} onChange={changed(setRain)} />
                  {spot?.ok && rainCheck ? <p className={problem(rainCheck.level)} role={rainCheck.level === 'not_credible' ? 'alert' : undefined} data-testid="plausibility">{rainCheck.note}</p> : null}
                </>
              ) : null}
              {kind === 'cyclone' ? (
                <>
                  <Slider label="Category" value={`${category}, winds of ${Math.round(vmax * 3.6)} km/h`} aria="Cyclone category" testId="category" min={1} max={5} step={1} at={category} onChange={changed((v: number) => setCategory(v as 1 | 2 | 3 | 4 | 5))} />
                  <Slider label="Warning before it lands" value={`${lead} h`} aria="Warning time before landfall" testId="lead" min={3} max={48} step={1} at={lead} onChange={changed(setLead)} />
                  <Slider label="Speed" value={`${speed} km/h`} aria="Storm speed" testId="speed" min={8} max={40} step={1} at={speed} onChange={changed(setSpeed)} />
                  <label className="check"><input type="checkbox" checked={autoHeading} onChange={(e) => { setAutoHeading(e.target.checked); setAnalysis(null); }} data-testid="auto-heading" /> Comes straight in from the sea{autoHeading && autoHeadingDeg !== null ? `, heading ${autoHeadingDeg}°` : ''}</label>
                  {autoHeading ? null : <Slider label="Heading" value={`${heading}°`} aria="Direction of travel in degrees" testId="heading" min={0} max={355} step={5} at={heading} onChange={changed(setHeading)} />}
                </>
              ) : null}
              {message ? <p className="danger" role="alert">{message}</p> : null}
              <button className="btn primary go big" disabled={!pin || busy || !data || blocked} onClick={compute} data-testid="compute">{busy ? 'Working it out…' : pin ? 'See the affected area' : 'Choose a place first'}</button>
            </>
          ) : analysis ? (
            <>
              <div data-testid="affected-summary">
                <p className="side-lead">People living in the affected area</p>
                <p className="side-big" data-testid="affected-pop">{fmt(analysis.totalPopulation)}</p>
                <p className="muted">{fmt(analysis.areaKm2)} km²{analysis.travelPopulation !== undefined ? '. Most can stay; the simulation works out who has to leave.' : '.'}</p>
              </div>
              {analysis.settlements.length > 0 ? <p className="facts-head">Towns in it or partly in it</p> : null}
              {analysis.settlements.length > 0 ? <dl className="facts">{analysis.settlements.slice(0, 6).map((t) => <div key={t.name}><dt>{t.name}</dt><dd>{fmt(t.population)}</dd></div>)}</dl> : null}
              {analysis.notes?.length ? <p className="muted small">{analysis.notes.join(' ')}</p> : null}
              {analysis.facts?.length ? (
                <details><summary>How this {kind} is modelled</summary><ul className="small" data-testid="model-facts">{analysis.facts.map((f) => <li key={f}>{f}</li>)}</ul></details>
              ) : null}
              <button className="btn primary go big" onClick={() => nav('/map-simulate')} data-testid="begin-sim">Run the evacuation</button>
            </>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

function Slider({ label, value, aria, testId, min, max, step, at, onChange }: { label: string; value: string; aria: string; testId: string; min: number; max: number; step: number; at: number; onChange: (v: number) => void }) {
  return (
    <label className="field slider"><span className="slider-head"><span>{label}</span><strong>{value}</strong></span>
      <input type="range" min={min} max={max} step={step} value={at} onChange={(e) => onChange(Number(e.target.value))} aria-label={aria} aria-valuetext={value} data-testid={testId} /></label>
  );
}
