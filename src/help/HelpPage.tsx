import { useEffect, useRef, useState } from 'react';
import { WRITER } from '../insights/write';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { APP, CROWD, MONTE_CARLO } from '../constants';
import { INTENDED_USE } from '../intendedUse';
import { CAMERA_PRIVACY } from '../scan/CameraPrivacy';
import { beginTour } from '../library/TemplateGallery';
import { RealTests } from './RealTests';
import { HELP_SECTIONS, HELP_TOPICS, sectionAnchor, type HelpSection, type HelpTab } from './topics';

const TABS: { id: HelpTab; label: string }[] = [
  { id: 'project', label: 'About' },
  { id: 'guide', label: 'Guide' },
  { id: 'tests', label: 'Real tests' },
  { id: 'exhibition', label: 'Exhibition' },
];

const SOURCES: { group: string; items: string[] }[] = [
  { group: 'Cyclone', items: [
    'Holland (1980), An analytic model of the wind and pressure profiles in hurricanes, Monthly Weather Review 108',
    'Willoughby and Rahn (2004), Parametric representation of the primary hurricane vortex, Monthly Weather Review 132',
    'Kaplan and DeMaria (1995), A simple empirical model for predicting the decay of tropical cyclone winds after landfall, Journal of Applied Meteorology 34',
    'India Meteorological Department and INCOIS, storm surge zones of the Indian coast',
    'Post-cyclone rapid needs assessment, Puri (2019), for the share of people who leave',
  ] },
  { group: 'Earthquake', items: [
    'Raghukanth and Iyengar (2007), Estimation of seismic spectral acceleration in Peninsular India, Journal of Earth System Science 116',
    'Akkar and Bommer (2010), Empirical equations for the prediction of PGA, PGV and spectral accelerations, Seismological Research Letters 81',
    'Wells and Coppersmith (1994), New empirical relationships among magnitude, rupture length, rupture width, rupture area, and surface displacement, Bulletin of the Seismological Society of America 84',
    'Worden et al. (2012), Probabilistic relationships between ground-motion parameters and Modified Mercalli Intensity in California, Bulletin of the Seismological Society of America 102',
  ] },
  { group: 'Flood', items: [
    'Soil Conservation Service curve number method for runoff',
    'Barnes, Lehman and Mulla (2014), Priority-Flood, Computers and Geosciences 62',
    'Leopold and Maddock (1953), The hydraulic geometry of stream channels, USGS Professional Paper 252',
    'Wu, Huang, Chen and Zhang (2026), flash flood of July 2025 at Liulimiao, Beijing, for how soon people leave',
  ] },
  { group: 'Population', items: ['Census of India 2011, district totals'] },
];

function About() {
  return (
    <div data-testid="help-project">
      <h2>What it is</h2>
      <p>
        WayFarer plans how to empty a building. Scan a room, draw a floor plan or pick a place on the map of India, then say who is there and where the exits are.
        It simulates the evacuation person by person, many times over, and shows how long it takes, where people get stuck and which change would help most.
      </p>
      <p>It works on a phone or a laptop, with no internet once it has loaded.</p>

      <h2 id={sectionAnchor('how')}>How it works</h2>
      <div data-testid="help-how">
        <p>
          You give WayFarer a floor plan and tell it how many people are inside. It puts that many people on the floor and rings the alarm.
        </p>
        <p>
          At first nobody moves, because people have to notice and get up. In a small room that takes a few seconds, in a hall about half a minute. Then each person heads for an exit they know, often the door they came in by.
          They go round tables and around each other. Children and older people walk more slowly than other adults. Only so many people fit through a door at once, so when a crowd
          gets there together, a queue forms.
        </p>
        <p>
          Nobody knows that an exit is blocked until they reach it or are told. If you add a fire, smoke spreads from room to room and leaves through open doors. People slow down when they cannot see well, and anyone who breathes too much smoke collapses.
        </p>
        <p>
          No two evacuations go the same way, so the app repeats yours up to {MONTE_CARLO.defaultRuns} times. Each time people start in different spots, walk a little faster or slower, and take more or less time
          to react. You get the usual time to empty the building, a worst case to plan for, and the places where people got stuck.
        </p>
        <p>
          Then you can change something. Make a door wider and the same people leave again, so you can see how many seconds the door saved.
        </p>
        <p>
          The map of India works the same way on a bigger scale. The app works out which area a flood, cyclone or earthquake hits and who cannot stay at home there. Not all of them leave, because in real disasters many stay. The others move to a sound building nearby if there is one, or drive along the main roads to shelters in other towns before the water, the wind or the next shock comes.
        </p>
        <p>For the mathematics, read <Link to="/science">Science</Link>.</p>
      </div>

      <h2 id={sectionAnchor('sources')}>Sources for natural disaster simulations</h2>
      <dl data-testid="help-sources">
        {SOURCES.map((s) => <div key={s.group}><dt>{s.group}</dt>{s.items.map((x) => <dd key={x}>{x}</dd>)}</div>)}
      </dl>

      <h2 id={sectionAnchor('data')}>Limits of the data</h2>
      <ul>
        <li>On the map, people are spread evenly over each district, the ground height is known about every 18 km, and only major roads are used.</li>
        <li>Earthquake shaking takes no account of the soil, so a city on soft ground far away, like Ahmedabad in 2001, shakes too little.</li>
        <li>How many people stay at home against advice is one figure for each kind of disaster. It differs from place to place.</li>
        <li>Towns of 50,000 or more act as shelters, each holding a tenth of its population. That share is assumed.</li>
        <li>How soon people leave after a warning is taken from two events, a cyclone and a flash flood. After an earthquake it is assumed.</li>
        <li>Walking speeds and reaction times are published averages. Your school may differ; the real-world tests show by how much.</li>
      </ul>

      <h2 id={sectionAnchor('privacy')}>Privacy</h2>
      <div data-testid="help-privacy">
        <p>There are no accounts, no tracking and no advertising. Plans and results stay in this browser. {CAMERA_PRIVACY}</p>
        <p>After loading, the app goes online only if you install the AI. That downloads about {WRITER.downloadMB} MB: the model from Hugging Face and a small file that runs it from GitHub. Those two services see the request, but nothing about your plans. The AI then runs on your device. Install or remove it in <Link to="/settings">Settings</Link>.</p>
      </div>

      <h2>{INTENDED_USE.title}</h2>
      <div className="callout" data-testid="help-intended-use">
        {INTENDED_USE.paragraphs.map((p) => <p key={p}>{p}</p>)}
      </div>
      <p className="small muted">Version {APP.version}, built {__BUILD_DATE__}</p>
    </div>
  );
}

function Guide() {
  return (
    <div data-testid="help-guide">
      <h2 id={sectionAnchor('steps')}>In short</h2>
      <ol>
        <li>Make a plan: scan, draw, or choose a place on the map.</li>
        <li>Mark the exits, the people, and a fire if you want one.</li>
        <li>Simulate.</li>
        <li>Read the results, and test a change.</li>
        <li>Save them as a PDF.</li>
      </ol>

      <h2 id={sectionAnchor('scan')}>Scan a room</h2>
      <ol>
        <li>Set how high you hold the phone. Measure it if you can.</li>
        <li>Stand where every corner is in view. Aim at each corner of the floor in turn, then at both sides of each doorway.</li>
        <li>Check the size. Type one wall by tape measure if it looks wrong.</li>
        <li>Furnish it: tap a piece to add it, then drag it into place, in 2D or 3D. Set the ceiling height.</li>
        <li>Mark the people, hotspots and hazards. The scanned doorways are already the ways out.</li>
        <li>Look over the final check and run the simulation.</li>
      </ol>

      <h2 id={sectionAnchor('draw')}>Draw a layout</h2>
      <dl>
        <dt>Wall</dt><dd>Drag to draw one, or tap from point to point. Close the outer walls first.</dd>
        <dt>Room</dt><dd>Drag once for four walls.</dd>
        <dt>Door</dt><dd>Tap a wall, then set the width.</dd>
        <dt>Furniture, Stairs</dt><dd>Drag a box. People go round furniture and slow down on stairs.</dd>
        <dt>Select</dt><dd>Tap something to move it, resize it or type its exact length.</dd>
        <dt>More</dt><dd>Trace a picture of a plan, show wall lengths, snap to a grid, open and save files.</dd>
        <dt>Calibrate</dt><dd>Tap two points on a traced picture and type the real distance.</dd>
      </dl>

      <h2 id={sectionAnchor('layout')}>3D layout</h2>
      <p>Type a room's size and add it. Tap a wall for a door or another room, and drag furniture into place. It is the same plan as in 2D.</p>

      <h2 id={sectionAnchor('mark')}>Mark it</h2>
      <dl>
        <dt>Exit</dt><dd>Tap a door in an outer wall. A door between two rooms is not an exit.</dd>
        <dt>Area</dt><dd>Draw where people are and say how many. Whole room fills a room in one tap.</dd>
        <dt>Hotspot</dt><dd>A point where people gather, such as a stall or a stage.</dd>
        <dt>Fire</dt><dd>Tap where it starts.</dd>
        <dt>How well they know the exits</dt><dd>Under More: visitors mostly leave the way they came in, and people who have practised use every exit. Open a door to say that people normally come in by it.</dd>
        <dt>Reaction</dt><dd>Under More: how quickly people start to leave. In a small building this matters more than the doors.</dd>
      </dl>

      <h2 id={sectionAnchor('navigate')}>Move around a plan</h2>
      <p>Pinch to zoom and drag with two fingers to move. With a mouse, hold <span className="key">Space</span> and drag, or scroll with <span className="key">Ctrl</span> held.</p>

      <h2 id={sectionAnchor('results')}>Read the results</h2>
      <dl>
        <dt>The large time</dt><dd>When the last person is usually out. The building is emptied many times over, and this is the middle one.</dd>
        <dt>Worst case</dt><dd>Only one time in twenty does it take longer than this. Plan for this one.</dd>
        <dt>What to change, and why</dt><dd>The app runs the evacuation again with one thing changed at a time, and a small AI on your device writes up what that shows. It can be wrong; the charts are the measured result. Without the AI you still get every measurement. Install it in <Link to="/settings">Settings</Link>.</dd>
        <dt>Crowd density</dt><dd>{`Packed tighter than ${CROWD.crushDensity} people per square metre, a crowd is dangerous. It is the most a British standing terrace may hold.`}</dd>
        <dt>Measurements</dt><dd>Where people waited, which exit they used, and who was last out.</dd>
        <dt>What-if</dt><dd>Runs the same people through a changed building, so any difference comes from the change.</dd>
      </dl>

      <h2 id={sectionAnchor('map')}>Use the map</h2>
      <ol>
        <li>Choose a cyclone, a flood or an earthquake.</li>
        <li>Tap where it begins and set its strength.</li>
        <li>See the affected area, then run the evacuation.</li>
      </ol>

      <h2 id={sectionAnchor('settings')}>Settings</h2>
      <dl data-testid="help-settings">
        {Object.entries(HELP_TOPICS).filter(([id]) => id.startsWith('setting.')).map(([id, tp]) => (
          <div key={id}><dt>{tp.title}</dt><dd>{tp.what}</dd></div>
        ))}
      </dl>

      <h2 id={sectionAnchor('trouble')}>If something goes wrong</h2>
      <dl>
        <dt>The camera will not start</dt><dd>Allow the camera and motion sensors for this site in the browser's settings.</dd>
        <dt>A scanned room is the wrong size</dt><dd>Check the phone height, or correct one wall by tape. All the others follow.</dd>
        <dt>A door will not become an exit</dt><dd>It must be in an outer wall, and the outer walls must close.</dd>
        <dt>You want an example</dt><dd>Open Plans and start from an example building.</dd>
      </dl>
    </div>
  );
}

function Exhibition() {
  const x = APP.exhibition;
  return (
    <div data-testid="help-exhibition">
      <h2 id={sectionAnchor('exhibition')}>Exhibition details</h2>
      <dl>
        <dt>Exhibition</dt><dd>{x.name}</dd>
        <dt>Theme</dt><dd>{x.theme}</dd>
        <dt>Sub-theme</dt><dd>{x.subTheme}</dd>
        <dt>Category</dt><dd>{x.category}</dd>
        <dt>School</dt><dd>{x.school}</dd>
        <dt>Team</dt><dd>{x.team}</dd>
      </dl>
    </div>
  );
}

/** The Help page's tabs and text; `focus` opens the tab holding that section and scrolls to it (DOC-02). */
export function HelpBody({ focus }: { focus?: HelpSection }) {
  const [tab, setTab] = useState<HelpTab>(focus ? HELP_SECTIONS[focus].tab : 'project');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    box.current?.querySelector(`#${sectionAnchor(focus)}`)?.scrollIntoView({ block: 'start' });
  }, [focus]);
  return (
    <div ref={box}>
      <div className="choice tabs help-tabs" role="tablist" aria-label="Help sections">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`btn small ${tab === t.id ? 'active' : ''}`} data-testid={`help-tab-${t.id}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'project' ? <About /> : tab === 'guide' ? <Guide /> : tab === 'tests' ? <RealTests /> : <Exhibition />}
    </div>
  );
}

export function HelpPage() {
  const nav = useNavigate();
  // /help#help-draw opens the tab that holds that section
  const hash = useLocation().hash.replace(/^#help-/, '');
  const focus = hash in HELP_SECTIONS ? (hash as HelpSection) : undefined;
  return (
    <div className="screen">
      <header className="topbar">
        <Link to="/" className="btn small hide-wide" data-testid="help-back">Home</Link>
        <h2>Help</h2>
        <button type="button" onClick={() => beginTour(nav)} className="btn small" data-testid="help-tour">Take the tour</button>
      </header>
      <main className="page help" aria-label="Help">
        <HelpBody focus={focus} />
      </main>
    </div>
  );
}
