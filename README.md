<div align="center">

# WayFarer R.E.S.C.U.E.

**Rapid Evacuation Simulation via Computational Understanding of Environments**

How long does it take to get everyone out?

[![CI](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./actions/workflows/ci.yml) [![Pages](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/nikhildoesntcommit/WayFarer-R.E.S.C.U.E./actions/workflows/pages.yml) [![Licence](https://img.shields.io/badge/licence-Apache%202.0-1f4e79)](LICENSE)

**[Open the app](https://nikhildoesntcommit.github.io/WayFarer-R.E.S.C.U.E./)**

<img src="docs/images/home.png" alt="The home screen, with a classroom emptying" width="780">

</div>

WayFarer is a web app that simulates how people leave a building. Scan a room with a phone or draw a floor plan, say who
is inside, and it runs up to 200 evacuations and shows how long the last person takes, what held people up and which
change helps most. It does the same for a cyclone, flood or earthquake on a map of India.

It runs in the browser on a phone or a laptop, works offline after the first visit, and needs no account.

## What you can do

| | |
|---|---|
| **Scan a room** | Aim a phone at each corner of the floor and each side of the doors. The app works out the room, squares it up, and shows it in 3D, where you set the ceiling height and add furniture. |
| **Draw a plan** | Walls, doors, stairs and furniture, in 2D or 3D. You can trace a picture of a floor plan. |
| **Simulate** | Every person reacts, walks and queues. A fire fills rooms with smoke, which slows and harms people. |
| **Read the result** | The time, the worst case, where the time goes, crowd density, how each exit is used, and a replay in 2D and 3D. A small AI on the device can write advice for the building. |
| **Try a change** | Widen a door or add an exit, and the same people leave again through the changed building. |
| **Use the map** | Choose a cyclone, flood or earthquake, and see who must leave, by which roads, to which shelters. |
| **Count people live** | [S.C.O.U.T.](#scout), an Arduino sensor in a doorway, sends the number of people inside to the app. |
| **Save a report** | The results as a PDF, made on the device. |

| Scan | Set up the room in 3D |
|:--:|:--:|
| <img src="docs/images/scan-menu.png" width="300" alt="Where a scan starts"> | <img src="docs/images/room-setup.png" width="300" alt="A room in 3D with furniture"> |

| Simulation with a fire | Results |
|:--:|:--:|
| <img src="docs/images/simulate.png" width="420" alt="People leaving while smoke spreads"> | <img src="docs/images/results.png" width="420" alt="Evacuation time and what it is made of"> |

| Science | Cyclone on the map |
|:--:|:--:|
| <img src="docs/images/science.png" width="420" alt="The Science section"> | <img src="docs/images/map-cyclone.png" width="420" alt="The area a cyclone affects"> |

## The mathematics

The **Science** section of the app explains each of these with figures you can move.

| Part | Model | Source |
|---|---|---|
| Routes | Eikonal equation \|∇T\| = 1/F for the walking time to the exits, solved by second-order fast marching on a 0.25 m grid | Sethian 1996 |
| Movement | Collision-free speed model in continuous space: speed = min(free speed, gap / time gap), stepped every 0.1 s | Tordeux, Chraibi and Seyfried 2016 |
| Crowds | Time gap set so that simulated speed falls with density as measured | Weidmann 1993 |
| Doors | 1.3 people per second for each metre of width, less 15 cm at each side | SFPE Handbook |
| Reaction | One lognormal delay for each room that grows with its size (2 to 3 s in a classroom), a short personal delay, and less of it beside a danger | Assumed; proportions from Lovreglio et al. 2019 |
| Fire | t-squared growth, Q = 0.0469 t² kW | NFPA "fast" fire |
| Smoke | A two-zone layer in each room, filled by a plume and spilling through doorways | NISTIR 5516 |
| Harm | Speed against optical density; a dose of carbon monoxide and heat added up along each person's path | Purser 2003 |
| Uncertainty | Monte Carlo with Latin hypercube sampling, bootstrap interval on the 95th percentile | |
| Comparing plans | Common random numbers | |
| Cyclone | Wind field, radius of maximum wind, decay over land | Holland 1980; Willoughby and Rahn 2004; Kaplan and DeMaria 1995 |
| Earthquake | Rupture length, shaking intensity | Wells and Coppersmith 1994; Worden et al. 2012 |
| Flood | Curve Number runoff, Priority-Flood drainage | SCS; Barnes, Lehman and Mulla 2014 |

Every constant is in [`src/constants.ts`](src/constants.ts) with its source, or marked **ASSUMED**.

A small neural network, trained on this simulator, gives a quick estimate while a plan is being marked. Its accuracy is
in [`src/ai/surrogate-weights.json`](src/ai/surrogate-weights.json), measured on rooms it was not trained on.

## How far it can be trusted

* **Checked:** the mathematics, against 17 cases with known answers and 20 routes of known length
  ([`VALIDATION.md`](VALIDATION.md)). One case fails: a large crowd takes too long round a corner.
* **Not checked yet:** real people. Help, under *Real-world tests*, has seven tests to carry out, each with the app's
  prediction. None has been done.
* **Scanning** has been tested with simulated sensors only, not measured on a real phone.
* Soot and gas yields, the share of heat radiated and a few other fire values are assumed.
* One floor at a time. There are no lifts and no several-storey buildings.
* On the map, people are spread evenly over each district, the ground height is known about every 18 km, and shelters are
  assumed to hold a tenth of their town. Treat regional results as rough.

## S.C.O.U.T.

The Sensor for Counting Occupants Using Transit is an Arduino Uno with an ultrasonic sensor across a doorway and a 16×2
display. It counts people in and out. The app reads it over USB (Chrome or Edge on a laptop) or takes the number typed
in, and simulates that many people leaving now. It can also time a real drill and compare it with the simulation.

Parts, wiring and code: [`firmware/scout-uno/`](firmware/scout-uno/README.md) for the Uno and
[`firmware/scout/`](firmware/scout/README.md) for the ESP8266.

## Run it yourself

Node.js 20 or newer.

```bash
npm ci
npm run dev          # http://localhost:5173
npm run build        # into dist/
npm test             # unit tests
npx playwright install && npm run test:e2e   # browser tests
npm run check        # everything CI checks
```

The camera works only on `https://` pages and `localhost`, so use the published site on a phone.

Pushing to `main` publishes the site through `.github/workflows/pages.yml` (Settings, Pages, Source: GitHub Actions).

```
src/engine/       movement, doors, routes, fire and smoke, Monte Carlo; disaster/ for the map; vv/ for the checks
src/scan/         measuring a room: corner/ (any phone), room/ (phones with AR), field/ (accuracy test)
src/editor/ draw/ marking/ view3d/    the plan editor in 2D and 3D
src/simulation/ results/ compare/     the run, its results and what-if
src/science/ help/ home/              the Science section, Help and Home
src/ai/           findings and the quick estimate
src/insights/     the notes about a result and the on-device model that writes them
src/map/          the disaster map
public/data/      population, roads, rivers, heights and shelters
scripts/          validation, estimator training and data preparation
e2e/              browser tests
docs/             design decisions, file format, verification, licences
```

## Exhibition details

| | |
|---|---|
| **Exhibition** | CBSE Science Exhibition 2026 |
| **Theme** | STEM for Science, Technology, and Innovation for a Sustainable and Vikshit Bharat |
| **Sub-theme** | Mathematical Modelling and Computational Thinking |
| **Category** | II (Classes 9–11) |
| **School** | Apeejay School, Saket, New Delhi |
| **Team** | Nikhil Shukla and Hitarth Bisht, Class IX |

## Licence and data

Code: [Apache 2.0](LICENSE). Documentation: [CC BY 4.0](docs/LICENSE.md). Data: Census of India 2011, NOAA ETOPO1 and
Natural Earth. Every package, font and dataset is listed in
[`docs/licences/third-party.md`](docs/licences/third-party.md), and every version in the [changelog](CHANGELOG.md).
