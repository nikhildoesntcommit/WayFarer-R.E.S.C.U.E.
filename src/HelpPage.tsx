import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { startTour } from './tour/tour';
import VV_SUMMARY from './engine/vv/summary.json';
import { APP, MONTE_CARLO } from './constants';
import { INTENDED_USE } from './intendedUse';
import { CAMERA_PRIVACY } from './scan/CameraPrivacy';
import { HELP_SECTIONS, HELP_TOPICS, sectionAnchor, type HelpSection, type HelpTab } from './help/topics';

type Tab = HelpTab;
const TABS: { id: Tab; label: string }[] = [
  { id: 'project', label: 'About' },
  { id: 'guide', label: 'How to use it' },
  { id: 'build', label: 'Build details' },
];

function Project() {
  return (
    <div data-testid="help-project">
      <h2>What it is</h2>
      <p>
        {APP.name} is an evacuation-analysis tool that runs on a phone or laptop, with no internet needed. You give it a space (a room you scan with the camera,
        a hall or event venue you draw, or a district of India threatened by a flood, cyclone or earthquake) and it answers a question that is usually
        guessed: <em>if everyone has to leave at once, how long does it take, who gets stuck, and what is the cheapest change that helps?</em>
      </p>
      <h2 id={sectionAnchor('maths')}>The mathematics inside</h2>
      <ul>
        <li><strong>Nobody walks into the person in front.</strong> People move in continuous space with the collision-free speed model (Tordeux, Chraibi and Seyfried 2016): each heads along the quickest route, steers away from neighbours and walls, and walks no faster than the gap to the person ahead allows. A packed corridor is slow and an empty one is fast because of that rule, not because a curve says so; the result is checked against the Weidmann (1993) curve.</li>
        <li><strong>Walls are exact.</strong> Walls, door openings and furniture are kept as exact lines that nobody can cross, so a 0.9 m door is 0.9 m wide.</li>
        <li><strong>Doors have a hard limit.</strong> Flow through every door, including doors between rooms, is capped at about 1.3 people per second for every metre of usable width (SFPE), after subtracting the space people keep clear of the frame.</li>
        <li><strong>Shortest routes by a wave.</strong> A second-order fast-marching solver of the eikonal equation spreads a “wavefront” out from every exit across the floor plan, giving each point its true walking time to the nearest way out around walls.</li>
        <li><strong>People choose, and choose imperfectly.</strong> Each person estimates the time to every exit, including the queue they can see, with a small perception error, and may switch exit once or twice. About 70 % walk with companions (pairs, families), who start together and move at the pace of the slowest. A fire grows like a real design fire; its smoke spreads through the open space (not through walls), slows people, and harms those who stay in it, while routes bend away from it.</li>
        <li><strong>{MONTE_CARLO.defaultRuns} randomised trials.</strong> Starting positions, reaction delays, walking speeds and perception errors are drawn at random in every trial (Monte Carlo). The app reports the median (P50) and the 95th-percentile (P95) evacuation time with confidence intervals, not a single hopeful number.</li>
        <li><strong>Fair what-if tests.</strong> A proposed change is re-run with the same random numbers (common random numbers), so a difference in the result is caused by the change and not by luck.</li>
        <li><strong>A small neural network, trained on this app’s own simulator.</strong> Thousands of random rooms were run through the full simulation, and a compact network (11 inputs, two layers of 32) learned to predict the evacuation time and the share of people lost from the room’s physical features: crowd size, walking times to the exits, door capacity, alarm delay, fire distance, vulnerable share. It gives an instant estimate while you mark the plan and a cross-check on the results page. It learns the simulator, not reality, and it says so when a room is outside what it was trained on.</li>
        <li><strong>An optional on-device language model.</strong> If the browser supports WebGPU, the results page can offer a plain-language wording of the summary. The model (about 0.4 GB, downloaded once on request) is a small general model, not fine-tuned, held to the facts by its instructions and by a check that rejects any wording that changes a number.</li>
        <li><strong>A conservation check.</strong> After every run, people out + casualties + still inside must equal the number who started. If not, the app says so.</li>
      </ul>
      <Measured />
      <h2>Where the district-scale models come from</h2>
      <ul>
        <li><strong>Cyclone:</strong> Holland (1980) wind profile, Willoughby–Rahn radius of maximum wind, a pressure–wind relation, Kaplan–DeMaria inland decay and a Saffir–Simpson storm surge that dies away inland. The storm <em>moves</em> along its heading and the affected area is the area it sweeps.</li>
        <li><strong>Earthquake:</strong> Wells &amp; Coppersmith rupture length from magnitude, shaking by distance from the whole fault (not a point), Worden (2012) intensity, and S-wave arrival time. A magnitude the region’s faults cannot produce is refused.</li>
        <li><strong>Flood:</strong> SCS Curve Number runoff from rain, Priority-Flood drainage over the elevation grid, a Leopold–Maddock river stage and a rising-limb hydrograph. Rain that is implausible for the place (e.g. 300 mm in the Thar) is refused, with the reason.</li>
        <li><strong>Evacuation:</strong> only people the hazard’s severity orders out (or traps) are moved; the rest shelter in place. They walk or drive to a safe refuge, then a capacity-aware plan assigns them to the nearest shelter with room.</li>
      </ul>
      <h2>The exhibition</h2>
      <dl data-testid="help-exhibition">
        <dt>Entered in</dt><dd>{APP.exhibition.name} ({APP.exhibition.circular})</dd>
        <dt>Theme</dt><dd>{APP.exhibition.theme}</dd>
        <dt>Sub-theme</dt><dd>{APP.exhibition.subTheme}</dd>
        <dt>Category</dt><dd>{APP.exhibition.category}</dd>
        <dt>School</dt><dd>{APP.exhibition.school}</dd>
        <dt>Team</dt><dd>{APP.exhibition.team}</dd>
      </dl>
      <p>
        Curriculum references used for the project: <a href="https://academic.cbseit.in/science_ex" target="_blank" rel="noreferrer">academic.cbseit.in/science_ex</a>,{' '}
        <a href="https://cbseacademic.nic.in" target="_blank" rel="noreferrer">cbseacademic.nic.in</a> and the CBSE{' '}
        <a href="https://cbseacademic.nic.in/web_material/Circulars/2026/69_Circular_2026.pdf" target="_blank" rel="noreferrer">Circular 69 (2026)</a>.
      </p>
      <h2>History</h2>
      <p data-testid="help-history">{APP.history.origin} Made by {APP.history.authors}.</p>
      <p className="callout">{APP.disclaimer} It estimates, it does not certify. The model’s behavioural parameters are standard textbook values, not calibrated against drills of your building.</p>
    </div>
  );
}

/** What the model was checked against: the brief form of VALIDATION.md, written by the same run (src/engine/vv/summary.json). */
function Measured() {
  const met = VV_SUMMARY.cases.filter((c) => c.met).length;
  return (
    <section data-testid="help-measured">
      <h2 id={sectionAnchor('measured')}>What was measured</h2>
      <p>
        Every change to the app is checked against {VV_SUMMARY.cases.length} test cases with a known answer (a hand calculation, or behaviour a published
        verification suite asks for) and {VV_SUMMARY.routing.cases} routes whose exact length is known. {met} of the {VV_SUMMARY.cases.length} cases are met;
        the longest route is off by {VV_SUMMARY.routing.worstErrorPct.toFixed(2)} % (the limit is {VV_SUMMARY.routing.gatePct} %). The {VV_SUMMARY.figures} figures
        behind them are locked, so a change that moves one has to say why. None of this is a comparison with a real evacuation.
      </p>
      <details>
        <summary>The cases</summary>
        <table className="data">
          <thead><tr><th>Case</th><th>Expected</th><th>Measured</th><th>Met</th></tr></thead>
          <tbody>
            {VV_SUMMARY.cases.map((c) => (
              <tr key={c.id}>
                <td>{c.title}</td><td>{c.expected}</td><td>{c.measured}</td>
                <td>{c.met ? 'yes' : <strong>no{'knownDeviation' in c ? ' (known)' : ''}</strong>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

function Guide() {
  return (
    <div data-testid="help-guide">
      <h2 id={sectionAnchor('steps')}>The five steps</h2>
      <ol>
        <li><strong>Describe the space</strong> (three ways, below).</li>
        <li><strong>Mark it</strong>: where the exits are, where people are, where fire starts.</li>
        <li><strong>Simulate</strong>: {MONTE_CARLO.defaultRuns} trials run on your device.</li>
        <li><strong>Read the findings</strong>: plain-language problems, each with a “Why?” that shows the numbers behind it.</li>
        <li><strong>Test a fix and save the report</strong>: “What if…” re-runs with one change; the report is printable.</li>
      </ol>

      <h2>1 · Describe the space</h2>
      <h3 id={sectionAnchor('scan')}>Scan a room (phone)</h3>
      <p>Several ways, from most complete to simplest. All of them end in the same plan, which you can correct afterwards.</p>
      <ol>
        <li><strong>Scan the whole room (Android, Chrome):</strong> press Start and walk slowly round the room with the camera on the walls, tilting up and down so it sees the walls above the furniture and the floor. The small plan fills in as you go: green walls are measured, red dashed walls are guesses, so go back to anything red. Look through each doorway for a moment. On the check screen you can square up the corners and keep or drop each doorway and the furniture. This has been tested on simulated rooms, not yet on a real phone: check one wall with a tape.</li>
        <li><strong>Trace the walls from one spot (any phone, including iPhones):</strong> stand still, type the phone’s height, hold <em>Trace</em> and run the crosshair along the line where the walls meet the floor. Let go where furniture hides the line. Afterwards fix the scale with one tape measurement.</li>
        <li><strong>Practice scan:</strong> the same screens on a simulated room, to learn how it works.</li>
        <li><strong>AR scan (Android, Chrome):</strong> press Start, move the phone slowly until the circle turns green, walk to each corner and tap <em>Place corner</em>. It works in large rooms because the phone tracks its own movement. iPhones do not allow this in a web page.</li>
        <li><strong>Walk along the walls (any phone):</strong> hold the phone flat, stand in a corner, press <em>Start here</em>, walk along each wall tapping <em>Corner</em>, then return to the start and press <em>Finish</em>. Steps are counted for distance. Press <em>Measure it</em> once to teach it your step length.</li>
        <li><strong>Type the size:</strong> a rectangle or an L-shape from its measurements. Exact and instant.</li>
        <li><strong>Aim from one spot:</strong> enter your phone height, aim at each floor corner and tap. Every corner must be visible from where you stand.</li>
      </ol>
      <p>After scanning you may set the true scale by tapping two points whose real distance you know (a door is about 0.9 m), or skip it if the size already looks right.</p>
      <h3 id={sectionAnchor('draw')}>Draw a layout</h3>
      <ol>
        <li><em>Wall</em>: drag to draw one, or tap points to chain walls; tap the last point again to stop. Draw the <strong>outer shell first</strong> and close it.</li>
        <li><em>Door</em>: tap a wall to place a door and give its width. A door in an <strong>interior</strong> wall is only a passage.</li>
        <li><em>Room</em>: drag once for four walls. <em>Select</em>: drag a corner, a wall, a door or furniture; type an exact wall length; Delete removes. Undo and Redo are at the top.</li>
        <li><em>Furniture</em> and <em>Stairs</em>: drag a box. Furniture is walked round (one block, or rows of desks); stairs are crossed slowly.</li>
        <li><em>More</em>: grid and angle snapping, wall lengths, <em>Trace a picture</em> of an existing floor plan, open and save plan files.</li>
        <li><em>Calibrate</em>: if you traced a picture, tap two points whose real distance you know.</li>
        <li>Continue to marking when the outline is closed.</li>
      </ol>
      <h3 id={sectionAnchor('map')}>Use the map (disasters)</h3>
      <ol>
        <li>Choose the disaster: flood, cyclone or earthquake.</li>
        <li>Tap the map where it begins (or type latitude and longitude) and set its strength. Flood: rainfall in mm. Cyclone: category, heading, forward speed and warning time. Earthquake: magnitude and fault direction.</li>
        <li>Press <em>Compute affected area</em>. If the disaster is not plausible at that place, the app says why instead of drawing it.</li>
        <li>Press <em>Begin evacuation simulation</em>. A ten-second replay shows the hazard spreading across the map with a clock. The result then shows how many people were <em>ordered to leave</em> and how many shelter in place, which shelters overload, and which road everybody depends on. A longer warning time usually saves far more people than any shelter.</li>
      </ol>

      <h2 id={sectionAnchor('mark')}>2 · Mark it</h2>
      <dl>
        <dt>Exit</dt>
        <dd>Tap a <strong>door on the outermost wall</strong>. Only doors in the outer shell lead outside. A door between two rooms is not an exit, so people must keep walking to the real way out.</dd>
        <dt>Area</dt>
        <dd>Paint a region and say how many people are spread across it. A rectangle or any simple polygon. Areas decide only <em>where people start</em>; they have nothing to do with walls and they cannot overlap or cross themselves, or the app tells you why.</dd>
        <dd>Choose <em>Whole room</em> and tap inside a room to fill it in one go; the dialog shows its floor area and suggests a head count for a classroom, a seated audience, a standing crowd and so on (rules of thumb, not your building code). With <em>Select</em>, drag an area to move it and drag its corners to reshape it.</dd>
        <dt>Alarm and response (under More)</dt>
        <dd>When the alarm sounds, and how quickly people start to move: drilled, typical or slow. In a small building this changes the answer more than anything you draw.</dd>
        <dt>Warnings</dt>
        <dd>The bar under the plan points out things that are allowed but look like a mistake or a dangerous design: a fire beside the only exit, more people than fit, one exit for a large crowd, a long walk to the nearest exit. They never stop you running the simulation.</dd>
        <dt>Hotspot</dt>
        <dd>A single point where people gather: a food stall, a stage, a door to a ride. Tap it, give a radius and a head-count. People cluster densest at the centre.</dd>
        <dt>Fire</dt>
        <dd>Tap the place where a fire <strong>starts</strong>. It grows over time and people route around it.</dd>
        <dt>Select / Erase</dt>
        <dd>Select to inspect or change something; Erase to delete it.</dd>
      </dl>

      <h2 id={sectionAnchor('navigate')}>3 · Move around a large plan</h2>
      <ul>
        <li><strong>Pan:</strong> drag on empty canvas (with no drawing tool active), hold <span className="key">Space</span> and drag, choose the <em>Pan</em> tool, or use two fingers / the trackpad.</li>
        <li><strong>Zoom:</strong> pinch, <span className="key">Ctrl</span> + scroll, or the <span className="key">+</span> / <span className="key">−</span> buttons.</li>
        <li>Dragging a wall or area to the edge of the screen scrolls the view automatically.</li>
        <li>On very large sites the simulation uses a coarser grid; the app tells you when it does.</li>
      </ul>

      <h2 id={sectionAnchor('results')}>4 · Read the results</h2>
      <ul>
        <li><strong>P50</strong> is the time by which half the people are out; <strong>P95</strong> is the time by which 95 out of 100 are out. P95 is the one that matters for safety.</li>
        <li>The <strong>density map</strong> shows where crowds get thick; anything over 3.5 people per m² is dangerous.</li>
        <li>Each finding has a severity word (<em>critical</em>, <em>warning</em>, <em>note</em>). <strong>Why? Show the evidence</strong> opens a plain-language explanation of how the app reached it.</li>
        <li><strong>What if…</strong> tests one proposed change against the same trials and shows before, after and the difference. <em>Keep change</em> adopts it.</li>
        <li><strong>Report</strong> makes a printable summary with signature lines.</li>
        <li data-testid="help-two-kinds"><strong>Uncertainty</strong> shows two bands. The first comes from not knowing this crowd exactly (how quickly it reacts, how fast it walks, how many people a door passes) and would shrink if those were measured. The second comes from one evacuation differing from the next with the same crowd, because who stands where and who reaches a door first changes every time; better data cannot remove it. The tornado chart says which unknown moves the answer most, so you know what is worth measuring.</li>
      </ul>

      <h2 id={sectionAnchor('settings')}>Settings</h2>
      <p>Under <em>Settings</em> on the home screen. They apply everywhere and are kept on this device.</p>
      <dl data-testid="help-settings">
        {Object.entries(HELP_TOPICS).filter(([id]) => id.startsWith('setting.')).map(([id, tp]) => (
          <div key={id}><dt>{tp.title}</dt><dd>{tp.what}</dd></div>
        ))}
      </dl>

      <h2 id={sectionAnchor('trouble')}>If something goes wrong</h2>
      <ul>
        <li>The camera will not start: allow camera access in the browser, or use <em>Draw a layout</em>.</li>
        <li>Nothing is marked as an exit: an exit must be on the outermost, closed wall.</li>
        <li>You want to see a finished example first: <em>Settings → Load example plan</em>.</li>
      </ul>
    </div>
  );
}

function Build() {
  return (
    <div data-testid="help-build">
      <dl>
        <dt>Version</dt><dd className="num">{APP.version}</dd>
        <dt>Built</dt><dd className="num">{__BUILD_DATE__}</dd>
        <dt>Trials per analysis</dt><dd className="num">{MONTE_CARLO.defaultRuns}</dd>
        <dt>Model</dt><dd>{APP.modelVersion}</dd>
        <dt>Works offline</dt><dd>Yes, after the first load. Plans are stored on this device only.</dd>
      </dl>
      <h2 id={sectionAnchor('data')}>Data and assumptions</h2>
      <ul>
        <li><strong>Map data tier: fallback.</strong> Census 2011 district population (spread evenly over each district), elevation at about 18 km, a skeleton of major roads, and towns of 50,000+ as shelters. Flood and surge extents, shelter loads and road bottlenecks are indicative.</li>
        <li><strong>Assumed, not measured:</strong> shelter capacity (10 % of a town’s population), the share of people ordered to leave, the smoke dose times, group sizes and how long companions wait for each other. Behaviour is not yet calibrated against recorded drills.</li>
        <li><strong>“Caught on the way”</strong> on the map path means exposed to the hazard on a road when it arrived. It is not a death count.</li>
      </ul>
      <h2 id={sectionAnchor('privacy')}>Privacy</h2>
      <div data-testid="help-privacy">
        <p>There are no accounts, no analytics and no advertising. Plans, results, reports and settings are stored in this browser on this device and nowhere else.</p>
        <p>The app makes no network request of its own after it has loaded, except one you ask for (for example downloading a language model for the optional re-wording). A test in the app's build fails if any other request leaves the device.</p>
        <p>{CAMERA_PRIVACY} Files you export go where you save them.</p>
      </div>
      <h2>{INTENDED_USE.title}</h2>
      <div className="callout" data-testid="help-intended-use">
        {INTENDED_USE.paragraphs.map((p) => <p key={p} style={{ margin: '4px 0' }}>{p}</p>)}
      </div>
    </div>
  );
}

/** The Help page's tabs and text; `focus` opens the tab holding that section and scrolls to it (DOC-02). */
export function HelpBody({ focus }: { focus?: HelpSection }) {
  const [tab, setTab] = useState<Tab>(focus ? HELP_SECTIONS[focus].tab : 'project');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    box.current?.querySelector(`#${sectionAnchor(focus)}`)?.scrollIntoView({ block: 'start' });
  }, [focus]);
  return (
    <div ref={box}>
      <div className="help-tabs" role="tablist" aria-label="Help sections">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`btn small ${tab === t.id ? 'active' : ''}`} data-testid={`help-tab-${t.id}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'project' ? <Project /> : tab === 'guide' ? <Guide /> : <Build />}
    </div>
  );
}

export function HelpPage() {
  // /help#help-draw opens the tab that holds that section
  const hash = useLocation().hash.replace(/^#help-/, '');
  const focus = hash in HELP_SECTIONS ? (hash as HelpSection) : undefined;
  return (
    <div className="screen">
      <header className="topbar">
        <Link to="/" className="btn small" data-testid="help-back">← Home</Link>
        <h2>Help</h2>
      </header>
      <main className="page help" aria-label="Help">
        <p className="callout">New to WayFarer? <Link to="/" onClick={startTour} className="btn small" data-testid="help-tour">Take the two-minute guided tour</Link> It opens an example building, runs it, reads a finding and tests a change, with you doing each step.</p>
        <HelpBody focus={focus} />
      </main>
    </div>
  );
}
