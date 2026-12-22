import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChangesFigure, DoorFigure, EchoFigure, ReactionFigure, RouteFigure, ScanFigure, SmokeFigure, SpeedFigure, SquareFigure, TrialsFigure } from './figures';
import { useSplit } from './experiment';
import { Equation } from './math';

const PARTS = [
  ['time', 'Where the time goes'], ['reaction', 'Reacting'], ['routes', 'Finding the way out'], ['crowd', 'Walking in a crowd'], ['doors', 'Doors'],
  ['fire', 'Fire and smoke'], ['chance', 'Chance'], ['changes', 'Testing a change'], ['scan', 'Measuring a room'], ['scout', 'Counting people'], ['references', 'References'],
] as const;

function Part({ id, children }: { id: (typeof PARTS)[number][0]; children: ReactNode }) {
  return <section id={id} aria-labelledby={`${id}-h`}><h2 id={`${id}-h`}>{PARTS.find((p) => p[0] === id)![1]}</h2>{children}</section>;
}

/** One person's evacuation as a line: the three delays the whole page is about, from the simulator like every other figure. */
function TimeLine() {
  const t = useSplit(40);
  const rows: [string, number, string][] = t ? [['Reacting', t.react, '#2a6df4'], ['Walking', t.walk, '#0f8a4a'], ['Waiting at the door', t.wait, '#c98a00']] : [];
  const total = rows.reduce((a, [, s]) => a + s, 0), k = 416 / Math.max(1, total);
  let x = 0;
  return (
    <figure className="sci-fig">
      <svg viewBox="0 0 420 86" role="img" aria-label={t ? `Of ${total.toFixed(0)} seconds, ${t.react.toFixed(0)} go on reacting, ${t.walk.toFixed(0)} on walking and ${t.wait.toFixed(0)} on waiting at the door` : 'Being simulated'} data-testid="sci-timeline">
        {rows.map(([l, s, c], i) => { const a = x; x += s * k; return <g key={l}><rect x={a + 2} y="24" width={Math.max(2, s * k - 3)} height="30" fill={c} /><text x={a + 4} y={i === 1 ? 76 : 16} fontSize="13" fill="#0e1726">{l} {s.toFixed(0)} s</text></g>; })}
        {t ? null : <text x="4" y="44" fontSize="13" fill="#667284">Simulating…</text>}
      </svg>
      <figcaption>The average pupil in a class of 40, leaving an 8 × 6 m classroom by one 0.9 m door. Reacting is the room’s own delay and about two seconds more for each pupil.</figcaption>
    </figure>
  );
}

/** The science of evacuation, from the alarm to the last person out, with the mathematics the simulator solves. */
export function SciencePage() {
  return (
    <div className="sci" data-testid="science">
      <div className="sci-layout">
        <nav className="sci-nav" aria-label="On this page">
          <ol>{PARTS.map(([id, t]) => <li key={id}><a href={`#${id}`}>{t}</a></li>)}</ol>
        </nav>
        <main className="sci-text" aria-label="The science of evacuation">
          <h1>The science of getting out</h1>
          <p className="sci-intro">An alarm rings in a full building. How long until the last person is outside? The answer depends on how people react, how crowds move, how wide the doors are and how fast smoke comes down. Each of these can be calculated. Move the sliders to see how.</p>

          <Part id="time">
            <p>Every person leaving a building spends time in three ways. First they notice the alarm and decide to go. Then they walk. Then, if others are leaving too, they wait.</p>
            <TimeLine />
            <p>Which part is longest depends on the building. Five people in an office are gone almost as soon as they have reacted and walked out. Three hundred people in a hall spend nearly all their time waiting at the doors. A plan that shortens the wrong part saves nothing, which is why WayFarer measures all three.</p>
          </Part>

          <Part id="reaction">
            <p>Nobody leaves the instant a bell rings. People look round, wonder whether it is real, put things down and stand up. In recorded school drills a class took between 8 and 40 seconds to get going. Three people in a small office see one another get up and go almost at once. In a hall, word has to spread. Beyond that size it makes little difference: customers of four large department stores took 25 to 37 seconds, no longer than a cinema audience.</p>
            <p>A class leaves as a group, so WayFarer gives each room one delay <i>R</i>, which grows with its floor area <i>A</i>. It adds about two seconds <i>P</i> for each person, and multiplies every room by a factor <i>B</i> for how alert the building is that day. Someone right beside a fire starts up to a second and a half <i>L</i> before the others.</p>
            <Equation id="reaction" />
            <p>The delays follow a lognormal distribution: most rooms are quick, a few are slow, and none can react before the bell.</p>
            <ReactionFigure n={1} />
            <p>The two numbers in the formula are fitted to sixteen school drills, ten evacuations of cinemas and theatres and four of department stores (Lovreglio and others, 2019). An ordinary classroom sets off after about 16 seconds and a school hall after about 30. Nobody has measured very small rooms. People who are asleep are different: hotel guests took about a minute and a half to come out, however small the room. The bell test in Help shows how your school compares.</p>
          </Part>

          <Part id="routes">
            <p>The nearest exit in a straight line may be behind a wall. What matters is <i>T</i>, the time it takes to walk out from each point of the floor. Near the exit <i>T</i> is small, and it grows with distance at a rate set by the walking speed <i>F</i> at that point. Written as an equation:</p>
            <Equation id="eikonal" />
            <p>This is the eikonal equation. It also describes light bending through glass and the arrival of earthquake waves. Picture a ripple that starts at the exit, spreads across the floor and bends round corners. The moment it reaches you is your walking time.</p>
            <p>WayFarer solves it by the fast marching method (Sethian, 1996). The floor is divided into squares of side <i>h</i> = 0.25 m. The method always finishes the square with the smallest time first, then updates the squares beside it from their earliest neighbours <i>T<sub>x</sub></i> and <i>T<sub>y</sub></i>:</p>
            <Equation id="upwind" />
            <p>Each square is settled once, so even a large floor takes milliseconds. To leave, a person walks in the direction in which <i>T</i> falls fastest. Smoke, stairs and crowds lower <i>F</i>, the ripple slows there, and the best route changes by itself.</p>
            <RouteFigure n={2} />
            <p>People do not all choose the quickest exit. Many leave by the door they came in by, even when another is nearer. In a lecture theatre 55 in 100 did so (Sime and Kimura, 1988), and in a mock shop 71 in 100 customers did. WayFarer gives each person the exits they are likely to think of, and people also misjudge the times a little.</p>
            <p>Nor does anyone know what they have not seen. A person sets out for a blocked exit, finds it shut, turns back and tells those nearby. A fire changes their route once they see it or are told of it.</p>
          </Part>

          <Part id="crowd">
            <p>Alone, an adult walks at about 1.34 m/s. In a crowd, nobody can walk faster than the space in front allows. If the person ahead is a distance <i>s</i> away and everyone keeps a time gap of <i>τ</i> seconds, the speed of person <i>i</i> is</p>
            <Equation id="motion" />
            <p>Here <i>v<sub>i</sub></i> is that person's own free speed and <i>r</i> is the radius of a body, about 20 cm. The direction <b>e</b> points down the slope of <i>T</i>, with a push away from each neighbour that fades quickly with distance:</p>
            <Equation id="direction" />
            <p>Somebody walking the same way only turns a person to one side. The full push, which can make a person step back, is kept for people coming the other way and for gaps too narrow for two.</p>
            <p>This is the collision-free speed model of Tordeux, Chraibi and Seyfried (2016). WayFarer solves it for every person ten times a second. Nothing in it says that a dense crowd is slow. That comes out of the gaps. The time gap <i>τ</i> is set so that the simulated crowds follow the curve Weidmann fitted to real ones, where <i>ρ</i> is people per square metre:</p>
            <Equation id="weidmann" />
            <SpeedFigure n={3} />
            <p>The number of people passing a point is density times speed. It peaks at about two people per square metre, then drops. Pushing forward makes a crowd denser, and so slower. WayFarer marks anything above 4.7 people per square metre as dangerous.</p>
            <p>The model has one known weakness. Simulated people leave the outside of a bend emptier than real ones do, so a large crowd takes about 6 % longer to turn a corner than it should. For big crowds in winding corridors, expect the real time to be shorter.</p>
          </Part>

          <Part id="doors">
            <p>A door passes a limited number of people each second. Fire engineers use the figure from the SFPE Handbook: 1.3 people per second for every metre of width, after taking 15 cm from each side that people do not use.</p>
            <Equation id="door" />
            <p>The 15 cm matters most for narrow doors. Widening a door from 0.8 m to 1.2 m is 50 % more width and 80 % more flow.</p>
            <DoorFigure n={4} />
          </Part>

          <Part id="fire">
            <p>A fire in a furnished room grows with the square of time. WayFarer uses the standard "fast" design fire, which reaches one megawatt in about two and a half minutes:</p>
            <Equation id="fire" />
            <p>Hot smoke rises in a plume and draws in air on the way. The higher it rises, the more smoke it makes. With <i>Q<sub>c</sub></i> the heat carried upwards and <i>z</i> the height of clear air, the plume carries</p>
            <Equation id="plume" />
            <p>kilograms of smoke each second. This collects under the ceiling, and the bottom of the layer comes down as the room fills:</p>
            <Equation id="layer" />
            <p>A small room fills in under a minute. A high ceiling buys time. When the layer reaches a doorway, smoke runs into the next room and starts to fill that. Through an open exit it runs outside, so the layer stops coming down once as much leaves as the fire makes. The fire needs air as well: in a closed room it burns only as fast as air comes in.</p>
            <p>We compared the flow of smoke through a doorway with room fires measured in the United States (Steckler and others, 1982). For fires against a wall or in a corner the model is within a fifth of the measurements.</p>
            <SmokeFigure n={5} />
            <p>Smoke harms people in two ways. It hides the way out, so they slow down. Purser (2003) gives the loss of speed against the optical density <i>D</i> of the smoke:</p>
            <Equation id="purser" />
            <p>It is also poisonous. The simulator adds up the dose of carbon monoxide and hot gas (<i>θ</i> in °C) that each person breathes along their own path. At a dose of 1 they collapse.</p>
            <Equation id="fed" />
            <p>Nobody walks through flames either. Heat falls off with the square of distance, and people turn back where it passes 10 kW/m².</p>
            <Equation id="radiant" />
          </Part>

          <Part id="chance">
            <p>Ring the same bell in the same room tomorrow and the time will differ. People sit in other places, react sooner or later, and walk faster or slower. One simulated evacuation is one throw of the dice.</p>
            <p>So WayFarer runs up to 200, and draws new reactions, speeds and starting places for each. This is the Monte Carlo method. Sort the 200 times and read off two. Half the evacuations finish before <b>P50</b>, the typical time. Ninety-five in a hundred finish before <b>P95</b>, the time to plan for:</p>
            <Equation id="mc" />
            <TrialsFigure n={6} />
            <p>The draws are not left entirely to luck. Latin hypercube sampling spreads them evenly over slow days and quick days, so fewer runs are needed. WayFarer stops early once P95 is known to within 3 %.</p>
          </Part>

          <Part id="changes">
            <p>To learn what a wider door does, change only the door. Both versions get the same people, in the same places, with the same reactions. If the luck is the same on both sides it cancels out:</p>
            <Equation id="crn" />
            <p>The more alike the two runs are, the larger their covariance and the smaller the error in the difference.</p>
            <ChangesFigure n={7} />
            <p>Try 5 people, then 80. A practised drill saves the same few seconds however many there are. A wider door saves little for 5 people and a great deal for 80, because then the door is the limit. This is the main lesson of evacuation planning: find what limits your building first.</p>
          </Part>

          <Part id="scan">
            <p>A phone's motion sensors report three angles: <i>α</i> (turn), <i>β</i> (tilt) and <i>γ</i> (roll). Multiplying the three rotations gives the direction <b>c</b> in which the camera points, however the phone is held:</p>
            <Equation id="rotation" />
            <p>Aim at a corner of the floor and the phone, the floor and the corner make a right-angled triangle. With the phone <i>h</i> above the floor and aimed <i>θ</i> below level, the distance is</p>
            <Equation id="reach" />
            <ScanFigure n={8} />
            <p>Each corner comes out a few centimetres wrong, so four corners give a slightly crooked shape. Most rooms have square corners, and WayFarer uses that. It looks for the direction <i>φ</i> and the wall positions <i>c</i> that fit all the corners best by weighted least squares, trusting near corners more than far ones:</p>
            <Equation id="square" />
            <SquareFigure n={9} />
          </Part>

          <Part id="scout">
            <p>S.C.O.U.T. (Sensor for Counting Occupants Using Transit) is a small box beside a doorway, built round an Arduino Uno. It sends a burst of ultrasound across the opening and times the echo:</p>
            <Equation id="echo" />
            <EchoFigure n={10} />
            <p>Each time the distance drops and recovers, somebody has passed. The box adds or subtracts one and sends the count to the app, which simulates that number of people in the room. <Link to="/scout">Open S.C.O.U.T.</Link></p>
          </Part>

          <Part id="references">
            <ul className="sci-refs">
              <li>Lovreglio, R., Kuligowski, E., Gwynne, S. and Boyce, K. (2019). <a href="https://pure.ulster.ac.uk/ws/files/71289763/Lovreglio_et_al_Fire_Safety_Journal_January_2019.pdf" target="_blank" rel="noreferrer">A pre-evacuation database for use in egress simulations</a>. Fire Safety Journal 105.</li>
              <li>Purser, D. (2003). <a href="https://publications.iafss.org/publications/fss/7/91" target="_blank" rel="noreferrer">ASET and RSET: addressing some issues in relation to occupant behaviour and tenability</a>. Fire Safety Science 7.</li>
              <li>Sime, J. and Kimura, M. (1988). <a href="https://publications.iafss.org/publications/fss/2/541/view/fss_2-541.pdf" target="_blank" rel="noreferrer">The timing of escape: exit choice behaviour in fires and building evacuations</a>. Fire Safety Science 2.</li>
              <li>Steckler, K., Quintiere, J. and Rinkinen, W. (1982). <a href="https://nvlpubs.nist.gov/nistpubs/Legacy/IR/nbsir82-2520.pdf" target="_blank" rel="noreferrer">Flow induced by fire in a compartment</a>. NBSIR 82-2520.</li>
              <li>National Institute of Standards and Technology (1994). <a href="https://nvlpubs.nist.gov/nistpubs/Legacy/IR/nistir5516.pdf" target="_blank" rel="noreferrer">NISTIR 5516</a>. Plume and smoke-filling correlations.</li>
              <li>Tordeux, A., Chraibi, M. and Seyfried, A. (2016). Collision-free speed model for pedestrian dynamics. Traffic and Granular Flow '15.</li>
              <li>Xu, Q., Chraibi, M., Tordeux, A. and Zhang, J. (2019). Generalized collision-free velocity model for pedestrian dynamics. Physica A 535.</li>
              <li>Weidmann, U. (1993). Transporttechnik der Fussgänger. ETH Zürich.</li>
              <li>Sethian, J. (1996). A fast marching level set method for monotonically advancing fronts. Proceedings of the National Academy of Sciences 93.</li>
              <li>Society of Fire Protection Engineers. SFPE Handbook of Fire Protection Engineering. Flow through doors and dose models.</li>
            </ul>
          </Part>
        </main>
      </div>
    </div>
  );
}
