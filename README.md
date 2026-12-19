<div align="center">

# WayFarer R.E.S.C.U.E.

**Rapid Evacuation Simulation via Computational Understanding of Environments**

*How long does it take to get everyone out?*

An offline-first web app that models how a crowd leaves a building, and how a region evacuates after a cyclone,
flood or earthquake. Runs entirely in the browser. No server, no account, no tracking.

[![CI](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./actions/workflows/ci.yml) [![Pages](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./actions/workflows/pages.yml) [![Release](https://img.shields.io/github/v/release/nikhildoesntcommit/WayFarer-R.E.S.C.U.E.?sort=semver&color=0B7A3B)](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./releases) [![Licence](https://img.shields.io/badge/licence-Apache%202.0-1f4e79)](LICENSE)
![React](https://img.shields.io/badge/React-18-20232a?logo=react) ![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white) ![Vite](https://img.shields.io/badge/Vite-build-646cff?logo=vite&logoColor=white) ![PWA](https://img.shields.io/badge/PWA-offline-0B7A3B)

**[Open the app](https://nikhildoesntcommit.github.io/WayFarer-R.E.S.C.U.E./)** · [Releases](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./releases) · [Changelog](CHANGELOG.md) · [Validation record](VALIDATION.md) · [Roadmap](#roadmap-and-versions)

<img src="docs/images/home.png" alt="WayFarer R.E.S.C.U.E. home screen" width="780">

</div>

---

## Preface: the exhibition

This project is an entry to the **CBSE Science Exhibition 2026** (see CBSE Circular No. 69 of 2026).

| | |
|---|---|
| **Theme** | STEM for Science, Technology, and Innovation for a Sustainable and Vikshit Bharat |
| **Sub-theme** | Mathematical Modelling and Computational Thinking |
| **Category** | II (Classes 9–11) |
| **School** | Apeejay School, Saket, New Delhi |
| **Class** | IX |
| **Team** | Nikhil Shukla and Hitarth Bisht |

**Why it fits the sub-theme.** Every number on screen comes from a stated model: a published walking-speed relation, a
wave-front travel-time equation, queueing at doors, a t-squared design fire, standard cyclone, earthquake and
rainfall-runoff relations, and hundreds of random trials with confidence intervals. The computational thinking is in how
the real world is reduced to a grid, a graph and a set of rules, and in checking, test by test, that the model behaves
as the physics and the published experiments say it should.

The build shown at the exhibition is preserved unchanged under the git tag
[`exhibition-2026`](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./tree/exhibition-2026) (release [v4.0.0](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./releases/tag/v4.0.0)). Development
has continued since, towards a validated planning tool; the exhibition details stay in the app (Help → About) and here.

---

## What this is, and where it stands

**Why this problem.** Evacuation plans for buildings, venues and whole districts are mostly written by estimation, and
their weaknesses are found only in an emergency. Real drills are costly and cannot be repeated freely; professional
simulation software is expensive and needs training. WayFarer R.E.S.C.U.E. puts a mathematically honest model in a
free web page, so a school, an event organiser or a district officer can ask "what if?" before anything goes wrong.

**Where it stands.** The app is being taken from a working prototype (version 4) to a validated planning tool, phase by
phase; [Roadmap and versions](#roadmap-and-versions) says where each release stands and the [changelog](CHANGELOG.md)
what every version added. Nothing is described here as accurate unless the measurement is in this repository
(`VALIDATION.md`, `docs/vv/`).

> **A planning aid, not a certified safety assessment.** See [Limitations](#limitations-and-honest-caveats).

---

## Contents

1. [Preface: the exhibition](#preface-the-exhibition) · [What it does](#what-it-does)
2. [Screenshots](#screenshots)
3. [Run it](#run-it) · [Publish on GitHub Pages](#publish-on-github-pages)
4. [Three ways to describe a space](#three-ways-to-describe-a-space)
5. [How the model works](#how-the-model-works)
6. [Accessibility and settings](#accessibility-and-settings)
7. [Project layout](#project-layout)
8. [Testing](#testing)
9. [Limitations and honest caveats](#limitations-and-honest-caveats)
10. [Roadmap and versions](#roadmap-and-versions)
11. [Credits, data and references](#credits-data-and-references)

---

## What it does

* **Describe a place** by scanning a room, drawing a floor plan, or choosing a disaster on a map of India.
* **Mark** where people are (areas and hotspots), where the exits are, and where a fire or other hazard begins.
* **Simulate** 200 seeded random evacuations and watch the first one play out.
* **Read the result:** median and 95th-percentile evacuation time with confidence intervals, how heavily each exit is
  used, where the crowd is densest, who does not get out, and plain-language findings with the evidence behind each.
* **Try a change** (a wider door, a second exit, an earlier warning) and see the paired before/after comparison.
* **Take it away** as a PDF report made on the device (tagged for screen readers, sections of your choice), a printout, or a JSON file whose checksums can be verified.

For regional disasters the app also estimates the affected area and population, decides who is ordered to leave, moves
them along the road network and assigns them to shelters, respecting shelter capacity.

## Screenshots

| Choose a way in | Ways to scan a room |
|:--:|:--:|
| <img src="docs/images/home.png" width="420" alt="Home"> | <img src="docs/images/scan-menu.png" width="420" alt="Scan a space"> |

| Room scan: the plan fills in as the walls are seen (practice room) | Checking the scan: measured walls, doorway, furniture |
|:--:|:--:|
| <img src="docs/images/scan-capture.png" width="420" alt="Room scan capture"> | <img src="docs/images/scan-review.png" width="420" alt="Room scan review"> |

| The plan editor | Mark people, exits and the fire |
|:--:|:--:|
| <img src="docs/images/draw.png" width="420" alt="Plan editor"> | <img src="docs/images/mark.png" width="420" alt="Marking screen"> |

| Fire and smoke spreading through the building | |
|:--:|:--:|
| <img src="docs/images/simulate.png" width="420" alt="Simulation preview"> | |

| Results with evidence-backed findings | The cyclone footprint on the map |
|:--:|:--:|
| <img src="docs/images/results.png" width="420" alt="Results"> | <img src="docs/images/map-cyclone.png" width="420" alt="Cyclone footprint"> |

| Setting up a disaster | Hazard replay with a clock |
|:--:|:--:|
| <img src="docs/images/map-setup.png" width="420" alt="Map setup"> | <img src="docs/images/map-replay.png" width="420" alt="Replay"> |

| Settings (accessibility) | Help and how-to guide |
|:--:|:--:|
| <img src="docs/images/settings.png" width="420" alt="Settings"> | <img src="docs/images/help.png" width="420" alt="Help"> |

---

## Run it

Or simply use the published copy: **https://nikhildoesntcommit.github.io/WayFarer-R.E.S.C.U.E./** (installable, works
offline after the first visit). To run it from the source, Node.js 20 or newer is needed.

```bash
npm ci
npm run dev          # http://localhost:5173
npm run build        # type-check + production build into dist/
npm run preview      # serve dist/ at http://localhost:4173 (service worker active)
npm test             # unit tests (Vitest)
npx playwright install chromium
npm run test:e2e     # builds, serves and drives the real app in a browser
npm run lint
npm run check        # everything CI checks: types, lint, unit tests, schema, validation record and its locks, licences
```

> The camera and motion sensors work only on `https://` pages (and `localhost`). On a phone, use the deployed GitHub
> Pages address, not a plain `http://` link to your computer.

### Publish on GitHub Pages

1. Create a **public** repository (for example `wayfarer-rescue`) and push this folder to its `main` branch.
   Make sure the hidden folder `.github/` is included; use `git` or GitHub Desktop, not the web uploader.
2. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
3. The workflow `.github/workflows/pages.yml` runs the tests, builds with the repository name as the base path and
   publishes `dist/`. In **Actions**, wait for both jobs to turn green.
4. The site is at `https://<user>.github.io/<repository>/`.

The build detects the repository name by itself inside GitHub Actions (or from `VITE_BASE`), writes a `404.html`
fallback so that reloading a deep link works, and adds `.nojekyll`. Plans are stored in the browser (IndexedDB) and
settings in `localStorage`; nothing leaves the device. After one online visit the app works with the network off.

---

## S.C.O.U.T.: the live doorway counter

**WayFarer S.C.O.U.T.** (Sensor for Counting Occupants Using Transit) is the hardware half of the project: an Arduino
Uno (or an ESP8266) with ultrasonic sensors across a doorway and the count on its own screen. With two sensors, a person
blocks the outer one and then the inner one when walking in, and the other way round when walking out; with one sensor, a
button sets whether people are counted in or out. Either way the device keeps a live count of the people inside.

The **S.C.O.U.T. live count** page (`/scout`) reads it live over a USB cable (Chrome or Edge on a laptop). When the
device runs on a battery away from the laptop, its count is on its own screen and is typed into the page instead (any
browser, phones included). A practice device stands in when there is no hardware. The page turns the count into
evacuation numbers:

* **If the alarm sounded now:** a short run of the same simulator with exactly the people counted, re-run a moment after
  the count changes. *Simulate N people now* opens the full 200-trial run.
* **Safe number:** the smaller of the largest crowd the model gets out within a target time and the number that fits on
  the floor at a chosen space per person (150 s and 1 m² by default: choices, not building-code values). It is shown
  against the live count and can be sent to the device, whose red LED and buzzer warn when the room is full.
* **Timed drill:** start the clock when the alarm sounds; every person counted out is timed. The page reports the time to
  the first and last person out, the real flow through the door, and that flow per metre of door width beside the
  1.3 people per second per metre the model assumes, with a CSV file of the measurements. This is how the model is
  compared with a real evacuation.

Build guide, parts, wiring and firmware: [`firmware/scout-uno/`](firmware/scout-uno/README.md) for the Arduino Uno with a
16x2 LCD, and [`firmware/scout/`](firmware/scout/README.md) for the ESP8266.

## Four ways to describe a space

### A. Scan a space → `/scan`

One button, **Start scan**, which uses the best the device has:

| Device | What happens |
|---|---|
| **iPhone app, with LiDAR** (Pro models, iOS 17) | A blue grid hangs over everything not measured yet and a white net (ARKit's mesh) covers what has been. Apple's RoomPlan finds walls, doors, windows and furniture as you walk; rooms follow one another and are joined into one plan. |
| **iPhone app, without LiDAR** | The same walk and net, from the camera alone: a depth model on the phone (Depth Anything V2 small, Apple's Core ML build) says how far everything is, ARKit's tracking gives it its true scale, and the pictures are fused into one surface (`DepthFusion.swift`). Walls, doorways and furniture blocks are worked out of the net (`src/scan/roomplan/net.ts`). |
| **Android, Chrome** | The AR room scan: depth images or AR rays, walls fitted through them. |
| **Any other phone browser** | Tracing the foot of each wall from one spot, with one tape measurement for the scale. |
| **A computer** | Opens a scan file saved in the app, or runs the practice scan (a simulated room, labelled as such). |

Every scan becomes the same plan, seen in 3D or 2D. Furniture is kept as rough blocks of the measured size.

**How exact the net without LiDAR is.** Checked on this code with three clips of two real rooms filmed on an iPad (Apple's
ARKitScenes), using only the camera's pictures and comparing with the iPad's LiDAR: the net lies about 3 to 5 cm from the LiDAR
surface (median; 90 % within 10 to 20 cm), floor areas agree to 0.3 to 0.6 m² (3.7 for 4.0, 6.8 for 7.1, 24.9 for 25.5 m²), ceiling heights to 2 cm.
Single walls can be 20 cm out or more. ARKit's tracked points were stood in for by LiDAR depth with errors added. **It has
not been tried on an iPhone yet.**

**Doors, not cupboards** (`src/scan/roomplan/doors.ts`). A doorway counts when the person marks it, walks through it, or the
scan saw well beyond it, or there is a scanned room on both sides. It does not count when a cupboard, fridge or oven stands in it,
or it is too low, too narrow or starts above the floor. A shut door and a shut cupboard look the same to any scanner, so
whatever is left is asked about, on a numbered map, before the plan can be used.

A web page on an iPhone may not use AR, which is why the full scan is in the app (`npm run native:ios`, then run `ios/App` from Xcode).

**What has and has not been measured about scanning.** On *simulated* rooms whose true shape is known (depth error growing
with the square of the distance, about 4 cm at 3 m), the reconstruction puts corners within 6 to 8 cm for rectangular,
L-shaped, angled and rotated rooms, finds a 1.0 m doorway to within 0.2 m of its width, and finds the furniture
(`src/scan/room/__tests__`). The un-projection of a depth pixel is checked by a browser test that feeds the capture code
a synthetic depth camera in a known 6 × 4 m room. **None of this has been tried on a real phone yet**: how accurate a
real depth camera is, and how well this copes with it, is unknown until someone measures it. Check one wall with a tape.

### B. Draw a layout → `/draw`

A plan editor on a pan-and-zoom canvas (rebuilt in V4):

* **Walls**: drag, or tap points to chain them. Ends snap to existing corners, wall middles, points on a wall, round
  angles (every 15°, with the length on the grid) and alignment with other corners; guide lines and the live length and
  angle are shown. **Room** draws four walls in one drag, and rooms can share a wall.
* **Select**: drag a corner (the walls joined to it follow), drag a wall, slide a door along its wall, move furniture.
  Type an exact wall length. Split or delete a wall. Undo and redo.
* **Furniture**: a single block (a stage, a pillar, a counter) or rows of desks with aisles; people walk round it.
* **Stairs and slow floor**: stairs, ramps and rows of fixed seats, crossed at a reduced speed.
* **Trace a picture**: put a photographed floor plan under the drawing, calibrate it from one known distance, trace over it.
  The picture is stored with the plan on the device.
* **Measure**, wall lengths on the drawing, grid 0.25 m / 0.05 m / off, open and save plans as files.
* **Marking**: exits, people areas (rectangle, polygon, or *Whole room* in one tap with a suggested head count from
  rule-of-thumb floor space per person), hotspots, fire; drag to move, drag corners to reshape. *Alarm and response*
  sets when the alarm sounds and how quickly people react (drilled, typical, slow).
* **Sanity warnings**: a fire beside the only exit, more people than fit, one exit for a large crowd, exits too small
  for the crowd, a long walk to the nearest exit, wheelchair users with narrow doors. They warn; they never block.

The outer perimeter is detected automatically and its doors become the final exits; interior doors are not exits.

### C. Use the map → `/map`

Choose a disaster, tap the origin on the map of India and set its strength:

| Disaster | Inputs | Plausibility check |
|---|---|---|
| **Cyclone** | category, heading, forward speed, warning time | must begin at sea |
| **Flood** | 24-hour rainfall (mm) | refused where that much rain is implausible (e.g. 300 mm in the Thar) |
| **Earthquake** | magnitude, fault direction | refused above what the regional faults can produce |

The affected area is computed and replayed over about ten seconds with a clock, then the evacuation is simulated.

---

## How the model works

### Inside a building

| Part | Model |
|---|---|
| **Movement** (V4) | The **collision-free speed model** (Tordeux, Chraibi & Seyfried 2016, the model behind JuPedSim), in continuous space: each person heads along the quickest route, steers away from neighbours and walls, and walks at min(free speed, (distance to the person ahead − body size) / time gap). Speed in a crowd is not imposed from a curve; it comes out of the spacing rule. Free speeds differ per person (adult, child, older adult, wheelchair user). |
| **Walls** (V4) | Exact line segments with the door openings cut out. Nobody can cross one, the route field cannot leak through one, and a 0.9 m door is 0.9 m wide at any grid size. Furniture and pillars are obstacles of the same kind. |
| **Routing** | First-order **Fast Marching Method** (Sethian 1996) for travel time from each exit on a 0.25 m grid whose links are closed wherever a wall passes between two cells; routes keep a body's clearance from walls. People choose exits with queue awareness and limited foresight. |
| **Doors** | Every door, interior ones included, passes people no faster than the SFPE figure: (width − 0.3 m) × 1.3 persons per second per metre. Crowding in front of a door can make it slower, never faster. |
| **Stairs and slow floor** (V4) | Marked areas are crossed at a reduced speed (stairs 0.5 of level speed by default). One level only: there is no multi-storey model. |
| **Pre-movement** | Log-normal reaction delays, cut at the 99th percentile, with three response presets (drilled 25 s, typical 41 s, slow 90 s median; assumed scenario values); people standing in smoke stop waiting after about five seconds. |
| **Fire** | *t-squared* design fire, Q = αt² (NFPA 72 / SFPE, "fast" α = 0.0469 kW/s²), fuel-limited. Flames follow the burning area. |
| **Smoke** | Spreads at the Alpert (1972) ceiling-jet speed, u = 0.195 Q^(1/3) H^(1/2) / r^(5/6), **through open space only**: it stops at walls and flows through doors. Smoke halves walking speed (Jin 1978) and harms by exposure time, like a fractional effective dose (ISO 13571); the dose rate falls with distance from the fire. People who are cut off keep accumulating dose. |
| **Monte Carlo** | 200 seeded trials (mulberry32; fewer, down to 40, only for crowds above 1,200), shared over several threads, bootstrap confidence intervals (1000 resamples). Each trial also draws its own reaction-time, walking-speed, door-flow and time-gap multipliers, so the spread of results includes what is not known about the crowd. The same seed gives the same answer on any device. Every run checks conservation: people in = out + dead + still inside. |
| **Groups** | About 70 % of pedestrians walk in groups, mostly pairs (Moussaïd et al. 2010). Companions start together, wait for the slowest to be ready (plus an assumed 5 s), walk at the slowest pace and leave by the same exit. |
| **Findings and summary** | A rule table over the results; each finding carries its evidence in plain words. The *What happened* card is written from the run itself: it tests whether reaction time, queueing or distance limited the result and says which, with the figures. There is a trained estimator and an optional on-device language model (see below). |
| **Estimator (AI)** | A small neural network (11 inputs → 32 → 32 → 3 outputs, in `src/ai/`) trained by `scripts/surrogate/` (plain TypeScript, no ML library) on random rooms, each run through this simulator. Inputs are physical: crowd size, walking times to the exits, door capacity, alarm delay, fire distances, vulnerable share. It predicts P50, P95 and the share lost in milliseconds, shown while marking and as a cross-check on the results. Held-out error is about 12 % on P95 (84 % of rooms within 20 %); a plain linear fit gets 14 %. It learns the simulator, not reality, and flags rooms outside its training range (up to about 1,400 people). |
| **Language model (optional)** | If the browser has WebGPU, a button re-words the summary using a small general model (Qwen2.5-0.5B, about 0.4 GB, downloaded once, then offline). It is not fine-tuned; a check rejects any wording that changes or adds a number. |
| **What-if** | Re-runs a suggested change with the same seed for a paired comparison. |

### Across a region

| Part | Model |
|---|---|
| **Cyclone** | Holland (1980) wind profile; Willoughby–Rahn radius of maximum wind; Atkinson–Holliday pressure–wind relation; Kaplan–DeMaria inland decay; Saffir–Simpson storm surge decaying 0.35 m per km inland; translation asymmetry. The eye moves along its heading; the footprint is the swept area with an arrival time per cell. |
| **Earthquake** | Wells & Coppersmith (1994) rupture length, distance to the whole fault, Worden et al. (2012) shaking intensity, S-wave arrival time. |
| **Flood** | SCS Curve Number runoff, Priority-Flood drainage (Barnes 2014) on the elevation grid, Leopold–Maddock stage, rising-limb hydrograph; onset delayed by half the time to peak. |
| **Who leaves** | Severity decides who is ordered out or trapped; everyone else shelters in place. |
| **Movement** | Evacuees travel the road graph (first-in-first-out queues, roads closing as the hazard arrives) to a refuge just outside the footprint. |
| **Shelters** | A capacity-constrained greedy assignment to the nearest shelter with room within range; overflow is reported, not hidden. |
| **Population** | Counted automatically from the census grid inside the affected area. |

Every parameter is in `src/constants.ts` or `src/engine/disaster/params.ts`, with its source or marked **ASSUMED**.
`docs/design-decisions.md` records every place the build differs from the original written specification, and why.

---

## Accessibility and settings

Settings (⚙) apply instantly and are stored on the device: four text sizes, high contrast, a colour-blind-safe palette,
reduced motion, and large touch targets. Danger and safety are never shown by colour alone. The Help page (?) has a
description of the models, a how-to guide, and the build details that used to clutter the home page. Every tool,
figure and setting also has its own short **?**, and a two-minute guided tour (offered on first use, and from Home or
Help at any time) walks through one whole project on an example building.

## Project layout

```
src/engine/            speed, doors, fast marching, grid, hazards (fire and smoke), agents, Monte Carlo (+ web worker)
src/engine/disaster/   cyclone, earthquake, flood, hydrology, climate, evacuation orders, road graph, shelter plan
src/scan/              the one scan: the iPhone app's captures (roomplan/), AR in a browser (room/), calibration
src/draw/ marking/     floor-plan editor and validation
src/simulation/        live preview (flames, smoke, people)      src/results/  results, what-if
src/map/               map wizard, MapLibre map, overlays, data loader
src/ai/                finding rules, evidence, situation summary, trained estimator, optional language model
src/report/            PDF, printable report, JSON         src/demo/  built-in example plan
public/data/           census grid, roads, rivers, shelters, boundaries (4.7 MB)
scripts/               data pipeline; surrogate/ trains the estimator (generate.ts, train.py, data/)        e2e/  browser tests       docs/images/  screenshots
docs/design-decisions.md   where the build differs from the original written specification, and why
docs/format/           the project file format (version 3) and its JSON Schema
docs/licences/         third-party licence inventory (generated)
```

## Testing

* **Unit tests** (Vitest, `npm test`): the movement model's verification cases (below), door flow, fast-marching accuracy,
  conservation of people, fire and smoke fronts, hazards, the plan-editing operations (snapping, moving corners and walls,
  rooms, furniture), room reconstruction from simulated scans, cyclone/earthquake/flood models and plausibility refusals,
  evacuation orders, shelter assignment, step counting, loop closing, finding rules.
* **Browser tests** (Playwright in Chromium, Firefox and WebKit, `npm run test:e2e`): drawing and the new editor tools, every scan path (emulated
  sensors, a stand-in WebXR hit-test, a stand-in depth camera, the simulated practice room), the map paths, offline use
  after one visit, report and print-to-PDF, settings, and layouts at phone and desktop width.
* **`npm run validate`** runs the verification cases and writes the numbers to [`VALIDATION.md`](VALIDATION.md): free walking
  speed against hand calculation, door flow against the SFPE capacity, speed against density compared with Weidmann,
  sensitivity to the time step and the grid, interior doors, corners, and the cost of a trial. That file is the only place
  accuracy figures for the building engine are stated, and every one of them was produced by running the code. Each
  figure is locked with a tolerance in `docs/vv/locks.json`; CI fails if one moves (`npm run validate:check`).
* **Continuous integration** runs all of the above on every push, in three browser engines
  ([workflow](.github/workflows/ci.yml)); the site is republished from `main` only after its own lint and unit tests pass
  ([workflow](.github/workflows/pages.yml)).

---

## Limitations and honest caveats

* **Data tier.** The preferred high-resolution datasets were not reachable when this was built, so the app ships a
  fallback tier: Census 2011 district population spread *uniformly* over each district, elevation at about 18 km
  effective resolution, a skeleton of major roads, and rivers as centre-lines. Flood and surge extents, shelter loads
  and road bottlenecks are **indicative**. The app and the report say so.
* **Assumptions, not calibration.** Shelter capacity is assumed to be 10 % of a town's population; the shares of people
  ordered to leave, the fuel-limited peak fire size, and the smoke dose times are assumptions. The model has not yet
  been calibrated against recorded evacuations. Regional "caught on the way" totals for large cyclones are sensitive to the warning time and
  should not be quoted as deaths.
* **The "last person out" time** is dominated by the pre-movement delay, not by roads or exits; a longer warning
  usually saves far more people than any shelter.
* **The building model has not been compared with a real evacuation.** It is checked against hand calculations, the
  SFPE door capacity and the Weidmann speed-density curve (`VALIDATION.md`), which is verification, not validation
  against filmed drills. Two movement parameters were calibrated to the Weidmann curve; several others are assumptions
  (`src/constants.ts` marks each one).
* **One level only.** Stairs can be marked as slow floor, but there is no multi-storey building, no lifts, no signage
  model and no herding behaviour. Only one fire, with assumed smoke-dose times.
* **Wheelchair users** are slower and wider in the crowd, but a narrow door does not stop them in the simulation; the
  editor warns instead.
* **Not yet verified on real hardware:** every scan on a real phone, the new room scan and one-spot trace above all (they were tested with emulated
  sensors, stand-in WebXR sessions and simulated rooms), real iOS Safari behaviour, the optional language model (no WebGPU was available when building), and the live GitHub Pages deployment.
* **Licence.** Code: Apache License 2.0 (`LICENSE`). Documentation and the validation record: CC BY 4.0 (`docs/LICENSE.md`).
  Every third-party package, font, dataset and model is listed with its licence in `docs/licences/third-party.md`.

## Roadmap and versions

The work is organised as four releases, each a complete product for a wider set of people. What each version added,
and the test that proves it, is in the [changelog](CHANGELOG.md).

| Release | What it covers | State |
|---|---|---|
| **A. Single-level buildings, done properly** | Draw or scan one level, validated movement, analysis, comparison of options, AI insights, report | Phase 0 done; Phase 1 nearly done (calibration and web scanning left); Phase 2 (AI) next |
| Native shells | iOS and Android apps from the same code, LiDAR room capture on iPhone | After Release A |
| **B. Real buildings** | Several storeys, stairs and lifts, occupant behaviour, fire and smoke, building-code checks, scanning measured on real phones | Planned |
| **C. Planning and management** | Evacuation plan sheets, drills and calibration, roll call, personal plans, events | Planned |
| **D. Regions** | District and coastal evacuation on real data with validated hazard models | Planned (today's regional models are labelled indicative) |

**Versions.** Each version is a git tag and a [GitHub Release](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./releases),
described in [`CHANGELOG.md`](CHANGELOG.md). Any version can be run exactly as it was:

```sh
git checkout v4.0.0     # the exhibition build (also tagged exhibition-2026)
npm ci && npm run dev
```

---

## Credits, data and references

**Built by** Nikhil Shukla and Hitarth Bisht, Class IX, Apeejay School, Saket.

**History.** The project began in 2026 as an entry to the CBSE Science Exhibition from Apeejay School, Saket, New Delhi
(see the [preface](#preface-the-exhibition)). The exhibition build is preserved unchanged under the git tag
`exhibition-2026`.

**Data:** Census of India 2011 (district population); NOAA ETOPO1 global relief; Natural Earth (boundaries, roads,
rivers, populated places; public domain).

**Software:** React, TypeScript, Vite, React Router, Zustand, MapLibre GL JS, `idb`, `vite-plugin-pwa` (Workbox),
Vitest, Playwright, IBM Plex fonts, WebLLM (optional); scikit-learn only to train the estimator.

**Scientific references**

* Weidmann, U. (1993). *Transporttechnik der Fussgänger.* ETH Zürich.
* *SFPE Handbook of Fire Protection Engineering*, egress and door flow.
* Sethian, J. A. (1996). A fast marching level set method for monotonically advancing fronts. *PNAS* 93.
* Alpert, R. L. (1972). Calculation of response time of ceiling-mounted fire detectors. *Fire Technology* 8.
* Jin, T. (1978). Visibility through fire smoke. *Journal of Fire & Flammability*; ISO 13571 (life-threatening components of fire).
* Holland, G. J. (1980). An analytic model of the wind and pressure profiles in hurricanes. *Monthly Weather Review* 108.
* Willoughby, H. E. & Rahn, M. E. (2004). Parametric representation of the primary hurricane vortex. *Monthly Weather Review* 132.
* Kaplan, J. & DeMaria, M. (1995). A simple empirical model for predicting the decay of tropical cyclone winds after landfall. *J. Applied Meteorology* 34.
* Wells, D. L. & Coppersmith, K. J. (1994). New empirical relationships among magnitude, rupture length, and surface displacement. *BSSA* 84.
* Worden, C. B. et al. (2012). Probabilistic relationships between ground-motion parameters and Modified Mercalli Intensity. *BSSA* 102.
* USDA Soil Conservation Service (1972). *National Engineering Handbook, Section 4: Hydrology* (Curve Number).
* Barnes, R., Lehman, C. & Mulla, D. (2014). Priority-flood: an optimal depression-filling and watershed-labeling algorithm. *Computers & Geosciences* 62.

---

<sub>WayFarer R.E.S.C.U.E. is a planning and learning tool. Its results are estimates from a simplified model and must
not be used to certify the safety of a building or to direct a real emergency.</sub>
