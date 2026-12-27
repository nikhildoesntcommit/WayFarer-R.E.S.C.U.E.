# Changelog

Every released version of WayFarer R.E.S.C.U.E., newest first. Each version is a git tag and a
[GitHub Release](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./releases); any of them can be checked out,
built and run exactly as it was (`git checkout v4.2.0 && npm ci && npm run dev`).

Versions follow [semantic versioning](https://semver.org). The major number rises when results change enough that figures
from an older version should not be compared with new ones. Task identifiers such as `EDIT-11` in older entries refer to
the development plan of that time, and tests named there are in that version's tag.

## [7.0.4] — 2026-12-27

Results are the same as in 7.0.3.

### Changed
- **Open the app** in the README leads to https://wayfarer-rescue.pages.dev.
- `npm run bench` and `npm run scan:bench` print their figures instead of writing them to `docs/`.

### Removed
- The notes about comparison with real drills, evacuations and phones, in Help, the PDF report, the scan check, the README
  and `VALIDATION.md`.
- Development notes: the design decisions, the scan research and the timings of one computer. They are in the tag `v7.0.3`.

## [7.0.3] — 2026-12-22

Results are the same as in 7.0.2.

### Added
- A setup guide on the S.C.O.U.T. page: parts, a map of the wiring for both kinds of LCD, the Arduino code to copy or download,
  and how to place the sensor.
- The app is also at https://wayfarer-rescue.pages.dev, on Cloudflare Pages. The GitHub Pages address stays. Plans are kept
  by the browser for each address separately: to move them, make a backup in Settings and open it at the other address.

### Changed
- The S.C.O.U.T. LCD shows `WayFarer SCOUT` on the first line and the number of people in the room on the second.
- One build setting, `BASE_PATH`, says which path the app is served from. It replaces `VITE_BASE`.

## [7.0.2] — 2026-12-22

Buildings without a fire, a closed zone or a door that is locked during the evacuation give the same results as before. With
one of them, single runs differ and results stored earlier are marked out of date. The usual time of the example building is
the same.

### Fixed
- The simulation could stop with an error when a door inside the building was locked during the evacuation and cut people off
  from every exit.
- People who had not yet met a fire, a closed zone or a locked door did not steer round crowds. A hazard that nobody met could
  change everybody's route.
- When a fire ran short of air, people could walk back onto floor that the simulation still counted as deadly.
- Replay and Simulate drew smoke passing through blocked exits and locked doors. They now draw the smoke that was simulated.
- After a change of the alarm time alone, a fire kept the smoke of the old alarm time.
- **Remove everything** could leave the plans and results behind while another tab had the app open, without saying so. If
  something cannot be removed, the app now says it.
- **Verify a report** turned down unaltered reports from before version 6.
- For a cyclone or a flood, the results could say that nobody was still in danger next to the number of people who stayed at
  home.
- The PDF report of a region counted people who were cut off or still on the road among those caught. They have a line of
  their own.
- The AI could recommend a change that was quicker only because more people were lost.
- The worked sums on Home take all their figures from the simulator.

## [7.0.1] — 2026-12-22

### Changed
- The icon is the W leading out of a room again, now with an arrow at its end.

## [7.0.0] — 2026-12-22

Simulated times and headcounts are the same as in version 6.

### Added
- **Behind the numbers** on Home: the mathematics the app runs on, one short explanation at a time, each with a worked sum,
  its curve and an article to read more. It changes every minute, and there are 24. The figures come from the simulator's own
  functions.
- A new icon: a person running out of a room.

### Changed
- 3D layout starts with one question, the size of the room. The 2D tools, which do nothing there, are no longer shown, and on
  a phone the building gets the space they took.

### Removed
- The small simulation on Home.
- In Help, the real-world tests and the limits of the data. The limits are in the README.
- The version number and the build date, from Help and from the PDF report. Saved data files still carry the version.

### Fixed
- On a phone the 3D layout showed a third of a screen of greyed-out tools, and its buttons covered one another.
- Safari went on showing the icon of version 3. The icons have new names, and there is a `favicon.ico`.

## [6.0.2] — 2026-12-22

### Fixed
- Help and the reports named version 6.0.0 in 6.0.1. The number now comes from one place.

## [6.0.1] — 2026-12-22

### Fixed
- **Remove everything** in Settings really removes everything: the AI, the settings, the answers given at the first opening,
  the tour, S.C.O.U.T. drills, scan preferences, plans, results and the offline copy of the app. It used to clear only the
  plans and results. The app then opens as if for the first time, in every open tab. Without a network the app itself is kept,
  so that it still opens.

## [6.0.0] — 2026-12-22

The simulation now shows what people do, not the best they could do, and fire, earthquakes and storm surge follow published
measurements. **Times and headcounts differ from version 5.** The reasons and sources are in
[`docs/design-decisions.md`](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./blob/v7.0.3/docs/design-decisions.md), section C7.

### Changed: how people behave
- **Not everybody knows every exit.** Many leave by the door they came in by, as in recorded evacuations: 55 % of a lecture
  theatre, 71 % of the customers of a shop. A door can be marked as the one people come in by, and the reaction settings
  have a choice for how well people know the exits.
- **Nobody knows that an exit is blocked before they reach it** or are told by somebody who has turned back. The same goes
  for a fire they cannot see. People who are held up change exits sooner.
- People judge the queues they can see, not those in other rooms.
- **A small room empties almost at once, a large one does not.** The delay before a room sets off rises from 4 s for 10 m² to
  16 s for a classroom and 30 s for a hall, and then stays there, as recorded in schools, cinemas and department stores.
- **Asleep** is a new reaction setting, for a hostel or a hotel at night: half of the rooms take longer than 80 s to wake and
  come out, whatever their size, and only the alarm wakes them, not a fire they cannot see. The hostel example uses it.

| Usual time / worst case, 20 runs | Version 5 | Version 6 | Version 6, main exit blocked |
|---|---|---|---|
| Classroom block, 124 people | 78 / 84 s | 79 / 86 s | 127 / 145 s |
| Assembly hall, 300 people | 97 / 111 s | 104 / 119 s | 172 / 190 s |
| Clinic, 58 people | 50 / 60 s | 65 / 86 s | 110 / 124 s |
| Cinema, 220 people | 84 / 100 s | 111 / 131 s | 131 / 147 s |
| Shop, 160 people | 85 / 103 s | 81 / 112 s | 178 / 195 s |
| Hostel at night, 20 people | 67 / 106 s | 253 / 478 s | 263 / 490 s |

### Changed: fire
- **Smoke leaves through open exits**, and flows through doorways as fast as it was measured to in room fires.
- **A fire needs air.** In a closed room it burns only as fast as air comes in.
- Doors that close by themselves hold back smoke.

### Changed: disasters on the map
- **Shaking depends on the ground**: the hard crust of the peninsula carries it much farther than the Himalaya does.
- **Storm surge depends on the coast.** Cyclone Fani raises 2.3 m at Puri, not 4.7 m (about 1.5 m was estimated).
- **People leave when they really do**: half of them within a quarter of the warning. A sudden warning spreads them widely, a
  day's warning less.
- **Many people stay at home** although it is not safe, as surveys after real disasters found. The results count them.

### Corrected: results
- A change that leaves more people in danger no longer looks like time saved. (Waiting twice as long before a flood showed as
  "0.4 h sooner", because those who were caught no longer counted.)
- The effect of a change is measured in proportion. Where rooms start minutes apart it could come out as nobody needing any time.
- **What the AI writes is held to its facts.** Read on 64 findings, many passages turned a comparison round, gave people as
  seconds or said "nobody" for 97. Each sentence now has to put every figure and name where the worked examples have it, and
  nothing is shown before it is checked. What fails eight times is left out. The model is the same.
- The last one out of each room is an average, like the bars beside it, so it is never earlier than an average person.

### New
- What would change it: everybody knowing every exit.
- Three validation cases against measurements: the door people choose, a blocked exit, and smoke through a doorway.
- The quick estimate is trained again, on 2,111 buildings run through this engine. On buildings it has not seen, its worst
  case is within 20 % of the full simulation in 86 of 100.

## [5.0.0] — 2026-12-22

The exhibition release. Every formula was checked against its source, hand calculations and recorded events, and what was
wrong is corrected, so **times and headcounts differ from version 4**. The reasons are in
[`docs/design-decisions.md`](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./blob/v7.0.3/docs/design-decisions.md), section C6.

### Corrected: buildings
- **People take a realistic time to react.** A classroom took 2 to 3 s to start leaving; recorded school evacuations take 8
  to 40 s. It now takes about 14 s, and a hall of 300 m² about 27 s. The coefficients are assumed, the range is not.
- **Nobody starts inside somebody else.** Overlapping starting places made a full room look like a crush. In a hall of 200
  people the number packed too tightly falls from 33 to 3.
- **People in a queue no longer pace to and fro.** Each person pushed away those behind as well as those in front, so a full
  classroom turned round 3.6 times in 10 s. People walking the same way now steer each other only to the side, the published
  correction of this model (Xu and others, 2019), and are drawn on a smooth line between the recorded moments.
- **Nobody is held in place.** Somebody with a wall on one side and a person on the other could be pushed into the wall and
  stand there for half a minute, usually beside a door. They now walk along the wall. And somebody caught in a crowd going
  the other way turns round and goes with it. The result no longer depends on the time step either: at twice the default
  step the last person used to come out more than twice as late, and now comes out at the same moment to within 3 %.
- **Crowds go round a jam in every plan.** This was switched off for plans with one exit and no inner doors. A crowd of 500
  round a corner took a third too long; it is now 6 % slow, which is still published as a known deviation.
- A crush is reported from 4.7 people per m², the most allowed on a British standing terrace, for 10 s or more.

| Usual time / worst case, 20 runs | Version 4 | Version 5 |
|---|---|---|
| Classroom, 31 pupils, one door | 45 / 51 s | 59 / 64 s |
| Example: classroom block, 124 people | 70 / 77 s | 78 / 84 s |
| Example: assembly hall, 300 people | 77 / 88 s | 97 / 111 s |
| Example: hostel at night, 20 people | 23 / 30 s | 67 / 106 s |
| Example: stadium stand, 760 people | 164 / 187 s | 164 / 187 s |

### Corrected: disasters on the map
- **Floods have a sensible depth.** 300 mm of rain put Patna under 19 m of water. The flood now holds the volume of water
  that leaves the river and carries its flow, and the city stands in 1.1 m.
- **Only people who cannot stay at home leave**, and most of them go to a sound building in their own town. A category 4
  cyclone at Puri moves 1.5 million people, not 3.1 million. Cyclone Fani moved 1.2 to 1.55 million in 2019.
- People take hours to leave after a warning, not half an hour, and sooner if the warning is short.
- People cut off by blocked roads, still in the danger area, or without a road are counted apart. None of these is a count
  of deaths, and the page says so.

### New: the results
- **The facts first**: the time and the worst case, where it gets crowded, where the time goes, how hard each door works,
  and the numbers. A disaster shows the area, what becomes of the people, the shelters and the roads.
- **What would change it.** The app runs the evacuation again with one thing altered at a time (quicker reactions, wider
  doors, a blocked exit, fewer people) and shows what each is worth. What-if offers the same changes, in full.
- **What to change, and why.** The AI on the device writes about what those runs show, and the words appear as it writes.
  It can be wrong, and the page says so.
- The PDF follows the page, and lists the changes that were tried.

### Changed: the design
- The map wears the app's colours, with a key, town names that never overlap, and zoom buttons.
- One look for every switch, tool row and menu. The simulation, Plans, Settings, S.C.O.U.T. and map screens are laid out
  again for a laptop and for a phone.
- The example buildings stand open on Plans until something is saved. What can be done with a plan is under More.

### Changed: the repository
- The tests moved out of the public repository. `npm run check` still regenerates and checks the validation record, the
  recorded results, the file format and the licences.

### Changed: after a scan
- **Three steps in place of one crowded page**: Furnishing, People and hazards, Final check (`src/scan/Furnish.tsx`,
  `FinalCheck.tsx`; the marking step is the editor's people layer on its own).
- **Furnishing opens in 2D, with a switch to 3D.** Both views change the same plan. Every piece is a button at the bottom, and
  is put on clear floor beside the others. A chosen piece can be turned, copied, deleted or given an exact size.
- The final check lists everything the simulation will use, with a link to change each thing, and shows where everybody starts.

### Fixed: the size of people
- **People are drawn as large as they are.** The dots had a largest size in pixels, so in a small room, seen close, they
  were far too small. They now follow the scale of the plan: 0.4 m for an adult, less for a child, more for a wheelchair.

### Changed: the results and the report
- **Results and report are one page.**
- **One time and one worst case.** The time is the middle run; the worst case is passed in one run out of twenty. The spread,
  the uncertainty bands and the other percentiles are gone from the results, the what-if and the replay.
- The app offers to install the AI when it is first opened. After "Later" the offer stays on the results.
- Keeping a change in What-if no longer leaves figures of the old building in the result.

### Fixed: the simulation
- A building opened while the app is still loading is no longer replaced by the one open last time.
- Two groups meeting head-on between rows of seats no longer push back and forth for minutes: one side turns round.
- **People in one room now leave together.** Each person used to draw a reaction time of their own with a wide spread, so a
  room emptied in dribs and drabs and its time was set by the slowest of many draws. A room now draws one delay, with a
  short personal delay on top.
- Reaction time grows with the size of the room. People beside a fire or another danger start up to 1.5 s before the rest.
- **Fire affects people.** Smoke fills each room from the ceiling and spills through doorways (`src/engine/fire.ts`),
  slows people by its density (Purser 2003), and adds to a dose of carbon monoxide and heat. Nobody walks through flames.
  Results give the time left before the escape route becomes unsafe (`src/analysis/fireMargin.ts`).
- P50 and P95 are described as what they are: when the last person is out, in half and in 95 of 100 runs.
- The quick estimate was retrained on 2,111 buildings run through the corrected model, and now also looks at the busiest
  exit and the busiest room. On buildings it had not seen, 87 % of its worst-case times are within 20 % of the simulation.
  It gives no figure for a building unlike those it was trained on.
- **A wider exit no longer makes a building slower.** Each person now judges the walk to another exit at their own pace, and
  a queue by what will be left of it when they get there. Children used to cross the building to a wider door that could
  not pay them back.
- Crowd density is taken over about 2 m² of floor round each person, so two people close together no longer read as a crush.
- **More people than fit in a room are refused** before the run, with the number that can stand there. Such a run used to
  hang at "0 of 0 out".
- The waits at exits, areas and queues add up: nobody is counted twice, and no exit has a longer queue than it has users.
- The drawing check no longer takes the inside of a thick wall for a room without a door.
- The results no longer say "Everyone gets out" when somebody did not in a few runs.
- While the remaining runs finish after the preview, a turning ring and a count of runs show that work is going on.
- People in a queue no longer blink between two colours: the colour follows the last 3 s and fades.
- Small rooms no longer get wheelchair users at random, and people who crawl under smoke get up again after it.

### Fixed: the map
- **The figures of a result agree.** Everybody who has to leave is counted once, and the page, the AI and the PDF give the same totals.
- **Shelters fill up.** Nobody is left without a place while a shelter they can reach has room.
- **A place is checked when it is chosen.** A flood needs a river within 25 km and a cyclone a coast within 40 km; a tap
  near one is moved onto it. An earthquake may lie up to 150 km outside Indian land.
- The edge of a flood follows the ground instead of stopping at a box round the river.
- Each busy road is named once, by the two places it joins. Towns have their present names.

### Fixed: the AI
- Settings installs and removes the AI at any time, and shows how far the download has got. A stopped download keeps the
  parts it has.
- What the AI wrote is kept with the result, and is not written again when the result is opened again.
- **A smaller AI model, so that it runs on an iPhone.** Qwen 3.5 (0.8B) took up to 2.3 GB of graphics memory on the results page,
  and an iPhone closed it. Qwen 2.5 (0.5B) takes up to 1 GB and is a 280 MB download. The larger one is removed from the device.
- If the page goes down while the AI is running, the AI stays off until it is asked for, so the results page cannot go down
  again and again.

### Fixed: the rest of the app
- **A new version is there the first time the app is opened.** The saved copy used to open first, for several refreshes. A page
  that is already open says when a new version has arrived. Without a network the saved copy opens as before.
- "Draw a layout" always starts a new plan. A result opened again still says how many people queued.
- The room on Home says when it cuts the number of people, and never shows one room beside the figures of another.
- Both moving pictures have a key to the colours. While a run starts, the people stand in their places.
- The Science page takes its example times from the simulator. Several had been left over from an older model.
- At 500 px every drawing tool is in view, and the next step does not cover the plan.
- Labels on a plan keep clear of each other. Without WebGL the 3D view says so in plain words.
- The practice scan describes the room it scans: L-shaped, 54 m², a door and two tables.
- **S.C.O.U.T. is for an Arduino Uno only.** The Wi-Fi link to an ESP8266 board is gone, with its
  sketch and wiring picture. Typing a count makes one entry, and
  the safe number comes with its reason.

### Fixed: the scanner
- **A rectangular room comes out rectangular.** The aim now uses all three rotation angles of the phone and allows for the
  length of the arm, and the corners are fitted to square walls by weighted least squares.
- **The room can be edited in 3D straight after the scan**: ceiling height, furniture, people and exits.

### Changed
- A new icon: the W of WayFarer as a route out of a room.
- Home opens with a room that empties while you watch, with sliders for people, size, door and fire.
- Science is a full explainer with ten working figures and typeset equations. The presenter is gone.
- Help is rewritten: a plain account of how the app works, with the mathematics left to Science, and seven real-world
  tests to carry out, each with the app's prediction.
- The safety warning is in Help only, and no longer in reports.
- Scan, Settings, Plans, results and the tour say less. One tour, started from Home or Help.
- On a touch screen every button is at least 44 px high, and the editor shows one line when a plan is ready to run.
- A plan opened twice from an example is kept once.
- A camera room scan for every phone, a 3D layout editor, furniture heights, and S.C.O.U.T. on an Arduino Uno.

### Removed
- The iPhone app and everything that belonged to it, the one-spot wall trace and the calibration screen.
- Unused code, styles and packages left from earlier versions.

## [4.4.0] — 2026-12-07

### Added
- **Camera privacy, stated and tested (SCAN-22).** Before any camera opens, the scan screens say that the picture never
  leaves the device and is never saved, and that only measured positions are kept. A browser test scans with a camera
  running and then inspects the network and every kind of browser storage for anything that could be a picture.
- **Scan evidence kept (SCAN-02).** A room scan keeps its measurements with the plan (never a picture), in exported
  files too, and *Redraw walls from scan* draws the room again with the current reconstruction, as one undoable step.
- **Scan quality report (SCAN-09).** Every scanned plan records how it was captured (method, device, sensor, coverage,
  wall scatter, inferred walls, squaring, calibration), keeps it in the plan file, and prints it in the report.
- **A large plan stays responsive while it is edited (ENG-17).** The checks after each change run in the background,
  and moving or selecting many objects no longer costs time in proportion to the square of their number: on a plan of
  2,000 walls the longest pause fell from 149 ms to under 50 ms.

- **In-context help (DOC-02).** Every tool, result view, simulation figure and setting has a short “what is this” behind
  a **?**, with *More* opening the right part of the Help page over the screen instead of leaving it. A test fails if
  anything in the interface is left without one.
- **A guided first project (DOC-01).** On first use the home screen offers a two-minute tour: open an example building,
  run it, read one finding and its evidence, and test one change. The person does each step; the tour only says what to
  press and moves on when it is done. It can be declined or ended at any point, and taken again from Home or Help. Its
  state is kept on the device only.
- **The report as a PDF, made on the device (REP-01).** *Download PDF* on the report screen writes a structured
  report without the print dialog, offline: cover and sign-off, summary for decision-makers, the plan drawn to scale
  with its exits and people, scenario and assumptions, method, results with the clearance curve and the spread of
  trials, findings with their evidence, screening checks against the plan's targets, escape time and fire margin,
  sensitivity, limitations, the validation summary, and the manifest with the same checksums as the JSON copy. Each
  section can be left out. The PDF is tagged for screen readers (headings, lists, tables with headers, figures with a
  text alternative, bookmarks, language and title) and embeds the app's own fonts. A 16-page report takes about 0.2 s
  at a quarter of a laptop's speed. *Print* stays for a paper copy of the screen.
- **What was measured, in Help.** A short account of the validation record (cases met, the largest routing error,
  the locked figures), generated from the same run as `VALIDATION.md`. The statement of intended use already pointed
  to it.
- **What-if always has something to test.** When no finding suggests a change, What-if offers the standard question
  for any building: how much would widening the most used exit by half buy?

### Fixed
- Help described the routing solver as first-order; it has been second-order since the routing work in 4.x.
- Tapping two points on the Calibrate screen did nothing, so a scan could not be rescaled with a tape measurement
  (present since version 3).
- A time saved in a plan file (when the plan was made, when a room was scanned) could come back a fraction of a
  millisecond off.
- **People could be left inside a seated hall although they had a way out.** In the cinema template 24 of 200 trials
  ended with someone still inside (0.35 people per trial), in the assembly hall 5 of 200; the results reported them
  as having no usable way out. Two causes: a companion whose drawn starting spot fell on a bench started exactly on top
  of the first member of the group; and two people at the end of a row of seats, or meeting head-on between two rows,
  could hold each other in place for good. Companions now start on a free spot beside each other, and when two people
  and everyone near them have got nowhere for 5 s, one squeezes past towards the exit (never by a door, never through
  furniture; queues and crowds are unaffected). Every template now gets everyone out in all 200 trials. The cinema's
  95th-percentile time falls 7 %; other templates move by under 3 %. All 138 validation figures stay within their
  locks except the fitted rate at which the confidence interval narrows with more trials (−0.55 to −0.64, theory
  −0.5), whose lock was moved in the same commit. `src/engine/__tests__/standoff.test.ts` replays the trials that failed.

## [4.3.0] — 2026-12-07

Phase 1 audited and the plan editor rebuilt.

### Added
- **Plan editor rebuilt (EDIT-01 to EDIT-23).** One editor with two layers (Building; People and hazards) built from
  one file per tool; named commands with a full undo history kept per plan; selection of any mix of objects with move,
  copy, turn, mirror, align and space evenly; typed expressions with units in every number field; snapping to
  crossings, perpendiculars, parallels, equal lengths, extensions and lines found in a traced picture; walls with
  thickness, kind, T-junctions and arcs; doors drawn by kind, and windows; rooms as named objects with use and height;
  a furniture library that fills rows and aisled blocks; text, dimension, arrow, title-block and north-arrow notes;
  picture tools including squaring up a photographed paper plan; live drawing checks with one-tap fixes; touch editing
  with a loupe, long-press menu and two-finger turn; an outline editor and spoken feedback for keyboard and
  screen-reader use; a measure tool reading straight, walking and area distances.
- **Verification (VV-02, VV-03, VV-04, VV-23).** Analytical cases within 2 % of the hand calculation; convergence in
  time step and grid; every figure of the validation record locked with a tolerance and checked in CI.
- **Results (RES-01, RES-04, RES-06, RES-08, RES-11, ANL-06, UQ-03/04/08).** Curves by room, replay coloured by exit
  and following one person, a table by room, ten-scenario unattended runs, maps exported as ESRI ASCII grids (read by
  PedPy in CI), the single-failure table, and the uncertainty tornado and bands on screen.
- Exhibition details (CBSE Science Exhibition 2026, Apeejay School, Saket) shown in Help → About and on the home
  screen, and restored as the preface of the README.
- `npm run check` runs exactly what CI runs, before anything is pushed.

### Fixed
- Companions of a group could start outside their people area, even inside a hazard zone.
- A stored result was marked out of date whenever the app's name, version or wording changed; the constants
  fingerprint now covers only what the model reads.
- CI failed on the last push of 29 November (an editor file one line over its 400-line limit).

## [4.2.0] — 2026-11-18

Phase 1: the engine, analysis, results and project library brought to the plan's standard.

### Added
- Second-order fast-marching routing (at most 0.83 % path error on 20 analytic geometries) and congestion-aware
  routing (ENG-05, ENG-06).
- Voronoi density, crowd-danger maps, wheelchair access through doors, doors as real objects with kinds and locks,
  assembly areas outside the building, incremental re-simulation (ENG-07 to ENG-12, ENG-18).
- Analysis: bottlenecks from accumulated delay, capacity network, rebuilt findings, equity, graded status in place of
  PASS/CRITICAL (ANL-01 to ANL-08).
- Uncertainty: convergence-controlled runs, Latin-hypercube sampling, two uncertainty bands, reproducibility manifest
  (UQ-01 to UQ-08).
- Results: curves, distributions, flow at every opening, replay, maps, tables, target time, scenario comparison,
  scenario manager, provenance of every figure (RES-01 to RES-16).
- Project library on Home, stored results, storage management, eleven template buildings, the `.wayfarer` project
  file, pictures stored once by hash, report integrity check, privacy test (MODEL-04 to MODEL-10, REP-04, PLAT-07).
- Property and metamorphic tests on 10,000 random networks and floors (VV-05).

## [4.1.0] — 2026-11-16

Phase 0: foundations and truth.

### Added
- Full-length preview and replay of any trial by its seed; no silent cut-off (ENG-01, ENG-02).
- Error boundaries and recovery; storage failures explained with a file export (PLAT-02).
- Plan file format version 3 with a published JSON Schema, validation and migrations, fuzzed on 10,000 files
  (MODEL-01 to MODEL-03).
- Identical results in Node, Chromium, Firefox and WebKit, checked against golden results (ENG-16).
- Continuous integration in three browser engines and publication to GitHub Pages (QA-01, QA-02).
- Apache 2.0 licence for code, CC BY 4.0 for documentation, third-party inventory checked in CI (GOV-01).
- Verification and validation matrix (NIST TN 1822, IMO MSC.1/Circ.1533, RiMEA) and the benchmark matrix
  (VV-01, BENCH-01); statement of intended use (GOV-02); roles and sign-off in the report (REP-02).

## [4.0.0] — 2026-11-15

The build shown at the CBSE Science Exhibition 2026. Also tagged `exhibition-2026`.

### Added
- Movement engine replaced: collision-free speed model on exact wall geometry, doors capped at SFPE capacity,
  parallel Monte Carlo, per-trial parameter uncertainty and a measured validation record.
- Room scanning: walk-round AR capture with wall, corner, doorway and furniture reconstruction; one-spot wall trace for
  any phone; practice scan.
- Plan editor: select and drag, room tool, smart snapping, furniture, stairs, tracing a picture, redo, whole-room people
  areas, response presets, sanity warnings.
- A retrained estimator (1,333 rooms).

## [3.0.0] — 2026-11-15

The V3 prototype as handed over: building, scan and regional (cyclone, flood, earthquake) paths, 128 unit tests.
The earlier upload of the same version is kept under the tag `v3-upload`.

[7.0.1]: https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./compare/v7.0.0...v7.0.1
[7.0.0]: https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./compare/v6.0.2...v7.0.0
[6.0.2]: https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./compare/v6.0.1...v6.0.2
[6.0.1]: https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./compare/v6.0.0...v6.0.1
[6.0.0]: https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./compare/v5.0.0...v6.0.0
[5.0.0]: https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./compare/v4.4.0...v5.0.0
[4.4.0]: https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./compare/v4.3.0...v4.4.0
[4.3.0]: https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./compare/v4.2.0...v4.3.0
[4.2.0]: https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./compare/v4.1.0...v4.2.0
[4.1.0]: https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./compare/v4.0.0...v4.1.0
[4.0.0]: https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./compare/v3.0.0...v4.0.0
[3.0.0]: https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./releases/tag/v3.0.0
